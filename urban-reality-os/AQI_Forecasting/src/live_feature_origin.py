"""Persist live CPCB snapshots and build a current model-ready feature origin.

Does not retrain models. Does not invent AQI values.
Uses historical model_table schema + live tip + available history for lags.
"""

from __future__ import annotations

from datetime import timedelta
from threading import Lock
from uuid import uuid4
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.aqi_calculator import calculate_aqi
from src.config import load_config, resolve_path, station_index, timezone_name
from src.recursive_features import apply_aqi_history_to_features, build_aqi_history_from_row
from src.train import load_feature_table
from src.utils import now_ist, setup_logging, write_parquet
from src.weather_modes import apply_forecast_weather_to_features, match_forecast_row

LOGGER = setup_logging("live_inference")

LIVE_OBS_NAME = "live_cpcb_observations.parquet"


def live_obs_path() -> Path:
    return resolve_path(load_config()["paths"]["processed_dir"]) / LIVE_OBS_NAME


def _parse_ts(value: Any) -> pd.Timestamp | None:
    if value is None or (isinstance(value, float) and np.isnan(value)):
        return None
    ts = pd.to_datetime(value, errors="coerce", utc=True)
    if pd.isna(ts):
        return None
    return ts.tz_convert(timezone_name())


_observation_lock = Lock()


def append_live_observations(records: list[dict[str, Any]]) -> int:
    # FastAPI warms multiple stations on worker threads in the same process.
    with _observation_lock:
        return _merge_observations(records)


def _merge_observations(records: list[dict[str, Any]]) -> int:
    """Append CPCB-derived station observations; dedupe by station_id + timestamp."""
    if not records:
        return 0
    frame = pd.DataFrame(records)
    if frame.empty or "station_id" not in frame.columns or "timestamp" not in frame.columns:
        return 0
    frame["timestamp"] = frame["timestamp"].map(_parse_ts)
    frame = frame.dropna(subset=["station_id", "timestamp"])
    path = live_obs_path()
    if path.exists():
        try:
            prior = pd.read_parquet(path)
            prior["timestamp"] = pd.to_datetime(prior["timestamp"], utc=True).dt.tz_convert(timezone_name())
            frame = pd.concat([prior, frame], ignore_index=True)
        except Exception as exc:  # noqa: BLE001
            LOGGER.warning("Ignoring unreadable live obs parquet (%s); rewriting.", exc)
    frame = frame.sort_values(["station_id", "timestamp"])
    frame = frame.drop_duplicates(subset=["station_id", "timestamp"], keep="last")
    # Keep a bounded window (30 days) to avoid unbounded growth.
    cutoff = now_ist() - timedelta(days=30)
    frame = frame[frame["timestamp"] >= cutoff]
    tmp = path.with_suffix(f".{uuid4().hex}.tmp.parquet")
    try:
        write_parquet(frame, tmp)
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)
    return int(len(frame))


def load_live_observations(station_id: str | None = None) -> pd.DataFrame:
    path = live_obs_path()
    if not path.exists():
        return pd.DataFrame()
    try:
        frame = pd.read_parquet(path)
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("live obs parquet unreadable (%s); treating as empty.", exc)
        return pd.DataFrame()
    frame["timestamp"] = pd.to_datetime(frame["timestamp"], utc=True).dt.tz_convert(timezone_name())
    if station_id:
        frame = frame[frame["station_id"] == station_id]
    return frame.sort_values("timestamp")


def current_items_to_live_records(items: list[Any]) -> list[dict[str, Any]]:
    """Convert API CurrentAQI models / dicts into live observation rows."""
    out: list[dict[str, Any]] = []
    for item in items:
        if hasattr(item, "model_dump"):
            payload = item.model_dump()
        elif isinstance(item, dict):
            payload = item
        else:
            continue
        status = str(payload.get("current_status") or "").lower()
        source = str(payload.get("source") or "").lower()
        if status != "fresh":
            continue
        if "not live" in source or "historical" in source:
            continue
        live_ok = (
            "cpcb" in source
            or "data.gov" in source
            or "open-meteo air-quality" in source
            or "openweather air pollution" in source
        )
        if not live_ok:
            continue
        ts = _parse_ts(payload.get("timestamp"))
        if ts is None:
            continue
        pollutants = payload.get("pollutants") or {}
        row = {
            "station_id": payload.get("station"),
            "station_name": payload.get("station_name"),
            "location_id": payload.get("location"),
            "timestamp": ts,
            "aqi": payload.get("aqi"),
            "aqi_category": payload.get("aqi_category"),
            "dominant_pollutant": payload.get("dominant_pollutant"),
            "source": payload.get("source"),
        }
        for key in ("pm25", "pm10", "no2", "so2", "co", "o3", "nh3"):
            if key in pollutants:
                row[key] = pollutants.get(key)
        out.append(row)
    return out


def _hourly_history(station_id: str, hours: int = 168) -> pd.DataFrame:
    path = resolve_path(load_config()["paths"]["processed_dir"]) / "hourly_station.parquet"
    if not path.exists():
        return pd.DataFrame()
    cols = None
    try:
        sample = pd.read_parquet(path, columns=["station_id", "timestamp"])
    except Exception:  # noqa: BLE001
        sample = pd.read_parquet(path)
    work = pd.read_parquet(path)
    work = work[work["station_id"] == station_id].copy()
    if work.empty:
        return work
    work["timestamp"] = pd.to_datetime(work["timestamp"], utc=True).dt.tz_convert(timezone_name())
    work = work.sort_values("timestamp")
    # Only return a trailing window — used for lag continuity checks / cold-start.
    return work.tail(max(hours, 96)).copy()


def _aqi_history_series(station_id: str, origin_ts: pd.Timestamp, max_lag: int) -> list[float | None]:
    """Build AQI history ending at origin from live obs (+ contiguous archive if usable)."""
    live = load_live_observations(station_id)
    hist_frames = []
    if not live.empty:
        hist_frames.append(live[["timestamp", "aqi"]].dropna())
    hourly = _hourly_history(station_id, hours=max(max_lag + 24, 120))
    if not hourly.empty and "aqi" in hourly.columns:
        # Only use archive rows if they are contiguous enough to the live tip
        # (gap <= 6h from the newest live, or no live yet within 6h of origin).
        last_live = live["timestamp"].max() if not live.empty else None
        if last_live is not None:
            gap_h = (origin_ts - hourly["timestamp"].max()).total_seconds() / 3600.0
            # Archive ends months earlier — do NOT stitch January lags onto September tip.
            if gap_h <= 6:
                hist_frames.append(hourly[["timestamp", "aqi"]].dropna())
        else:
            # No live history file yet: archive alone is only valid if origin is near archive end.
            gap_h = (origin_ts - hourly["timestamp"].max()).total_seconds() / 3600.0
            if gap_h <= 6:
                hist_frames.append(hourly[["timestamp", "aqi"]].dropna())

    if not hist_frames:
        return []
    series = pd.concat(hist_frames, ignore_index=True)
    series = series.dropna(subset=["timestamp", "aqi"]).drop_duplicates("timestamp", keep="last")
    series = series[series["timestamp"] <= origin_ts].sort_values("timestamp")
    if series.empty:
        return []
    # Hourly index ending at origin
    idx = pd.date_range(end=origin_ts.floor("h"), periods=max_lag + 1, freq="h", tz=origin_ts.tz)
    mapped = series.set_index("timestamp")["aqi"].sort_index()
    values: list[float | None] = []
    for t in idx:
        if t in mapped.index:
            val = mapped.loc[t]
            values.append(float(val.iloc[0] if isinstance(val, pd.Series) else val))
            continue
        nearest_i = int(np.argmin(np.abs((mapped.index - t).asi8)))
        nearest_ts = mapped.index[nearest_i]
        if abs(nearest_ts - t) <= pd.Timedelta(minutes=45):
            values.append(float(mapped.iloc[nearest_i]))
        else:
            values.append(None)
    return values


# Cache last model_table row per station to avoid reloading the full table on every request.
_BASE_ROW: dict[str, pd.DataFrame] = {}
_BASE_LOCK = __import__("threading").Lock()
_EXPECTED_FEATURES: list[str] | None = None


def _get_station_base_row(station_id: str) -> pd.DataFrame:
    with _BASE_LOCK:
        hit = _BASE_ROW.get(station_id)
        if hit is not None:
            return hit.copy()
    df = load_feature_table()
    base = df[df["station_id"] == station_id].sort_values("timestamp").tail(1).copy()
    if base.empty:
        raise KeyError(f"No model_table rows for station {station_id}")
    with _BASE_LOCK:
        _BASE_ROW[station_id] = base.copy()
        # Bound memory: keep at most 48 station tips.
        if len(_BASE_ROW) > 48:
            for key in list(_BASE_ROW.keys())[:16]:
                _BASE_ROW.pop(key, None)
    return base.copy()


def _expected_feature_names(origin: pd.DataFrame) -> list[str]:
    global _EXPECTED_FEATURES
    if _EXPECTED_FEATURES is not None:
        return _EXPECTED_FEATURES
    from src.train import feature_columns

    _EXPECTED_FEATURES = feature_columns(origin)
    return _EXPECTED_FEATURES


def build_live_origin_row(
    station_id: str,
    *,
    live_aqi: float,
    live_timestamp: str | pd.Timestamp,
    pollutants: dict[str, Any] | None = None,
    weather_fc: pd.DataFrame | None = None,
    dominant_pollutant: str | None = None,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Construct one model-ready origin row for LightGBM inference.

    Returns (origin_frame, diagnostics).
    """
    diagnostics: dict[str, Any] = {
        "station_id": station_id,
        "missing_features": [],
        "feature_history_source": None,
        "lag_imputation": "none",
    }
    base = _get_station_base_row(station_id)

    origin_ts = _parse_ts(live_timestamp)
    if origin_ts is None:
        raise ValueError("Invalid live_timestamp")
    origin_ts = origin_ts.floor("h")
    diagnostics["model_origin_timestamp"] = origin_ts.isoformat()
    diagnostics["latest_observation_timestamp"] = _parse_ts(live_timestamp).isoformat() if _parse_ts(live_timestamp) else None
    diagnostics["feature_row_timestamp"] = origin_ts.isoformat()

    origin = base.copy()
    # Avoid float32 LossySetitemError when injecting live scalars / weather.
    for col in origin.columns:
        if pd.api.types.is_float_dtype(origin[col]):
            origin[col] = origin[col].astype("float64")
    origin.loc[:, "timestamp"] = origin_ts
    origin.loc[:, "aqi"] = float(live_aqi)
    if dominant_pollutant and "dominant_pollutant" in origin.columns:
        origin.loc[:, "dominant_pollutant"] = dominant_pollutant

    pollutants = pollutants or {}
    for key, val in pollutants.items():
        if key in origin.columns and val is not None:
            try:
                origin.loc[:, key] = float(val)
            except (TypeError, ValueError):
                continue

    # Calendar + weather at origin hour
    if weather_fc is not None and not weather_fc.empty:
        origin, wx_meta = apply_forecast_weather_to_features(origin, weather_fc, origin_ts)
        diagnostics["weather_input_mode"] = wx_meta.get("weather_input_mode")
        diagnostics["weather_forecast_applied"] = bool(wx_meta.get("weather_forecast_applied"))
        diagnostics["weather_timestamp"] = wx_meta.get("weather_forecast_timestamp")
        diagnostics["weather_columns_updated"] = wx_meta.get("weather_columns_updated") or []
    else:
        # Still update calendar even without weather
        from src.weather_modes import _update_calendar_from_timestamp

        _update_calendar_from_timestamp(origin, origin_ts)
        diagnostics["weather_input_mode"] = "unavailable"
        diagnostics["weather_forecast_applied"] = False
        diagnostics["weather_timestamp"] = None
        diagnostics["weather_columns_updated"] = []

    # Prove live weather values reached the LightGBM feature row.
    weather_probe = {}
    for col in ("temperature", "humidity", "wind_speed", "pressure", "precipitation", "cloud_cover"):
        if col in origin.columns:
            val = origin[col].iloc[0]
            weather_probe[col] = None if pd.isna(val) else float(val)
    diagnostics["feature_weather_values"] = weather_probe
    jan_compare = {}
    try:
        jan_row = base.iloc[0]
        for col in ("temperature", "humidity", "wind_speed", "aqi", "timestamp"):
            if col in base.columns:
                val = jan_row[col]
                jan_compare[col] = None if pd.isna(val) else (str(val) if col == "timestamp" else float(val))
    except Exception:  # noqa: BLE001
        jan_compare = {}
    diagnostics["archive_tail_compare"] = jan_compare

    # AQI lag/roll history
    max_lag = 0
    for col in origin.columns:
        if str(col).startswith("aqi_lag_") and str(col).endswith("h"):
            try:
                max_lag = max(max_lag, int(str(col).split("_")[2].replace("h", "")))
            except ValueError:
                continue
    max_lag = max(max_lag, 72)
    history = _aqi_history_series(station_id, origin_ts, max_lag)
    live_pts = sum(1 for v in history if v is not None)
    if history and history[-1] is None:
        history[-1] = float(live_aqi)
    elif history:
        history[-1] = float(live_aqi)
    else:
        history = [None] * max_lag + [float(live_aqi)]

    if live_pts >= max(24, max_lag // 3):
        diagnostics["feature_history_source"] = "live_observations(+archive_if_contiguous)"
        diagnostics["lag_imputation"] = "partial_history"
    elif live_pts >= 2:
        diagnostics["feature_history_source"] = "sparse_live_observations"
        diagnostics["lag_imputation"] = "model_medians_for_missing_lags"
    else:
        diagnostics["feature_history_source"] = "live_tip_only"
        diagnostics["lag_imputation"] = "model_medians_for_missing_lags"

    origin = apply_aqi_history_to_features(origin, history)

    # Feature coverage vs registry / stored feature_columns.json
    expected = _expected_feature_names(origin)
    present = [c for c in expected if c in origin.columns]
    missing = [c for c in expected if c not in origin.columns]
    diagnostics["feature_count"] = len(present)
    diagnostics["expected_feature_count"] = len(expected)
    diagnostics["missing_features"] = missing[:50]
    diagnostics["aqi_history_points"] = live_pts
    return origin, diagnostics

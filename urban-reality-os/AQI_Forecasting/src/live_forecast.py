"""Online LightGBM 72h forecast from a live / current feature origin.

Uses the existing trained LightGBM artifacts and forecast_station() logic.
Does not retrain. Does not invent AQI.
"""

from __future__ import annotations

import threading
from datetime import timedelta
from typing import Any

import pandas as pd

from src.config import load_config, resolve_path
from src.data_collection import fetch_live_weather_for_station
from src.forecast import (
    _production_family,
    forecast_station,
)
from src.live_feature_origin import (
    append_live_observations,
    build_live_origin_row,
    current_items_to_live_records,
)
from src.train import load_feature_table
from src.utils import load_json, now_ist, setup_logging

LOGGER = setup_logging("live_forecast")

_CACHE: dict[str, dict[str, Any]] = {}
_CACHE_LOCK = threading.Lock()
_INFER_LOCK = threading.Lock()
_WIDTHS: dict[int, float] | None = None
_WIDTHS_LOCK = threading.Lock()
_BASE_ROW_CACHE: dict[str, pd.DataFrame] = {}
_BASE_ROW_LOCK = threading.Lock()


def _registry() -> dict[str, Any]:
    path = resolve_path(load_config()["paths"]["models_dir"]) / "registry" / "registry.json"
    if not path.exists():
        return {"production_model": "lightgbm"}
    return load_json(path)


def _model_version() -> str:
    reg = _registry()
    return str(reg.get("production_model") or "lightgbm") + ":" + str(reg.get("trained_at") or reg.get("created_at") or "unknown")


def _conformal_widths() -> dict[int, float]:
    """Use stable default interval widths for live serving (avoid OOM on full table)."""
    global _WIDTHS
    with _WIDTHS_LOCK:
        if _WIDTHS is not None:
            return _WIDTHS
        cfg = load_config()
        horizon_max = int(cfg["project"]["forecast_horizon_hours"])
        # Approximate widths by horizon; full conformal_width() OOMs on 2M-row tables.
        widths = {h: float(35.0 + 0.35 * h) for h in range(1, horizon_max + 1)}
        _WIDTHS = widths
        return _WIDTHS


def _cache_key(station_id: str, origin_ts: str) -> str:
    return f"{station_id}|{origin_ts}|{_model_version()}"


def get_cached_forecast(station_id: str, origin_ts: str) -> pd.DataFrame | None:
    key = _cache_key(station_id, origin_ts)
    with _CACHE_LOCK:
        hit = _CACHE.get(key)
    if not hit:
        return None
    # short-lived: 15 minutes wall clock
    age = (now_ist() - hit["cached_at"]).total_seconds()
    if age > 900:
        return None
    return hit["frame"].copy()


def put_cached_forecast(station_id: str, origin_ts: str, frame: pd.DataFrame) -> None:
    key = _cache_key(station_id, origin_ts)
    with _CACHE_LOCK:
        _CACHE[key] = {"cached_at": now_ist(), "frame": frame.copy()}
        # Bound cache size
        if len(_CACHE) > 64:
            oldest = sorted(_CACHE.items(), key=lambda kv: kv[1]["cached_at"])[:16]
            for k, _ in oldest:
                _CACHE.pop(k, None)


def forecast_station_from_origin(
    origin: pd.DataFrame,
    station_id: str,
    *,
    weather_fc: pd.DataFrame | None = None,
) -> pd.DataFrame:
    """Run existing LightGBM rollout using an explicit origin feature row."""
    cfg = load_config()
    family = _production_family(_registry())
    widths = _conformal_widths()

    # Inject origin as the only row for this station into a tiny frame expected by forecast_station.
    work = origin.copy()
    if "station_id" not in work.columns:
        work["station_id"] = station_id
    else:
        work.loc[:, "station_id"] = station_id

    if weather_fc is None:
        weather_fc = pd.DataFrame()
        try:
            weather_fc = fetch_live_weather_for_station(station_id, forecast_days=4)
        except Exception as exc:  # noqa: BLE001
            LOGGER.warning("Live weather unavailable for %s: %s", station_id, exc)

    return forecast_station(work, station_id, family, widths, weather_fc=weather_fc)


def generate_live_forecast_for_station(
    station_id: str,
    *,
    live_aqi: float,
    live_timestamp: str,
    pollutants: dict[str, Any] | None = None,
    dominant_pollutant: str | None = None,
    persist_live: bool = True,
    tip_source: str | None = None,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Build current feature origin from live tip and run LightGBM 72h inference."""
    weather_fc = pd.DataFrame()
    weather_meta: dict[str, Any] = {}
    try:
        weather_fc, weather_meta = fetch_live_weather_for_station(
            station_id, forecast_days=4, return_meta=True
        )
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("Weather fetch failed for live origin %s: %s", station_id, exc)
        weather_meta = {"status": "unavailable", "note": str(exc), "source": "unavailable"}

    if persist_live:
        append_live_observations(
            [
                {
                    "station_id": station_id,
                    "timestamp": live_timestamp,
                    "aqi": live_aqi,
                    "dominant_pollutant": dominant_pollutant,
                    **(pollutants or {}),
                    "source": tip_source or "live_tip",
                }
            ]
        )

    origin, diagnostics = build_live_origin_row(
        station_id,
        live_aqi=live_aqi,
        live_timestamp=live_timestamp,
        pollutants=pollutants,
        weather_fc=weather_fc,
        dominant_pollutant=dominant_pollutant,
    )
    diagnostics["weather_source"] = weather_meta.get("source")
    diagnostics["weather_status"] = weather_meta.get("status")
    diagnostics["weather_meta_note"] = weather_meta.get("note")
    if not diagnostics.get("weather_timestamp") and not weather_fc.empty and "timestamp" in weather_fc.columns:
        # Nearest weather hour to origin for diagnostics.
        try:
            origin_ts = pd.Timestamp(diagnostics["model_origin_timestamp"])
            diffs = (pd.to_datetime(weather_fc["timestamp"]) - origin_ts).abs()
            diagnostics["weather_timestamp"] = str(weather_fc.loc[diffs.idxmin(), "timestamp"])
        except Exception:  # noqa: BLE001
            pass
    diagnostics["tip_source"] = tip_source
    diagnostics["model_name"] = _production_family(_registry())

    origin_ts = diagnostics["model_origin_timestamp"]
    cached = get_cached_forecast(station_id, origin_ts)
    if cached is not None:
        diagnostics["cache_hit"] = True
        diagnostics["forecast_generation_timestamp"] = now_ist().isoformat()
        return cached, diagnostics

    # Serialize inference to avoid concurrent LightGBM/model_table memory spikes.
    with _INFER_LOCK:
        cached = get_cached_forecast(station_id, origin_ts)
        if cached is not None:
            diagnostics["cache_hit"] = True
            diagnostics["forecast_generation_timestamp"] = now_ist().isoformat()
            return cached, diagnostics
        frame = forecast_station_from_origin(origin, station_id, weather_fc=weather_fc)
        put_cached_forecast(station_id, origin_ts, frame)
    diagnostics["cache_hit"] = False
    diagnostics["forecast_generation_timestamp"] = now_ist().isoformat()
    diagnostics["forecast_rows"] = int(len(frame))
    diagnostics["production_model"] = _production_family(_registry())
    return frame, diagnostics


def ingest_fresh_current_items(items: list[Any]) -> int:
    records = current_items_to_live_records(items)
    if not records:
        return 0
    return append_live_observations(records)

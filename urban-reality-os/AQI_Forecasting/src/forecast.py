"""72-hour forecast generation with conformal prediction intervals."""

from __future__ import annotations

from datetime import timedelta
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.base import clone

from src.aqi_calculator import category_from_aqi
from src.config import load_config, location_for_station, resolve_path, station_index
from src.data_collection import fetch_open_meteo_forecast
from src.recursive_features import (
    append_aqi_prediction,
    apply_aqi_history_to_features,
    build_aqi_history_from_row,
)
from src.splits import chronological_split
from src.train import _xy, feature_columns, load_feature_table
from src.utils import load_json, now_ist, save_json, setup_logging
from src.weather_modes import (
    WEATHER_MODE_UNAVAILABLE,
    apply_forecast_weather_to_features,
)

LOGGER = setup_logging("forecast")


def _production_family(registry: dict[str, Any]) -> str:
    name = registry.get("production_model")
    if name:
        return str(name)
    return "lightgbm"


def _load_model(family: str, horizon: int):
    """Load a horizon bundle.

    Supports flat production paths (``lightgbm_h{h}.joblib``) and versioned
    candidate directories (``trained/{family}/{family}_h{h}.joblib``) without
    changing the default production family.
    """
    cfg = load_config()
    trained = resolve_path(cfg["paths"]["models_dir"]) / "trained"
    candidates = [
        trained / family / f"{family}_h{horizon}.joblib",
        trained / f"{family}_h{horizon}.joblib",
        trained / family / f"{family}_h1.joblib",
        trained / f"{family}_h1.joblib",
    ]
    path = next((p for p in candidates if p.exists()), None)
    if path is None:
        raise FileNotFoundError(f"No trained model for {family} under {trained}")
    return joblib.load(path)


def _predict_frame(bundle: dict[str, Any], frame: pd.DataFrame) -> np.ndarray:
    from src.era5.join import assert_era5_compatible
    from src.era5.modes import assert_era5_origin_ready_for_inference

    feats = list(bundle.get("features") or [])
    assert_era5_compatible(feats, frame)
    # If the model was trained with era5_* features, origin must have real reanalysis —
    # never silently zero/mean/ffill missing ERA5 for operational forecasts.
    assert_era5_origin_ready_for_inference(frame, feats)
    feat = [c for c in bundle["features"] if c in frame.columns]
    X = frame[feat]
    if bundle.get("fillna"):
        # Median fill applies only to non-ERA5 columns when ERA5 is required.
        med = dict(bundle.get("medians", {}) or {})
        for k in list(med.keys()):
            if str(k).startswith("era5_"):
                med.pop(k, None)
        X = X.fillna(pd.Series(med))
    return np.asarray(bundle["model"].predict(X), dtype=float)


def conformal_width(df: pd.DataFrame, family: str, horizon: int, coverage: float) -> float:
    """Absolute residual quantile on held-out validation from a train-only refit.

    Always refits a clone on ``split.train`` and scores ``split.valid``. This avoids
    understating interval width when disk artifacts were (historically) fit on
    train+valid, and stays correct for train-only production bundles.
    """
    cfg = load_config()
    work = df
    max_rows = int(cfg["models"].get("max_train_rows", 450_000)) + int(
        cfg["models"].get("max_valid_rows", 120_000)
    )
    # Use pre-test chronological rows only, then tail-subsample for RAM/speed.
    split_full = chronological_split(work)
    calib = pd.concat([split_full.train, split_full.valid], ignore_index=True)
    if len(calib) > max_rows:
        calib = calib.sort_values("timestamp").iloc[-max_rows:].copy()
    split = chronological_split(calib)
    bundle = _load_model(family, horizon)
    feat = [c for c in bundle.get("features", feature_columns(df)) if c in calib.columns]
    tr, X_tr, y_tr = _xy(split.train, feat, horizon)
    va, X_va, y_va = _xy(split.valid, feat, horizon)
    if len(tr) == 0 or len(va) == 0:
        return 50.0

    model = clone(bundle["model"])
    fillna = bool(bundle.get("fillna"))
    medians = X_tr.median(numeric_only=True)
    X_fit = X_tr.fillna(medians) if fillna else X_tr
    X_score = X_va.fillna(medians) if fillna else X_va
    model.fit(X_fit, y_tr)
    pred = np.asarray(model.predict(X_score), dtype=float)
    resid = np.abs(y_va - pred)
    resid = resid[np.isfinite(resid)]
    if len(resid) == 0:
        return 50.0
    q = np.quantile(resid, coverage)
    return float(q)


def _origin_rows(df: pd.DataFrame, station_id: str | None) -> pd.DataFrame:
    work = df
    if station_id:
        work = work[work["station_id"] == station_id]
    latest = work.groupby("station_id")["timestamp"].transform("max")
    return work[work["timestamp"] == latest].copy()


def forecast_station(
    df: pd.DataFrame,
    station_id: str,
    family: str,
    widths: dict[int, float],
    weather_fc: pd.DataFrame | None = None,
) -> pd.DataFrame:
    cfg = load_config()
    horizon_max = int(cfg["project"]["forecast_horizon_hours"])
    direct = set(cfg["models"]["direct_horizons"])
    origin = df[df["station_id"] == station_id].sort_values("timestamp").tail(1)
    if origin.empty:
        raise KeyError(f"No rows for station {station_id}")
    origin_ts = origin["timestamp"].iloc[0]
    generated = now_ist()
    meta = station_index().get(station_id, {})
    location_id = meta.get("location_id") or location_for_station(station_id)

    weather_fc = pd.DataFrame() if weather_fc is None else weather_fc
    if weather_fc.empty:
        try:
            if location_id:
                weather_fc = fetch_open_meteo_forecast(str(location_id), forecast_days=4)
        except Exception as exc:  # noqa: BLE001
            LOGGER.warning("Weather forecast unavailable for %s: %s", location_id, exc)

    rows = []
    aqi_history = build_aqi_history_from_row(origin)
    h1_bundle = _load_model(family, 1)

    for h in range(1, horizon_max + 1):
        target_ts = origin_ts + timedelta(hours=h)
        method = "direct" if h in direct else "recursive"
        pred = None

        # Origin schema + forecast weather + calendar at target hour.
        # Primary meteorology at t+h: Open-Meteo current_forecast (NOT ERA5).
        # era5_* columns stay as origin-time historical reanalysis (if present).
        X = origin.copy()
        X, wx_meta = apply_forecast_weather_to_features(X, weather_fc, target_ts)
        wx_meta["era5_role"] = "origin_as_of_t_historical_reanalysis_only"
        wx_meta["future_met_mode"] = wx_meta.get("weather_input_mode")
        wx_meta["future_met_integration_point"] = (
            "src.weather_modes.apply_forecast_weather_to_features"
        )

        if h in direct:
            try:
                bundle = _load_model(family, h)
                # Direct models expect origin-time lag/roll features (as in training).
                pred = float(_predict_frame(bundle, X)[0])
            except Exception as exc:  # noqa: BLE001
                LOGGER.warning("Direct model h=%s failed (%s); using recursive.", h, exc)
                method = "recursive"
        if pred is None:
            # Recursive h=1 path: advance aqi + lag/roll from the growing prediction history.
            X = apply_aqi_history_to_features(X, aqi_history)
            pred = float(_predict_frame(h1_bundle, X)[0])

        aqi_history = append_aqi_prediction(aqi_history, pred)

        width = widths.get(h) or widths.get(min(direct, key=lambda x: abs(x - h)), 40.0)
        lo = max(0.0, pred - width)
        hi = min(500.0, pred + width)
        pred_c = float(np.clip(pred, 0, 500))
        cat, _color = category_from_aqi(pred_c)
        rows.append(
            {
                "timestamp": target_ts.isoformat(),
                "forecast_hour": h,
                "location": location_id,
                "station": station_id,
                "station_name": meta.get("station_name"),
                "forecast_generated_at": generated.isoformat(),
                "forecast_horizon_hours": h,
                "predicted_aqi": round(pred_c, 2),
                "lower_bound": round(lo, 2),
                "upper_bound": round(hi, 2),
                "aqi_category": cat,
                "dominant_pollutant": origin["dominant_pollutant"].iloc[0]
                if "dominant_pollutant" in origin.columns
                else None,
                "method": method,
                "weather_input_mode": wx_meta.get("weather_input_mode", WEATHER_MODE_UNAVAILABLE),
                "weather_forecast_applied": bool(wx_meta.get("weather_forecast_applied")),
                "weather_forecast_timestamp": wx_meta.get("weather_forecast_timestamp"),
                "era5_role": wx_meta.get("era5_role"),
                "future_met_integration_point": wx_meta.get("future_met_integration_point"),
            }
        )
    return pd.DataFrame(rows)


def generate_forecasts(station_id: str | None = None) -> pd.DataFrame:
    cfg = load_config()
    df = load_feature_table()
    registry_path = resolve_path(cfg["paths"]["models_dir"]) / "registry" / "registry.json"
    registry = load_json(registry_path) if registry_path.exists() else {"production_model": "lightgbm"}
    family = _production_family(registry)
    coverage = float(cfg["uncertainty"]["conformal_coverage"])
    widths = {}
    for h in cfg["models"]["direct_horizons"]:
        try:
            widths[int(h)] = conformal_width(df, family, int(h), coverage)
        except FileNotFoundError:
            continue
    # Interpolate missing horizon widths.
    known = sorted(widths)
    for h in range(1, int(cfg["project"]["forecast_horizon_hours"]) + 1):
        if h in widths or not known:
            continue
        nearest = min(known, key=lambda x: abs(x - h))
        widths[h] = widths[nearest] * (1.0 + 0.02 * abs(h - nearest))

    stations = [station_id] if station_id else sorted(df["station_id"].dropna().unique())
    weather_cache: dict[str, pd.DataFrame] = {}
    frames = []
    for sid in stations:
        try:
            loc = location_for_station(sid)
            if loc and loc not in weather_cache:
                try:
                    weather_cache[loc] = fetch_open_meteo_forecast(loc, forecast_days=4)
                except Exception as exc:  # noqa: BLE001
                    LOGGER.warning("Weather forecast cache miss for %s: %s", loc, exc)
                    weather_cache[loc] = pd.DataFrame()
            frames.append(
                forecast_station(
                    df,
                    sid,
                    family,
                    widths,
                    weather_fc=weather_cache.get(loc or "", pd.DataFrame()),
                )
            )
        except Exception as exc:  # noqa: BLE001
            LOGGER.error("Forecast failed for %s: %s", sid, exc)
    if not frames:
        raise RuntimeError("No forecasts were produced.")
    out = pd.concat(frames, ignore_index=True)
    processed = resolve_path(cfg["paths"]["processed_dir"])
    out.to_csv(processed / "forecasts.csv", index=False)
    save_json(out.to_dict(orient="records"), processed / "forecasts.json")
    LOGGER.info("Wrote %s forecast rows", len(out))
    return out


if __name__ == "__main__":
    generate_forecasts()

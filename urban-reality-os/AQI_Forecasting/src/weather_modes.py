"""Weather observation vs forecast modes for training and inference.

Modes (explicit labels — do not conflate):

- historical_observation: archive/reanalysis weather at time t (yearly Open-Meteo interim; primary schema)
- historical_forecast: as-of weather forecasts available at t (future upgrade path)
- current_forecast: live Open-Meteo forecast used at inference for target hour t+h
- era5_historical_reanalysis: multi-year ERA5 NetCDF joined as ``era5_*`` **as-of origin t only**
  (see ``src.era5.modes``). Never use ERA5 to invent future hours.

INTERIM note: production models may still have been trained on historical_observation
weather. Inference still injects current_forecast into the same contemporaneous
weather column names so the serving path is forecast-aware; full forecast-aware
retraining is deferred until a longer validated pollution archive is available.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from src.utils import season_from_month, setup_logging

LOGGER = setup_logging("weather_modes")

# Contemporaneous weather columns shared by Open-Meteo archive/forecast frames and the
# training feature schema (see preprocessing / feature_engineering).
WEATHER_SCHEMA_COLUMNS: tuple[str, ...] = (
    "temperature",
    "humidity",
    "dew_point",
    "precipitation",
    "rain",
    "pressure",
    "surface_pressure",
    "cloud_cover",
    "visibility",
    "wind_speed",
    "wind_direction",
    "wind_gusts",
    "shortwave_radiation",
)

WEATHER_MODE_HISTORICAL_OBSERVATION = "historical_observation"
WEATHER_MODE_HISTORICAL_FORECAST = "historical_forecast"
WEATHER_MODE_CURRENT_FORECAST = "current_forecast"
WEATHER_MODE_UNAVAILABLE = "unavailable"


def match_forecast_row(weather_fc: pd.DataFrame, target_ts: pd.Timestamp) -> pd.Series | None:
    """Return the forecast hour matching ``target_ts`` (exact, else nearest within 90 minutes)."""
    if weather_fc is None or weather_fc.empty or "timestamp" not in weather_fc.columns:
        return None
    fc = weather_fc.copy()
    fc["timestamp"] = pd.to_datetime(fc["timestamp"])
    target = pd.Timestamp(target_ts)
    if target.tzinfo is None and fc["timestamp"].dt.tz is not None:
        target = target.tz_localize(fc["timestamp"].dt.tz)
    elif target.tzinfo is not None and fc["timestamp"].dt.tz is None:
        target = target.tz_localize(None)
    elif target.tzinfo is not None and fc["timestamp"].dt.tz is not None:
        target = target.tz_convert(fc["timestamp"].dt.tz)

    exact = fc[fc["timestamp"] == target]
    if not exact.empty:
        return exact.iloc[0]
    deltas = (fc["timestamp"] - target).abs()
    i = int(deltas.to_numpy().argmin())
    if deltas.iloc[i] <= pd.Timedelta(minutes=90):
        return fc.iloc[i]
    return None


def _update_calendar_from_timestamp(frame: pd.DataFrame, ts: pd.Timestamp) -> None:
    """Update deterministic calendar columns to the forecast target hour when present."""
    if "hour" in frame.columns:
        _set_numeric_col(frame, "hour", int(ts.hour))
    if "dayofweek" in frame.columns:
        _set_numeric_col(frame, "dayofweek", int(ts.dayofweek))
    if "month" in frame.columns:
        _set_numeric_col(frame, "month", int(ts.month))
    if "dayofyear" in frame.columns:
        _set_numeric_col(frame, "dayofyear", int(ts.dayofyear))
    if "is_weekend" in frame.columns:
        _set_numeric_col(frame, "is_weekend", int(ts.dayofweek >= 5))
    if "hour_sin" in frame.columns:
        _set_numeric_col(frame, "hour_sin", np.sin(2 * np.pi * ts.hour / 24.0))
    if "hour_cos" in frame.columns:
        _set_numeric_col(frame, "hour_cos", np.cos(2 * np.pi * ts.hour / 24.0))
    if "doy_sin" in frame.columns:
        _set_numeric_col(frame, "doy_sin", np.sin(2 * np.pi * ts.dayofyear / 365.25))
    if "doy_cos" in frame.columns:
        _set_numeric_col(frame, "doy_cos", np.cos(2 * np.pi * ts.dayofyear / 365.25))
    if "month_sin" in frame.columns:
        _set_numeric_col(frame, "month_sin", np.sin(2 * np.pi * ts.month / 12.0))
    if "month_cos" in frame.columns:
        _set_numeric_col(frame, "month_cos", np.cos(2 * np.pi * ts.month / 12.0))
    if "season" in frame.columns:
        frame.loc[:, "season"] = season_from_month(int(ts.month))
    if "is_winter" in frame.columns:
        _set_numeric_col(frame, "is_winter", int(ts.month in (12, 1, 2)))
    if "is_summer" in frame.columns:
        _set_numeric_col(frame, "is_summer", int(ts.month in (4, 5, 6)))
    if "is_monsoon" in frame.columns:
        _set_numeric_col(frame, "is_monsoon", int(ts.month in (6, 7, 8, 9)))
    if "is_post_monsoon" in frame.columns:
        _set_numeric_col(frame, "is_post_monsoon", int(ts.month in (10, 11)))
    if "is_stubble_season" in frame.columns:
        _set_numeric_col(frame, "is_stubble_season", int(ts.month in (10, 11)))
    if "stubble_season_proxy" in frame.columns:
        _set_numeric_col(frame, "stubble_season_proxy", int(ts.month in (10, 11)))


def _set_numeric_col(frame: pd.DataFrame, col: str, values) -> None:
    """Assign numeric values respecting existing float32/float64 dtypes (pandas 2.x)."""
    if col not in frame.columns:
        return
    arr = np.asarray(values, dtype=float)
    if arr.ndim == 0:
        arr = np.full(len(frame), float(arr), dtype=float)
    dtype = frame[col].dtype
    if pd.api.types.is_float_dtype(dtype):
        arr = arr.astype(dtype, copy=False)
    elif pd.api.types.is_integer_dtype(dtype):
        # Keep ints as float-compatible when column was stored float32 from FE
        pass
    frame[col] = arr


def _recompute_weather_dependent(frame: pd.DataFrame) -> None:
    """Refresh interactions that depend only on columns present in the feature row."""
    if "wind_direction" in frame.columns:
        rad = np.deg2rad(pd.to_numeric(frame["wind_direction"], errors="coerce").astype(float))
        if "wind_sin" in frame.columns:
            _set_numeric_col(frame, "wind_sin", np.sin(rad))
        if "wind_cos" in frame.columns:
            _set_numeric_col(frame, "wind_cos", np.cos(rad))
    if "pm25" in frame.columns and "humidity" in frame.columns and "pm25_x_humidity" in frame.columns:
        _set_numeric_col(frame, "pm25_x_humidity", frame["pm25"] * (frame["humidity"] / 100.0))
    if "pm25" in frame.columns and "wind_speed" in frame.columns and "pm25_x_wind_speed" in frame.columns:
        _set_numeric_col(
            frame, "pm25_x_wind_speed", frame["pm25"] / (1.0 + frame["wind_speed"].clip(lower=0))
        )
    if (
        "fire_influence_index" in frame.columns
        and "wind_speed" in frame.columns
        and "fire_x_wind_speed" in frame.columns
    ):
        _set_numeric_col(
            frame,
            "fire_x_wind_speed",
            frame["fire_influence_index"] * frame["wind_speed"].clip(lower=0),
        )
    if (
        "traffic_intensity_proxy" in frame.columns
        and "wind_speed" in frame.columns
        and "traffic_intensity_x_wind" in frame.columns
    ):
        _set_numeric_col(
            frame,
            "traffic_intensity_x_wind",
            frame["traffic_intensity_proxy"] / (1.0 + frame["wind_speed"].clip(lower=0) / 3.0),
        )
    if "upwind_aqi" in frame.columns and "wind_speed" in frame.columns and "regional_x_wind" in frame.columns:
        _set_numeric_col(
            frame, "regional_x_wind", frame["upwind_aqi"] * frame["wind_speed"].clip(lower=0) / 3.0
        )
    if (
        "construction_density_proxy" in frame.columns
        and "wind_speed" in frame.columns
        and "construction_x_wind" in frame.columns
    ):
        _set_numeric_col(
            frame,
            "construction_x_wind",
            frame["construction_density_proxy"] * frame["wind_speed"].clip(lower=0),
        )
    if "dust_risk_proxy" in frame.columns and "precipitation" in frame.columns and "rainfall_x_dust" in frame.columns:
        _set_numeric_col(
            frame,
            "rainfall_x_dust",
            frame["dust_risk_proxy"] * (1.0 / (1.0 + frame["precipitation"].fillna(0))),
        )


def apply_forecast_weather_to_features(
    feature_row: pd.DataFrame,
    weather_fc: pd.DataFrame | None,
    target_ts: pd.Timestamp,
    *,
    update_calendar: bool = True,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Populate training-schema weather columns from a forecast row at ``target_ts``.

    Returns the updated single-row frame and metadata describing what was applied.
    Lag/rolling weather features are left unchanged (they encode history at origin).
    """
    out = feature_row.copy()
    meta: dict[str, Any] = {
        "weather_input_mode": WEATHER_MODE_UNAVAILABLE,
        "weather_forecast_applied": False,
        "weather_forecast_timestamp": None,
        "weather_columns_updated": [],
        "calendar_updated": False,
    }
    # Calendar is a deterministic function of the target hour — always refresh it,
    # even when Open-Meteo has no matching forecast row.
    if update_calendar:
        _update_calendar_from_timestamp(out, pd.Timestamp(target_ts))
        meta["calendar_updated"] = True

    match = match_forecast_row(weather_fc if weather_fc is not None else pd.DataFrame(), target_ts)
    if match is None:
        LOGGER.debug("No forecast weather match for %s; keeping origin weather features.", target_ts)
        return out, meta

    updated: list[str] = []
    for col in WEATHER_SCHEMA_COLUMNS:
        if col not in out.columns or col not in match.index:
            continue
        val = match[col]
        if pd.isna(val):
            continue
        out.loc[:, col] = val
        updated.append(col)

    if not updated:
        return out, meta

    _recompute_weather_dependent(out)

    meta["weather_input_mode"] = WEATHER_MODE_CURRENT_FORECAST
    meta["weather_forecast_applied"] = True
    meta["weather_forecast_timestamp"] = str(match["timestamp"]) if "timestamp" in match.index else str(target_ts)
    meta["weather_columns_updated"] = updated
    return out, meta

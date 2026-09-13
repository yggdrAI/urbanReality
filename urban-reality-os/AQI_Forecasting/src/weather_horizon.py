"""Horizon-aligned weather for training (match serving target-hour injection).

Serving injects forecast weather at ``t+h`` into contemporaneous weather columns.
Training with weather only at origin ``t`` creates a train/serve mismatch.

``training_alignment: target_horizon`` shifts archive/reanalysis weather from ``t+h``
onto the origin row (within each station) as a **forecast proxy**, updates calendar
fields to ``t+h``, and refreshes weather-dependent interactions.

This is still ``historical_observation`` at ``t+h``, not a true as-of
``historical_forecast``. Do not claim operational 72h skill until models are
retrained under this alignment (and ideally with real historical forecasts when
they overlap the pollution archive).
"""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from src.config import load_config
from src.utils import setup_logging
from src.weather_modes import (
    WEATHER_MODE_HISTORICAL_OBSERVATION,
    WEATHER_SCHEMA_COLUMNS,
    _recompute_weather_dependent,
)

LOGGER = setup_logging("weather_horizon")

# Contemporaneous weather columns shifted to the forecast target hour.
# NOTE: Never include era5_* here. ERA5 is historical reanalysis as-of origin t only.
# Future meteorology at t+h comes from Open-Meteo (see weather_modes / era5.modes).
HORIZON_WEATHER_COLUMNS: tuple[str, ...] = tuple(
    dict.fromkeys(
        list(WEATHER_SCHEMA_COLUMNS)
        + [
            "pbl_height",
            "surface_pressure",
            "is_day",
            "sunshine_duration",
            "wind_speed_925hPa",
            "wind_direction_925hPa",
            "wind_speed_850hPa",
            "wind_direction_850hPa",
        ]
    )
)

ALIGNMENT_ORIGIN = "origin"
ALIGNMENT_TARGET_HORIZON = "target_horizon"


def training_weather_alignment(cfg: dict[str, Any] | None = None) -> str:
    cfg = cfg or load_config()
    mode = str((cfg.get("weather") or {}).get("training_alignment", ALIGNMENT_ORIGIN)).strip().lower()
    if mode not in {ALIGNMENT_ORIGIN, ALIGNMENT_TARGET_HORIZON}:
        LOGGER.warning("Unknown weather.training_alignment=%s; using origin", mode)
        return ALIGNMENT_ORIGIN
    return mode


def align_frame_weather_to_horizon(
    df: pd.DataFrame,
    horizon: int,
    *,
    group_col: str = "station_id",
) -> pd.DataFrame:
    """Replace contemporaneous weather/calendar with values at ``t+horizon``.

    Pollution lags/rolls and fire history remain as-of origin ``t``.
    """
    if horizon <= 0 or df.empty:
        return df.copy()

    out = df.copy()
    # Hard guard: never shift ERA5 reanalysis into the future (would leak t+h observations).
    weather_cols = [
        c
        for c in HORIZON_WEATHER_COLUMNS
        if c in out.columns and not str(c).startswith("era5_")
    ]
    leaked = [c for c in out.columns if str(c).startswith("era5_") and c in HORIZON_WEATHER_COLUMNS]
    if leaked:
        raise RuntimeError(
            f"Refusing to horizon-align ERA5 columns {leaked}: "
            "era5_* is historical reanalysis as-of origin only."
        )
    if not weather_cols:
        LOGGER.warning("No weather columns to align for horizon=%s", horizon)
        return out

    # Bring weather from t+h onto row t (negative shift).
    grouped = out.groupby(group_col, sort=False)
    for col in weather_cols:
        out[col] = grouped[col].shift(-int(horizon))

    # Calendar / seasonality as at the target hour (matches serving).
    if "timestamp" in out.columns:
        target_ts = pd.to_datetime(out["timestamp"]) + pd.to_timedelta(int(horizon), unit="h")
        # Vectorized calendar updates for common columns
        if "hour" in out.columns:
            out["hour"] = target_ts.dt.hour.astype(float)
        if "dayofweek" in out.columns:
            out["dayofweek"] = target_ts.dt.dayofweek.astype(float)
        if "month" in out.columns:
            out["month"] = target_ts.dt.month.astype(float)
        if "dayofyear" in out.columns:
            out["dayofyear"] = target_ts.dt.dayofyear.astype(float)
        if "is_weekend" in out.columns:
            out["is_weekend"] = (target_ts.dt.dayofweek >= 5).astype(float)
        if "hour_sin" in out.columns:
            out["hour_sin"] = np.sin(2 * np.pi * target_ts.dt.hour / 24.0)
        if "hour_cos" in out.columns:
            out["hour_cos"] = np.cos(2 * np.pi * target_ts.dt.hour / 24.0)
        if "month_sin" in out.columns:
            out["month_sin"] = np.sin(2 * np.pi * target_ts.dt.month / 12.0)
        if "month_cos" in out.columns:
            out["month_cos"] = np.cos(2 * np.pi * target_ts.dt.month / 12.0)
        if "doy_sin" in out.columns:
            out["doy_sin"] = np.sin(2 * np.pi * target_ts.dt.dayofyear / 366.0)
        if "doy_cos" in out.columns:
            out["doy_cos"] = np.cos(2 * np.pi * target_ts.dt.dayofyear / 366.0)
        if "is_stubble_season" in out.columns:
            out["is_stubble_season"] = target_ts.dt.month.isin([10, 11]).astype(float)
        if "stubble_season_proxy" in out.columns:
            out["stubble_season_proxy"] = target_ts.dt.month.isin([10, 11]).astype(float)
        if "is_winter" in out.columns:
            out["is_winter"] = target_ts.dt.month.isin([12, 1, 2]).astype(float)
        if "is_summer" in out.columns:
            out["is_summer"] = target_ts.dt.month.isin([4, 5, 6]).astype(float)
        if "is_monsoon" in out.columns:
            out["is_monsoon"] = target_ts.dt.month.isin([6, 7, 8, 9]).astype(float)
        if "is_post_monsoon" in out.columns:
            out["is_post_monsoon"] = target_ts.dt.month.isin([10, 11]).astype(float)

    _recompute_weather_dependent(out)

    if "weather_input_mode" in out.columns:
        out["weather_input_mode"] = WEATHER_MODE_HISTORICAL_OBSERVATION
    if "weather_training_alignment" not in out.columns:
        out["weather_training_alignment"] = ALIGNMENT_TARGET_HORIZON
    else:
        out["weather_training_alignment"] = ALIGNMENT_TARGET_HORIZON
    out["weather_horizon_hours"] = int(horizon)
    return out

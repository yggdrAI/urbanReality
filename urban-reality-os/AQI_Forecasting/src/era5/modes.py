"""Meteorological input modes: ERA5 reanalysis vs operational forecasts.

Do not conflate these. ERA5 NetCDF under ``data/raw/era5_Data`` is
**historical reanalysis** (past weather). It cannot supply true future hours.

Operational 1–72h AQI forecasting injects **current weather forecasts**
(Open-Meteo) into the primary schema columns (``temperature``, ``wind_speed``, …)
via ``src.weather_modes.apply_forecast_weather_to_features``.

``era5_*`` features are origin-time (as-of ``t``) context only. They must never
be silently filled with zeros, train means, or forward-filled into the future.
"""

from __future__ import annotations

from typing import Any

import pandas as pd

# Explicit mode labels (persist in reports / forecast metadata).
ERA5_MODE_HISTORICAL_REANALYSIS = "era5_historical_reanalysis"
ERA5_MODE_UNAVAILABLE = "era5_unavailable"
FUTURE_MET_FORECAST_MODE = "future_meteorological_forecast"  # Open-Meteo / similar
FUTURE_MET_FORECAST_PROVIDER = "open_meteo_current_forecast"
FUTURE_MET_INTEGRATION_POINT = (
    "src.weather_modes.apply_forecast_weather_to_features "
    "(primary WEATHER_SCHEMA_COLUMNS at target hour t+h). "
    "ERA5 archive features (era5_*) are NOT updated for future hours. "
    "If a model requires contemporaneous meteorology at t+h under era5_* names, "
    "add an explicit forecast→era5_* mapper here — do not invent reanalysis."
)

# Columns that are historical reanalysis (never horizon-shifted to t+h for training).
ERA5_FEATURE_PREFIX = "era5_"


def is_era5_feature(name: str) -> bool:
    return str(name).startswith(ERA5_FEATURE_PREFIX)


def era5_features_in(columns: list[str] | tuple[str, ...]) -> list[str]:
    return [c for c in columns if is_era5_feature(c)]


def origin_era5_coverage(frame: pd.DataFrame, required: list[str] | None = None) -> dict[str, Any]:
    """Inspect whether origin row(s) have usable historical ERA5 values."""
    req = required or [
        c
        for c in frame.columns
        if is_era5_feature(c)
        and c
        not in {
            "era5_lat",
            "era5_lon",
            "era5_archive_status",
            "era5_archive_coverage_flag",
            "era5_data_status",
            "era5_coverage_flag",
        }
        and not str(c).endswith("_note")
    ]
    req = [c for c in req if c in frame.columns]
    if not req:
        return {
            "mode": ERA5_MODE_UNAVAILABLE,
            "n_required": 0,
            "n_present_non_null": 0,
            "covered": False,
            "reason": "no_era5_feature_columns_on_frame",
        }
    non_null = int(frame[req].notna().any(axis=1).sum()) if len(frame) else 0
    # Row covered if at least one core physical field is present
    core = [
        c
        for c in (
            "era5_temperature",
            "era5_temperature_c",
            "era5_wind_speed",
            "era5_boundary_layer_height",
        )
        if c in req
    ]
    check = core or req[:3]
    covered = bool(frame[check].notna().any(axis=None)) if check else False
    flag = None
    if "era5_archive_coverage_flag" in frame.columns:
        flag = float(frame["era5_archive_coverage_flag"].fillna(0).max())
        covered = covered or flag > 0.5
    return {
        "mode": ERA5_MODE_HISTORICAL_REANALYSIS if covered else ERA5_MODE_UNAVAILABLE,
        "n_required": len(req),
        "n_present_non_null_rows": non_null,
        "covered": covered,
        "coverage_flag_max": flag,
        "checked_columns": check,
    }


class Era5OperationalUnavailable(RuntimeError):
    """Raised when a model expects ERA5 origin features that are missing — no silent fill."""


def assert_era5_origin_ready_for_inference(
    frame: pd.DataFrame,
    model_features: list[str],
    *,
    allow_missing: bool = False,
) -> dict[str, Any]:
    """Fail explicitly if the model lists era5_* features but origin has no reanalysis.

    Does **not** fabricate values. Future hours must use ``FUTURE_MET_FORECAST_MODE``
    via the Open-Meteo integration point, not ERA5.
    """
    needed = era5_features_in(model_features)
    if not needed:
        return {
            "era5_required": False,
            "mode": ERA5_MODE_UNAVAILABLE,
            "ok": True,
            "note": "model_does_not_list_era5_features",
        }
    cov = origin_era5_coverage(frame, needed)
    if cov["covered"] or allow_missing:
        return {
            "era5_required": True,
            "mode": cov["mode"],
            "ok": bool(cov["covered"]),
            "coverage": cov,
            "future_met_policy": {
                "target_hour_meteorology": FUTURE_MET_FORECAST_MODE,
                "provider": FUTURE_MET_FORECAST_PROVIDER,
                "integration_point": FUTURE_MET_INTEGRATION_POINT,
                "era5_role": "origin_as_of_t_reanalysis_only",
            },
        }
    raise Era5OperationalUnavailable(
        "Model expects ERA5 historical-reanalysis features (era5_*), but the forecast "
        "origin row has no usable ERA5 coverage. Refusing to invent reanalysis or "
        "forward-fill past the archive. "
        f"Coverage={cov}. "
        f"For target-hour (t+h) meteorology use {FUTURE_MET_FORECAST_MODE} at "
        f"{FUTURE_MET_INTEGRATION_POINT}. "
        "Either restrict training/serving to ERA5-covered origins, supply missing "
        "monthly NetCDFs under data/raw/era5_Data, or train without required era5_* features."
    )

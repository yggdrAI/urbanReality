"""Causal ERA5 derived / lag / rolling features (no future leakage)."""

from __future__ import annotations

import numpy as np
import pandas as pd

from src.era5 import CAUSAL_LAG_SPEC, CAUSAL_ROLL_SPEC
from src.utils import setup_logging

LOGGER = setup_logging("era5.features")


def _lag_column_name(base: str, h: int) -> str:
    """Canonical lag name: wind_speed_lag_1h; BLH short alias blh_lag_1h."""
    if base == "boundary_layer_height":
        return f"blh_lag_{h}h"
    return f"{base}_lag_{h}h"


def _roll_column_name(base: str, h: int) -> str:
    if base == "boundary_layer_height":
        return f"blh_roll_{h}h"
    return f"{base}_roll_{h}h"


def add_causal_era5_features(df: pd.DataFrame) -> pd.DataFrame:
    """Add lag / rolling features using only past-or-present observations.

    - ``*_lag_Xh`` → ``groupby.shift(X)`` (value at t−X)
    - ``*_roll_Xh`` → causal rolling mean (wind/BLH) or sum (precip) over last X hours
      (includes t; no future)

    ``stagnation_proxy`` is project-derived from wind + BLH — **not** an official
    ERA5/Copernicus index.
    """
    out = df.sort_values(["station_id", "timestamp"]).copy()

    # Compat: accept legacy internal names if a prior extract is passed in
    rename_legacy = {}
    if "temperature_c" in out.columns and "temperature" not in out.columns:
        rename_legacy["temperature_c"] = "temperature"
    if "u10" in out.columns and "wind_u" not in out.columns:
        rename_legacy["u10"] = "wind_u"
    if "v10" in out.columns and "wind_v" not in out.columns:
        rename_legacy["v10"] = "wind_v"
    if "precipitation_mm" in out.columns and "precipitation" not in out.columns:
        rename_legacy["precipitation_mm"] = "precipitation"
    if rename_legacy:
        out = out.rename(columns=rename_legacy)

    g = out.groupby("station_id", sort=False)

    for base, lags in CAUSAL_LAG_SPEC.items():
        if base not in out.columns:
            LOGGER.warning("Skipping causal lags for missing base column %s", base)
            continue
        for h in lags:
            out[_lag_column_name(base, h)] = g[base].shift(h)

    for base, windows in CAUSAL_ROLL_SPEC.items():
        if base not in out.columns:
            LOGGER.warning("Skipping causal rolls for missing base column %s", base)
            continue
        for h in windows:
            col = _roll_column_name(base, h)
            roller = g[base].rolling(window=h, min_periods=max(1, h // 2))
            if base == "precipitation":
                out[col] = roller.sum().reset_index(level=0, drop=True)
            else:
                out[col] = roller.mean().reset_index(level=0, drop=True)

    if "wind_speed" in out.columns and "boundary_layer_height" in out.columns:
        wind = out["wind_speed"]
        blh = out["boundary_layer_height"]
        low_wind = (wind.fillna(2.0) < 2.0).astype(float)
        shallow = (blh < 300).astype(float)
        out["stagnation_proxy"] = 0.6 * low_wind + 0.4 * shallow.where(blh.notna(), low_wind)
        out["stagnation_proxy_note"] = (
            "Derived from ERA5 wind_speed + boundary_layer_height; "
            "not an official ERA5/Copernicus index"
        )
    else:
        out["stagnation_proxy"] = np.nan

    LOGGER.info("Added causal ERA5 lag/rolling features")
    return out


def prefix_era5_columns(df: pd.DataFrame, exclude: set[str] | None = None) -> pd.DataFrame:
    """Prefix meteorological columns with ``era5_`` for safe ML merge."""
    exclude = exclude or {
        "station_id",
        "timestamp",
        "era5_lat",
        "era5_lon",
        "_source_file",
        "_source_member",
        "stagnation_proxy_note",
    }
    rename = {
        c: f"era5_{c}"
        for c in df.columns
        if c not in exclude and not str(c).startswith("era5_")
    }
    return df.rename(columns=rename)

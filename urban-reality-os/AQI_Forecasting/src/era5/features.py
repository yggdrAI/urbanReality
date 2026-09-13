"""Causal ERA5 derived / lag / rolling features (no future leakage)."""

from __future__ import annotations

import numpy as np
import pandas as pd

from src.era5 import CAUSAL_LAG_SPEC
from src.utils import setup_logging

LOGGER = setup_logging("era5.features")


def _lag_column_name(base: str, h: int) -> str:
    if base == "temperature_c":
        return f"temperature_{h}h"
    if base == "boundary_layer_height":
        return f"boundary_layer_height_{h}h"
    if base == "wind_speed":
        return f"wind_speed_{h}h"
    if base == "precipitation_mm":
        return f"precipitation_{h}h"
    return f"{base}_{h}h"


def add_causal_era5_features(df: pd.DataFrame) -> pd.DataFrame:
    """Add lag / rolling features using only past-or-present observations.

    - wind / temperature / BLH ``*_Xh`` → ``groupby.shift(X)`` (value at t−X)
    - precipitation ``*_Xh`` → causal rolling **sum** over the last X hours (includes t)

    ``stagnation_proxy`` is project-derived from wind + BLH — **not** an official
    ERA5/Copernicus index.
    """
    out = df.sort_values(["station_id", "timestamp"]).copy()
    g = out.groupby("station_id", sort=False)

    for base, lags in CAUSAL_LAG_SPEC.items():
        if base not in out.columns:
            LOGGER.warning("Skipping causal features for missing base column %s", base)
            continue
        if base == "precipitation_mm":
            for h in lags:
                col = _lag_column_name(base, h)
                out[col] = (
                    g[base]
                    .rolling(window=h, min_periods=max(1, h // 2))
                    .sum()
                    .reset_index(level=0, drop=True)
                )
        else:
            for h in lags:
                out[_lag_column_name(base, h)] = g[base].shift(h)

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

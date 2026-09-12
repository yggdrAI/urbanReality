"""Atmospheric dispersion / stagnation indicators."""

from __future__ import annotations

import numpy as np
import pandas as pd

from src.utils import setup_logging

LOGGER = setup_logging("factors.dispersion")


def add_dispersion_features(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    wind = out["wind_speed"] if "wind_speed" in out.columns else pd.Series(np.nan, index=out.index)
    temp = out["temperature"] if "temperature" in out.columns else pd.Series(np.nan, index=out.index)
    pbl = out["pbl_height"] if "pbl_height" in out.columns else pd.Series(np.nan, index=out.index)
    pressure = out["pressure"] if "pressure" in out.columns else pd.Series(np.nan, index=out.index)

    # Stagnation: low wind + shallow PBL when available.
    # Use fixed physical defaults (not full-series medians) so FE does not leak
    # future distribution into early rows; train.py still fills residual NaNs
    # with train-only medians.
    _WIND_DEFAULT = 2.0
    _PBL_DEFAULT = 500.0
    low_wind = (wind.fillna(_WIND_DEFAULT) < 2.0).astype(float)
    if pbl.notna().any():
        shallow = (pbl < 300).astype(float)
        out["dispersion_stagnation_index"] = 0.6 * low_wind + 0.4 * shallow
        out["dispersion_strong_index"] = ((wind > 4.0) & (pbl > 800)).astype(float)
        out["pbl_available_flag"] = pbl.notna().astype(float)
        out["pollution_x_pbl"] = (
            out["aqi"] / (1.0 + pbl.fillna(_PBL_DEFAULT) / 200.0) if "aqi" in out.columns else np.nan
        )
    else:
        out["dispersion_stagnation_index"] = low_wind
        out["dispersion_strong_index"] = (wind > 4.0).astype(float)
        out["pbl_available_flag"] = 0.0

    # Night-time cooling / potential radiation inversion proxy: calm clear nights
    hour = out["hour"] if "hour" in out.columns else out["timestamp"].dt.hour
    cloud = out["cloud_cover"] if "cloud_cover" in out.columns else pd.Series(50.0, index=out.index)
    out["inversion_night_proxy"] = (
        ((hour <= 6) | (hour >= 22)).astype(float)
        * low_wind
        * (1.0 - cloud.fillna(50) / 100.0).clip(0, 1)
    )

    # Temperature change over 3h as crude stability / mixing proxy (leakage-safe lag)
    if "temperature" in out.columns:
        out["temp_delta_3h"] = out.groupby("station_id")["temperature"].diff(3)
        out["stability_cooling_proxy"] = (-out["temp_delta_3h"].clip(upper=0)).fillna(0)

    if pressure.notna().any():
        # Causal expanding mean through t-1 (no full-series mean leakage)
        expanding = (
            pressure.groupby(out["station_id"])
            .expanding(min_periods=1)
            .mean()
            .reset_index(level=0, drop=True)
        )
        prior = expanding.groupby(out["station_id"]).shift(1)
        out["pressure_anomaly"] = pressure - prior

    out["dispersion_poor_flag"] = (out["dispersion_stagnation_index"] >= 0.7).astype(float)
    out["dispersion_data_status"] = "PARTIALLY_AVAILABLE" if pbl.notna().any() else "PROXY"
    LOGGER.info("Added atmospheric dispersion indicators.")
    return out

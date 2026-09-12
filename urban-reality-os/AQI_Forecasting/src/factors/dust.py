"""Dust / road–soil PROXY and derived meteorological dust-risk features."""

from __future__ import annotations

import numpy as np
import pandas as pd

from src.utils import setup_logging

LOGGER = setup_logging("factors.dust")


def add_dust_features(df: pd.DataFrame) -> pd.DataFrame:
    """Days-since-rain, dry spell, and dust-risk from weather (PARTIALLY_AVAILABLE).

    Satellite dust/AOD is UNAVAILABLE in the default pipeline.
    """
    out = df.copy()
    precip = out["precipitation"] if "precipitation" in out.columns else pd.Series(0.0, index=out.index)
    precip = precip.fillna(0.0)
    significant = precip >= 1.0  # mm/h threshold for "significant" rain

    days_since = []
    dry_spell = []
    for station_id, grp in out.groupby("station_id", sort=False):
        grp = grp.sort_values("timestamp")
        last_rain_ts = None
        spell = 0.0
        ds_vals = []
        spell_vals = []
        for ts, is_rain in zip(grp["timestamp"], significant.loc[grp.index]):
            if bool(is_rain):
                last_rain_ts = ts
                spell = 0.0
            else:
                spell += 1.0 / 24.0  # hours → days
            if last_rain_ts is None:
                ds_vals.append(np.nan)
            else:
                ds_vals.append((ts - last_rain_ts).total_seconds() / 86400.0)
            spell_vals.append(spell)
        days_since.append(pd.Series(ds_vals, index=grp.index))
        dry_spell.append(pd.Series(spell_vals, index=grp.index))

    out["days_since_rain"] = pd.concat(days_since).reindex(out.index)
    out["dry_spell_days"] = pd.concat(dry_spell).reindex(out.index)

    wind = out["wind_speed"] if "wind_speed" in out.columns else pd.Series(1.0, index=out.index)
    hum = out["humidity"] if "humidity" in out.columns else pd.Series(50.0, index=out.index)
    # Dust risk high when dry + windy + low humidity (proxy, not a measured dust storm flag)
    # Fixed default (not full-series median) — avoid FE-time distribution leakage
    dry = out["dry_spell_days"].fillna(3.0)
    out["dust_risk_proxy"] = (
        (dry.clip(0, 30) / 10.0)
        * (wind.clip(lower=0) / 3.0)
        * (1.0 - (hum.fillna(50) / 100.0).clip(0, 1))
    )
    out["dust_wind_x_dry_proxy"] = wind.clip(lower=0) * dry.clip(0, 30)
    if "road_density_proxy" in out.columns:
        out["dust_x_road_proxy"] = out["dust_risk_proxy"] * out["road_density_proxy"] / 5.0
    if "construction_density_proxy" in out.columns:
        out["dust_x_construction_proxy"] = out["dust_risk_proxy"] * out["construction_density_proxy"]

    out["dust_data_status"] = "PARTIALLY_AVAILABLE"
    out["satellite_dust_status"] = "UNAVAILABLE"
    LOGGER.info("Added dust / dry-spell features (satellite AOD not ingested).")
    return out

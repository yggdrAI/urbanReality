"""Scientifically motivated interaction features and extended temporal flags."""

from __future__ import annotations

from datetime import timedelta

import numpy as np
import pandas as pd
import yaml

from src.config import resolve_path
from src.utils import setup_logging

LOGGER = setup_logging("factors.interactions")


def add_extended_temporal_features(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    month = out["month"] if "month" in out.columns else out["timestamp"].dt.month
    out["is_winter"] = month.isin([12, 1, 2]).astype(int)
    out["is_summer"] = month.isin([4, 5, 6]).astype(int)
    out["is_pre_monsoon"] = month.isin([3, 4, 5]).astype(int)
    out["is_monsoon"] = month.isin([6, 7, 8, 9]).astype(int)
    out["is_post_monsoon"] = month.isin([10, 11]).astype(int)
    # Crop-burning seasons: rice residue Oct–Nov; wheat residue Apr–May (documented regimes)
    out["is_stubble_season"] = month.isin([10, 11]).astype(int)
    out["is_wheat_burning_season_proxy"] = month.isin([4, 5]).astype(int)

    # Holiday proxies
    path = resolve_path("data/external/holiday_proxy.yaml")
    out["holiday_proxy"] = 0
    out["is_diwali_window"] = 0
    out["is_holi"] = 0
    if path.exists():
        events = (yaml.safe_load(path.read_text(encoding="utf-8")) or {}).get("events") or []
        dates = out["timestamp"].dt.normalize()
        for event in events:
            name = event.get("name")
            before = int(event.get("window_days_before", 0))
            after = int(event.get("window_days_after", 0))
            for d in event.get("dates") or []:
                center = pd.Timestamp(d).tz_localize(out["timestamp"].dt.tz)
                lo = center - timedelta(days=before)
                hi = center + timedelta(days=after)
                mask = (dates >= lo) & (dates <= hi)
                out.loc[mask, "holiday_proxy"] = 1
                if name == "diwali":
                    out.loc[mask, "is_diwali_window"] = 1
                if name == "holi":
                    out.loc[mask, "is_holi"] = 1
    return out


def add_interaction_features(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    if "pm25" in out.columns and "humidity" in out.columns:
        out["pm25_x_humidity"] = out["pm25"] * (out["humidity"] / 100.0)
    if "pm25" in out.columns and "wind_speed" in out.columns:
        out["pm25_x_wind_speed"] = out["pm25"] / (1.0 + out["wind_speed"].clip(lower=0))
    if "aqi" in out.columns and "pbl_height" in out.columns:
        out["aqi_x_pbl"] = out["aqi"] / (1.0 + out["pbl_height"].fillna(out["pbl_height"].median()) / 300.0)
    if "fire_influence_index" in out.columns and "wind_speed" in out.columns:
        out["fire_x_wind_speed"] = out["fire_influence_index"] * out["wind_speed"].clip(lower=0)
    if "upwind_fire_frp_weighted_24h" in out.columns:
        out["fire_x_upwind"] = out["upwind_fire_frp_weighted_24h"]
    if "traffic_intensity_proxy" in out.columns and "wind_speed" in out.columns:
        out["traffic_intensity_x_wind"] = out["traffic_intensity_proxy"] / (1.0 + out["wind_speed"].clip(lower=0) / 3.0)
    if "industry_upwind_influence_proxy" in out.columns:
        out["industry_x_upwind"] = out["industry_upwind_influence_proxy"]
    if "dust_risk_proxy" in out.columns and "precipitation" in out.columns:
        out["rainfall_x_dust"] = out["dust_risk_proxy"] * (1.0 / (1.0 + out["precipitation"].fillna(0)))
    if "upwind_aqi" in out.columns and "wind_speed" in out.columns:
        out["regional_x_wind"] = out["upwind_aqi"] * out["wind_speed"].clip(lower=0) / 3.0
    if "construction_density_proxy" in out.columns and "wind_speed" in out.columns:
        out["construction_x_wind"] = out["construction_density_proxy"] * out["wind_speed"].clip(lower=0)
    LOGGER.info("Added interaction features.")
    return out

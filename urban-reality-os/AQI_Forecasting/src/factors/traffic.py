"""Traffic / transportation PROXY features.

No historical Delhi traffic-volume series is ingested. Features are labelled
*_proxy and must not be described as observed vehicle counts.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
import yaml

from src.config import resolve_path
from src.utils import setup_logging

LOGGER = setup_logging("factors.traffic")


def _road_density_map() -> tuple[dict[str, int], dict[str, int]]:
    path = resolve_path("data/external/road_density_proxy.yaml")
    if not path.exists():
        return {}, {}
    payload = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    return dict(payload.get("locations") or {}), dict(payload.get("stations") or {})


def add_traffic_proxy_features(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    loc_map, st_map = _road_density_map()

    hour = out["hour"] if "hour" in out.columns else out["timestamp"].dt.hour
    dow = out["dayofweek"] if "dayofweek" in out.columns else out["timestamp"].dt.dayofweek
    is_weekend = out["is_weekend"] if "is_weekend" in out.columns else (dow >= 5).astype(int)

    # Delhi weekday rush literature: morning ~08–11, evening ~17–21 local time.
    out["traffic_morning_rush_proxy"] = ((hour >= 8) & (hour <= 11) & (is_weekend == 0)).astype(float)
    out["traffic_evening_rush_proxy"] = ((hour >= 17) & (hour <= 21) & (is_weekend == 0)).astype(float)
    out["traffic_rush_any_proxy"] = (
        (out["traffic_morning_rush_proxy"] + out["traffic_evening_rush_proxy"]) > 0
    ).astype(float)

    # Weekday intensity curve (sinusoidal daytime activity + rush bumps)
    daytime = np.clip(np.sin(np.pi * (hour - 6) / 16), 0, 1)
    out["traffic_weekday_intensity_proxy"] = (
        (1 - is_weekend) * (0.35 + 0.35 * daytime + 0.3 * out["traffic_rush_any_proxy"])
    ).astype(float)
    out["traffic_weekend_intensity_proxy"] = (
        is_weekend * (0.25 + 0.35 * daytime)
    ).astype(float)
    out["traffic_intensity_proxy"] = (
        out["traffic_weekday_intensity_proxy"] + out["traffic_weekend_intensity_proxy"]
    )

    dens = out["station_id"].map(st_map)
    if "location_id" in out.columns:
        dens = dens.fillna(out["location_id"].map(loc_map))
    dens = dens.fillna(3).astype(float)
    out["road_density_proxy"] = dens
    out["traffic_x_road_density_proxy"] = out["traffic_intensity_proxy"] * dens / 5.0

    if "wind_speed" in out.columns:
        # Higher wind → more dispersion of traffic-related pollutants (proxy interaction)
        out["traffic_x_wind_proxy"] = out["traffic_intensity_proxy"] / (1.0 + out["wind_speed"].clip(lower=0) / 3.0)
    if "humidity" in out.columns:
        out["traffic_x_humidity_proxy"] = out["traffic_intensity_proxy"] * (out["humidity"] / 100.0)
    if "pbl_height" in out.columns:
        pbl = out["pbl_height"].replace(0, np.nan)
        out["traffic_x_pbl_proxy"] = out["traffic_intensity_proxy"] / (1.0 + pbl.fillna(pbl.median()) / 500.0)

    out["traffic_data_status"] = "PROXY"
    LOGGER.info("Added traffic PROXY features (not observed vehicle counts).")
    return out

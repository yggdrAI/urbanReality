"""Construction activity PROXY features."""

from __future__ import annotations

import numpy as np
import pandas as pd
import yaml

from src.config import resolve_path
from src.factors.geometry import bearing_deg, distance_decay, haversine_km, is_upwind
from src.utils import setup_logging

LOGGER = setup_logging("factors.construction")


def add_construction_proxy_features(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    path = resolve_path("data/external/construction_corridors.yaml")
    payload = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    corridors = pd.DataFrame(payload.get("corridors") or [])
    if corridors.empty:
        return out

    clat = corridors["latitude"].to_numpy(float)
    clon = corridors["longitude"].to_numpy(float)
    cw = corridors.get("weight", pd.Series(np.ones(len(corridors)))).to_numpy(float)

    n = len(out)
    nearest = np.full(n, np.nan)
    dens = np.zeros(n)
    upwind = np.zeros(n)

    for station_id, idx in out.groupby("station_id").groups.items():
        row0 = out.loc[idx[0]]
        lat, lon = float(row0["latitude"]), float(row0["longitude"])
        dist = haversine_km(lat, lon, clat, clon)
        bear = bearing_deg(lat, lon, clat, clon)
        nearest[idx] = float(np.min(dist))
        dens[idx] = float((cw * distance_decay(dist, 20)).sum())
        winds = (
            out.loc[idx, "wind_direction"].to_numpy()
            if "wind_direction" in out.columns
            else np.full(len(idx), np.nan)
        )
        u = np.zeros(len(idx))
        for i, wdir in enumerate(winds):
            if np.isfinite(wdir):
                mask = is_upwind(wdir, bear, 50.0)
                u[i] = float((cw[mask] * distance_decay(dist[mask], 25)).sum())
        upwind[idx] = u

    out["construction_dist_nearest_km_proxy"] = nearest
    out["construction_density_proxy"] = dens
    out["construction_upwind_proxy"] = upwind
    month = out["month"] if "month" in out.columns else out["timestamp"].dt.month
    out["construction_dry_season_proxy"] = dens * month.isin([3, 4, 5, 10, 11]).astype(float)
    if "wind_speed" in out.columns:
        hum = out["humidity"] if "humidity" in out.columns else pd.Series(50.0, index=out.index)
        out["construction_x_wind_proxy"] = dens * out["wind_speed"].clip(lower=0) / (1.0 + hum / 100.0)
    out["construction_data_status"] = "PROXY"
    LOGGER.info("Added construction PROXY features from %s corridors.", len(corridors))
    return out

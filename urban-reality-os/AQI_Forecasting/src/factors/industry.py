"""Industrial spatial PROXY features from documented site coordinates."""

from __future__ import annotations

import numpy as np
import pandas as pd
import yaml

from src.config import resolve_path
from src.factors.geometry import bearing_deg, distance_decay, haversine_km, is_upwind
from src.utils import setup_logging

LOGGER = setup_logging("factors.industry")


def _sites() -> pd.DataFrame:
    path = resolve_path("data/external/industrial_sites.yaml")
    payload = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    return pd.DataFrame(payload.get("sites") or [])


def add_industry_proxy_features(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    sites = _sites()
    if sites.empty:
        LOGGER.warning("No industrial sites YAML; industry features skipped.")
        return out

    site_lat = sites["latitude"].to_numpy(dtype=float)
    site_lon = sites["longitude"].to_numpy(dtype=float)
    site_w = sites.get("weight", pd.Series(np.ones(len(sites)))).to_numpy(dtype=float)

    n = len(out)
    nearest = np.full(n, np.nan)
    dens_25 = np.zeros(n)
    dens_50 = np.zeros(n)
    upwind = np.zeros(n)

    # Unique station coords
    for station_id, idx in out.groupby("station_id").groups.items():
        row0 = out.loc[idx[0]]
        lat, lon = float(row0["latitude"]), float(row0["longitude"])
        dist = haversine_km(lat, lon, site_lat, site_lon)
        bear = bearing_deg(lat, lon, site_lat, site_lon)
        nearest_d = float(np.min(dist))
        d25 = float((site_w[dist <= 25] * distance_decay(dist[dist <= 25], 15)).sum())
        d50 = float((site_w[dist <= 50] * distance_decay(dist[dist <= 50], 25)).sum())

        winds = out.loc[idx, "wind_direction"].to_numpy() if "wind_direction" in out.columns else np.full(len(idx), np.nan)
        up = np.zeros(len(idx))
        for i, wdir in enumerate(winds):
            if not np.isfinite(wdir):
                continue
            mask = is_upwind(wdir, bear, 45.0) & (dist <= 80)
            up[i] = float((site_w[mask] * distance_decay(dist[mask], 30)).sum())

        nearest[idx] = nearest_d
        dens_25[idx] = d25
        dens_50[idx] = d50
        upwind[idx] = up

    out["industry_dist_nearest_km_proxy"] = nearest
    out["industry_density_25km_proxy"] = dens_25
    out["industry_density_50km_proxy"] = dens_50
    out["industry_upwind_influence_proxy"] = upwind
    if "wind_direction" in out.columns:
        out["industry_x_wind_proxy"] = dens_50 * (1.0 / (1.0 + out.get("wind_speed", pd.Series(1, index=out.index)).clip(lower=0) / 4.0))
    out["industry_data_status"] = "PROXY"
    LOGGER.info("Added industrial PROXY features from %s documented sites.", len(sites))
    return out

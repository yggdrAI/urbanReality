"""Regional pollution transport from neighbouring monitoring stations."""

from __future__ import annotations

import numpy as np
import pandas as pd

from src.factors.geometry import bearing_deg, distance_decay, haversine_km, is_upwind
from src.utils import setup_logging

LOGGER = setup_logging("factors.regional")


def add_regional_transport_features(df: pd.DataFrame, max_neighbors: int = 8) -> pd.DataFrame:
    """Wind-gated IDW pollution from other stations at the same timestamp.

    Leakage-safe: uses only contemporaneous neighbour observations (known at t).
    """
    out = df.copy()
    required = {"station_id", "timestamp", "latitude", "longitude"}
    if not required.issubset(out.columns):
        LOGGER.warning("Regional transport skipped; missing columns.")
        return out

    poll_cols = [c for c in ["aqi", "pm25", "pm10"] if c in out.columns]
    if not poll_cols:
        return out

    meta = out.groupby("station_id")[["latitude", "longitude"]].first()
    stations = list(meta.index)
    n_s = len(stations)
    sid_to_i = {s: i for i, s in enumerate(stations)}
    lat = meta["latitude"].to_numpy(float)
    lon = meta["longitude"].to_numpy(float)

    dist = np.zeros((n_s, n_s))
    bear = np.zeros((n_s, n_s))
    for i in range(n_s):
        dist[i] = haversine_km(lat[i], lon[i], lat, lon)
        bear[i] = bearing_deg(lat[i], lon[i], lat, lon)
    np.fill_diagonal(dist, np.inf)

    neighbor_idx = []
    for i in range(n_s):
        order = np.argsort(dist[i])
        keep = [j for j in order if dist[i, j] <= 80][:max_neighbors]
        neighbor_idx.append(np.array(keep, dtype=int))

    # Sort for groupby timestamp
    work = out.reset_index().rename(columns={"index": "_orig_idx"})
    work["_si"] = work["station_id"].map(sid_to_i)

    upwind_aqi = np.full(len(work), np.nan)
    upwind_pm25 = np.full(len(work), np.nan)
    upwind_pm10 = np.full(len(work), np.nan)
    neighbor_aqi = np.full(len(work), np.nan)
    gradient = np.full(len(work), np.nan)

    has_wind = "wind_direction" in work.columns

    for ts, grp in work.groupby("timestamp", sort=False):
        si = grp["_si"].to_numpy(int)
        pos = {int(s): p for p, s in enumerate(si)}
        aqi_vals = grp["aqi"].to_numpy(float) if "aqi" in grp.columns else None
        pm25_vals = grp["pm25"].to_numpy(float) if "pm25" in grp.columns else None
        pm10_vals = grp["pm10"].to_numpy(float) if "pm10" in grp.columns else None
        winds = grp["wind_direction"].to_numpy(float) if has_wind else np.full(len(grp), np.nan)
        row_positions = grp.index.to_numpy()

        for local_k, s_i in enumerate(si):
            nbrs = neighbor_idx[s_i]
            if len(nbrs) == 0:
                continue
            wts = []
            aqi_list = []
            up_wts = []
            up_aqi = []
            up_pm25 = []
            up_pm10 = []
            wdir = winds[local_k]
            for j in nbrs:
                if j not in pos:
                    continue
                lp = pos[j]
                w = float(distance_decay(np.array([dist[s_i, j]]), 25.0)[0])
                if aqi_vals is not None and np.isfinite(aqi_vals[lp]):
                    wts.append(w)
                    aqi_list.append(aqi_vals[lp])
                if np.isfinite(wdir) and bool(is_upwind(wdir, bear[s_i, j], 45.0)):
                    up_wts.append(w)
                    if aqi_vals is not None:
                        up_aqi.append(aqi_vals[lp] if np.isfinite(aqi_vals[lp]) else np.nan)
                    if pm25_vals is not None:
                        up_pm25.append(pm25_vals[lp] if np.isfinite(pm25_vals[lp]) else np.nan)
                    if pm10_vals is not None:
                        up_pm10.append(pm10_vals[lp] if np.isfinite(pm10_vals[lp]) else np.nan)

            ri = row_positions[local_k]
            if wts:
                neighbor_aqi[ri] = float(np.average(aqi_list, weights=wts))
                if aqi_vals is not None and np.isfinite(aqi_vals[local_k]):
                    gradient[ri] = neighbor_aqi[ri] - aqi_vals[local_k]

            def _wavg(vals, weights):
                pairs = [(v, w) for v, w in zip(vals, weights) if np.isfinite(v)]
                if not pairs:
                    return np.nan
                vv, ww = zip(*pairs)
                return float(np.average(vv, weights=ww))

            if up_wts:
                if up_aqi:
                    upwind_aqi[ri] = _wavg(up_aqi, up_wts)
                if up_pm25:
                    upwind_pm25[ri] = _wavg(up_pm25, up_wts)
                if up_pm10:
                    upwind_pm10[ri] = _wavg(up_pm10, up_wts)

    orig = work["_orig_idx"].to_numpy()
    mapped = pd.DataFrame(
        {
            "neighbor_aqi_idw": neighbor_aqi,
            "pollution_gradient_neighbor": gradient,
            "upwind_aqi": upwind_aqi,
            "upwind_pm25": upwind_pm25,
            "upwind_pm10": upwind_pm10,
        },
        index=orig,
    ).reindex(out.index)

    for c in mapped.columns:
        out[c] = mapped[c].to_numpy()
    out["regional_transport_status"] = "AVAILABLE"
    LOGGER.info("Added regional transport features for %s stations.", n_s)
    return out

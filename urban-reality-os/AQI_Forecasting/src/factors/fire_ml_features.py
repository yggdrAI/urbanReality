"""Fire-derived ML feature builders (offline / flagged — NOT for production inference yet).

Candidate features retain station_id + timestamp. Leakage-safe: only fires with
acquisitionTime <= prediction origin t are used.
"""

from __future__ import annotations

from typing import Any, Sequence

import numpy as np
import pandas as pd

from src.config import load_config
from src.factors.fire_impact_live import (
    RADII_KM,
    fire_density_around_point,
    station_fire_influence,
    wind_alignment_score,
)
from src.factors.geometry import bearing_deg, haversine_km
from src.services.nasa_firms_live import filter_detections_as_of
from src.utils import setup_logging

LOGGER = setup_logging("factors.fire_ml_features")

LOOKBACK_H = (6, 12, 24, 48)
AEROSOL_LAGS_H = (6, 12, 24)


def production_fire_features_enabled() -> bool:
    """Gate for injecting live NASA fire features into production LightGBM."""
    cfg = load_config().get("factors") or {}
    return bool(cfg.get("use_live_nasa_fire_features_in_production", False))


def time_based_split_by_timestamp(
    timestamps: pd.Series | Any,
    *,
    train_frac: float = 0.7,
    val_frac: float = 0.15,
) -> tuple:
    """Chronological split by unique timestamps (no random temporal shuffle)."""
    import numpy as np
    import pandas as pd

    ts = pd.to_datetime(timestamps, utc=True)
    unique = np.array(sorted(ts.unique()))
    n = len(unique)
    if n < 10:
        order = np.argsort(ts.to_numpy())
        t_end = max(1, int(len(order) * train_frac))
        v_end = max(t_end + 1, int(len(order) * (train_frac + val_frac)))
        return order[:t_end], order[t_end:v_end], order[v_end:]

    t_cut = unique[int(n * train_frac) - 1]
    v_cut = unique[int(n * (train_frac + val_frac)) - 1]
    idx = np.arange(len(ts))
    train_idx = idx[ts <= t_cut]
    val_idx = idx[(ts > t_cut) & (ts <= v_cut)]
    test_idx = idx[ts > v_cut]
    return train_idx, val_idx, test_idx


def candidate_feature_names() -> list[str]:
    names: list[str] = []
    for r in RADII_KM:
        names.extend(
            [
                f"fire_count_{r}km",
                f"weighted_frp_{r}km",
                f"upwind_fire_count_{r}km",
                f"upwind_weighted_frp_{r}km",
            ]
        )
    names.extend(
        [
            "upwind_weighted_frp",
            "nearest_upwind_fire_distance",
            "wind_alignment",
            "aerosol_index",
        ]
    )
    for h in LOOKBACK_H:
        names.append(f"fire_activity_{h}h")
    for h in AEROSOL_LAGS_H:
        names.append(f"aerosol_index_lag_{h}h")
    return names


def build_fire_ml_features_for_row(
    *,
    station_id: str,
    latitude: float,
    longitude: float,
    timestamp: pd.Timestamp,
    detections: Sequence[dict[str, Any]],
    wind_direction: float | None,
    wind_speed: float | None,
    aerosol_index: float | None = None,
    history_fire_activity: dict[int, float] | None = None,
    aerosol_history: dict[int, float | None] | None = None,
) -> dict[str, Any]:
    """Single origin-t feature vector. Fires after ``timestamp`` are excluded."""
    past = filter_detections_as_of(detections, timestamp.to_pydatetime())
    dens = fire_density_around_point(past, latitude, longitude)
    feats: dict[str, Any] = {
        "station_id": station_id,
        "timestamp": timestamp.isoformat(),
        "feature_source": "NASA_FIRMS+derived",
        "processing_method": "fire_ml_features.build_fire_ml_features_for_row",
        "production_enabled": production_fire_features_enabled(),
    }
    for r in RADII_KM:
        feats[f"fire_count_{r}km"] = dens.get(f"fire_count_{r}km", 0.0)
        feats[f"weighted_frp_{r}km"] = dens.get(f"weighted_frp_{r}km", 0.0)

    # Per-radius upwind counts
    for r in RADII_KM:
        u_count = 0.0
        u_frp = 0.0
        for d in past:
            dist = float(haversine_km(latitude, longitude, d["latitude"], d["longitude"]))
            if dist > r:
                continue
            bearing = float(np.asarray(bearing_deg(latitude, longitude, d["latitude"], d["longitude"])).reshape(-1)[0])
            align = wind_alignment_score(float(wind_direction), bearing) if wind_direction is not None else 0.0
            if align > 0:
                u_count += 1.0
                u_frp += float(d.get("frp") or 0.0) * align
        feats[f"upwind_fire_count_{r}km"] = u_count
        feats[f"upwind_weighted_frp_{r}km"] = u_frp

    inf = station_fire_influence(
        station_id,
        past,
        wind_direction=wind_direction,
        wind_speed=wind_speed,
        aerosol={"aerosol_index": aerosol_index},
        as_of=timestamp.to_pydatetime(),
    )
    feats["upwind_weighted_frp"] = inf["weighted_frp_upwind"]
    feats["nearest_upwind_fire_distance"] = inf["nearest_upwind_fire_km"]
    feats["wind_alignment"] = inf["wind_alignment"]
    feats["aerosol_index"] = aerosol_index

    hist = history_fire_activity or {}
    for h in LOOKBACK_H:
        feats[f"fire_activity_{h}h"] = float(hist.get(h, inf["fire_count_upwind"]))

    ah = aerosol_history or {}
    for h in AEROSOL_LAGS_H:
        feats[f"aerosol_index_lag_{h}h"] = ah.get(h)

    return feats


def attach_fire_ml_features(
    df: pd.DataFrame,
    detections: Sequence[dict[str, Any]],
    *,
    enabled: bool | None = None,
) -> pd.DataFrame:
    """Attach candidate fire features per station-hour. Disabled by default for production."""
    if enabled is None:
        enabled = production_fire_features_enabled()
    out = df.copy()
    names = candidate_feature_names()
    if not enabled:
        for c in names:
            if c not in out.columns:
                out[c] = np.nan
        out["nasa_fire_features_active"] = 0
        LOGGER.info("Live NASA fire ML features gated OFF (use_live_nasa_fire_features_in_production=false).")
        return out

    blocks = []
    for station_id, grp in out.groupby("station_id", sort=False):
        grp = grp.sort_values("timestamp")
        rows = []
        activity_hist: list[float] = []
        aerosol_hist: list[float | None] = []
        for _, row in grp.iterrows():
            ts = pd.Timestamp(row["timestamp"])
            if ts.tzinfo is None:
                ts = ts.tz_localize("UTC")
            # rolling activity from already-computed upwind counts in this loop
            hist = {h: float(sum(activity_hist[-h:])) if activity_hist else 0.0 for h in LOOKBACK_H}
            ah = {h: aerosol_hist[-h] if len(aerosol_hist) >= h else None for h in AEROSOL_LAGS_H}
            feats = build_fire_ml_features_for_row(
                station_id=str(station_id),
                latitude=float(row["latitude"]),
                longitude=float(row["longitude"]),
                timestamp=ts,
                detections=detections,
                wind_direction=float(row["wind_direction"]) if pd.notna(row.get("wind_direction")) else None,
                wind_speed=float(row["wind_speed"]) if pd.notna(row.get("wind_speed")) else None,
                aerosol_index=float(row["aerosol_index"]) if "aerosol_index" in row and pd.notna(row.get("aerosol_index")) else None,
                history_fire_activity=hist,
                aerosol_history=ah,
            )
            activity_hist.append(float(feats.get("upwind_fire_count_100km") or 0.0))
            aerosol_hist.append(feats.get("aerosol_index"))
            rows.append(feats)
        blocks.append(pd.DataFrame(rows))
    if not blocks:
        out["nasa_fire_features_active"] = 0
        return out
    feat_df = pd.concat(blocks, ignore_index=True)
    # Align by station_id + timestamp
    out["_ts_key"] = pd.to_datetime(out["timestamp"], utc=True)
    feat_df["_ts_key"] = pd.to_datetime(feat_df["timestamp"], utc=True)
    merged = out.merge(
        feat_df.drop(columns=["timestamp"], errors="ignore"),
        on=["station_id", "_ts_key"],
        how="left",
        suffixes=("", "_fire"),
    )
    merged = merged.drop(columns=["_ts_key"], errors="ignore")
    merged["nasa_fire_features_active"] = 1
    LOGGER.info("Attached live NASA fire ML features for %s rows.", len(merged))
    return merged

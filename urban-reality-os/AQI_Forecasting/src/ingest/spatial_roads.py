"""Station ↔ road-density cell geographic crosswalk.

Raw CSV ``data/raw/spatial/delhi_ncr_road_density_proximity.csv`` is immutable.
Matching uses station coordinates from ``config/locations.yaml`` (haversine nearest
cell). Unmatched stations are preserved with null road features — never dropped.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.config import resolve_path, station_index
from src.factors.geometry import haversine_km
from src.utils import setup_logging, write_parquet

LOGGER = setup_logging("ingest.spatial_roads")

RAW_REL = "data/raw/spatial/delhi_ncr_road_density_proximity.csv"
ROAD_FEATURE_COLS = [
    "cell_id",
    "road_length_km",
    "road_density_km_per_km2",
    "n_road_segments",
    "dist_to_nearest_road_m",
]


def load_road_density_cells(path: Path | None = None) -> pd.DataFrame:
    path = path or resolve_path(RAW_REL)
    df = pd.read_csv(path)
    required = {"cell_id", "center_lon", "center_lat", "road_density_km_per_km2"}
    missing = required - set(df.columns)
    if missing:
        raise ValueError(f"Road density CSV missing columns: {sorted(missing)}")
    df["center_lat"] = pd.to_numeric(df["center_lat"], errors="coerce")
    df["center_lon"] = pd.to_numeric(df["center_lon"], errors="coerce")
    return df.dropna(subset=["center_lat", "center_lon"]).reset_index(drop=True)


def inventory_road_cells(path: Path | None = None) -> dict[str, Any]:
    path = path or resolve_path(RAW_REL)
    df = pd.read_csv(path)
    return {
        "path": str(path),
        "rows": int(len(df)),
        "columns": list(df.columns),
        "lon_min": float(pd.to_numeric(df["center_lon"], errors="coerce").min()),
        "lon_max": float(pd.to_numeric(df["center_lon"], errors="coerce").max()),
        "lat_min": float(pd.to_numeric(df["center_lat"], errors="coerce").min()),
        "lat_max": float(pd.to_numeric(df["center_lat"], errors="coerce").max()),
        "road_density_min": float(pd.to_numeric(df["road_density_km_per_km2"], errors="coerce").min()),
        "road_density_max": float(pd.to_numeric(df["road_density_km_per_km2"], errors="coerce").max()),
        "duplicate_cell_id": int(df.duplicated(["cell_id"]).sum()) if "cell_id" in df.columns else None,
        "crs_assumption": "WGS84 lon/lat degrees (EPSG:4326) — not explicitly declared in file",
        "raw_immutable": True,
    }


def build_station_road_crosswalk(
    cells: pd.DataFrame | None = None,
    *,
    max_match_km: float = 5.0,
) -> pd.DataFrame:
    """Nearest-cell match for every station in locations.yaml.

    Stations without coordinates remain unmatched (not dropped).
    ``max_match_km``: if nearest cell is farther, mark as unmatched_far.
    """
    cells = load_road_density_cells() if cells is None else cells
    meta = station_index()
    clat = cells["center_lat"].to_numpy(dtype=float)
    clon = cells["center_lon"].to_numpy(dtype=float)
    rows = []
    for sid, m in meta.items():
        lat = m.get("latitude")
        lon = m.get("longitude")
        row: dict[str, Any] = {
            "station_id": sid,
            "station_name": m.get("station_name"),
            "location_id": m.get("location_id"),
            "latitude": lat,
            "longitude": lon,
            "match_status": "unmatched_no_coords",
            "match_distance_km": np.nan,
        }
        for c in ROAD_FEATURE_COLS:
            row[c] = np.nan if c != "cell_id" else None
        if lat is None or lon is None or not np.isfinite(float(lat)) or not np.isfinite(float(lon)):
            rows.append(row)
            continue
        dist = haversine_km(float(lat), float(lon), clat, clon)
        j = int(np.argmin(dist))
        dmin = float(dist[j])
        row["match_distance_km"] = dmin
        if dmin > max_match_km:
            row["match_status"] = "unmatched_far"
            rows.append(row)
            continue
        cell = cells.iloc[j]
        row["match_status"] = "matched_nearest_cell"
        row["cell_id"] = cell["cell_id"]
        for c in ROAD_FEATURE_COLS:
            if c == "cell_id":
                continue
            if c in cell.index:
                row[c] = float(pd.to_numeric(cell[c], errors="coerce"))
        row["cell_center_lat"] = float(cell["center_lat"])
        row["cell_center_lon"] = float(cell["center_lon"])
        rows.append(row)
    return pd.DataFrame(rows)


def write_spatial_road_outputs() -> dict[str, Any]:
    inv = inventory_road_cells()
    cells = load_road_density_cells()
    crosswalk = build_station_road_crosswalk(cells)
    out_dir = resolve_path("data/processed/spatial")
    out_dir.mkdir(parents=True, exist_ok=True)
    crosswalk.to_csv(out_dir / "station_road_density_crosswalk.csv", index=False)
    write_parquet(crosswalk, out_dir / "station_road_density_crosswalk.parquet")
    write_parquet(cells, out_dir / "road_density_cells.parquet")

    n_matched = int((crosswalk["match_status"] == "matched_nearest_cell").sum())
    n_far = int((crosswalk["match_status"] == "unmatched_far").sum())
    n_nocoord = int((crosswalk["match_status"] == "unmatched_no_coords").sum())
    report = {
        "inventory": inv,
        "n_stations_total": int(len(crosswalk)),
        "n_matched": n_matched,
        "n_unmatched_far": n_far,
        "n_unmatched_no_coords": n_nocoord,
        "max_match_km": 5.0,
        "features_static": True,
        "leakage_risk": "none — temporally static spatial attributes",
        "outputs": {
            "crosswalk_csv": str(out_dir / "station_road_density_crosswalk.csv"),
            "crosswalk_parquet": str(out_dir / "station_road_density_crosswalk.parquet"),
            "cells_parquet": str(out_dir / "road_density_cells.parquet"),
        },
    }
    reports = resolve_path("reports")
    reports.mkdir(parents=True, exist_ok=True)
    (reports / "spatial_road_crosswalk.json").write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    LOGGER.info("Road crosswalk: matched=%s far=%s no_coords=%s / %s", n_matched, n_far, n_nocoord, len(crosswalk))
    return report


def add_road_spatial_features(df: pd.DataFrame) -> pd.DataFrame:
    """Attach static road-density features by station_id (left join; keep all rows)."""
    path = resolve_path("data/processed/spatial/station_road_density_crosswalk.parquet")
    out = df.copy()
    if not path.exists():
        LOGGER.warning("Road crosswalk missing at %s; skipping spatial road features.", path)
        for c in ["road_density_km_per_km2", "road_length_km", "n_road_segments", "dist_to_nearest_road_m"]:
            if c not in out.columns:
                out[c] = np.nan
        out["road_spatial_match_status"] = "crosswalk_missing"
        out["road_spatial_data_status"] = "UNAVAILABLE"
        return out
    xw = pd.read_parquet(path)
    cols = ["station_id", "match_status", "match_distance_km", *ROAD_FEATURE_COLS]
    cols = [c for c in cols if c in xw.columns]
    xw = xw[cols].rename(columns={"match_status": "road_spatial_match_status"})
    out = out.merge(xw, on="station_id", how="left")
    out["road_spatial_data_status"] = np.where(
        out["road_spatial_match_status"] == "matched_nearest_cell", "AVAILABLE", "PARTIAL"
    )
    LOGGER.info(
        "Added static road spatial features (matched stations in join: %s).",
        int((out.get("road_spatial_match_status") == "matched_nearest_cell").sum())
        if "road_spatial_match_status" in out.columns
        else 0,
    )
    return out


if __name__ == "__main__":
    write_spatial_road_outputs()

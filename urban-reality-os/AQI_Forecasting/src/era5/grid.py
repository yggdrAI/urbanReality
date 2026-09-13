"""Station ↔ ERA5 nearest-grid mapping (cached)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.config import resolve_path, station_index
from src.era5 import ERA5_PROCESSED_REL
from src.era5.discovery import discover_era5_files
from src.era5.io import close_all, open_era5_datasets
from src.factors.era5_optional import _nearest_grid_indices
from src.utils import setup_logging, write_parquet

LOGGER = setup_logging("era5.grid")


def load_reference_grid(archive_root: str | Path | None = None) -> tuple[np.ndarray, np.ndarray, Path]:
    """Load latitude/longitude arrays from the first readable archive file."""
    files = discover_era5_files(archive_root)
    if not files:
        raise FileNotFoundError("No ERA5 NetCDF files found for grid reference")
    for path in files:
        datasets = open_era5_datasets(path)
        try:
            for _name, ds in datasets:
                lat_name = "latitude" if "latitude" in ds.coords else ("lat" if "lat" in ds.coords else None)
                lon_name = "longitude" if "longitude" in ds.coords else ("lon" if "lon" in ds.coords else None)
                if lat_name and lon_name:
                    lat = np.asarray(ds[lat_name].values, dtype=float)
                    lon = np.asarray(ds[lon_name].values, dtype=float)
                    return lat, lon, path
        finally:
            close_all(datasets)
    raise RuntimeError("Could not read latitude/longitude from ERA5 archive")


def build_station_grid_map(archive_root: str | Path | None = None, write: bool = True) -> pd.DataFrame:
    """Deterministic nearest-grid-cell lookup for every yaml station."""
    grid_lat, grid_lon, source = load_reference_grid(archive_root)
    rows: list[dict[str, Any]] = []
    for sid, meta in station_index().items():
        lat = float(meta["latitude"])
        lon = float(meta["longitude"])
        if not np.isfinite(lat) or not np.isfinite(lon):
            rows.append(
                {
                    "station_id": sid,
                    "station_lat": lat,
                    "station_lon": lon,
                    "era5_lat": np.nan,
                    "era5_lon": np.nan,
                    "grid_i": -1,
                    "grid_j": -1,
                    "distance_deg": np.nan,
                    "mapped": False,
                }
            )
            continue
        i, j = _nearest_grid_indices(grid_lat, grid_lon, lat, lon)
        elat, elon = float(grid_lat[i]), float(grid_lon[j])
        dist = float(np.hypot(elat - lat, elon - lon))
        rows.append(
            {
                "station_id": sid,
                "station_lat": lat,
                "station_lon": lon,
                "era5_lat": elat,
                "era5_lon": elon,
                "grid_i": int(i),
                "grid_j": int(j),
                "distance_deg": dist,
                "mapped": True,
                "grid_source_file": str(source.as_posix()),
            }
        )
    out = pd.DataFrame(rows)
    LOGGER.info(
        "Station→ERA5 grid map: %s/%s stations mapped (source=%s)",
        int(out["mapped"].sum()),
        len(out),
        source.name,
    )
    if write:
        path = resolve_path(ERA5_PROCESSED_REL) / "station_grid_map.parquet"
        write_parquet(out, path)
        path.with_suffix(".json").write_text(
            out.to_json(orient="records", indent=2),
            encoding="utf-8",
        )
    return out


def load_station_grid_map() -> pd.DataFrame:
    path = resolve_path(ERA5_PROCESSED_REL) / "station_grid_map.parquet"
    if path.exists():
        return pd.read_parquet(path)
    return build_station_grid_map(write=True)

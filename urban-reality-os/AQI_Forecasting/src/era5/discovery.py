"""Recursive discovery + machine-readable inventory of ERA5 NetCDF archives."""

from __future__ import annotations

import json
from collections import defaultdict
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.config import resolve_path
from src.era5 import ERA5_ARCHIVE_REL, ERA5_PROCESSED_REL, PREFERRED_VARIABLES
from src.era5.io import close_all, is_zip_wrapped_nc, open_era5_datasets
from src.utils import save_json, setup_logging

LOGGER = setup_logging("era5.discovery")


def _relpath(path: Path) -> str:
    try:
        return str(path.resolve().relative_to(resolve_path(".").resolve()).as_posix())
    except ValueError:
        return str(path.as_posix())


def discover_era5_files(root: str | Path | None = None) -> list[Path]:
    """Recursively find ``.nc`` / ``.nc4`` under the authoritative ERA5 archive."""
    base = resolve_path(root or ERA5_ARCHIVE_REL)
    if not base.exists():
        LOGGER.warning("ERA5 archive root missing: %s", base)
        return []
    files = sorted({*base.rglob("*.nc"), *base.rglob("*.nc4")})
    # Deterministic order; skip empty files
    return [p for p in files if p.is_file() and p.stat().st_size > 0]


def _time_coord(ds) -> tuple[str | None, np.ndarray | None]:
    for name in ("valid_time", "time"):
        if name in ds.coords or name in ds.variables:
            return name, np.asarray(ds[name].values)
    return None, None


def _lat_lon(ds) -> tuple[np.ndarray | None, np.ndarray | None]:
    lat = lon = None
    for la, lo in (("latitude", "longitude"), ("lat", "lon")):
        if la in ds.coords or la in ds.variables:
            lat = np.asarray(ds[la].values, dtype=float)
        if lo in ds.coords or lo in ds.variables:
            lon = np.asarray(ds[lo].values, dtype=float)
        if lat is not None and lon is not None:
            return lat, lon
    return None, None


def inspect_file(path: Path) -> dict[str, Any]:
    """Inspect metadata for one archive path (may contain multiple members)."""
    members_meta: list[dict[str, Any]] = []
    all_vars: dict[str, dict[str, Any]] = {}
    time_min = time_max = None
    lat_min = lat_max = lon_min = lon_max = None
    n_lat = n_lon = None
    dlat = dlon = None
    datasets = open_era5_datasets(path)
    try:
        for member_name, ds in datasets:
            tname, times = _time_coord(ds)
            lat, lon = _lat_lon(ds)
            var_info = {}
            for v in ds.data_vars:
                da = ds[v]
                info = {
                    "dims": list(da.dims),
                    "shape": list(da.shape),
                    "dtype": str(da.dtype),
                    "units": da.attrs.get("units"),
                    "long_name": da.attrs.get("long_name"),
                    "standard_name": da.attrs.get("standard_name"),
                    "missing_value": da.attrs.get("missing_value", da.attrs.get("_FillValue")),
                }
                var_info[v] = info
                all_vars[v] = info
            t_first = t_last = None
            if times is not None and len(times):
                t_first = str(pd.Timestamp(times[0], tz="UTC"))
                t_last = str(pd.Timestamp(times[-1], tz="UTC"))
                if time_min is None or pd.Timestamp(times[0]) < pd.Timestamp(time_min):
                    time_min = times[0]
                if time_max is None or pd.Timestamp(times[-1]) > pd.Timestamp(time_max):
                    time_max = times[-1]
            if lat is not None and lon is not None:
                lat_min = float(np.nanmin(lat)) if lat_min is None else min(lat_min, float(np.nanmin(lat)))
                lat_max = float(np.nanmax(lat)) if lat_max is None else max(lat_max, float(np.nanmax(lat)))
                lon_min = float(np.nanmin(lon)) if lon_min is None else min(lon_min, float(np.nanmin(lon)))
                lon_max = float(np.nanmax(lon)) if lon_max is None else max(lon_max, float(np.nanmax(lon)))
                n_lat, n_lon = int(len(lat)), int(len(lon))
                if len(lat) > 1:
                    dlat = float(abs(lat[1] - lat[0]))
                if len(lon) > 1:
                    dlon = float(abs(lon[1] - lon[0]))
            members_meta.append(
                {
                    "member": member_name,
                    "time_coord": tname,
                    "n_times": int(len(times)) if times is not None else None,
                    "time_first_utc": t_first,
                    "time_last_utc": t_last,
                    "variables": var_info,
                    "dimensions": {k: int(v) for k, v in ds.sizes.items()},
                }
            )
    finally:
        close_all(datasets)

    return {
        "path": str(path.as_posix()),
        "relative": _relpath(path),
        "size_bytes": int(path.stat().st_size),
        "container": "cds_zip_wrapped_nc" if is_zip_wrapped_nc(path) else "netcdf",
        "members": members_meta,
        "variables_union": sorted(all_vars.keys()),
        "variable_attrs": all_vars,
        "coverage_utc": {
            "start": str(pd.Timestamp(time_min, tz="UTC")) if time_min is not None else None,
            "end": str(pd.Timestamp(time_max, tz="UTC")) if time_max is not None else None,
        },
        "grid": {
            "lat_min": lat_min,
            "lat_max": lat_max,
            "lon_min": lon_min,
            "lon_max": lon_max,
            "n_lat": n_lat,
            "n_lon": n_lon,
            "dlat_deg": dlat,
            "dlon_deg": dlon,
        },
    }


def map_preferred_variables(observed_vars: set[str], var_attrs: dict[str, dict] | None = None) -> dict[str, Any]:
    """Map preferred meteorological features to observed NetCDF variable names."""
    var_attrs = var_attrs or {}
    mapped: dict[str, Any] = {}
    missing: list[str] = []
    for key, spec in PREFERRED_VARIABLES.items():
        found = None
        for cand in spec["candidates"]:
            if cand in observed_vars:
                found = cand
                break
        if found is None and var_attrs:
            for vname, attrs in var_attrs.items():
                long_name = str(attrs.get("long_name") or "").lower()
                std = str(attrs.get("standard_name") or "").lower()
                if any(s.lower() in long_name for s in spec["long_name_substrings"]):
                    found = vname
                    break
                if spec["standard_names"] and std in {s.lower() for s in spec["standard_names"]}:
                    found = vname
                    break
        if found is None:
            missing.append(key)
            mapped[key] = {
                "preferred_key": key,
                "output_feature": spec["feature"],
                "netcdf_variable": None,
                "status": "UNAVAILABLE",
            }
        else:
            mapped[key] = {
                "preferred_key": key,
                "output_feature": spec["feature"],
                "netcdf_variable": found,
                "units": (var_attrs.get(found) or {}).get("units"),
                "long_name": (var_attrs.get(found) or {}).get("long_name"),
                "status": "AVAILABLE",
            }
    return {"mapping": mapped, "missing_preferred": missing}


def detect_overlaps(file_metas: list[dict[str, Any]]) -> list[dict[str, Any]]:
    """Detect temporal overlaps between files (same grid assumed for archive)."""
    intervals = []
    for meta in file_metas:
        cov = meta.get("coverage_utc") or {}
        if not cov.get("start") or not cov.get("end"):
            continue
        intervals.append(
            {
                "path": meta["path"],
                "start": pd.Timestamp(cov["start"]),
                "end": pd.Timestamp(cov["end"]),
            }
        )
    intervals.sort(key=lambda x: (x["start"], x["path"]))
    overlaps = []
    for i in range(len(intervals)):
        for j in range(i + 1, len(intervals)):
            a, b = intervals[i], intervals[j]
            if b["start"] > a["end"]:
                break
            if b["start"] <= a["end"]:
                overlaps.append(
                    {
                        "file_a": a["path"],
                        "file_b": b["path"],
                        "overlap_start": str(max(a["start"], b["start"])),
                        "overlap_end": str(min(a["end"], b["end"])),
                        "resolution": "prefer lexicographically first path after sort; drop duplicate (station_id, timestamp)",
                    }
                )
    return overlaps


def build_inventory(root: str | Path | None = None, write: bool = True) -> dict[str, Any]:
    files = discover_era5_files(root)
    LOGGER.info("Discovered %s ERA5 NetCDF path(s) under archive", len(files))
    metas = []
    union_vars: set[str] = set()
    attrs_union: dict[str, dict] = {}
    for path in files:
        try:
            meta = inspect_file(path)
            metas.append(meta)
            union_vars.update(meta["variables_union"])
            attrs_union.update(meta.get("variable_attrs") or {})
            LOGGER.info("Inspected %s vars=%s", path.name, meta["variables_union"])
        except Exception as exc:  # noqa: BLE001
            LOGGER.exception("Failed to inspect %s: %s", path, exc)
            metas.append({"path": str(path), "error": str(exc)})

    mapping = map_preferred_variables(union_vars, attrs_union)
    overlaps = detect_overlaps([m for m in metas if "error" not in m and m.get("coverage_utc")])

    starts = [m["coverage_utc"]["start"] for m in metas if m.get("coverage_utc", {}).get("start")]
    ends = [m["coverage_utc"]["end"] for m in metas if m.get("coverage_utc", {}).get("end")]
    grids = [m.get("grid") for m in metas if m.get("grid")]

    inventory = {
        "archive_root": str(resolve_path(root or ERA5_ARCHIVE_REL)),
        "n_files": len(files),
        "files": metas,
        "variables_union": sorted(union_vars),
        "preferred_variable_mapping": mapping,
        "overlaps": overlaps,
        "coverage_utc": {
            "start": min(starts) if starts else None,
            "end": max(ends) if ends else None,
        },
        "spatial_summary": grids[0] if grids else None,
        "notes": [
            "Raw files under data/raw/era5_Data are authoritative and never moved/renamed.",
            "CDS ZIP-wrapped .nc files are opened via data/cache/era5_unwrap/.",
            "Duplicate (station_id, timestamp) rows are resolved deterministically after extract.",
        ],
    }
    if write:
        out_dir = resolve_path(ERA5_PROCESSED_REL)
        out_dir.mkdir(parents=True, exist_ok=True)
        save_json(inventory, out_dir / "inventory.json")
        save_json(mapping, out_dir / "variable_mapping.json")
        LOGGER.info("Wrote ERA5 inventory → %s", out_dir / "inventory.json")
    return inventory

"""Extract station-hour ERA5 series from the multi-year NetCDF archive."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd
import xarray as xr

from src.config import resolve_path
from src.era5 import ERA5_PROCESSED_REL, OUTPUT_BASE_COLUMNS
from src.era5.discovery import build_inventory, discover_era5_files, map_preferred_variables
from src.era5.grid import build_station_grid_map, load_station_grid_map
from src.era5.io import close_all, open_era5_datasets
from src.utils import ensure_ist, save_json, setup_logging, write_parquet

LOGGER = setup_logging("era5.extract")


def _relative_humidity(temp_c: np.ndarray, dewpoint_c: np.ndarray) -> np.ndarray:
    """Magnus approximation; returns NaN where inputs invalid."""
    sat = 6.112 * np.exp((17.67 * temp_c) / (temp_c + 243.5))
    act = 6.112 * np.exp((17.67 * dewpoint_c) / (dewpoint_c + 243.5))
    with np.errstate(divide="ignore", invalid="ignore"):
        rh = 100.0 * act / sat
    return np.clip(rh, 0.0, 100.0)


def _convert_series(name: str, values: np.ndarray, units: str | None) -> tuple[str, np.ndarray]:
    """Convert raw NetCDF values to project feature units (canonical base names)."""
    units = (units or "").strip()
    if name == "t2m":
        out = values - 273.15 if (not units or units == "K" or "kelvin" in units.lower()) else values
        return "temperature", out.astype(float)
    if name == "d2m":
        # Only emitted when d2m exists — never fabricated.
        out = values - 273.15 if (not units or units == "K" or "kelvin" in units.lower()) else values
        return "dewpoint_temperature", out.astype(float)
    if name == "u10":
        return "wind_u", values.astype(float)
    if name == "v10":
        return "wind_v", values.astype(float)
    if name == "blh":
        return "boundary_layer_height", values.astype(float)
    if name == "sp":
        return "surface_pressure", values.astype(float)
    if name == "tp":
        scale = 1000.0 if (not units or units == "m" or units.lower().startswith("m")) else 1.0
        return "precipitation", (values * scale).astype(float)
    if name == "ssrd":
        if "J" in (units or "J"):
            return "solar_radiation", (values / 3600.0).astype(float)
        return "solar_radiation", values.astype(float)
    if name == "tcc":
        if units in ("(0 - 1)", "1", "") or "0 - 1" in (units or ""):
            return "cloud_cover", (values * 100.0).astype(float)
        return "cloud_cover", values.astype(float)
    return name, values.astype(float)


def _extract_from_dataset(
    ds: xr.Dataset,
    grid_map: pd.DataFrame,
    var_map: dict[str, str],
) -> pd.DataFrame:
    """Extract mapped variables at station grid indices from one dataset member."""
    mapped = grid_map[grid_map["mapped"]].copy()
    if mapped.empty:
        return pd.DataFrame()

    tname = "valid_time" if "valid_time" in ds.coords or "valid_time" in ds.variables else "time"
    times = pd.to_datetime(np.asarray(ds[tname].values), utc=True)
    lat_name = "latitude" if "latitude" in ds.coords else "lat"
    lon_name = "longitude" if "longitude" in ds.coords else "lon"

    i_idx = xr.DataArray(mapped["grid_i"].to_numpy(), dims="station")
    j_idx = xr.DataArray(mapped["grid_j"].to_numpy(), dims="station")
    station_ids = mapped["station_id"].to_numpy()
    era5_lats = mapped["era5_lat"].to_numpy()
    era5_lons = mapped["era5_lon"].to_numpy()

    n_t = len(times)
    n_s = len(station_ids)
    data: dict[str, np.ndarray] = {
        "station_id": np.repeat(station_ids, n_t),
        "timestamp": np.tile(times, n_s),
        "era5_lat": np.repeat(era5_lats, n_t),
        "era5_lon": np.repeat(era5_lons, n_t),
    }

    # Build (station, time) then reshape to long — extract as (time, station)
    for preferred, nc_name in var_map.items():
        if nc_name not in ds.data_vars:
            continue
        da = ds[nc_name]
        units = da.attrs.get("units")
        # Expect dims (time, lat, lon)
        extracted = da.isel({lat_name: i_idx, lon_name: j_idx})
        # extracted dims: (time, station) or (station, time)
        vals = np.asarray(extracted.transpose(tname, "station").values, dtype=float)
        # vals shape (n_t, n_s) → column-major station blocks of time
        flat = vals.reshape(n_t, n_s).T.reshape(-1)
        feat_name, converted = _convert_series(preferred, flat, units)
        data[feat_name] = converted

    return pd.DataFrame(data)


def extract_station_hourly(
    archive_root: str | Path | None = None,
    inventory: dict[str, Any] | None = None,
) -> pd.DataFrame:
    """Extract all archive files to a station-hour table (IST timestamps)."""
    inventory = inventory or build_inventory(archive_root, write=True)
    mapping = inventory["preferred_variable_mapping"]["mapping"]
    var_map = {
        k: v["netcdf_variable"]
        for k, v in mapping.items()
        if v.get("netcdf_variable")
    }
    LOGGER.info("ERA5 extract variable map: %s", var_map)
    if "d2m" not in var_map:
        LOGGER.warning(
            "ERA5 dewpoint (d2m) unavailable — dewpoint/RH will NOT be fabricated"
        )

    grid_map = build_station_grid_map(archive_root, write=True)
    files = discover_era5_files(archive_root)
    parts: list[pd.DataFrame] = []
    for path in files:
        datasets = open_era5_datasets(path)
        try:
            # Merge instant + accum members for the same month file on timestamp
            member_frames: list[pd.DataFrame] = []
            for member_name, ds in datasets:
                frame = _extract_from_dataset(ds, grid_map, var_map)
                if not frame.empty:
                    frame["_source_file"] = str(path.as_posix())
                    frame["_source_member"] = member_name
                    member_frames.append(frame)
            if not member_frames:
                continue
            merged = member_frames[0]
            for extra in member_frames[1:]:
                keys = ["station_id", "timestamp"]
                value_cols = [
                    c
                    for c in extra.columns
                    if c not in keys + ["era5_lat", "era5_lon", "_source_file", "_source_member"]
                ]
                merged = merged.merge(
                    extra[keys + value_cols],
                    on=keys,
                    how="outer",
                    suffixes=("", "_dup"),
                )
                for c in value_cols:
                    dup = f"{c}_dup"
                    if dup in merged.columns:
                        if c in merged.columns:
                            merged[c] = merged[c].combine_first(merged[dup])
                        else:
                            merged[c] = merged[dup]
                        merged.drop(columns=[dup], inplace=True)
                # Prefer first member's lat/lon
                for c in ("era5_lat", "era5_lon"):
                    if f"{c}_dup" in merged.columns:
                        merged.drop(columns=[f"{c}_dup"], inplace=True)
            parts.append(merged)
            LOGGER.info("Extracted %s → %s rows", path.name, f"{len(merged):,}")
        finally:
            close_all(datasets)

    if not parts:
        return pd.DataFrame(columns=OUTPUT_BASE_COLUMNS)

    out = pd.concat(parts, ignore_index=True)
    out["timestamp"] = ensure_ist(out["timestamp"]).dt.floor("h")

    # Derived meteorology (canonical wind_u / wind_v)
    if "wind_u" in out.columns and "wind_v" in out.columns:
        out["wind_speed"] = np.sqrt(out["wind_u"] ** 2 + out["wind_v"] ** 2)
        out["wind_direction"] = (np.degrees(np.arctan2(-out["wind_u"], -out["wind_v"])) + 360) % 360
    else:
        out["wind_speed"] = np.nan
        out["wind_direction"] = np.nan

    # Never fabricate dewpoint / RH when d2m is absent
    if "temperature" in out.columns and "dewpoint_temperature" in out.columns:
        out["relative_humidity"] = _relative_humidity(
            out["temperature"].to_numpy(dtype=float),
            out["dewpoint_temperature"].to_numpy(dtype=float),
        )
    else:
        LOGGER.info("Skipping RH — dewpoint unavailable (do not fabricate)")

    # Drop all-NaN optional columns if somehow present empty
    for optional in ("dewpoint_temperature", "relative_humidity"):
        if optional in out.columns and out[optional].isna().all():
            out.drop(columns=[optional], inplace=True)

    # Deterministic duplicate resolution: sort by source path then keep first
    out = out.sort_values(["station_id", "timestamp", "_source_file"]).drop_duplicates(
        subset=["station_id", "timestamp"], keep="first"
    )
    out = out.sort_values(["station_id", "timestamp"]).reset_index(drop=True)
    return out

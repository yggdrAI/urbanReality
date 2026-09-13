"""Audit canonical ERA5 NetCDF format from existing 2023/2024/2025 archive files.

Does not modify raw files. Writes reports/era5_readiness/canonical_format.json.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.era5.io import close_all, is_zip_wrapped_nc, open_era5_datasets  # noqa: E402
from src.utils import save_json  # noqa: E402

SAMPLES = [
    "data/raw/era5_Data/era5_ncr_2023/era5_ncr_2023_01.nc",
    "data/raw/era5_Data/era5_ncr_2023/era5_ncr_2023_06.nc",
    "data/raw/era5_Data/era5_ncr_2024/era5_ncr_2024_01.nc",
    "data/raw/era5_Data/era5_ncr_2024/era5_ncr_2024_12.nc",
    "data/raw/era5_Data/era5_ncr_2025/era5_ncr_2025_07.nc",
    "data/raw/era5_Data/era5_ncr_2025/era5_ncr_2025_12.nc",
]


def inspect_one(rel: str) -> dict:
    path = ROOT / rel
    if not path.exists():
        return {"path": rel, "error": "missing"}
    datasets = open_era5_datasets(path)
    members = []
    try:
        for name, ds in datasets:
            tname = "valid_time" if "valid_time" in ds.coords or "valid_time" in ds.variables else "time"
            times = pd.to_datetime(np.asarray(ds[tname].values), utc=True)
            lat = np.asarray(ds["latitude"].values, dtype=float)
            lon = np.asarray(ds["longitude"].values, dtype=float)
            vars_meta = {}
            for v in ds.data_vars:
                da = ds[v]
                vars_meta[v] = {
                    "dims": list(da.dims),
                    "shape": list(da.shape),
                    "dtype": str(da.dtype),
                    "units": da.attrs.get("units"),
                    "long_name": da.attrs.get("long_name"),
                    "standard_name": da.attrs.get("standard_name"),
                    "fill_value": da.attrs.get("_FillValue", da.attrs.get("missing_value")),
                }
            # encoding hints
            encoding = {}
            for v in list(ds.data_vars)[:3]:
                enc = dict(ds[v].encoding) if hasattr(ds[v], "encoding") else {}
                encoding[v] = {k: (str(enc[k]) if not isinstance(enc[k], (int, float, str, bool, type(None))) else enc[k]) for k in list(enc)[:12]}
            members.append(
                {
                    "member": name,
                    "time_coord": tname,
                    "n_times": int(len(times)),
                    "time_first_utc": str(times[0]),
                    "time_last_utc": str(times[-1]),
                    "time_step_hours": float((times[1] - times[0]) / pd.Timedelta(hours=1)) if len(times) > 1 else None,
                    "latitude": {
                        "min": float(lat.min()),
                        "max": float(lat.max()),
                        "n": int(len(lat)),
                        "step_deg": float(abs(lat[1] - lat[0])) if len(lat) > 1 else None,
                        "order": "descending" if lat[0] > lat[-1] else "ascending",
                        "values_head": [float(x) for x in lat[:3]],
                        "values_tail": [float(x) for x in lat[-3:]],
                    },
                    "longitude": {
                        "min": float(lon.min()),
                        "max": float(lon.max()),
                        "n": int(len(lon)),
                        "step_deg": float(abs(lon[1] - lon[0])) if len(lon) > 1 else None,
                        "order": "descending" if lon[0] > lon[-1] else "ascending",
                        "values_head": [float(x) for x in lon[:3]],
                        "values_tail": [float(x) for x in lon[-3:]],
                    },
                    "bbox_n_w_s_e": [float(lat.max()), float(lon.min()), float(lat.min()), float(lon.max())],
                    "variables": vars_meta,
                    "sizes": {k: int(v) for k, v in ds.sizes.items()},
                    "encoding_sample": encoding,
                }
            )
    finally:
        close_all(datasets)
    return {
        "path": rel.replace("\\", "/"),
        "size_bytes": int(path.stat().st_size),
        "container": "cds_zip_wrapped_nc" if is_zip_wrapped_nc(path) else "netcdf",
        "members": members,
    }


def synthesize_canonical(samples: list[dict]) -> dict:
    ok = [s for s in samples if "error" not in s]
    all_vars = set()
    for s in ok:
        for m in s["members"]:
            all_vars.update(m["variables"].keys())
    ref = ok[0]["members"][0] if ok else {}
    return {
        "canonical_source_samples": [s["path"] for s in ok],
        "container": "cds_zip_wrapped_nc (instant + accum members)",
        "expected_members": [
            "data_stream-oper_stepType-instant.nc",
            "data_stream-oper_stepType-accum.nc",
        ],
        "variables_union": sorted(all_vars),
        "instant_variables": ["t2m", "u10", "v10", "sp", "tcc", "blh"],
        "accum_variables": ["tp", "ssrd"],
        "cds_variable_names": [
            "2m_temperature",
            "10m_u_component_of_wind",
            "10m_v_component_of_wind",
            "surface_pressure",
            "total_cloud_cover",
            "boundary_layer_height",
            "total_precipitation",
            "surface_solar_radiation_downwards",
        ],
        "note_d2m": "2m_dewpoint_temperature (d2m) is NOT present in the canonical archive; do not require it for structural compatibility.",
        "time": {
            "coordinate": "valid_time",
            "convention": "UTC hourly",
            "resolution": "1 hour",
        },
        "grid": {
            "latitude_range": [27.0, 31.0],
            "longitude_range": [74.0, 80.0],
            "spacing_deg": 0.25,
            "n_lat": 17,
            "n_lon": 25,
            "latitude_order": ref.get("latitude", {}).get("order", "descending"),
            "longitude_order": ref.get("longitude", {}).get("order", "ascending"),
            "cds_area_n_w_s_e": [31.0, 74.0, 27.0, 80.0],
        },
        "product": "reanalysis-era5-single-levels",
        "product_type": "reanalysis",
        "data_format": "netcdf",
        "engine": "netCDF4 via xarray (after ZIP unwrap to cache)",
        "filename_pattern": "data/raw/era5_Data/era5_ncr_{YYYY}/era5_ncr_{YYYY}_{MM}.nc",
    }


def main() -> None:
    samples = [inspect_one(p) for p in SAMPLES]
    payload = {
        "samples": samples,
        "canonical": synthesize_canonical(samples),
    }
    out = ROOT / "reports" / "era5_readiness" / "canonical_format.json"
    save_json(payload, out)
    print(json.dumps(payload["canonical"], indent=2))
    print("Wrote", out)


if __name__ == "__main__":
    main()

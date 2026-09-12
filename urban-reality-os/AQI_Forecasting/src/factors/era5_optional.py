"""Optional ERA5 Nov-2024 features (PBL). Does not replace primary weather.

Coverage is limited to 2024-11-01 → 2024-11-30. Outside that window features are
NaN with ``era5_coverage_flag=0`` — never fabricated. Leave NaNs for train-time
median fill; do not use full-series median here.
"""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from src.config import resolve_path, station_index
from src.utils import ensure_ist, setup_logging

LOGGER = setup_logging("factors.era5_optional")

PBL_NC = "data/raw/weather/era5_pbl_2024_nov.nc"


def _nearest_grid_indices(lats: np.ndarray, lons: np.ndarray, lat: float, lon: float) -> tuple[int, int]:
    i = int(np.argmin(np.abs(lats - lat)))
    j = int(np.argmin(np.abs(lons - lon)))
    return i, j


def load_era5_pbl_station_hourly() -> pd.DataFrame:
    """Extract hourly PBL at each yaml station nearest ERA5 grid cell (IST)."""
    path = resolve_path(PBL_NC)
    if not path.exists():
        LOGGER.warning("ERA5 PBL file missing: %s", path)
        return pd.DataFrame(columns=["station_id", "timestamp", "era5_pbl_height", "era5_coverage_flag"])

    import xarray as xr

    ds = xr.open_dataset(path)
    try:
        blh = ds["blh"]
        grid_lat = ds["latitude"].values.astype(float)
        grid_lon = ds["longitude"].values.astype(float)
        times = pd.to_datetime(ds["valid_time"].values, utc=True)
        meta = station_index()
        parts = []
        for sid, m in meta.items():
            lat = float(m["latitude"])
            lon = float(m["longitude"])
            i, j = _nearest_grid_indices(grid_lat, grid_lon, lat, lon)
            series = blh.isel(latitude=i, longitude=j).values.astype(float)
            parts.append(
                pd.DataFrame(
                    {
                        "station_id": sid,
                        "timestamp": times,
                        "era5_pbl_height": series,
                        "era5_coverage_flag": 1.0,
                        "era5_grid_lat": float(grid_lat[i]),
                        "era5_grid_lon": float(grid_lon[j]),
                    }
                )
            )
        out = pd.concat(parts, ignore_index=True)
        out["timestamp"] = ensure_ist(out["timestamp"]).dt.floor("h")
        return out
    finally:
        ds.close()


def add_era5_optional_features(df: pd.DataFrame) -> pd.DataFrame:
    """Join Nov-2024 ERA5 PBL; primary Open-Meteo/yearly weather unchanged.

    Precipitation already comes from the primary weather archive — ERA5 precip
    is not duplicated here (would be redundant and same limited window).
    """
    out = df.copy()
    era = load_era5_pbl_station_hourly()
    if era.empty:
        out["era5_pbl_height"] = np.nan
        out["era5_coverage_flag"] = 0.0
        out["era5_data_status"] = "UNAVAILABLE"
        return out

    keep = ["station_id", "timestamp", "era5_pbl_height", "era5_coverage_flag"]
    merged = out.merge(era[keep], on=["station_id", "timestamp"], how="left", suffixes=("", "_era"))
    if "era5_coverage_flag" not in merged.columns:
        merged["era5_coverage_flag"] = 0.0
    merged["era5_coverage_flag"] = merged["era5_coverage_flag"].fillna(0.0)
    # Prefer ERA5 PBL when covered; otherwise keep existing pbl_height (Open-Meteo / bundled)
    if "pbl_height" in merged.columns:
        merged["pbl_height"] = merged["pbl_height"].where(
            merged["era5_coverage_flag"] < 0.5,
            merged["era5_pbl_height"].where(merged["era5_pbl_height"].notna(), merged["pbl_height"]),
        )
    else:
        merged["pbl_height"] = merged["era5_pbl_height"]
    merged["era5_data_status"] = np.where(merged["era5_coverage_flag"] > 0.5, "PARTIAL_NOV2024", "OUT_OF_COVERAGE")
    n_cov = int((merged["era5_coverage_flag"] > 0.5).sum())
    LOGGER.info(
        "ERA5 PBL join: covered_rows=%s / %s (Nov 2024 only; elsewhere NaN/flag=0)",
        f"{n_cov:,}",
        f"{len(merged):,}",
    )
    return merged


def write_era5_coverage_note(path: Path | None = None) -> Path:
    path = path or resolve_path("reports/era5_optional_coverage.json")
    path.parent.mkdir(parents=True, exist_ok=True)
    import json

    payload = {
        "source": PBL_NC,
        "variables_used": ["blh → era5_pbl_height / pbl_height when covered"],
        "variables_skipped": [
            "tp (precip) — redundant with primary weather precipitation",
            "t2m/d2m/u10/v10/sp — redundant with primary weather",
        ],
        "coverage": "2024-11-01 .. 2024-11-30 hourly",
        "leakage": "same-time or past ERA5 only; no future shift; out-of-window = NaN + flag 0",
        "role": "optional secondary feature experiment — not sole weather source",
    }
    path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    return path

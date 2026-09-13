"""Quality-control checks for ERA5 station features."""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from src.utils import setup_logging

LOGGER = setup_logging("era5.qc")


def run_era5_qc(df: pd.DataFrame, grid_map: pd.DataFrame | None = None) -> dict[str, Any]:
    """Automated QC; does not silently fill large gaps."""
    report: dict[str, Any] = {"n_rows": int(len(df)), "checks": {}, "warnings": [], "errors": []}
    if df.empty:
        report["errors"].append("empty_era5_frame")
        return report

    # Duplicate timestamps per station
    dup = int(df.duplicated(subset=["station_id", "timestamp"]).sum())
    report["checks"]["duplicate_station_timestamps"] = dup
    if dup:
        report["errors"].append(f"duplicate_station_timestamps={dup}")

    # Missing timestamps (hourly continuity per station) — sample stats
    gaps = []
    for sid, g in df.groupby("station_id"):
        ts = g["timestamp"].sort_values()
        if len(ts) < 2:
            continue
        delta = ts.diff().dt.total_seconds().dropna() / 3600.0
        missing_hours = int((delta[delta > 1.5] - 1).clip(lower=0).sum())
        if missing_hours:
            gaps.append({"station_id": sid, "approx_missing_hours": missing_hours})
    report["checks"]["stations_with_time_gaps"] = len(gaps)
    report["checks"]["time_gap_examples"] = gaps[:10]

    # Lat/lon validity
    if grid_map is not None and not grid_map.empty:
        bad = grid_map[
            (~grid_map["mapped"])
            | ~np.isfinite(grid_map["station_lat"])
            | ~np.isfinite(grid_map["station_lon"])
        ]
        report["checks"]["unmapped_stations"] = bad["station_id"].tolist()
        if len(bad):
            report["warnings"].append(f"unmapped_stations={len(bad)}")

    # Impossible weather values (canonical + legacy column names)
    impossible = {}
    tcol = next(
        (c for c in ("era5_temperature", "temperature", "era5_temperature_c", "temperature_c") if c in df.columns),
        None,
    )
    if tcol:
        bad_t = int(((df[tcol] < -40) | (df[tcol] > 55)).sum())
        impossible["temperature_out_of_range"] = bad_t
    wcol = next((c for c in ("era5_wind_speed", "wind_speed") if c in df.columns), None)
    if wcol:
        impossible["negative_wind_speed"] = int((df[wcol] < 0).sum())
    pcol = next(
        (c for c in ("era5_precipitation", "precipitation", "era5_precipitation_mm", "precipitation_mm") if c in df.columns),
        None,
    )
    if pcol:
        impossible["negative_precip"] = int((df[pcol] < 0).sum())
    bcol = next(
        (c for c in ("era5_boundary_layer_height", "boundary_layer_height") if c in df.columns),
        None,
    )
    if bcol:
        impossible["negative_blh"] = int((df[bcol] < 0).sum())
    report["checks"]["impossible_values"] = impossible
    for k, v in impossible.items():
        if v:
            report["warnings"].append(f"{k}={v}")

    # Missingness by column
    miss = {c: float(df[c].isna().mean()) for c in df.columns if c not in ("station_id", "timestamp")}
    report["checks"]["missing_fraction_by_column"] = miss
    high = {c: f for c, f in miss.items() if f > 0.2 and not str(c).endswith("_note")}
    report["checks"]["high_missingness_gt_20pct"] = high
    if high:
        report["warnings"].append(f"high_missingness_columns={list(high)}")

    # Imputation policy (documentation only — no silent fill here)
    report["imputation_policy"] = {
        "build_stage": "No gap filling of multi-hour ERA5 holes; missing hours remain absent rows or NaN.",
        "train_stage": "Existing train.py train-only median fill may apply to residual NaNs when models train.",
        "forbidden": "Do not invent ERA5 observations or forward-fill across multi-day gaps at extract time.",
    }
    report["leakage_policy"] = {
        "rule": "Causal lags/rolling only; never use future ERA5 hours as features for origin time t.",
        "timestamps": "ERA5 valid_time treated as UTC then converted to Asia/Kolkata and floored to hour.",
    }
    LOGGER.info("ERA5 QC: errors=%s warnings=%s", len(report["errors"]), len(report["warnings"]))
    return report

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

    # Impossible weather values
    impossible = {}
    if "temperature_c" in df.columns or "era5_temperature_c" in df.columns:
        col = "era5_temperature_c" if "era5_temperature_c" in df.columns else "temperature_c"
        bad_t = int(((df[col] < -40) | (df[col] > 55)).sum())
        impossible["temperature_c_out_of_range"] = bad_t
    if "wind_speed" in df.columns or "era5_wind_speed" in df.columns:
        col = "era5_wind_speed" if "era5_wind_speed" in df.columns else "wind_speed"
        bad_w = int((df[col] < 0).sum())
        impossible["negative_wind_speed"] = bad_w
    if "precipitation_mm" in df.columns or "era5_precipitation_mm" in df.columns:
        col = "era5_precipitation_mm" if "era5_precipitation_mm" in df.columns else "precipitation_mm"
        bad_p = int((df[col] < 0).sum())
        impossible["negative_precip"] = bad_p
    if "boundary_layer_height" in df.columns or "era5_boundary_layer_height" in df.columns:
        col = "era5_boundary_layer_height" if "era5_boundary_layer_height" in df.columns else "boundary_layer_height"
        bad_b = int((df[col] < 0).sum())
        impossible["negative_blh"] = bad_b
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

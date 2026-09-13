"""Prepare comparable ERA5 ablation configs A/B/C on the SIH experiment window.

CRITICAL: A/B/C must share identical rows (common ERA5-covered period within
2021–2025). Does NOT train production models.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.config import load_config, resolve_path  # noqa: E402
from src.era5.experiment import filter_experiment_window, load_era5_experiment_config  # noqa: E402
from src.splits import chronological_split  # noqa: E402
from src.utils import ensure_ist, save_json, setup_logging  # noqa: E402

LOGGER = setup_logging("prepare_era5_ablation")

HORIZONS = [1, 6, 24]

SPATIAL_PREFIXES = (
    "upwind_",
    "neighbor_",
    "regional_",
    "dispersion_",
    "stagnation_",
    "inversion_",
    "stability_",
    "pollution_gradient",
    "fire_",
    "firms_",
    "traffic_",
    "industry_",
    "construction_",
    "dust_",
    "road_",
)


def _feature_cols(df: pd.DataFrame) -> list[str]:
    blocked = {"timestamp", "station_id", "station_name", "location_id", "location_name"}
    cols = []
    for c in df.columns:
        if c in blocked or str(c).startswith("target_"):
            continue
        if df[c].dtype.kind in "biufc":
            cols.append(c)
    return cols


def classify(cols: list[str]) -> dict[str, list[str]]:
    era5 = [c for c in cols if str(c).startswith("era5_")]
    # Baseline = non-era5 (includes spatial already in table)
    baseline_all = [c for c in cols if c not in era5]
    # A: pollution + temporal + existing spatial already in baseline pool, WITHOUT era5
    a = list(baseline_all)
    # B: A + era5
    b = sorted(set(a) | set(era5))
    # C: same as B for current tables where spatial already sits in baseline;
    #    keep explicit union for documentation / future tables without spatial in A.
    spatial = [c for c in cols if any(str(c).startswith(p) or p in str(c) for p in SPATIAL_PREFIXES)]
    c = sorted(set(b) | set(spatial))
    return {
        "A_existing_baseline": a,
        "B_baseline_plus_era5": b,
        "C_full_baseline_era5_spatial": c,
        "_spatial_detected": spatial,
        "_era5_detected": era5,
    }


def main() -> None:
    cfg = load_config()
    exp = load_era5_experiment_config()
    candidates = [
        resolve_path("data/processed/era5/training_table_with_era5.parquet"),
        resolve_path(cfg["paths"]["processed_dir"]) / "model_table.parquet",
    ]
    path = next((p for p in candidates if p.exists()), None)
    if path is None:
        raise FileNotFoundError("No training/model table found for ablation prep")

    df = pd.read_parquet(path)
    df["timestamp"] = ensure_ist(df["timestamp"])
    n_full = len(df)

    # Restrict to experiment window
    df_win = filter_experiment_window(df)
    # Common ERA5-covered rows only (fair A/B/C)
    if "era5_archive_coverage_flag" in df_win.columns:
        df_common = df_win[df_win["era5_archive_coverage_flag"].fillna(0) > 0.5].copy()
        coverage_col = "era5_archive_coverage_flag"
    elif "era5_temperature" in df_win.columns:
        df_common = df_win[df_win["era5_temperature"].notna()].copy()
        coverage_col = "era5_temperature.notna"
    elif "era5_wind_speed" in df_win.columns:
        df_common = df_win[df_win["era5_wind_speed"].notna()].copy()
        coverage_col = "era5_wind_speed.notna"
    else:
        df_common = df_win.copy()
        coverage_col = "none_available"

    cols = _feature_cols(df_common if len(df_common) else df_win)
    sets = classify(cols)
    era5_n = len(sets.pop("_era5_detected"))
    spatial_n = len(sets.pop("_spatial_detected"))

    split = chronological_split(df_common) if len(df_common) > 100 else None

    payload = {
        "source_table": str(path),
        "n_rows_full_table": int(n_full),
        "n_rows_experiment_window": int(len(df_win)),
        "n_rows_common_era5_covered": int(len(df_common)),
        "common_row_filter": coverage_col,
        "era5_experiment": {
            "start": exp["start_date"],
            "end": exp["end_date"],
            "intentionally_excluded_years": exp["intentionally_excluded_years"],
        },
        "timestamp_start": str(df_common["timestamp"].min()) if len(df_common) else None,
        "timestamp_end": str(df_common["timestamp"].max()) if len(df_common) else None,
        "n_stations": int(df_common["station_id"].nunique()) if "station_id" in df_common.columns and len(df_common) else None,
        "horizons": HORIZONS,
        "split": "chronological_split (src.splits) — identical for A/B/C on common rows",
        "split_cutoffs": (
            {
                "cutoff_train": str(split.cutoff_train),
                "cutoff_valid": str(split.cutoff_valid),
                "n_train": int(len(split.train)),
                "n_valid": int(len(split.valid)),
                "n_test": int(len(split.test)),
            }
            if split
            else None
        ),
        "metrics": ["mae", "rmse", "r2", "mape"],
        "n_era5_features_available": era5_n,
        "n_spatial_features_detected": spatial_n,
        "sets": {k: {"n_features": len(v), "features": v} for k, v in sets.items()},
        "fairness_rule": (
            "A, B, and C MUST be evaluated on the SAME common ERA5-covered rows "
            "inside 2021–2025. Do NOT compare A on 2019–2025 against B on 2021–2025."
        ),
        "run_command": (
            "python scripts/evaluate_era5_ablation.py --horizons 1 6 24 --max-rows 0 --common-era5-rows"
        ),
        "note": (
            "This prepares comparable feature sets only. Do NOT claim production accuracy "
            "until A/B/C are trained/evaluated on the SAME chronological test period."
        ),
        "production_retrain_blocked_until": "full_ABC_ablation_and_explicit_approval",
    }
    out = ROOT / "reports/era5_readiness/ablation_prep.json"
    save_json(payload, out)
    pd.DataFrame([{"set": k, "n_features": len(v)} for k, v in sets.items()]).to_csv(
        ROOT / "reports/era5_readiness/ablation_prep_counts.csv", index=False
    )
    print(json.dumps({k: payload["sets"][k]["n_features"] for k in payload["sets"]}, indent=2))
    print("common_rows", payload["n_rows_common_era5_covered"])
    print("Wrote", out)


if __name__ == "__main__":
    main()

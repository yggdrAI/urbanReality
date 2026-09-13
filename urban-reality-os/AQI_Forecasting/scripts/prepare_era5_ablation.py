"""Prepare comparable ERA5 ablation configs A/B/C (does NOT train production models).

A — existing baseline features (no era5_*)
B — baseline + era5_*
C — baseline + era5_* + spatial/dispersion prefixes

Same horizons, chronological split protocol, metrics. Writes config + dry-run column counts.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.config import load_config, resolve_path  # noqa: E402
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
    spatial = [c for c in cols if any(str(c).startswith(p) or p in str(c) for p in SPATIAL_PREFIXES)]
    baseline = [c for c in cols if c not in era5]
    # A: baseline without era5 (already)
    a = [c for c in baseline if c not in era5]
    b = sorted(set(a) | set(era5))
    c = sorted(set(b) | set(spatial))
    # Ensure spatial that were in baseline stay in A
    return {
        "A_existing_baseline": a,
        "B_baseline_plus_era5": b,
        "C_full_baseline_era5_spatial": c,
    }


def main() -> None:
    cfg = load_config()
    # Prefer training table with ERA5 if present; else model_table
    candidates = [
        resolve_path("data/processed/era5/training_table_with_era5.parquet"),
        resolve_path(cfg["paths"]["processed_dir"]) / "model_table.parquet",
    ]
    path = next((p for p in candidates if p.exists()), None)
    if path is None:
        raise FileNotFoundError("No training/model table found for ablation prep")

    df = pd.read_parquet(path)
    df["timestamp"] = ensure_ist(df["timestamp"])
    cols = _feature_cols(df)
    sets = classify(cols)
    era5_n = len([c for c in cols if str(c).startswith("era5_")])

    payload = {
        "source_table": str(path),
        "n_rows": int(len(df)),
        "timestamp_start": str(df["timestamp"].min()),
        "timestamp_end": str(df["timestamp"].max()),
        "n_stations": int(df["station_id"].nunique()) if "station_id" in df.columns else None,
        "horizons": HORIZONS,
        "split": "chronological_split (src.splits) — identical for A/B/C",
        "metrics": ["mae", "rmse", "r2", "mape"],
        "n_era5_features_available": era5_n,
        "sets": {k: {"n_features": len(v), "features": v} for k, v in sets.items()},
        "run_command": (
            "python scripts/evaluate_era5_ablation.py --horizons 1 6 24 --max-rows 0 "
            "# after archive complete + rebuild; or use src.ablation after full FE rebuild"
        ),
        "note": (
            "This prepares comparable feature sets only. Do NOT claim production accuracy "
            "until A/B/C are trained/evaluated on the SAME chronological test period."
        ),
        "production_retrain_blocked_until": "archive_complete_and_validation_ready_to_rebuild_features",
    }
    out = ROOT / "reports/era5_readiness/ablation_prep.json"
    save_json(payload, out)
    # slim csv of counts
    pd.DataFrame(
        [{"set": k, "n_features": len(v)} for k, v in sets.items()]
    ).to_csv(ROOT / "reports/era5_readiness/ablation_prep_counts.csv", index=False)
    print(json.dumps({k: payload["sets"][k]["n_features"] for k in payload["sets"]}, indent=2))
    print("Wrote", out)


if __name__ == "__main__":
    main()

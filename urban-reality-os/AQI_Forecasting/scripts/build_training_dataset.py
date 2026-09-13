"""Merge processed ERA5 features into a training table (does not retrain models).

Default: left-join ``data/processed/era5/station_hourly.parquet`` onto
``data/processed/hourly_station.parquet`` and write
``data/processed/era5/training_table_with_era5.parquet``.

Optionally rebuild the full multifactor ``model_table`` via feature engineering
(``--rebuild-features``) — expensive; off by default.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import pandas as pd

from src.config import load_config, resolve_path
from src.era5 import ERA5_PROCESSED_REL
from src.era5.join import (
    add_era5_archive_features,
    assert_era5_compatible,
    era5_features_available,
    era5_station_hourly_path,
)
from src.utils import ensure_ist, save_json, setup_logging, write_parquet

LOGGER = setup_logging("build_training_dataset")


def build_training_dataset(rebuild_features: bool = False) -> Path:
    if not era5_features_available():
        raise FileNotFoundError(
            f"Processed ERA5 features missing at {era5_station_hourly_path()}. "
            "Run: python scripts/build_era5_features.py"
        )

    cfg = load_config()
    out_dir = resolve_path(ERA5_PROCESSED_REL)
    out_dir.mkdir(parents=True, exist_ok=True)

    if rebuild_features:
        LOGGER.info("Rebuilding full model_table with ERA5 join inside assemble…")
        from src.feature_engineering import build_feature_table

        table = build_feature_table()
        out = out_dir / "model_table_with_era5.parquet"
        write_parquet(table, out)
        # Compatibility check against saved production feature list if present
        feat_list_path = resolve_path(cfg["paths"]["processed_dir"]) / "feature_columns.json"
        if feat_list_path.exists():
            want = json.loads(feat_list_path.read_text(encoding="utf-8"))
            # Only assert when production model already lists era5_* columns
            if any(str(c).startswith("era5_") for c in want):
                assert_era5_compatible(want, table)
        save_json(
            {
                "mode": "rebuild_features",
                "rows": int(len(table)),
                "cols": int(table.shape[1]),
                "path": str(out),
                "note": "Full FE rebuild; production model_table.parquet also updated by build_feature_table()",
            },
            out_dir / "training_build_manifest.json",
        )
        return out

    hourly_path = resolve_path(cfg["paths"]["processed_dir"]) / "hourly_station.parquet"
    if not hourly_path.exists():
        raise FileNotFoundError(
            f"Missing {hourly_path}. Run: python run_pipeline.py --stage preprocess"
        )
    df = pd.read_parquet(hourly_path)
    df["timestamp"] = ensure_ist(df["timestamp"]).dt.floor("h")
    merged = add_era5_archive_features(df)
    out = out_dir / "training_table_with_era5.parquet"
    write_parquet(merged, out)
    era_cols = [c for c in merged.columns if str(c).startswith("era5_")]
    save_json(
        {
            "mode": "hourly_join",
            "source_hourly": str(hourly_path),
            "era5_source": str(era5_station_hourly_path()),
            "rows": int(len(merged)),
            "era5_columns": era_cols,
            "era5_covered_rows": int(merged["era5_archive_coverage_flag"].fillna(0).sum())
            if "era5_archive_coverage_flag" in merged.columns
            else None,
            "path": str(out),
            "note": (
                "Pollution + primary weather + ERA5 archive columns. "
                "Does not replace model_table.parquet. Use --rebuild-features for full FE."
            ),
        },
        out_dir / "training_build_manifest.json",
    )
    LOGGER.info("Wrote %s (%s rows, %s ERA5 cols)", out, f"{len(merged):,}", len(era_cols))
    return out


def main() -> None:
    parser = argparse.ArgumentParser(description="Merge ERA5 into a training dataset")
    parser.add_argument(
        "--rebuild-features",
        action="store_true",
        help="Expensive: rebuild full multifactor model_table (includes ERA5 join)",
    )
    args = parser.parse_args()
    build_training_dataset(rebuild_features=args.rebuild_features)


if __name__ == "__main__":
    main()

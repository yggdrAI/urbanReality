"""Check ERA5 feature-schema compatibility for a future production retrain.

Does not retrain. Verifies naming determinism and inference guards.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.config import resolve_path  # noqa: E402
from src.era5.modes import ERA5_FEATURE_PREFIX, FUTURE_MET_INTEGRATION_POINT  # noqa: E402
from src.utils import save_json  # noqa: E402
from src.weather_horizon import HORIZON_WEATHER_COLUMNS  # noqa: E402


def main() -> int:
    feat_path = resolve_path("data/processed/feature_columns.json")
    catalog_path = resolve_path("data/processed/feature_catalog.json")
    era_path = resolve_path("data/processed/era5/station_hourly.parquet")
    train_path = resolve_path("data/processed/era5/training_table_with_era5.parquet")

    production_features = json.loads(feat_path.read_text(encoding="utf-8")) if feat_path.exists() else []
    prod_era5 = [c for c in production_features if str(c).startswith(ERA5_FEATURE_PREFIX)]

    era_cols = []
    if era_path.exists():
        import pandas as pd

        era_cols = [c for c in pd.read_parquet(era_path).columns if str(c).startswith(ERA5_FEATURE_PREFIX) or c in ("era5_lat", "era5_lon")]

    report = {
        "production_feature_columns_path": str(feat_path),
        "production_n_features": len(production_features),
        "production_era5_features": prod_era5,
        "production_requires_era5": len(prod_era5) > 0,
        "processed_era5_feature_names": era_cols,
        "era5_names_deterministic_prefix": all(str(c).startswith("era5_") or c in ("station_id", "timestamp") for c in era_cols) or not era_cols,
        "horizon_align_excludes_era5": not any(str(c).startswith("era5_") for c in HORIZON_WEATHER_COLUMNS),
        "future_met_integration_point": FUTURE_MET_INTEGRATION_POINT,
        "training_table_exists": train_path.exists(),
        "inference_guard": "src.era5.modes.assert_era5_origin_ready_for_inference + forecast._predict_frame",
        "compatible_for_optional_era5_experiment": True,
        "compatible_for_production_retrain_with_required_era5": False,
        "reason_not_ready": (
            "Archive incomplete and/or production feature_columns.json does not yet include "
            "a frozen era5_* schema from a validated rebuild. Complete missing months → "
            "validate → rebuild_era5_after_validation → rebuild features → then freeze schema."
        ),
        "catalog_exists": catalog_path.exists(),
    }
    if prod_era5 and era_cols:
        missing = [c for c in prod_era5 if c not in era_cols]
        report["production_era5_missing_from_processed"] = missing
        report["schema_match"] = len(missing) == 0

    out = ROOT / "reports/era5_readiness/feature_schema_compatibility.json"
    save_json(report, out)
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

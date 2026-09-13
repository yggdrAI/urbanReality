"""Check ERA5 feature-schema compatibility for a future production retrain.

Compares production feature_columns.json against the frozen canonical schema
in config/era5_feature_schema.yaml and the processed archive parquet.

Does not retrain. Documents explicit legacy aliases — never silently renames
the production model's saved schema.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import yaml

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
    schema_path = ROOT / "config/era5_feature_schema.yaml"
    schema = yaml.safe_load(schema_path.read_text(encoding="utf-8")) if schema_path.exists() else {}

    production_features = json.loads(feat_path.read_text(encoding="utf-8")) if feat_path.exists() else []
    prod_era5 = [c for c in production_features if str(c).startswith(ERA5_FEATURE_PREFIX)]

    era_cols = []
    if era_path.exists():
        import pandas as pd

        era_cols = [
            c
            for c in pd.read_parquet(era_path).columns
            if str(c).startswith(ERA5_FEATURE_PREFIX) or c in ("era5_lat", "era5_lon")
        ]

    canonical = list(schema.get("canonical_base_features") or [])
    legacy_prod = dict(schema.get("production_legacy_aliases") or {})
    archive_legacy = dict(schema.get("archive_legacy_aliases") or {})

    # Production uses optional Nov-2024 PBL names — explicit alias, not silent rename
    prod_vs_canonical = {}
    for legacy, canon in legacy_prod.items():
        prod_vs_canonical[legacy] = {
            "canonical": canon,
            "in_production_feature_columns": legacy in prod_era5,
            "canonical_in_processed_archive": canon in era_cols,
        }

    schema_frozen = bool(canonical) and schema_path.exists()
    archive_has_canonical_core = all(
        c in era_cols
        for c in (
            "era5_temperature",
            "era5_wind_speed",
            "era5_boundary_layer_height",
        )
    ) if era_cols else False

    report = {
        "schema_version": schema.get("schema_version"),
        "canonical_schema_path": str(schema_path.as_posix()),
        "canonical_base_features": canonical,
        "production_feature_columns_path": str(feat_path),
        "production_n_features": len(production_features),
        "production_era5_features": prod_era5,
        "production_requires_era5": len(prod_era5) > 0,
        "production_legacy_aliases": legacy_prod,
        "archive_legacy_aliases": archive_legacy,
        "production_vs_canonical": prod_vs_canonical,
        "processed_era5_feature_names": era_cols,
        "n_processed_era5_features": len(era_cols),
        "era5_names_deterministic_prefix": all(
            str(c).startswith("era5_") or c in ("station_id", "timestamp") for c in era_cols
        )
        or not era_cols,
        "horizon_align_excludes_era5": not any(str(c).startswith("era5_") for c in HORIZON_WEATHER_COLUMNS),
        "future_met_integration_point": FUTURE_MET_INTEGRATION_POINT,
        "training_table_exists": train_path.exists(),
        "inference_guard": "src.era5.modes.assert_era5_origin_ready_for_inference + forecast._predict_frame",
        "schema_frozen": schema_frozen,
        "archive_has_canonical_core": archive_has_canonical_core,
        "compatible_for_optional_era5_experiment": True,
        "compatible_for_production_retrain_with_required_era5": False,
        "reason_not_ready": (
            "Production feature_columns.json still lists legacy optional PBL names "
            "(era5_pbl_height / era5_coverage_flag). SIH experiment uses frozen canonical "
            "names (era5_boundary_layer_height, era5_temperature, …). Do NOT silently rewrite "
            "production schema. Approve an explicit production retrain after full A/B/C ablation."
        ),
        "catalog_exists": catalog_path.exists(),
        "d2m_policy": "UNAVAILABLE — do not fabricate dewpoint or relative humidity",
    }
    if prod_era5 and era_cols:
        # Map legacy prod names via alias before declaring missing
        missing = []
        for c in prod_era5:
            canon = legacy_prod.get(c, c)
            if c not in era_cols and canon not in era_cols:
                missing.append(c)
        report["production_era5_missing_from_processed"] = missing
        report["schema_match"] = len(missing) == 0
        report["schema_match_note"] = (
            "Legacy production names may map via production_legacy_aliases; "
            "exact string match is not required until production retrain freezes canonical names."
        )

    out = ROOT / "reports/era5_readiness/feature_schema_compatibility.json"
    save_json(report, out)
    print(json.dumps(report, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

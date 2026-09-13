"""Validation gate for the versioned ERA5 LightGBM candidate.

Never promotes to production. Never overwrites lightgbm_h*.joblib.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.config import load_config, resolve_path  # noqa: E402
from src.era5.modes import Era5OperationalUnavailable, assert_era5_origin_ready_for_inference  # noqa: E402
from src.era5.schema import canonical_era5_feature_names, load_era5_feature_schema  # noqa: E402
from src.utils import save_json, setup_logging  # noqa: E402

LOGGER = setup_logging("validate_era5_model_gate")

FAMILY = "lightgbm_era5"
HORIZONS = [1, 6, 24]


def _check(name: str, ok: bool, detail: str = "") -> dict[str, Any]:
    return {"check": name, "ok": bool(ok), "detail": detail}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--family", default=FAMILY)
    args = parser.parse_args()
    family = args.family

    cfg = load_config()
    models_dir = resolve_path(cfg["paths"]["models_dir"])
    trained = models_dir / "trained"
    cand_dir = trained / family
    prod_registry = models_dir / "registry" / "registry.json"
    cand_registry = models_dir / "registry" / "era5_candidate_registry.json"
    reports = resolve_path(cfg["paths"]["reports_dir"]) / "era5_readiness"

    checks: list[dict[str, Any]] = []

    # Production untouched
    prod_ok = True
    missing_prod = []
    for h in [1, 6, 12, 24, 48, 72]:
        p = trained / f"lightgbm_h{h}.joblib"
        if not p.exists():
            missing_prod.append(p.name)
            prod_ok = False
    checks.append(
        _check(
            "production_artifacts_present",
            prod_ok,
            f"missing={missing_prod}" if missing_prod else "all lightgbm_h*.joblib present",
        )
    )
    if prod_registry.exists():
        reg = json.loads(prod_registry.read_text(encoding="utf-8"))
        checks.append(
            _check(
                "production_model_still_lightgbm",
                reg.get("production_model") == "lightgbm",
                f"production_model={reg.get('production_model')}",
            )
        )

    # Candidate artifacts
    feat_path = cand_dir / "feature_columns.json"
    checks.append(_check("candidate_feature_columns_json", feat_path.exists(), str(feat_path)))
    features = json.loads(feat_path.read_text(encoding="utf-8")) if feat_path.exists() else []

    schema = load_era5_feature_schema()
    canon = set(canonical_era5_feature_names())
    model_era5 = {c for c in features if str(c).startswith("era5_")}
    # legacy names must not be in candidate
    legacy = {"era5_pbl_height", "era5_coverage_flag"}
    checks.append(
        _check(
            "no_legacy_era5_names_in_candidate",
            not (model_era5 & legacy),
            f"overlap={sorted(model_era5 & legacy)}",
        )
    )
    checks.append(
        _check(
            "canonical_era5_overlap",
            len(model_era5 & canon) >= 10,
            f"n_overlap={len(model_era5 & canon)} schema={schema.get('schema_version')}",
        )
    )

    bundles = {}
    for h in HORIZONS:
        path = cand_dir / f"{family}_h{h}.joblib"
        ok = path.exists()
        detail = str(path)
        if ok:
            try:
                b = joblib.load(path)
                bundles[h] = b
                ok = list(b.get("features") or []) == features or set(b.get("features") or []) == set(features)
                detail = f"horizon={h} n_features={len(b.get('features') or [])} promoted={b.get('promoted_to_production')}"
                checks.append(
                    _check(
                        f"not_marked_promoted_h{h}",
                        b.get("promoted_to_production") is not True,
                        detail,
                    )
                )
            except Exception as exc:  # noqa: BLE001
                ok = False
                detail = str(exc)
        checks.append(_check(f"model_load_h{h}", ok, detail))

    # Inference smoke + missing ERA5
    if bundles:
        b1 = bundles[min(bundles)]
        feats = list(b1["features"])
        # synthetic covered row
        row = {c: 0.0 for c in feats}
        for c in feats:
            if c.startswith("era5_") and c not in ("era5_archive_status",):
                row[c] = 1.0
        if "era5_archive_coverage_flag" in feats:
            row["era5_archive_coverage_flag"] = 1.0
        if "era5_temperature" in feats:
            row["era5_temperature"] = 300.0
        if "era5_boundary_layer_height" in feats:
            row["era5_boundary_layer_height"] = 800.0
        frame = pd.DataFrame([row])
        try:
            assert_era5_origin_ready_for_inference(frame, feats)
            pred = np.asarray(b1["model"].predict(frame[feats]), dtype=float)
            checks.append(_check("inference_smoke", np.isfinite(pred).all(), f"pred={pred.tolist()}"))
        except Exception as exc:  # noqa: BLE001
            checks.append(_check("inference_smoke", False, str(exc)))

        # missing ERA5 must raise
        bad = frame.copy()
        for c in bad.columns:
            if str(c).startswith("era5_"):
                bad[c] = np.nan
        raised = False
        try:
            assert_era5_origin_ready_for_inference(bad, feats)
        except Era5OperationalUnavailable:
            raised = True
        except Exception as exc:  # noqa: BLE001
            checks.append(_check("missing_era5_raises", False, f"unexpected={exc}"))
        else:
            pass
        if "missing_era5_raises" not in {c["check"] for c in checks}:
            checks.append(
                _check(
                    "missing_era5_raises",
                    raised,
                    "Era5OperationalUnavailable" if raised else "did_not_raise",
                )
            )

        # horizon consistency
        checks.append(
            _check(
                "forecast_horizons_1_6_24",
                set(bundles.keys()) == set(HORIZONS),
                f"loaded={sorted(bundles)}",
            )
        )

    # Leakage audit artifact if present
    leak_path = reports / "leakage_audit.json"
    if not leak_path.exists():
        # alternate name from prior SIH work
        alts = list(reports.glob("*leakage*"))
        leak_path = alts[0] if alts else leak_path
    if leak_path.exists():
        leak = json.loads(leak_path.read_text(encoding="utf-8"))
        ok = bool(leak.get("all_passed") is True or leak.get("passed") is True)
        checks.append(_check("leakage_audit_artifact", ok, str(leak_path)))
    else:
        checks.append(_check("leakage_audit_artifact", False, "missing leakage report — re-run audit_era5_leakage.py"))

    # Candidate registry
    checks.append(_check("candidate_registry", cand_registry.exists(), str(cand_registry)))
    if cand_registry.exists():
        cr = json.loads(cand_registry.read_text(encoding="utf-8"))
        checks.append(
            _check(
                "candidate_not_auto_promoted",
                cr.get("promoted_to_production") is not True,
                f"promoted_to_production={cr.get('promoted_to_production')}",
            )
        )

    # Station compatibility: feature list length
    checks.append(
        _check(
            "station_compatibility_feature_count",
            len(features) > 50,
            f"n_features={len(features)}",
        )
    )

    all_ok = all(c["ok"] for c in checks)
    out = {
        "family": family,
        "all_passed": all_ok,
        "ready_to_promote": False,  # never auto-true; human approval required
        "checks": checks,
        "note": "Gate can pass technically; promotion still requires explicit human approval.",
    }
    save_json(out, reports / "lightgbm_era5_validation_gate.json")
    print(json.dumps({"all_passed": all_ok, "n_checks": len(checks), "failed": [c for c in checks if not c["ok"]]}, indent=2))
    return 0 if all_ok else 1


if __name__ == "__main__":
    raise SystemExit(main())

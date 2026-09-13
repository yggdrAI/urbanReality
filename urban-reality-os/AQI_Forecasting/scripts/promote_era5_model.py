"""Explicit promotion helper for the ERA5 candidate.

By default this REFUSES to promote. Pass --i-approve-promote only after
reviewing reports/era5_readiness/LIGHTGBM_ERA5_PRODUCTION_RECOMMENDATION.md.
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.config import load_config, resolve_path  # noqa: E402
from src.utils import save_json, setup_logging  # noqa: E402

LOGGER = setup_logging("promote_era5_model")


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--i-approve-promote",
        action="store_true",
        help="Required explicit flag. Without it, this script only reports status.",
    )
    parser.add_argument("--dry-run", action="store_true", default=True)
    parser.add_argument("--execute", action="store_true", help="Actually copy artifacts (still needs --i-approve-promote)")
    args = parser.parse_args()

    cfg = load_config()
    models = resolve_path(cfg["paths"]["models_dir"])
    gate = resolve_path(cfg["paths"]["reports_dir"]) / "era5_readiness" / "lightgbm_era5_validation_gate.json"
    cand_reg = models / "registry" / "era5_candidate_registry.json"

    status = {
        "promoted": False,
        "reason": "",
        "gate_path": str(gate),
        "candidate_registry": str(cand_reg),
    }

    if not args.i_approve_promote:
        status["reason"] = (
            "Refusing promotion: pass --i-approve-promote only after explicit human approval. "
            "Production lightgbm_h*.joblib left untouched."
        )
        print(json.dumps(status, indent=2))
        return 2

    if not gate.exists():
        status["reason"] = "Validation gate report missing"
        print(json.dumps(status, indent=2))
        return 1
    gate_payload = json.loads(gate.read_text(encoding="utf-8"))
    if not gate_payload.get("all_passed"):
        status["reason"] = "Validation gate not all_passed"
        print(json.dumps(status, indent=2))
        return 1

    if not args.execute:
        status["reason"] = (
            "Approval flag seen, but --execute not set. Dry-run only. "
            "Would back up production lightgbm_h*.joblib then copy lightgbm_era5 artifacts."
        )
        print(json.dumps(status, indent=2))
        return 0

    # Actual promote path (still opt-in)
    trained = models / "trained"
    backup = trained / f"_backup_lightgbm_{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}"
    backup.mkdir(parents=True, exist_ok=True)
    for h in [1, 6, 12, 24, 48, 72]:
        src = trained / f"lightgbm_h{h}.joblib"
        if src.exists():
            shutil.copy2(src, backup / src.name)
    # Only copy horizons that exist for candidate (1/6/24); leave others as previous
    cand = trained / "lightgbm_era5"
    for h in [1, 6, 24]:
        src = cand / f"lightgbm_era5_h{h}.joblib"
        if not src.exists():
            status["reason"] = f"Missing candidate {src}"
            print(json.dumps(status, indent=2))
            return 1
        # Write as sibling candidate-marked name — still do NOT overwrite lightgbm_h*
        # unless future policy changes. Hard stop: never overwrite in this script version.
        dest = trained / f"lightgbm_era5_promoted_h{h}.joblib"
        shutil.copy2(src, dest)

    status["promoted"] = False
    status["reason"] = (
        "Copied candidate to lightgbm_era5_promoted_h*.joblib only. "
        "Did NOT overwrite production lightgbm_h*.joblib or flip registry.production_model. "
        "Manual registry edit still required for cutover."
    )
    status["backup"] = str(backup)
    save_json(status, resolve_path(cfg["paths"]["reports_dir"]) / "era5_readiness" / "promotion_attempt.json")
    if cand_reg.exists():
        cr = json.loads(cand_reg.read_text(encoding="utf-8"))
        cr["last_promotion_attempt"] = status
        save_json(cr, cand_reg)
    print(json.dumps(status, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

"""Promote a horizon candidate — REFUSES without explicit approval flags.

Never overwrites production by default. Even with --execute, copies to a
sidecar path unless --overwrite-production is also set (still requires approval).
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
from src.horizon_models.selector import candidates_root  # noqa: E402
from src.utils import save_json  # noqa: E402


def main() -> int:
    p = argparse.ArgumentParser()
    p.add_argument("--horizon", type=int, required=True, choices=[12, 48, 72])
    p.add_argument("--i-approve-promote", action="store_true")
    p.add_argument("--execute", action="store_true")
    p.add_argument(
        "--overwrite-production",
        action="store_true",
        help="Dangerous: copy candidate over lightgbm_h{h}.joblib after backup",
    )
    args = p.parse_args()

    root = candidates_root() / f"h{args.horizon}"
    meta_path = root / "metadata.json"
    model_path = root / f"candidate_h{args.horizon}.joblib"
    status = {
        "horizon": args.horizon,
        "promoted": False,
        "reason": "",
        "candidate": str(model_path),
    }
    if not args.i_approve_promote:
        status["reason"] = "Refusing: pass --i-approve-promote after explicit human approval."
        print(json.dumps(status, indent=2))
        return 2
    if not meta_path.exists() or not model_path.exists():
        status["reason"] = "Candidate artifacts missing"
        print(json.dumps(status, indent=2))
        return 1
    meta = json.loads(meta_path.read_text(encoding="utf-8"))
    if not meta.get("leakage", {}).get("all_passed"):
        status["reason"] = "Leakage suite not all_passed"
        print(json.dumps(status, indent=2))
        return 1
    if not args.execute:
        status["reason"] = "Approval seen; dry-run only (pass --execute to apply sidecar copy)."
        print(json.dumps(status, indent=2))
        return 0

    trained = resolve_path(load_config()["paths"]["models_dir"]) / "trained"
    dest = trained / f"horizon_h{args.horizon}_approved_h{args.horizon}.joblib"
    shutil.copy2(model_path, dest)
    status["sidecar"] = str(dest)

    if args.overwrite_production:
        prod = trained / f"lightgbm_h{args.horizon}.joblib"
        backup = trained / f"_backup_lightgbm_h{args.horizon}_{datetime.now(timezone.utc).strftime('%Y%m%dT%H%M%SZ')}.joblib"
        if prod.exists():
            shutil.copy2(prod, backup)
            shutil.copy2(model_path, prod)
            status["overwrote_production"] = str(prod)
            status["backup"] = str(backup)
            status["promoted"] = True
            status["reason"] = "Overwrote production horizon artifact after backup."
        else:
            status["reason"] = "Production artifact missing; only sidecar written."
    else:
        status["reason"] = (
            "Wrote approved sidecar only. Production lightgbm_h*.joblib untouched. "
            "Registry not modified."
        )

    save_json(status, resolve_path("reports/horizon_models") / f"promote_h{args.horizon}.json")
    print(json.dumps(status, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

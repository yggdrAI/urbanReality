"""Phase 36 smoke: verify required artifacts exist (no fabricated metrics)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.config import load_config, resolve_path

REQUIRED = [
    ("reports/FINAL_MODEL_REPORT.md", "Interim final report"),
    ("reports/walk_forward.csv", "Walk-forward metrics"),
    ("reports/error_analysis.csv", "Error analysis"),
    ("reports/ablation_selection.json", "Ablation winner"),
    ("reports/ensemble_selection.json", "Ensemble decision"),
    ("reports/pathway_selection.json", "Pathway decision"),
    ("reports/forecast_aware_weather_status.json", "Forecast-aware weather status"),
    ("docs/DATA_LEAKAGE_AUDIT.md", "Leakage audit"),
    ("docs/TRAFFIC_DATA_STATUS.md", "Traffic PROXY status"),
    ("docs/PHASE36_VALIDATION_CHECKLIST.md", "Phase 36 checklist"),
    ("models/registry/registry.json", "Model registry"),
    ("data/interim/fires/firms_coverage_manifest.csv", "FIRMS coverage manifest (interim)"),
    ("data/interim/fires/firms_north_india_2018.parquet", "FIRMS North-India 2018 parquet"),
    ("reports/firms_north_india_validation.md", "FIRMS North-India validation"),
]


def run_smoke() -> dict:
    cfg = load_config()
    role = (cfg.get("data") or {}).get("role", "DEVELOPMENT_INTERIM")
    rows = []
    ok = True
    for rel, label in REQUIRED:
        path = resolve_path(rel)
        exists = path.exists()
        if not exists:
            ok = False
        rows.append({"path": rel, "label": label, "exists": exists})
    trained = resolve_path(cfg["paths"]["models_dir"]) / "trained"
    h1 = list(trained.glob("*_h1.joblib")) if trained.exists() else []
    rows.append(
        {"path": "models/trained/*_h1.joblib", "label": "At least one h=1 model", "exists": bool(h1)}
    )
    if not h1:
        ok = False
    return {
        "ok": ok,
        "data_role": role,
        "note": (
            "Smoke checks artifact presence only. DEVELOPMENT_INTERIM means this is not "
            "final operational certification."
        ),
        "checks": rows,
    }


if __name__ == "__main__":
    payload = run_smoke()
    print(json.dumps(payload, indent=2))
    raise SystemExit(0 if payload["ok"] else 1)

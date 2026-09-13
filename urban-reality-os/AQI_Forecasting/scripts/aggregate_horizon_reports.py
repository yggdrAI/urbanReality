"""Aggregate per-horizon metadata into the final comparison report."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
cand = ROOT / "models" / "trained" / "horizon_candidates"
reports = ROOT / "reports" / "horizon_models"
reports.mkdir(parents=True, exist_ok=True)

results = {}
for h in (12, 48, 72):
    results[h] = json.loads((cand / f"h{h}" / "metadata.json").read_text(encoding="utf-8"))

fair_meta = {}
fm = reports / "fair_table_meta.json"
if fm.exists():
    fair_meta = json.loads(fm.read_text(encoding="utf-8"))

comparison = {
    "generated_at": datetime.now(timezone.utc).isoformat(),
    "data": fair_meta,
    "horizons": {str(h): results[h].get("fair_comparison_test") for h in results},
    "recommended": {
        str(h): ("horizon_h" + str(h) if results[h].get("recommend_promote") else "production_lightgbm")
        for h in results
    },
    "production_untouched": True,
    "leakage": {str(h): results[h].get("leakage", {}).get("all_passed") for h in results},
    "artifact_locations": {str(h): str(cand / f"h{h}") for h in results},
    "promote_commands": {
        str(h): f"python scripts/promote_horizon_candidate.py --horizon {h} --i-approve-promote --dry-run"
        for h in results
    },
    "note": (
        "Weather future uses observed→t+h proxy (same as production) because "
        "historical_forecast parquet is not yet available."
    ),
}
(reports / "HORIZON_COMPARISON.json").write_text(json.dumps(comparison, indent=2), encoding="utf-8")

lines = [
    "# Horizon Model Comparison (h12 / h48 / h72)",
    "",
    "**Production models were NOT modified.**",
    "",
    f"Dataset rows: {fair_meta.get('n_fair')} | Stations: {fair_meta.get('n_stations')}",
    f"Weather mode: `{fair_meta.get('weather_future_mode')}`",
    "",
    "| Horizon | Baseline MAE | Candidate MAE | MAE Δ% | Baseline RMSE | Candidate RMSE | RMSE Δ% | High-AQI F1 (base→cand) | Recommended |",
    "|---------|--------------|---------------|--------|---------------|----------------|---------|-------------------------|-------------|",
]
for h in (12, 48, 72):
    f = results[h].get("fair_comparison_test") or {}
    lines.append(
        "| h{h} | {bmae:.3f} | {cmae:.3f} | {dimp:.2f} | {br:.3f} | {cr:.3f} | {rimp:.2f} | {bf1:.3f}→{cf1:.3f} | {rec} |".format(
            h=h,
            bmae=f.get("baseline_mae") or 0,
            cmae=f.get("candidate_mae") or 0,
            dimp=f.get("mae_improvement_pct") or 0,
            br=f.get("baseline_rmse") or 0,
            cr=f.get("candidate_rmse") or 0,
            rimp=f.get("rmse_improvement_pct") or 0,
            bf1=f.get("baseline_high_aqi_f1") or 0,
            cf1=f.get("candidate_high_aqi_f1") or 0,
            rec=comparison["recommended"][str(h)],
        )
    )

lines += ["", "## Recommendation summary", ""]
for h in (12, 48, 72):
    lines.append(f"- **h{h}** → `{comparison['recommended'][str(h)]}` — {results[h].get('recommend_reason')}")

lines += [
    "",
    "## Ablation winners (validation MAE)",
    "",
]
for h in (12, 48, 72):
    b = results[h].get("best_validation_ablation") or {}
    lines.append(f"- h{h}: `{b.get('name')}` valid MAE={b.get('valid_mae')} n_feat={b.get('n_features')}")

lines += [
    "",
    "## Leakage / artifacts",
    "",
    f"- Leakage all_passed: {comparison['leakage']}",
    f"- Artifacts: `{cand}/h{{12,48,72}}/`",
    "",
    "## Promote commands (approval required)",
    "",
    "```",
    "python scripts/promote_horizon_candidate.py --horizon 12 --i-approve-promote --dry-run",
    "python scripts/promote_horizon_candidate.py --horizon 48 --i-approve-promote --dry-run",
    "python scripts/promote_horizon_candidate.py --horizon 72 --i-approve-promote --dry-run",
    "```",
    "",
    "## STOP",
    "",
    "No production overwrite. No registry flip. Awaiting explicit approval.",
    "",
]
(reports / "HORIZON_COMPARISON.md").write_text("\n".join(lines), encoding="utf-8")

# refresh per-horizon MD if missing content
for h in (12, 48, 72):
    meta = results[h]
    fair = meta.get("fair_comparison_test") or {}
    md = [
        f"# H{h} Horizon Candidate Results",
        "",
        f"**Candidate:** `models/trained/horizon_candidates/h{h}/`",
        f"**Production untouched:** `models/trained/lightgbm_h{h}.joblib`",
        "",
        "## Fair test comparison",
        "",
        f"- Baseline MAE: {fair.get('baseline_mae')}",
        f"- Candidate MAE: {fair.get('candidate_mae')}",
        f"- MAE improvement %: {fair.get('mae_improvement_pct')}",
        f"- Baseline RMSE: {fair.get('baseline_rmse')}",
        f"- Candidate RMSE: {fair.get('candidate_rmse')}",
        f"- RMSE improvement %: {fair.get('rmse_improvement_pct')}",
        f"- High-AQI F1 baseline→candidate: {fair.get('baseline_high_aqi_f1')} → {fair.get('candidate_high_aqi_f1')}",
        f"- N: {fair.get('n')}",
        "",
        f"**Recommend promote:** {meta.get('recommend_promote')}",
        f"**Reason:** {meta.get('recommend_reason')}",
        f"**Leakage:** {meta.get('leakage', {}).get('all_passed')}",
        f"**Feature groups:** {json.dumps((meta.get('feature_importance') or {}).get('group_pct'))}",
        "",
        f"```bash\npython scripts/promote_horizon_candidate.py --horizon {h} --i-approve-promote --dry-run\n```",
        "",
    ]
    (reports / f"H{h}_RESULTS.md").write_text("\n".join(md), encoding="utf-8")

print(json.dumps(comparison["horizons"], indent=2))
print("recommended", comparison["recommended"])

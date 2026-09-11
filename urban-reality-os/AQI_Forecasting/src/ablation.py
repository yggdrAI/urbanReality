"""Ablation study: Models A–D for multi-factor contribution.

Model A: pollution (+ basic temporal)
Model B: A + weather
Model C: B + regional transport + dispersion
Model D: C + stubble / traffic / industry / construction / dust / interactions

Selection uses validation MAE; test metrics are reported once per model.
Percentages / rankings are computed from actual runs — never fabricated.
"""

from __future__ import annotations

from html import escape
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from src.config import load_config, resolve_path
from src.factors.assemble import ABLATION_SETS, resolve_ablation_columns
from src.factors.availability import group_importance
from src.splits import chronological_split
from src.train import _xy, feature_columns, load_feature_table, regression_metrics
from src.utils import save_json, setup_logging

LOGGER = setup_logging("ablation")


def _estimator():
    return HistGradientBoostingRegressor(
        max_depth=8,
        max_iter=180,
        learning_rate=0.08,
        l2_regularization=0.1,
        random_state=42,
    )


def run_ablation(horizons: list[int] | None = None, family_note: str = "hist_gradient_boosting") -> pd.DataFrame:
    cfg = load_config()
    horizons = horizons or list(cfg["models"]["direct_horizons"])
    df = load_feature_table()
    all_cols = feature_columns(df)
    split = chronological_split(df)

    rows: list[dict[str, Any]] = []
    best_by_h1_valid: dict[str, float] = {}
    artifacts = resolve_path(cfg["paths"]["models_dir"]) / "trained" / "ablation"
    artifacts.mkdir(parents=True, exist_ok=True)

    for set_name in ABLATION_SETS:
        cols = resolve_ablation_columns(all_cols, set_name)
        if len(cols) < 5:
            LOGGER.warning("%s resolved only %s columns; skipping.", set_name, len(cols))
            continue
        LOGGER.info("Ablation %s with %s features", set_name, len(cols))
        for horizon in horizons:
            # Fit train-only; valid selects; test is one-shot report (tune.py protocol).
            tr, X_tr, y_tr = _xy(split.train, cols, horizon)
            va, X_va, y_va = _xy(split.valid, cols, horizon)
            te, X_te, y_te = _xy(split.test, cols, horizon)
            model = _estimator()
            model.fit(X_tr, y_tr)
            pred_va = np.asarray(model.predict(X_va), dtype=float)
            pred_te = np.asarray(model.predict(X_te), dtype=float)
            m_va = regression_metrics(y_va, pred_va)
            m_te = regression_metrics(y_te, pred_te)
            row = {
                "ablation_set": set_name,
                "model_family": family_note,
                "horizon": horizon,
                "n_features": len(cols),
                "valid_mae": m_va["mae"],
                "valid_rmse": m_va["rmse"],
                "valid_r2": m_va["r2"],
                "test_mae": m_te["mae"],
                "test_rmse": m_te["rmse"],
                "test_r2": m_te["r2"],
                "test_smape": m_te["smape"],
                "fit_on": "train",
            }
            rows.append(row)
            if horizon == 1:
                best_by_h1_valid[set_name] = float(m_va["mae"])
                joblib.dump(
                    {
                        "model": model,
                        "features": cols,
                        "ablation_set": set_name,
                        "horizon": 1,
                        "fit_on": "train",
                    },
                    artifacts / f"{set_name}_h1.joblib",
                )
                # Group importance from this model (native importances)
                if hasattr(model, "feature_importances_"):
                    imp = {c: float(v) for c, v in zip(cols, model.feature_importances_)}
                    grouped = group_importance(imp)
                    save_json(
                        {
                            "ablation_set": set_name,
                            "horizon": 1,
                            "method": "sklearn_feature_importances_normalised_by_group",
                            "language": (
                                "Percentages are predictive feature-importance shares for this "
                                "ablation model, not causal source apportionment."
                            ),
                            "group_importance_pct": grouped,
                            "top_features": dict(
                                sorted(imp.items(), key=lambda x: -abs(x[1]))[:20]
                            ),
                        },
                        resolve_path(cfg["paths"]["reports_dir"])
                        / "explainability"
                        / f"group_importance_{set_name}.json",
                    )

    result = pd.DataFrame(rows)
    reports = resolve_path(cfg["paths"]["reports_dir"])
    reports.mkdir(parents=True, exist_ok=True)
    csv_path = reports / "ablation_comparison.csv"
    result.to_csv(csv_path, index=False)

    # Select best ablation set by mean valid MAE across horizons (lower better)
    summary = (
        result.groupby("ablation_set")["valid_mae"]
        .mean()
        .sort_values()
        .rename("mean_valid_mae")
        .reset_index()
    )
    winner = str(summary.iloc[0]["ablation_set"]) if not summary.empty else None
    selection = {
        "selection_rule": "lowest mean validation MAE across configured horizons",
        "fit_on": "train",
        "select_on": "valid",
        "winner_ablation_set": winner,
        "ranking": summary.to_dict(orient="records"),
        "h1_valid_mae": best_by_h1_valid,
        "note": (
            "Models fit on train only (tune.py protocol). Winner is from validation only; "
            "test metrics in ablation_comparison.csv are reported for transparency. "
            "More features are not assumed better."
        ),
    }
    save_json(selection, reports / "ablation_selection.json")

    # HTML
    pretty = result.copy()
    for c in ["valid_mae", "valid_rmse", "valid_r2", "test_mae", "test_rmse", "test_r2", "test_smape"]:
        if c in pretty.columns:
            pretty[c] = pretty[c].map(lambda x: None if pd.isna(x) else round(float(x), 3))
    header = "".join(f"<th>{escape(str(c))}</th>" for c in pretty.columns)
    body = "".join(
        "<tr>" + "".join(f"<td>{escape(str(v))}</td>" for v in rec) + "</tr>"
        for rec in pretty.itertuples(index=False)
    )
    html = f"""<!DOCTYPE html><html><head><meta charset="utf-8"><title>Ablation A–D</title>
<style>body{{font-family:Segoe UI,sans-serif;margin:2rem}}table{{border-collapse:collapse}}
td,th{{border:1px solid #ccc;padding:.35rem .55rem}}th{{background:#f3f3f3}}</style></head><body>
<h1>Ablation study (Models A–D)</h1>
<p>Winner by mean validation MAE: <b>{escape(str(winner))}</b></p>
<p>Importance percentages in <code>reports/explainability/group_importance_*.json</code> are
predictive shares, not causal attribution.</p>
<table><thead><tr>{header}</tr></thead><tbody>{body}</tbody></table>
</body></html>"""
    (reports / "ablation_comparison.html").write_text(html, encoding="utf-8")
    LOGGER.info("Ablation complete. Winner=%s → %s", winner, csv_path)
    return result


if __name__ == "__main__":
    run_ablation()

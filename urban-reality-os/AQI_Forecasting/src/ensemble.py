"""Validation-weighted ensemble of tree models.

Weights are fit on the chronological validation split only (non-negative, sum to 1).
The ensemble is promoted to a saved artifact only if it beats the best single model
on the held-out test MAE. Production registry is never silently overwritten.
"""

from __future__ import annotations

from itertools import product
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd

from src.config import load_config, resolve_path
from src.splits import chronological_split
from src.train import _xy, feature_columns, load_feature_table, regression_metrics
from src.utils import load_json, save_json, setup_logging

LOGGER = setup_logging("ensemble")

CANDIDATE_FAMILIES = ("xgboost", "lightgbm", "hist_gradient_boosting")


def _load_bundle(family: str, horizon: int) -> dict[str, Any] | None:
    path = resolve_path(load_config()["paths"]["models_dir"]) / "trained" / f"{family}_h{horizon}.joblib"
    if not path.exists():
        return None
    return joblib.load(path)


def _predict(bundle: dict[str, Any], X: pd.DataFrame) -> np.ndarray:
    feat = [c for c in bundle["features"] if c in X.columns]
    X_use = X[feat]
    if bundle.get("fillna"):
        X_use = X_use.fillna(pd.Series(bundle.get("medians", {})))
    return np.asarray(bundle["model"].predict(X_use), dtype=float)


def _fit_weights(pred_matrix: np.ndarray, y: np.ndarray, grid: int = 11) -> np.ndarray:
    """Grid-search non-negative weights that sum to 1 (validation only)."""
    n_models = pred_matrix.shape[1]
    best_w = np.ones(n_models) / n_models
    best_mae = float("inf")
    # Uniform simplex grid
    steps = np.linspace(0.0, 1.0, grid)
    if n_models == 1:
        return np.array([1.0])
    if n_models == 2:
        for w0 in steps:
            w = np.array([w0, 1.0 - w0])
            pred = pred_matrix @ w
            mae = float(np.mean(np.abs(pred - y)))
            if mae < best_mae:
                best_mae, best_w = mae, w
        return best_w
    # 3 models
    for w0, w1 in product(steps, repeat=2):
        if w0 + w1 > 1.0:
            continue
        w = np.array([w0, w1, 1.0 - w0 - w1])
        pred = pred_matrix @ w
        mae = float(np.mean(np.abs(pred - y)))
        if mae < best_mae:
            best_mae, best_w = mae, w
    return best_w


def evaluate_ensemble(horizons: list[int] | None = None) -> dict[str, Any]:
    cfg = load_config()
    horizons = horizons or list(cfg["models"]["direct_horizons"])
    df = load_feature_table()
    cols = feature_columns(df)
    split = chronological_split(df)
    reports = resolve_path(cfg["paths"]["reports_dir"])
    reports.mkdir(parents=True, exist_ok=True)

    rows: list[dict[str, Any]] = []
    weight_table: dict[str, Any] = {}
    promote = False
    best_single_test = None
    ensemble_test = None

    for horizon in horizons:
        families: list[str] = []
        bundles: list[dict[str, Any]] = []
        for fam in CANDIDATE_FAMILIES:
            b = _load_bundle(fam, horizon)
            if b is not None:
                families.append(fam)
                bundles.append(b)
        if len(bundles) < 2:
            LOGGER.warning("Need ≥2 models for ensemble at h=%s; found %s", horizon, len(bundles))
            continue

        va, X_va, y_va = _xy(split.valid, cols, horizon)
        te, X_te, y_te = _xy(split.test, cols, horizon)
        pred_va = np.column_stack([_predict(b, X_va) for b in bundles])
        pred_te = np.column_stack([_predict(b, X_te) for b in bundles])

        # Single-model baselines on valid/test
        single_valid = {}
        single_test = {}
        for i, fam in enumerate(families):
            mv = regression_metrics(y_va, pred_va[:, i])
            mt = regression_metrics(y_te, pred_te[:, i])
            single_valid[fam] = mv
            single_test[fam] = mt
            rows.append(
                {
                    "model": fam,
                    "horizon": horizon,
                    "split": "valid",
                    "mae": mv["mae"],
                    "rmse": mv["rmse"],
                    "r2": mv["r2"],
                    "n": mv["n"],
                }
            )
            rows.append(
                {
                    "model": fam,
                    "horizon": horizon,
                    "split": "test",
                    "mae": mt["mae"],
                    "rmse": mt["rmse"],
                    "r2": mt["r2"],
                    "n": mt["n"],
                }
            )

        weights = _fit_weights(pred_va, y_va)
        weight_table[str(horizon)] = {fam: float(w) for fam, w in zip(families, weights)}
        ens_va = pred_va @ weights
        ens_te = pred_te @ weights
        mv = regression_metrics(y_va, ens_va)
        mt = regression_metrics(y_te, ens_te)
        rows.append(
            {
                "model": "ensemble",
                "horizon": horizon,
                "split": "valid",
                "mae": mv["mae"],
                "rmse": mv["rmse"],
                "r2": mv["r2"],
                "n": mv["n"],
                "weights": weight_table[str(horizon)],
            }
        )
        rows.append(
            {
                "model": "ensemble",
                "horizon": horizon,
                "split": "test",
                "mae": mt["mae"],
                "rmse": mt["rmse"],
                "r2": mt["r2"],
                "n": mt["n"],
                "weights": weight_table[str(horizon)],
            }
        )

        best_single = min(single_test.values(), key=lambda m: m["mae"] if m["mae"] is not None else 1e9)
        if horizon == 1:
            best_single_test = best_single["mae"]
            ensemble_test = mt["mae"]
            if ensemble_test is not None and best_single_test is not None and ensemble_test < best_single_test:
                promote = True

        LOGGER.info(
            "h=%s ensemble_test_mae=%.3f best_single_test_mae=%.3f weights=%s",
            horizon,
            mt["mae"] or float("nan"),
            best_single["mae"] or float("nan"),
            weight_table[str(horizon)],
        )

    result = pd.DataFrame(rows)
    result.to_csv(reports / "ensemble_comparison.csv", index=False)

    decision = {
        "data_role": (cfg.get("data") or {}).get("role", "DEVELOPMENT_INTERIM"),
        "weights_by_horizon": weight_table,
        "weights_fit_on": "chronological_validation",
        "h1_best_single_test_mae": best_single_test,
        "h1_ensemble_test_mae": ensemble_test,
        "promote_ensemble": promote,
        "production_registry_updated": False,
        "note": (
            "Ensemble promoted only if h=1 test MAE improves over best single model. "
            "Even then, registry is not auto-updated here — INTERIM extract; no final production swap."
            if promote
            else "Ensemble did not beat best single model on h=1 test MAE (or insufficient models). Not promoted."
        ),
    }
    save_json(decision, reports / "ensemble_selection.json")

    if promote:
        # Save weight artifact for research use only — do not change production_model
        art = resolve_path(cfg["paths"]["models_dir"]) / "trained" / "ensemble_weights.json"
        save_json({"weights_by_horizon": weight_table, "status": "candidate_only"}, art)
        LOGGER.info("Ensemble improved h=1 test MAE; weights saved as candidate_only → %s", art)
    else:
        LOGGER.info("Ensemble not promoted (no improvement or insufficient gain).")

    return decision


if __name__ == "__main__":
    evaluate_ensemble()

"""Optuna hyperparameter search on train/validation only (never test)."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from src.config import load_config, resolve_path
from src.splits import chronological_split
from src.train import _xy, feature_columns, load_feature_table, regression_metrics
from src.utils import save_json, setup_logging

LOGGER = setup_logging("tune")


def _study_lightgbm(X_tr, y_tr, X_va, y_va, n_trials: int, timeout: int) -> dict[str, Any]:
    import lightgbm as lgb
    import optuna

    optuna.logging.set_verbosity(optuna.logging.WARNING)

    def objective(trial: "optuna.Trial") -> float:
        params = {
            "n_estimators": trial.suggest_int("n_estimators", 150, 500),
            "learning_rate": trial.suggest_float("learning_rate", 0.02, 0.15, log=True),
            "num_leaves": trial.suggest_int("num_leaves", 16, 96),
            "min_child_samples": trial.suggest_int("min_child_samples", 10, 80),
            "subsample": trial.suggest_float("subsample", 0.6, 1.0),
            "colsample_bytree": trial.suggest_float("colsample_bytree", 0.5, 1.0),
            "reg_lambda": trial.suggest_float("reg_lambda", 1e-3, 10.0, log=True),
            "n_jobs": -1,
            "random_state": 42,
            "verbose": -1,
        }
        model = lgb.LGBMRegressor(**params)
        model.fit(X_tr, y_tr)
        pred = model.predict(X_va)
        return float(regression_metrics(y_va, pred)["mae"])

    study = optuna.create_study(direction="minimize")
    study.optimize(objective, n_trials=n_trials, timeout=timeout, show_progress_bar=False)
    return {
        "family": "lightgbm",
        "best_params": study.best_params,
        "best_valid_mae": study.best_value,
        "n_trials": len(study.trials),
    }


def _study_xgboost(X_tr, y_tr, X_va, y_va, n_trials: int, timeout: int) -> dict[str, Any]:
    import optuna
    import xgboost as xgb

    optuna.logging.set_verbosity(optuna.logging.WARNING)

    def objective(trial: "optuna.Trial") -> float:
        params = {
            "n_estimators": trial.suggest_int("n_estimators", 150, 500),
            "max_depth": trial.suggest_int("max_depth", 4, 10),
            "learning_rate": trial.suggest_float("learning_rate", 0.02, 0.15, log=True),
            "subsample": trial.suggest_float("subsample", 0.6, 1.0),
            "colsample_bytree": trial.suggest_float("colsample_bytree", 0.5, 1.0),
            "reg_lambda": trial.suggest_float("reg_lambda", 1e-3, 10.0, log=True),
            "n_jobs": -1,
            "random_state": 42,
            "tree_method": "hist",
        }
        model = xgb.XGBRegressor(**params)
        model.fit(X_tr, y_tr)
        pred = model.predict(X_va)
        return float(regression_metrics(y_va, pred)["mae"])

    study = optuna.create_study(direction="minimize")
    study.optimize(objective, n_trials=n_trials, timeout=timeout, show_progress_bar=False)
    return {
        "family": "xgboost",
        "best_params": study.best_params,
        "best_valid_mae": study.best_value,
        "n_trials": len(study.trials),
    }


def tune_models(
    *,
    n_trials: int | None = None,
    families: list[str] | None = None,
    horizon: int = 1,
) -> dict[str, Any]:
    """Tune on chronological train vs valid only. Test set is never used."""
    cfg = load_config()
    n_trials = n_trials or int(cfg["tuning"]["n_trials"])
    timeout = int(cfg["tuning"]["timeout_seconds"])
    families = families or ["lightgbm", "xgboost"]

    df = load_feature_table()
    cols = feature_columns(df)
    split = chronological_split(df)
    _, X_tr, y_tr = _xy(split.train, cols, horizon=horizon)
    _, X_va, y_va = _xy(split.valid, cols, horizon=horizon)
    LOGGER.info(
        "Tuning on train=%s valid=%s horizon=%s (test unused)",
        f"{len(X_tr):,}",
        f"{len(X_va):,}",
        horizon,
    )

    results: dict[str, Any] = {
        "status": "completed",
        "tuned_at": datetime.now(timezone.utc).isoformat(),
        "horizon": horizon,
        "split": {
            "method": "chronological",
            "train_end": str(split.cutoff_train),
            "valid_end": str(split.cutoff_valid),
            "n_train": int(len(split.train)),
            "n_valid": int(len(split.valid)),
            "n_test": int(len(split.test)),
            "note": "Hyperparameters selected on validation MAE only; test never used.",
        },
        "data_role": (cfg.get("data") or {}).get("role", "DEVELOPMENT_INTERIM"),
        "families": {},
    }

    for family in families:
        try:
            if family == "lightgbm":
                best = _study_lightgbm(X_tr, y_tr, X_va, y_va, n_trials, timeout)
            elif family == "xgboost":
                best = _study_xgboost(X_tr, y_tr, X_va, y_va, n_trials, timeout)
            else:
                LOGGER.warning("Unsupported tune family %s; skip.", family)
                continue
            results["families"][family] = best
            LOGGER.info("%s best valid MAE=%.3f params=%s", family, best["best_valid_mae"], best["best_params"])
        except ImportError as exc:
            LOGGER.warning("Skipping %s tune: %s", family, exc)
        except Exception as exc:  # noqa: BLE001
            LOGGER.error("Tune failed for %s: %s", family, exc)

    # Pick best family by validation MAE
    ranked = [
        (name, payload["best_valid_mae"], payload["best_params"])
        for name, payload in results["families"].items()
        if payload.get("best_valid_mae") is not None
    ]
    if ranked:
        ranked.sort(key=lambda x: x[1])
        results["best_family"] = ranked[0][0]
        results["best_valid_mae"] = ranked[0][1]
        results["best_params"] = ranked[0][2]
    else:
        results["status"] = "failed"
        results["note"] = "No successful Optuna studies."

    out = resolve_path(cfg["paths"]["models_dir"]) / "best_params.json"
    save_json(results, out)
    LOGGER.info("Wrote %s", out)
    return results


def tune_lightgbm(n_trials: int | None = None) -> dict:
    """Backward-compatible entry: LightGBM only."""
    return tune_models(n_trials=n_trials, families=["lightgbm"])


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description="Optuna tune on train/valid only")
    parser.add_argument("--trials", type=int, default=None)
    parser.add_argument("--families", nargs="+", default=["lightgbm", "xgboost"])
    parser.add_argument("--horizon", type=int, default=1)
    args = parser.parse_args()
    tune_models(n_trials=args.trials, families=args.families, horizon=args.horizon)

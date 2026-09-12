"""Train baselines and ML models with a chronological split and a model registry."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor, RandomForestRegressor
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

from src.baselines import baseline_forecast_frame
from src.config import load_config, resolve_path
from src.splits import chronological_split
from src.utils import save_json, setup_logging

LOGGER = setup_logging("train")


def _maybe_import(name: str):
    try:
        return __import__(name)
    except ImportError:
        LOGGER.warning("%s is not installed; skipping.", name)
        return None


def load_feature_table() -> pd.DataFrame:
    cfg = load_config()
    path = resolve_path(cfg["paths"]["processed_dir"]) / "model_table.parquet"
    df = pd.read_parquet(path)
    df["timestamp"] = pd.to_datetime(df["timestamp"], utc=True).dt.tz_convert(cfg["project"]["timezone"])
    return df


def feature_columns(df: pd.DataFrame) -> list[str]:
    cfg = load_config()
    stored = resolve_path(cfg["paths"]["processed_dir"]) / "feature_columns.json"
    if stored.exists():
        cols = json.loads(stored.read_text(encoding="utf-8"))
        cols = [c for c in cols if c in df.columns]
        numeric = []
        for c in cols:
            if pd.api.types.is_numeric_dtype(df[c]) or pd.api.types.is_bool_dtype(df[c]):
                numeric.append(c)
            else:
                coerced = pd.to_numeric(df[c], errors="coerce")
                if coerced.notna().any():
                    numeric.append(c)
        return numeric
    blocked = {"timestamp", "station_id", "station_name", "location_id", "location_name", "quality_flags"}
    cols = []
    for c in df.columns:
        if c in blocked or c.startswith("target_"):
            continue
        if df[c].dtype.kind in "biufc":
            cols.append(c)
    return cols


def regression_metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict[str, float]:
    mask = np.isfinite(y_true) & np.isfinite(y_pred)
    yt, yp = y_true[mask], y_pred[mask]
    if len(yt) == 0:
        return {"n": 0, "mae": None, "rmse": None, "r2": None, "smape": None}
    mae = float(mean_absolute_error(yt, yp))
    rmse = float(np.sqrt(mean_squared_error(yt, yp)))
    r2 = float(r2_score(yt, yp))
    smape = float(np.mean(2.0 * np.abs(yp - yt) / (np.abs(yt) + np.abs(yp) + 1e-6)) * 100)
    mape = None
    if np.all(np.abs(yt) > 1e-6):
        mape = float(np.mean(np.abs((yt - yp) / yt)) * 100)
    return {"n": int(len(yt)), "mae": mae, "rmse": rmse, "r2": r2, "smape": smape, "mape": mape}


def _fit_sklearn(model, X, y):
    model.fit(X, y)
    return model


def build_estimators(n_jobs: int) -> dict[str, Any]:
    cfg = load_config()["models"]
    enabled = set(cfg["enabled"])
    estimators: dict[str, Any] = {}
    if "hist_gradient_boosting" in enabled:
        estimators["hist_gradient_boosting"] = HistGradientBoostingRegressor(
            max_depth=8,
            max_iter=200,
            learning_rate=0.08,
            l2_regularization=0.1,
            random_state=42,
        )
    if "random_forest" in enabled:
        estimators["random_forest"] = RandomForestRegressor(
            n_estimators=40,
            max_depth=12,
            min_samples_leaf=8,
            n_jobs=n_jobs,
            random_state=42,
        )
    xgb = _maybe_import("xgboost") if "xgboost" in enabled else None
    if xgb is not None:
        estimators["xgboost"] = xgb.XGBRegressor(
            n_estimators=300,
            max_depth=8,
            learning_rate=0.05,
            subsample=0.8,
            colsample_bytree=0.8,
            n_jobs=n_jobs,
            random_state=42,
            tree_method="hist",
        )
    lgb = _maybe_import("lightgbm") if "lightgbm" in enabled else None
    if lgb is not None:
        estimators["lightgbm"] = lgb.LGBMRegressor(
            n_estimators=400,
            learning_rate=0.05,
            num_leaves=48,
            subsample=0.8,
            colsample_bytree=0.8,
            n_jobs=n_jobs,
            random_state=42,
            verbose=-1,
        )
    cb = _maybe_import("catboost") if "catboost" in cfg.get("optional", []) else None
    if cb is not None:
        estimators["catboost"] = cb.CatBoostRegressor(
            depth=8,
            learning_rate=0.05,
            iterations=300,
            random_seed=42,
            verbose=False,
        )
    return estimators


def _xy(df: pd.DataFrame, cols: list[str], horizon: int):
    """Build X/y for a horizon; optionally align weather/calendar to t+h (serving match)."""
    from src.weather_horizon import (
        ALIGNMENT_TARGET_HORIZON,
        align_frame_weather_to_horizon,
        training_weather_alignment,
    )

    target = f"target_aqi_h{horizon}"
    work = df.dropna(subset=[target]).copy()
    alignment = training_weather_alignment()
    if alignment == ALIGNMENT_TARGET_HORIZON:
        work = align_frame_weather_to_horizon(work, int(horizon))
    # float32 matrix — full float64 apply() OOMs on ~1.5M×400 tables
    X = work.loc[:, cols].apply(pd.to_numeric, errors="coerce").astype("float32")
    y = work[target].astype(float).to_numpy()
    return work, X, y


def train_models(fast: bool = False) -> dict[str, Any]:
    cfg = load_config()
    df = load_feature_table()
    if fast:
        keep = df["station_id"].drop_duplicates().head(6)
        df = df[df["station_id"].isin(keep)]
        LOGGER.info("Fast mode: training on %s stations (%s rows)", keep.tolist(), f"{len(df):,}")

    cols = feature_columns(df)
    split = chronological_split(df)
    # Laptop / SIH RAM guard: keep most recent chronological train/valid rows
    # (still strictly before test; no future leakage).
    max_train = int(cfg["models"].get("max_train_rows", 450_000))
    max_valid = int(cfg["models"].get("max_valid_rows", 120_000))
    if len(split.train) > max_train:
        split.train = split.train.sort_values("timestamp").iloc[-max_train:].copy()
        LOGGER.info("Train subsampled chronologically to last %s rows", f"{len(split.train):,}")
    if len(split.valid) > max_valid:
        split.valid = split.valid.sort_values("timestamp").iloc[-max_valid:].copy()
        LOGGER.info("Valid subsampled chronologically to last %s rows", f"{len(split.valid):,}")
    LOGGER.info(
        "Split sizes train/valid/test = %s / %s / %s | cutoffs %s, %s",
        f"{len(split.train):,}",
        f"{len(split.valid):,}",
        f"{len(split.test):,}",
        split.cutoff_train,
        split.cutoff_valid,
    )

    horizons = list(cfg["models"]["direct_horizons"])
    n_jobs = int(cfg["models"]["n_jobs"])
    estimators = build_estimators(n_jobs)
    trained_dir = resolve_path(cfg["paths"]["models_dir"]) / "trained"
    trained_dir.mkdir(parents=True, exist_ok=True)

    registry: dict[str, Any] = {
        "training_date": datetime.now(timezone.utc).isoformat(),
        "dataset_range": [str(df["timestamp"].min()), str(df["timestamp"].max())],
        "split": {
            "method": "chronological",
            "train_end": str(split.cutoff_train),
            "valid_end": str(split.cutoff_valid),
            "n_train": int(len(split.train)),
            "n_valid": int(len(split.valid)),
            "n_test": int(len(split.test)),
        },
        "features": cols,
        "models": [],
    }

    # Fit on train only; score valid for selection (same protocol as tune.py).
    # Never fit on valid then score valid — that contaminates selection MAE.
    metrics_rows: list[dict[str, Any]] = []
    from src.weather_horizon import training_weather_alignment

    registry["fit_protocol"] = {
        "fit_on": "train",
        "select_on": "valid",
        "holdout": "test",
        "note": "Matches src/tune.py. Test is reserved for evaluate.py one-shot reporting.",
        "weather_training_alignment": training_weather_alignment(cfg),
    }

    for horizon in horizons:
        tr, X_tr, y_tr = _xy(split.train, cols, horizon)
        va, X_va, y_va = _xy(split.valid, cols, horizon)
        LOGGER.info("Horizon h=%s  train=%s  valid=%s", horizon, len(tr), len(va))

        base = baseline_forecast_frame(va, horizon, window=cfg["models"]["moving_average_window"])
        for name in ["persistence", "seasonal_naive", "moving_average"]:
            m = regression_metrics(base["y_true"].to_numpy(), base[name].to_numpy())
            m.update({"model": name, "horizon": horizon, "split": "valid"})
            metrics_rows.append(m)
            registry["models"].append(
                {
                    "name": name,
                    "version": "baseline",
                    "horizon": horizon,
                    "metrics_valid": m,
                    "path": None,
                }
            )

        for model_name, estimator in estimators.items():
            LOGGER.info("Fitting %s for h=%s", model_name, horizon)
            X_fit, y_fit = X_tr, y_tr
            if model_name == "random_forest" and len(X_tr) > 120_000:
                rng = np.random.RandomState(42)
                idx = rng.choice(len(X_tr), 120_000, replace=False)
                X_fit = X_tr.iloc[idx]
                y_fit = y_tr[idx]
                LOGGER.info("Random forest subsampled to %s rows", len(X_fit))
            medians = X_tr.median(numeric_only=True)
            X_fit_model, y_fit_model = X_fit, y_fit
            fillna = model_name == "random_forest"
            if fillna:
                X_fit_model = X_fit.fillna(medians)
            model = _fit_sklearn(estimator.__class__(**estimator.get_params()), X_fit_model, y_fit_model)
            X_va_model = X_va.fillna(medians) if fillna else X_va
            pred = np.asarray(model.predict(X_va_model), dtype=float)
            m = regression_metrics(y_va, pred)
            m.update({"model": model_name, "horizon": horizon, "split": "valid"})
            metrics_rows.append(m)
            fname = trained_dir / f"{model_name}_h{horizon}.joblib"
            joblib.dump(
                {
                    "model": model,
                    "features": cols,
                    "horizon": horizon,
                    "medians": medians.to_dict(),
                    "fillna": fillna,
                    "fit_on": "train",
                },
                fname,
            )
            registry["models"].append(
                {
                    "name": model_name,
                    "version": datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ"),
                    "horizon": horizon,
                    "metrics_valid": m,
                    "path": str(fname.relative_to(resolve_path("."))),
                    "hyperparameters": estimator.get_params(),
                    "fit_on": "train",
                }
            )

    metrics_df = pd.DataFrame(metrics_rows)
    reports = resolve_path(cfg["paths"]["reports_dir"])
    reports.mkdir(parents=True, exist_ok=True)
    metrics_df.to_csv(reports / "valid_metrics.csv", index=False)

    # Pick production model: best valid MAE among ML models at h=1, then reuse family.
    ml_h1 = metrics_df[(metrics_df["horizon"] == 1) & (~metrics_df["model"].isin(
        ["persistence", "seasonal_naive", "moving_average"]
    ))]
    production = None
    if not ml_h1.empty and ml_h1["mae"].notna().any():
        production = str(ml_h1.sort_values("mae").iloc[0]["model"])
    registry["production_model"] = production
    save_json(registry, resolve_path(cfg["paths"]["models_dir"]) / "registry" / "registry.json")
    LOGGER.info("Production model family: %s", production)
    return registry


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("--fast", action="store_true")
    args = parser.parse_args()
    train_models(fast=args.fast)

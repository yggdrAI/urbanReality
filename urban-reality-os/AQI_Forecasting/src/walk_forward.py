"""Chronological walk-forward evaluation (never shuffles time).

Retrains a compact HistGradientBoosting model per fold for reporting only.
Does **not** overwrite production ``models/trained/*`` artifacts.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from src.baselines import baseline_forecast_frame
from src.config import load_config, resolve_path
from src.splits import walk_forward_splits
from src.train import _xy, feature_columns, load_feature_table, regression_metrics
from src.utils import setup_logging

LOGGER = setup_logging("walk_forward")


def iter_walk_forward_frames(df: pd.DataFrame, ts_col: str = "timestamp"):
    """Yield (fold, train_df, test_df, train_end, test_start, test_end)."""
    for fold, t_tr, t_te0, t_te1 in walk_forward_splits(df, ts_col):
        train = df[df[ts_col] <= t_tr]
        test = df[(df[ts_col] >= t_te0) & (df[ts_col] <= t_te1)]
        yield fold, train, test, t_tr, t_te0, t_te1


def run_walk_forward(
    *,
    horizons: list[int] | None = None,
    max_iter: int = 80,
) -> pd.DataFrame:
    """Evaluate persistence + HGB across walk-forward folds.

    Metrics are out-of-fold for each fold's test window. Results are INTERIM
    (DEVELOPMENT pollution extract) — not final operational claims.
    """
    cfg = load_config()
    df = load_feature_table()
    cols = feature_columns(df)
    horizons = horizons or list(cfg["models"]["direct_horizons"])
    rows: list[dict[str, Any]] = []

    for fold, train, test, t_tr, t_te0, t_te1 in iter_walk_forward_frames(df):
        LOGGER.info(
            "Walk-forward fold %s | train_end=%s | test=%s→%s | n_train=%s n_test=%s",
            fold,
            t_tr,
            t_te0,
            t_te1,
            f"{len(train):,}",
            f"{len(test):,}",
        )
        for horizon in horizons:
            te, X_te, y_te = _xy(test, cols, horizon)
            if len(te) == 0:
                continue
            # Baselines on the fold test window
            base = baseline_forecast_frame(te, horizon, window=cfg["models"]["moving_average_window"])
            for name in ["persistence", "seasonal_naive", "moving_average"]:
                m = regression_metrics(base["y_true"].to_numpy(), base[name].to_numpy())
                m.update(
                    {
                        "model": name,
                        "horizon": horizon,
                        "fold": fold,
                        "train_end": str(t_tr),
                        "test_start": str(t_te0),
                        "test_end": str(t_te1),
                        "split": "walk_forward",
                        "data_role": (cfg.get("data") or {}).get("role", "DEVELOPMENT_INTERIM"),
                    }
                )
                rows.append(m)

            tr, X_tr, y_tr = _xy(train, cols, horizon)
            if len(tr) < 500:
                LOGGER.warning("Fold %s h=%s: insufficient train rows (%s); skip HGB.", fold, horizon, len(tr))
                continue
            model = HistGradientBoostingRegressor(
                max_depth=6,
                max_iter=max_iter,
                learning_rate=0.08,
                l2_regularization=0.1,
                random_state=42,
            )
            model.fit(X_tr, y_tr)
            pred = np.asarray(model.predict(X_te), dtype=float)
            m = regression_metrics(y_te, pred)
            m.update(
                {
                    "model": "hist_gradient_boosting",
                    "horizon": horizon,
                    "fold": fold,
                    "train_end": str(t_tr),
                    "test_start": str(t_te0),
                    "test_end": str(t_te1),
                    "split": "walk_forward",
                    "data_role": (cfg.get("data") or {}).get("role", "DEVELOPMENT_INTERIM"),
                    "note": "Fold-local HGB; does not replace production registry models.",
                }
            )
            rows.append(m)

    result = pd.DataFrame(rows)
    reports = resolve_path(cfg["paths"]["reports_dir"])
    reports.mkdir(parents=True, exist_ok=True)
    out = reports / "walk_forward.csv"
    result.to_csv(out, index=False)

    # Summary by model × horizon
    if not result.empty and "mae" in result.columns:
        summary = (
            result.groupby(["model", "horizon"], as_index=False)
            .agg(mae_mean=("mae", "mean"), rmse_mean=("rmse", "mean"), r2_mean=("r2", "mean"), n_folds=("fold", "nunique"))
        )
        summary.to_csv(reports / "walk_forward_summary.csv", index=False)
        LOGGER.info("Wrote %s and walk_forward_summary.csv (%s rows)", out, len(result))
    else:
        LOGGER.warning("Walk-forward produced no metric rows.")
    return result


if __name__ == "__main__":
    run_walk_forward()

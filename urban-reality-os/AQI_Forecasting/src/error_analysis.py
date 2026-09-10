"""Regime-based forecast error analysis on the chronological test split.

Uses existing production model artifacts when available. Does not retrain.
Writes reports/error_analysis.csv — INTERIM metrics only.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd

from src.aqi_calculator import category_from_aqi
from src.config import load_config, resolve_path
from src.splits import chronological_split
from src.train import _xy, feature_columns, load_feature_table, regression_metrics
from src.utils import load_json, setup_logging

LOGGER = setup_logging("error_analysis")


def _season_label(month: int) -> str:
    if month in (12, 1, 2):
        return "winter"
    if month in (3, 4, 5):
        return "summer"
    if month in (6, 7, 8, 9):
        return "monsoon"
    return "post_monsoon"


def _weather_regime(row: pd.Series) -> str:
    wind = row.get("wind_speed")
    precip = row.get("precipitation")
    try:
        w = float(wind) if pd.notna(wind) else np.nan
    except (TypeError, ValueError):
        w = np.nan
    try:
        p = float(precip) if pd.notna(precip) else 0.0
    except (TypeError, ValueError):
        p = 0.0
    if p > 0.1:
        return "rainfall"
    if np.isfinite(w) and w >= 4.0:
        return "high_wind"
    if np.isfinite(w) and w <= 1.5:
        return "low_wind_stagnation"
    return "moderate_wind"


def _fire_regime(row: pd.Series) -> str:
    cov = row.get("firms_coverage_flag", 0)
    inf = row.get("fire_influence_index", 0)
    try:
        c = float(cov) if pd.notna(cov) else 0.0
    except (TypeError, ValueError):
        c = 0.0
    try:
        f = float(inf) if pd.notna(inf) else 0.0
    except (TypeError, ValueError):
        f = 0.0
    if c < 0.5:
        return "firms_uncovered"
    if f > 0:
        return "fire_active"
    return "fire_covered_zero"


def _load_production_family() -> str:
    cfg = load_config()
    path = resolve_path(cfg["paths"]["models_dir"]) / "registry" / "registry.json"
    if path.exists():
        reg = load_json(path)
        if reg.get("production_model"):
            return str(reg["production_model"])
    # Fall back to any available joblib family
    trained = resolve_path(cfg["paths"]["models_dir"]) / "trained"
    for name in ("xgboost", "lightgbm", "hist_gradient_boosting"):
        if list(trained.glob(f"{name}_h1.joblib")):
            return name
    raise FileNotFoundError("No trained production models found. Run training first.")


def _predict_bundle(bundle: dict[str, Any], X: pd.DataFrame) -> np.ndarray:
    feat = [c for c in bundle["features"] if c in X.columns]
    X_use = X[feat]
    if bundle.get("fillna"):
        X_use = X_use.fillna(pd.Series(bundle.get("medians", {})))
    return np.asarray(bundle["model"].predict(X_use), dtype=float)


def build_error_rows(
    family: str | None = None,
    horizons: list[int] | None = None,
) -> pd.DataFrame:
    cfg = load_config()
    df = load_feature_table()
    cols = feature_columns(df)
    split = chronological_split(df)
    test = split.test
    family = family or _load_production_family()
    horizons = horizons or list(cfg["models"]["direct_horizons"])
    trained_dir = resolve_path(cfg["paths"]["models_dir"]) / "trained"
    detail_rows: list[dict[str, Any]] = []

    for horizon in horizons:
        path = trained_dir / f"{family}_h{horizon}.joblib"
        if not path.exists():
            LOGGER.warning("Missing %s; skip horizon %s", path.name, horizon)
            continue
        bundle = joblib.load(path)
        te, X_te, y_te = _xy(test, cols, horizon)
        if len(te) == 0:
            continue
        pred = _predict_bundle(bundle, X_te)
        work = te.reset_index(drop=True).copy()
        work["y_true"] = y_te
        work["y_pred"] = pred
        work["abs_error"] = np.abs(work["y_true"] - work["y_pred"])
        work["error"] = work["y_pred"] - work["y_true"]
        work["horizon"] = horizon
        work["model"] = family

        month = work["timestamp"].dt.month
        work["season"] = month.map(_season_label)
        work["aqi_category"] = [category_from_aqi(float(v))[0] if pd.notna(v) else None for v in work["y_true"]]
        work["pollution_episode"] = np.where(work["y_true"] >= 301, "severe_plus", "below_severe")
        work["weather_regime"] = work.apply(_weather_regime, axis=1)
        work["fire_regime"] = work.apply(_fire_regime, axis=1)

        for rec in work.to_dict(orient="records"):
            detail_rows.append(
                {
                    "timestamp": str(rec.get("timestamp")),
                    "station_id": rec.get("station_id"),
                    "location_id": rec.get("location_id"),
                    "horizon": horizon,
                    "model": family,
                    "y_true": rec.get("y_true"),
                    "y_pred": rec.get("y_pred"),
                    "abs_error": rec.get("abs_error"),
                    "error": rec.get("error"),
                    "season": rec.get("season"),
                    "aqi_category": rec.get("aqi_category"),
                    "pollution_episode": rec.get("pollution_episode"),
                    "weather_regime": rec.get("weather_regime"),
                    "fire_regime": rec.get("fire_regime"),
                    "data_role": (cfg.get("data") or {}).get("role", "DEVELOPMENT_INTERIM"),
                    "split": "test_chronological",
                }
            )

    return pd.DataFrame(detail_rows)


def summarize_errors(detail: pd.DataFrame) -> pd.DataFrame:
    if detail.empty:
        return detail
    frames = []
    group_specs = [
        (["horizon"], "by_horizon"),
        (["horizon", "season"], "by_season"),
        (["horizon", "aqi_category"], "by_aqi_category"),
        (["horizon", "pollution_episode"], "by_pollution_episode"),
        (["horizon", "weather_regime"], "by_weather_regime"),
        (["horizon", "fire_regime"], "by_fire_regime"),
    ]
    for keys, label in group_specs:
        present = [k for k in keys if k in detail.columns]
        if not present:
            continue
        g = detail.groupby(present, dropna=False)
        rows = []
        for key, grp in g:
            if len(grp) < 2:
                continue
            yt = grp["y_true"].to_numpy(dtype=float)
            yp = grp["y_pred"].to_numpy(dtype=float)
            m = regression_metrics(yt, yp)
            if m.get("n", 0) < 2:
                continue
            key_t = key if isinstance(key, tuple) else (key,)
            row = {present[i]: key_t[i] for i in range(len(present))}
            row.update(m)
            row["group"] = label
            row["model"] = grp["model"].iloc[0] if "model" in grp.columns else None
            rows.append(row)
        frames.append(pd.DataFrame(rows))
    return pd.concat(frames, ignore_index=True) if frames else pd.DataFrame()


def run_error_analysis(family: str | None = None) -> tuple[pd.DataFrame, pd.DataFrame]:
    detail = build_error_rows(family=family)
    summary = summarize_errors(detail)
    reports = resolve_path(load_config()["paths"]["reports_dir"])
    reports.mkdir(parents=True, exist_ok=True)
    detail_path = reports / "error_analysis_detail.csv"
    summary_path = reports / "error_analysis.csv"
    # Keep detail optional/large; always write summary as the required artifact
    if len(detail) > 200_000:
        detail.sample(n=200_000, random_state=42).to_csv(detail_path, index=False)
        LOGGER.info("Sampled error detail to 200k rows → %s", detail_path)
    else:
        detail.to_csv(detail_path, index=False)
    summary.to_csv(summary_path, index=False)
    LOGGER.info("Wrote %s (%s summary rows) and detail %s", summary_path, len(summary), detail_path)

    # Lightweight plot: MAE by horizon
    try:
        import matplotlib.pyplot as plt

        fig_dir = reports / "figures"
        fig_dir.mkdir(parents=True, exist_ok=True)
        by_h = summary[summary["group"] == "by_horizon"].sort_values("horizon")
        if not by_h.empty:
            fig, ax = plt.subplots(figsize=(7, 4))
            ax.plot(by_h["horizon"], by_h["mae"], marker="o", color="#cc0033")
            ax.set_xlabel("Forecast horizon (h)")
            ax.set_ylabel("MAE (AQI)")
            ax.set_title("Test MAE by horizon (INTERIM extract)")
            ax.grid(True, alpha=0.3)
            fig.tight_layout()
            fig.savefig(fig_dir / "error_mae_by_horizon.png", dpi=120)
            plt.close(fig)
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("Could not write error plot: %s", exc)

    return detail, summary


if __name__ == "__main__":
    run_error_analysis()

"""Compare direct AQI forecasting vs pollutant-first → CPCB AQI.

INTERIM experiment on the DEVELOPMENT pollution extract. Does not overwrite
production models. Selection uses validation MAE; test is reported once.
"""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from src.aqi_calculator import calculate_aqi
from src.config import load_config, resolve_path
from src.splits import chronological_split
from src.train import _xy, feature_columns, load_feature_table, regression_metrics
from src.utils import save_json, setup_logging
from src.weather_horizon import ALIGNMENT_TARGET_HORIZON, align_frame_weather_to_horizon, training_weather_alignment

LOGGER = setup_logging("pollutant_pathway")

POLLUTANTS = ["pm25", "pm10", "no2", "so2", "co", "o3"]


def _add_pollutant_targets(df: pd.DataFrame, horizons: list[int], pollutants: list[str]) -> pd.DataFrame:
    out = df.copy()
    grouped = out.groupby("station_id", group_keys=False)
    for p in pollutants:
        if p not in out.columns:
            continue
        for h in horizons:
            out[f"target_{p}_h{h}"] = grouped[p].shift(-h)
    return out


def _xy_pollutant(df: pd.DataFrame, cols: list[str], pollutant: str, horizon: int):
    target = f"target_{pollutant}_h{horizon}"
    work = df.dropna(subset=[target])
    X = work[cols].apply(pd.to_numeric, errors="coerce")
    y = work[target].astype(float).to_numpy()
    return work, X, y


def _aqi_from_predicted_pollutants(frame: pd.DataFrame, preds: dict[str, np.ndarray]) -> np.ndarray:
    """Build AQI from predicted concentrations (no fabricated pollutant values)."""
    n = len(frame)
    out = np.full(n, np.nan)
    for i in range(n):
        conc: dict[str, float | None] = {}
        for p, arr in preds.items():
            v = arr[i]
            conc[p] = float(v) if np.isfinite(v) else None
        # Fall back to origin concentrations for pollutants not predicted
        for p in POLLUTANTS:
            if p not in conc or conc[p] is None:
                if p in frame.columns:
                    raw = frame.iloc[i][p]
                    try:
                        conc[p] = float(raw) if pd.notna(raw) else None
                    except (TypeError, ValueError):
                        conc[p] = None
        result = calculate_aqi(conc, min_pollutants=2, require_pm=True)
        out[i] = result.aqi if result.aqi is not None else np.nan
    return out


def run_pathway_comparison(
    horizons: list[int] | None = None,
    pollutants: list[str] | None = None,
) -> pd.DataFrame:
    """Train compact HGB models for direct AQI vs pollutant→AQI pathways."""
    cfg = load_config()
    horizons = horizons or [1, 6, 24, 72]
    pollutants = pollutants or ["pm25", "pm10"]
    df = load_feature_table()
    cols = feature_columns(df)
    # Exclude raw pollutant columns from features when predicting that pollutant? Keep all
    # contemporaneous features as in production (including pollutants at t) — predicting
    # t+h from t is leakage-safe.
    df = _add_pollutant_targets(df, horizons, pollutants)
    if "aqi" in df.columns:
        # ensure aqi targets exist (normally already on model_table)
        for h in horizons:
            if f"target_aqi_h{h}" not in df.columns:
                df[f"target_aqi_h{h}"] = df.groupby("station_id")["aqi"].shift(-h)

    split = chronological_split(df)
    rows: list[dict[str, Any]] = []

    for horizon in horizons:
        target = f"target_aqi_h{horizon}"
        # Fit train-only; valid selects; test is one-shot report (tune.py protocol).
        # Use shared _xy so weather.training_alignment (target_horizon) applies.
        tr, X_tr, y_tr = _xy(split.train, cols, horizon)
        va, X_va, y_va = _xy(split.valid, cols, horizon)
        te, X_te, y_te = _xy(split.test, cols, horizon)
        if len(tr) == 0 or len(va) == 0 or len(te) == 0:
            LOGGER.warning("Skip h=%s; empty split after dropna.", horizon)
            continue

        # Pathway A: direct AQI
        direct = HistGradientBoostingRegressor(
            max_depth=6, max_iter=100, learning_rate=0.08, l2_regularization=0.1, random_state=42
        )
        direct.fit(X_tr, y_tr)
        pred_va_d = np.asarray(direct.predict(X_va), dtype=float)
        pred_te_d = np.asarray(direct.predict(X_te), dtype=float)
        m_va_d = regression_metrics(y_va, pred_va_d)
        m_te_d = regression_metrics(y_te, pred_te_d)
        rows.append(
            {
                "pathway": "direct_aqi",
                "horizon": horizon,
                "pollutants_modeled": None,
                "valid_mae": m_va_d["mae"],
                "valid_rmse": m_va_d["rmse"],
                "valid_r2": m_va_d["r2"],
                "test_mae": m_te_d["mae"],
                "test_rmse": m_te_d["rmse"],
                "test_r2": m_te_d["r2"],
                "n_valid": m_va_d["n"],
                "n_test": m_te_d["n"],
                "data_role": (cfg.get("data") or {}).get("role", "DEVELOPMENT_INTERIM"),
                "weather_training_alignment": training_weather_alignment(cfg),
            }
        )

        # Pathway B: pollutant-first (same weather alignment as direct)
        train_aligned = split.train
        valid_aligned = split.valid
        test_aligned = split.test
        if training_weather_alignment(cfg) == ALIGNMENT_TARGET_HORIZON:
            train_aligned = align_frame_weather_to_horizon(split.train, horizon)
            valid_aligned = align_frame_weather_to_horizon(split.valid, horizon)
            test_aligned = align_frame_weather_to_horizon(split.test, horizon)

        pred_va_p: dict[str, np.ndarray] = {}
        pred_te_p: dict[str, np.ndarray] = {}
        used = []
        for p in pollutants:
            if f"target_{p}_h{horizon}" not in df.columns:
                continue
            tr_p, X_tr_p, y_tr_p = _xy_pollutant(train_aligned, cols, p, horizon)
            va_p, X_va_p, y_va_p = _xy_pollutant(valid_aligned, cols, p, horizon)
            te_p, X_te_p, y_te_p = _xy_pollutant(test_aligned, cols, p, horizon)
            if len(tr_p) < 500:
                continue
            model_p = HistGradientBoostingRegressor(
                max_depth=6, max_iter=100, learning_rate=0.08, l2_regularization=0.1, random_state=42
            )
            model_p.fit(X_tr_p, y_tr_p)
            # Align predictions to the AQI evaluation rows via index merge
            va_pred_s = pd.Series(model_p.predict(X_va_p), index=va_p.index)
            te_pred_s = pd.Series(model_p.predict(X_te_p), index=te_p.index)
            pred_va_p[p] = va_pred_s.reindex(va.index).to_numpy(dtype=float)
            pred_te_p[p] = te_pred_s.reindex(te.index).to_numpy(dtype=float)
            used.append(p)

        if not used:
            LOGGER.warning("No pollutant models for h=%s", horizon)
            continue

        aqi_va = _aqi_from_predicted_pollutants(va, pred_va_p)
        aqi_te = _aqi_from_predicted_pollutants(te, pred_te_p)
        m_va_p = regression_metrics(y_va, aqi_va)
        m_te_p = regression_metrics(y_te, aqi_te)
        rows.append(
            {
                "pathway": "pollutant_then_aqi",
                "horizon": horizon,
                "pollutants_modeled": ",".join(used),
                "valid_mae": m_va_p["mae"],
                "valid_rmse": m_va_p["rmse"],
                "valid_r2": m_va_p["r2"],
                "test_mae": m_te_p["mae"],
                "test_rmse": m_te_p["rmse"],
                "test_r2": m_te_p["r2"],
                "n_valid": m_va_p["n"],
                "n_test": m_te_p["n"],
                "data_role": (cfg.get("data") or {}).get("role", "DEVELOPMENT_INTERIM"),
                "note": "Unpredicted pollutants fall back to origin-time concentrations (known at t).",
            }
        )
        LOGGER.info(
            "h=%s direct_valid_mae=%.3f pollutant_valid_mae=%.3f",
            horizon,
            m_va_d["mae"] or float("nan"),
            m_va_p["mae"] or float("nan"),
        )

    result = pd.DataFrame(rows)
    reports = resolve_path(cfg["paths"]["reports_dir"])
    reports.mkdir(parents=True, exist_ok=True)
    out = reports / "pathway_comparison.csv"
    result.to_csv(out, index=False)

    selection: dict[str, Any] = {
        "data_role": (cfg.get("data") or {}).get("role", "DEVELOPMENT_INTERIM"),
        "selection_rule": "Lower mean validation MAE across compared horizons; models fit on train only; test reported not used for choice.",
        "winner": None,
        "fit_on": "train",
        "note": "INTERIM experiment. Does not change production registry.",
    }
    if not result.empty:
        pivot = result.pivot_table(index="pathway", values="valid_mae", aggfunc="mean")
        if not pivot.empty and pivot["valid_mae"].notna().any():
            winner = str(pivot["valid_mae"].idxmin())
            selection["winner"] = winner
            selection["mean_valid_mae"] = pivot["valid_mae"].to_dict()
    save_json(selection, reports / "pathway_selection.json")
    LOGGER.info("Wrote %s; winner=%s", out, selection.get("winner"))
    return result


if __name__ == "__main__":
    run_pathway_comparison()

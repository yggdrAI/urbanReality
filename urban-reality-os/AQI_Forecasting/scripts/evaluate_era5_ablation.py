"""Lightweight ERA5 ablation: pollution-only vs +ERA5 vs +ERA5+spatial/temporal.

Does not retrain production LightGBM models. Uses HistGradientBoosting on a
chronological split — same protocol as src/ablation.py but focused on ERA5.

Requires either:
  - data/processed/era5/training_table_with_era5.parquet with pollution + era5 cols, or
  - data/processed/model_table.parquet that already contains era5_* columns

Never fabricates accuracy improvements; metrics come only from this run.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path
from typing import Any

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

import numpy as np
import pandas as pd
from sklearn.ensemble import HistGradientBoostingRegressor

from src.config import load_config, resolve_path
from src.era5 import ERA5_PROCESSED_REL
from src.era5.join import era5_features_available, era5_station_hourly_path
from src.feature_engineering import add_calendar_features, add_lag_rolling, add_targets
from src.splits import chronological_split
from src.train import regression_metrics
from src.utils import ensure_ist, save_json, setup_logging

LOGGER = setup_logging("evaluate_era5_ablation")

ERA5_SETS = {
    "1_pollution_only": {
        "description": "Pollution history + basic temporal + pollution lags",
        "include_prefixes": [],
        "include_exact": ["aqi", "pm25", "pm10", "no2", "so2", "co", "o3", "nh3"],
        "include_contains": ["aqi_lag_", "pm25_lag_", "pm10_lag_", "aqi_roll_", "pm25_roll_"],
        "include_temporal": True,
        "include_era5": False,
        "include_spatial": False,
    },
    "2_pollution_plus_era5": {
        "description": "Pollution + ERA5 meteorological features",
        "extends": "1_pollution_only",
        "include_era5": True,
    },
    "3_pollution_era5_spatial_temporal": {
        "description": "Pollution + ERA5 + existing spatial/dispersion/temporal extras when present",
        "extends": "2_pollution_plus_era5",
        "include_spatial": True,
    },
}


def _resolve_cols(all_cols: list[str], set_name: str) -> list[str]:
    chain = []
    cur = set_name
    while cur:
        chain.append(cur)
        cur = ERA5_SETS[cur].get("extends")
    chain = list(reversed(chain))

    exact: set[str] = set()
    contains: list[str] = []
    temporal = False
    use_era5 = False
    use_spatial = False
    for name in chain:
        spec = ERA5_SETS[name]
        exact.update(spec.get("include_exact") or [])
        contains.extend(spec.get("include_contains") or [])
        temporal = temporal or bool(spec.get("include_temporal"))
        use_era5 = use_era5 or bool(spec.get("include_era5"))
        use_spatial = use_spatial or bool(spec.get("include_spatial"))

    temporal_cols = {
        "hour",
        "dayofweek",
        "month",
        "dayofyear",
        "is_weekend",
        "hour_sin",
        "hour_cos",
        "doy_sin",
        "doy_cos",
        "month_sin",
        "month_cos",
    }
    spatial_prefixes = (
        "upwind_",
        "neighbor_",
        "regional_",
        "dispersion_",
        "stagnation_",
        "inversion_",
        "stability_",
        "pollution_gradient",
    )

    chosen = []
    for c in all_cols:
        if c in exact:
            chosen.append(c)
            continue
        if any(tok in c for tok in contains):
            chosen.append(c)
            continue
        if temporal and c in temporal_cols:
            chosen.append(c)
            continue
        if use_era5 and c.startswith("era5_"):
            chosen.append(c)
            continue
        if use_spatial and any(c.startswith(p) or c == p for p in spatial_prefixes):
            chosen.append(c)
            continue
    # unique preserve order
    seen = set()
    return [c for c in chosen if not (c in seen or seen.add(c))]


def _prepare_lightweight_table(max_rows: int | None, horizons: list[int]) -> pd.DataFrame:
    """Build a lightweight pollution+ERA5 frame when full model_table lacks era5_*."""
    cfg = load_config()
    training = resolve_path(ERA5_PROCESSED_REL) / "training_table_with_era5.parquet"
    if training.exists():
        df = pd.read_parquet(training)
    else:
        hourly = resolve_path(cfg["paths"]["processed_dir"]) / "hourly_station.parquet"
        if not hourly.exists():
            raise FileNotFoundError(hourly)
        from src.era5.join import add_era5_archive_features

        df = add_era5_archive_features(pd.read_parquet(hourly))

    df["timestamp"] = ensure_ist(df["timestamp"]).dt.floor("h")
    df = df.sort_values(["station_id", "timestamp"]).reset_index(drop=True)
    if max_rows and len(df) > max_rows:
        # Keep chronological tail for recent coverage (still split chronologically later)
        df = df.iloc[-max_rows:].copy()
        LOGGER.info("Subsampled to last %s rows for lightweight ablation", f"{max_rows:,}")

    df = add_calendar_features(df)
    poll_vars = [c for c in ["aqi", "pm25", "pm10", "no2", "so2", "co", "o3", "nh3"] if c in df.columns]
    df, _ = add_lag_rolling(df, poll_vars, [1, 3, 6, 12, 24], [6, 24], ["mean"])
    era_bases = [
        c
        for c in [
            "era5_temperature_c",
            "era5_wind_speed",
            "era5_precipitation_mm",
            "era5_boundary_layer_height",
            "era5_surface_pressure",
            "era5_cloud_cover",
        ]
        if c in df.columns
    ]
    # Causal ERA5 lags already in station_hourly; keep as-is
    df = add_targets(df, horizons)
    return df


def _xy(df: pd.DataFrame, cols: list[str], horizon: int):
    target = f"target_aqi_h{horizon}"
    use = df.dropna(subset=[target]).copy()
    for c in cols:
        if c not in use.columns:
            use[c] = np.nan
    X = use[cols].apply(pd.to_numeric, errors="coerce")
    # train-only median fill applied by caller after split — here just float
    y = use[target].astype(float)
    return use, X, y


def run_era5_ablation(
    horizons: list[int] | None = None,
    max_rows: int | None = 250_000,
    by_station: bool = False,
) -> pd.DataFrame:
    if not era5_features_available():
        raise FileNotFoundError(
            f"ERA5 features missing ({era5_station_hourly_path()}). "
            "Run: python scripts/build_era5_features.py && python scripts/build_training_dataset.py"
        )

    cfg = load_config()
    horizons = horizons or [1, 6, 24]
    model_table = resolve_path(cfg["paths"]["processed_dir"]) / "model_table.parquet"
    if model_table.exists():
        df = pd.read_parquet(model_table)
        df["timestamp"] = ensure_ist(df["timestamp"])
        era_cols = [c for c in df.columns if str(c).startswith("era5_")]
        if len(era_cols) < 3:
            LOGGER.warning("model_table has few ERA5 columns (%s); building lightweight table", len(era_cols))
            df = _prepare_lightweight_table(max_rows, horizons)
        elif max_rows and len(df) > max_rows:
            df = df.sort_values("timestamp").iloc[-max_rows:].copy()
    else:
        df = _prepare_lightweight_table(max_rows, horizons)

    era_cols = [c for c in df.columns if str(c).startswith("era5_")]
    if len(era_cols) < 3:
        raise RuntimeError(
            "Fewer than 3 era5_* columns found after prepare. "
            "Run build_era5_features.py then build_training_dataset.py."
        )

    split = chronological_split(df)
    all_cols = [c for c in df.columns if df[c].dtype.kind in "biufc" and not str(c).startswith("target_")]
    rows: list[dict[str, Any]] = []

    for set_name, spec in ERA5_SETS.items():
        cols = _resolve_cols(all_cols, set_name)
        if len(cols) < 5:
            LOGGER.warning("%s resolved only %s cols; skip", set_name, len(cols))
            continue
        LOGGER.info("%s → %s features", set_name, len(cols))
        for h in horizons:
            tr, X_tr, y_tr = _xy(split.train, cols, h)
            va, X_va, y_va = _xy(split.valid, cols, h)
            te, X_te, y_te = _xy(split.test, cols, h)
            med = X_tr.median(numeric_only=True)
            X_tr = X_tr.fillna(med)
            X_va = X_va.fillna(med)
            X_te = X_te.fillna(med)
            model = HistGradientBoostingRegressor(
                max_depth=8, max_iter=120, learning_rate=0.08, l2_regularization=0.1, random_state=42
            )
            model.fit(X_tr, y_tr)
            pred_va = np.asarray(model.predict(X_va), dtype=float)
            pred_te = np.asarray(model.predict(X_te), dtype=float)
            m_va = regression_metrics(y_va.to_numpy(), pred_va)
            m_te = regression_metrics(y_te.to_numpy(), pred_te)
            rows.append(
                {
                    "ablation_set": set_name,
                    "description": spec["description"],
                    "horizon": h,
                    "n_features": len(cols),
                    "valid_mae": m_va["mae"],
                    "valid_rmse": m_va["rmse"],
                    "valid_r2": m_va["r2"],
                    "valid_mape": m_va.get("mape"),
                    "test_mae": m_te["mae"],
                    "test_rmse": m_te["rmse"],
                    "test_r2": m_te["r2"],
                    "test_mape": m_te.get("mape"),
                    "n_train": int(len(y_tr)),
                    "n_valid": int(len(y_va)),
                    "n_test": int(len(y_te)),
                }
            )
            if by_station and "station_id" in te.columns:
                te = te.copy()
                te["_pred"] = pred_te
                te["_yt"] = y_te.to_numpy()
                for sid, g in te.groupby("station_id"):
                    sm = regression_metrics(g["_yt"].to_numpy(), g["_pred"].to_numpy())
                    rows.append(
                        {
                            "ablation_set": set_name,
                            "description": spec["description"],
                            "horizon": h,
                            "station_id": sid,
                            "n_features": len(cols),
                            "test_mae": sm["mae"],
                            "test_rmse": sm["rmse"],
                            "test_r2": sm["r2"],
                            "test_mape": sm.get("mape"),
                            "n_test": sm["n"],
                        }
                    )

    result = pd.DataFrame(rows)
    # Separate overall vs optional per-station rows
    if "station_id" in result.columns:
        overall = result[result["station_id"].isna()].copy()
        if overall.empty:
            overall = result.copy()
    else:
        overall = result.copy()

    cfg = load_config()
    out_dir = resolve_path(ERA5_PROCESSED_REL)
    reports = resolve_path(cfg["paths"]["reports_dir"])
    reports.mkdir(parents=True, exist_ok=True)
    csv_path = reports / "era5_ablation_comparison.csv"
    result.to_csv(csv_path, index=False)

    ranking = (
        overall.groupby("ablation_set")["valid_mae"].mean().sort_values().rename("mean_valid_mae").reset_index()
        if not overall.empty and "valid_mae" in overall.columns
        else pd.DataFrame()
    )
    selection = {
        "selection_rule": "lowest mean validation MAE across horizons (this script only)",
        "winner_ablation_set": str(ranking.iloc[0]["ablation_set"]) if len(ranking) else None,
        "ranking": ranking.to_dict(orient="records"),
        "horizons": horizons,
        "max_rows": max_rows,
        "n_era5_columns": len(era_cols),
        "csv": str(csv_path),
        "disclaimer": (
            "Metrics are from this lightweight HistGradientBoosting run only. "
            "Do not claim production LightGBM improvement until a full retrain is executed."
        ),
    }
    save_json(selection, reports / "era5_ablation_selection.json")
    save_json(selection, out_dir / "era5_ablation_selection.json")
    LOGGER.info("ERA5 ablation complete → %s winner=%s", csv_path, selection["winner_ablation_set"])
    return result


def main() -> None:
    parser = argparse.ArgumentParser(description="ERA5 vs pollution-only ablation")
    parser.add_argument("--horizons", type=int, nargs="+", default=[1, 6, 24])
    parser.add_argument("--max-rows", type=int, default=250000, help="Cap rows for faster SIH runs (0=all)")
    parser.add_argument("--by-station", action="store_true")
    args = parser.parse_args()
    max_rows = None if args.max_rows == 0 else args.max_rows
    run_era5_ablation(horizons=args.horizons, max_rows=max_rows, by_station=args.by_station)


if __name__ == "__main__":
    main()

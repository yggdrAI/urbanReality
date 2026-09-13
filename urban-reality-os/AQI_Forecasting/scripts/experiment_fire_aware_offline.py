"""Offline experiment: baseline LightGBM vs fire-aware features.

Bounded for large model_table.parquet (~2M rows). Uses:
- validation stations only (DEL_DWK, DEL_LOD, …)
- preferred Oct–Nov stubble-season windows (where fire signal matters)
- chronological timestamp splits (no random temporal shuffle)
- capped row count + compact LightGBM

Does NOT promote features to production.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

_ROOT = Path(__file__).resolve().parents[1]
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

import numpy as np
import pandas as pd
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

from src.config import resolve_path
from src.factors.fire_ml_features import (
    candidate_feature_names,
    production_fire_features_enabled,
    time_based_split_by_timestamp,
)
from src.utils import setup_logging

LOGGER = setup_logging("experiment_fire_aware")

HORIZONS = (1, 6, 12, 24, 48, 72)
VALIDATION_STATIONS = ("DEL_DWK", "DEL_LOD", "DEL_BAW", "DEL_AV", "DEL_PB", "DEL_ALI")
DEFAULT_MAX_ROWS = 80_000
STUBBLE_MONTHS = (10, 11)


def _mape(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    mask = np.asarray(y_true, dtype=float) != 0
    if not mask.any():
        return float("nan")
    yt = np.asarray(y_true, dtype=float)[mask]
    yp = np.asarray(y_pred, dtype=float)[mask]
    return float(np.mean(np.abs((yt - yp) / yt)) * 100.0)


def _metrics(y_true: np.ndarray, y_pred: np.ndarray) -> dict[str, float]:
    return {
        "MAE": float(mean_absolute_error(y_true, y_pred)),
        "RMSE": float(np.sqrt(mean_squared_error(y_true, y_pred))),
        "R2": float(r2_score(y_true, y_pred)) if len(y_true) > 1 else float("nan"),
        "MAPE": _mape(y_true, y_pred),
        "n": int(len(y_true)),
    }


def _fire_columns(df: pd.DataFrame) -> list[str]:
    named = [c for c in candidate_feature_names() if c in df.columns]
    legacy = [
        c
        for c in df.columns
        if c.startswith("fire_")
        or c.startswith("upwind_fire")
        or c in {"fire_influence_index", "firms_coverage_flag", "hours_since_nearest_fire", "stubble_season_proxy"}
    ]
    return sorted(set(named) | set(legacy))


def _baseline_columns(df: pd.DataFrame, fire_cols: list[str]) -> list[str]:
    exclude = {
        "timestamp",
        "station_id",
        "location_id",
        "aqi_category",
        "name",
        "station_name",
        "latitude",
        "longitude",
    }
    exclude |= {c for c in df.columns if str(c).startswith("target_")}
    cols = [
        c
        for c in df.columns
        if c not in exclude
        and c not in fire_cols
        and pd.api.types.is_numeric_dtype(df[c])
    ]
    # Cap dimensionality for a fair, fast offline probe
    preferred = [
        c
        for c in cols
        if c.startswith(("aqi", "pm", "no2", "so2", "co", "o3", "nh3", "temp", "humid", "wind", "press", "precip", "blh", "pbl", "is_", "hour", "dow", "month"))
        or "_lag_" in c
        or "_roll_" in c
        or c in {"temperature", "humidity", "wind_speed", "wind_direction", "pressure", "precipitation"}
    ]
    if len(preferred) >= 20:
        return preferred
    return cols[:120]


def _load_bounded_frame(
    path: Path,
    *,
    stations: tuple[str, ...],
    max_rows: int,
    stubble_only: bool,
) -> tuple[pd.DataFrame, dict]:
    """Read only needed columns; filter stations; prefer stubble season; cap rows."""
    meta: dict = {"path": str(path), "stations": list(stations), "max_rows": max_rows}

    # Column prune via parquet schema when possible
    import pyarrow.parquet as pq

    schema_names = set(pq.read_schema(path).names)
    base_cols = ["timestamp", "station_id", "aqi"]
    target_cols = [f"target_aqi_h{h}" for h in HORIZONS if f"target_aqi_h{h}" in schema_names]
    # Peek fire + weather-ish columns
    peek = pq.read_schema(path).names
    fire_like = [
        c
        for c in peek
        if c.startswith("fire_")
        or c.startswith("upwind_fire")
        or c in {"fire_influence_index", "firms_coverage_flag", "hours_since_nearest_fire", "stubble_season_proxy"}
    ]
    weather_like = [
        c
        for c in peek
        if c
        in {
            "temperature",
            "humidity",
            "wind_speed",
            "wind_direction",
            "pressure",
            "precipitation",
            "pm25",
            "pm10",
            "no2",
            "so2",
            "co",
            "o3",
            "nh3",
        }
        or "_lag_" in c
        or "_roll_" in c
        or c.startswith("is_")
    ]
    # Keep lag/roll count manageable
    weather_like = weather_like[:80]
    cols = [c for c in base_cols + target_cols + fire_like + weather_like if c in schema_names]
    cols = list(dict.fromkeys(cols))

    df = pd.read_parquet(path, columns=cols)
    df["timestamp"] = pd.to_datetime(df["timestamp"], utc=True)
    df = df[df["station_id"].isin(stations)].copy()
    meta["rows_after_station_filter"] = len(df)

    if stubble_only:
        month = df["timestamp"].dt.month
        stub = df[month.isin(STUBBLE_MONTHS)]
        if len(stub) >= 500:
            df = stub
            meta["filter"] = "stubble_months_oct_nov"
        else:
            meta["filter"] = "all_months_stubble_too_small"
    else:
        meta["filter"] = "all_months"

    df = df.sort_values(["timestamp", "station_id"]).reset_index(drop=True)
    if len(df) > max_rows:
        # Keep the most recent max_rows (still chronological for split)
        df = df.iloc[-max_rows:].reset_index(drop=True)
        meta["truncated_to_recent"] = max_rows
    meta["rows_used"] = len(df)
    meta["time_start"] = str(df["timestamp"].min()) if len(df) else None
    meta["time_end"] = str(df["timestamp"].max()) if len(df) else None
    meta["fire_columns"] = _fire_columns(df)
    return df, meta


def run_offline_experiment(
    model_table_path: Path | None = None,
    *,
    output_dir: Path | None = None,
    max_rows: int = DEFAULT_MAX_ROWS,
    stations: tuple[str, ...] = VALIDATION_STATIONS,
    stubble_only: bool = True,
) -> dict:
    path = model_table_path or resolve_path("data/processed/model_table.parquet")
    out_dir = output_dir or resolve_path("reports/fire_impact")
    out_dir.mkdir(parents=True, exist_ok=True)

    report: dict = {
        "experiment": "baseline_vs_fire_aware",
        "production_fire_features_enabled": production_fire_features_enabled(),
        "note": (
            "Offline only. Fire features are NOT enabled in production LightGBM "
            "unless factors.use_live_nasa_fire_features_in_production=true after validation. "
            "Correlation/improvement here is exploratory — not scientific validation of causation."
        ),
        "horizons": {},
        "improved": False,
        "improved_horizons": [],
        "status": "pending",
    }

    if not path.exists():
        report["status"] = "skipped"
        report["reason"] = f"Missing {path}"
        (out_dir / "fire_aware_experiment.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
        LOGGER.warning("%s", report["reason"])
        return report

    try:
        import lightgbm as lgb
    except ImportError:
        report["status"] = "skipped"
        report["reason"] = "lightgbm not installed"
        (out_dir / "fire_aware_experiment.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
        return report

    df, load_meta = _load_bounded_frame(
        path, stations=stations, max_rows=max_rows, stubble_only=stubble_only
    )
    report["data"] = load_meta
    fire_cols = load_meta["fire_columns"]

    if len(df) < 200:
        report["status"] = "skipped"
        report["reason"] = f"insufficient rows after filters: {len(df)}"
        (out_dir / "fire_aware_experiment.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
        return report

    # Ensure targets exist
    for h in HORIZONS:
        target = f"target_aqi_h{h}"
        if target not in df.columns and "aqi" in df.columns:
            df[target] = df.groupby("station_id", sort=False)["aqi"].shift(-h)

    baseline_cols = _baseline_columns(df, fire_cols)
    fire_aware_cols = baseline_cols + [c for c in fire_cols if c in df.columns]
    report["feature_counts"] = {
        "baseline": len(baseline_cols),
        "fire_aware": len(fire_aware_cols),
        "fire_only": len(fire_aware_cols) - len(baseline_cols),
    }

    improved_horizons: list[str] = []
    for h in HORIZONS:
        target = f"target_aqi_h{h}"
        if target not in df.columns:
            report["horizons"][str(h)] = {"status": "missing_target"}
            continue

        work = df.dropna(subset=[target]).reset_index(drop=True)
        if len(work) < 200:
            report["horizons"][str(h)] = {"status": "insufficient_rows", "n": len(work)}
            continue

        train_idx, val_idx, test_idx = time_based_split_by_timestamp(work["timestamp"])
        if len(train_idx) < 50 or len(val_idx) < 20 or len(test_idx) < 20:
            report["horizons"][str(h)] = {
                "status": "split_too_small",
                "n_train": int(len(train_idx)),
                "n_val": int(len(val_idx)),
                "n_test": int(len(test_idx)),
            }
            continue

        y = work[target].to_numpy(dtype=float)

        def _fit_predict(cols: list[str]) -> dict:
            X = work[cols].replace([np.inf, -np.inf], np.nan).fillna(0.0).to_numpy(dtype=float)
            model = lgb.LGBMRegressor(
                n_estimators=80,
                learning_rate=0.05,
                num_leaves=31,
                min_child_samples=20,
                subsample=0.8,
                colsample_bytree=0.8,
                verbosity=-1,
                n_jobs=2,
            )
            model.fit(X[train_idx], y[train_idx])
            return {
                "val": _metrics(y[val_idx], model.predict(X[val_idx])),
                "test": _metrics(y[test_idx], model.predict(X[test_idx])),
            }

        LOGGER.info("Horizon +%sh: train=%s val=%s test=%s", h, len(train_idx), len(val_idx), len(test_idx))
        baseline = _fit_predict(baseline_cols)
        if fire_aware_cols != baseline_cols and (len(fire_aware_cols) > len(baseline_cols)):
            fire_aware = _fit_predict(fire_aware_cols)
        else:
            fire_aware = baseline

        val_improved = fire_aware["val"]["MAE"] < baseline["val"]["MAE"] * 0.995  # >0.5% MAE gain
        test_improved = fire_aware["test"]["MAE"] < baseline["test"]["MAE"] * 0.995
        if val_improved:
            improved_horizons.append(str(h))

        report["horizons"][str(h)] = {
            "baseline": baseline,
            "fire_aware": fire_aware,
            "fire_feature_count": len(fire_aware_cols) - len(baseline_cols),
            "val_mae_improved": val_improved,
            "test_mae_improved": test_improved,
            "n_train": int(len(train_idx)),
            "n_val": int(len(val_idx)),
            "n_test": int(len(test_idx)),
        }

    # Require majority of evaluated horizons to improve on val before recommending promote
    evaluated = [h for h, b in report["horizons"].items() if "baseline" in b]
    report["improved_horizons"] = improved_horizons
    report["improved"] = bool(improved_horizons) and len(improved_horizons) >= max(1, len(evaluated) // 2)
    report["status"] = "complete"
    report["recommendation"] = (
        "Validation suggests fire features may help on some horizons — still keep "
        "use_live_nasa_fire_features_in_production=false until leakage review and full retrain protocol."
        if report["improved"]
        else "Do NOT force fire features into production — offline validation did not show clear, "
        "consistent validation MAE improvement across horizons."
    )
    report["production_model_uses_live_nasa_fire_features"] = production_fire_features_enabled()

    out_path = out_dir / "fire_aware_experiment.json"
    out_path.write_text(json.dumps(report, indent=2), encoding="utf-8")

    md = out_dir / "fire_aware_experiment.md"
    lines = [
        "# Fire-aware offline experiment",
        "",
        f"Status: **{report['status']}**",
        f"Consistent improvement: **{report['improved']}**",
        f"Improved horizons (val MAE): {', '.join(improved_horizons) or 'none'}",
        f"Production flag enabled: **{report['production_model_uses_live_nasa_fire_features']}**",
        f"Rows used: **{load_meta.get('rows_used')}** ({load_meta.get('filter')})",
        f"Window: {load_meta.get('time_start')} → {load_meta.get('time_end')}",
        "",
        report["recommendation"],
        "",
        "| Horizon | Baseline MAE (val) | Fire-aware MAE (val) | Baseline MAE (test) | Fire-aware MAE (test) | Val↑ |",
        "|---------|-------------------:|---------------------:|--------------------:|----------------------:|:----:|",
    ]
    for h, block in report["horizons"].items():
        if "baseline" not in block:
            lines.append(f"| +{h}h | — | — | — | — | {block.get('status', '?')} |")
            continue
        bv = block["baseline"]["val"]["MAE"]
        fv = block["fire_aware"]["val"]["MAE"]
        bt = block["baseline"]["test"]["MAE"]
        ft = block["fire_aware"]["test"]["MAE"]
        lines.append(
            f"| +{h}h | {bv:.3f} | {fv:.3f} | {bt:.3f} | {ft:.3f} | {block['val_mae_improved']} |"
        )
    md.write_text("\n".join(lines), encoding="utf-8")
    LOGGER.info("Wrote %s", out_path)
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="Offline baseline vs fire-aware LightGBM probe")
    parser.add_argument("--max-rows", type=int, default=DEFAULT_MAX_ROWS)
    parser.add_argument("--all-months", action="store_true", help="Do not restrict to Oct–Nov")
    parser.add_argument(
        "--stations",
        nargs="*",
        default=list(VALIDATION_STATIONS),
        help="Station IDs to include",
    )
    args = parser.parse_args()
    run_offline_experiment(
        max_rows=args.max_rows,
        stations=tuple(args.stations),
        stubble_only=not args.all_months,
    )


if __name__ == "__main__":
    main()

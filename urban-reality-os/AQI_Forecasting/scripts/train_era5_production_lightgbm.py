"""Train versioned production-quality LightGBM A/B on ERA5 common rows.

MODEL A: production baseline features (no era5_*)
MODEL B: baseline + canonical ERA5 (config/era5_feature_schema.yaml)

Does NOT overwrite models/trained/lightgbm_h*.joblib or flip production_model.
Artifacts:
  models/trained/lightgbm_era5_baseline/
  models/trained/lightgbm_era5/
  models/registry/era5_candidate_registry.json
  reports/era5_readiness/lightgbm_era5_*
"""

from __future__ import annotations

import argparse
import json
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import joblib
import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.config import load_config, resolve_path  # noqa: E402
from src.era5.experiment import filter_experiment_window, load_era5_experiment_config  # noqa: E402
from src.era5.join import era5_station_hourly_path  # noqa: E402
from src.era5.schema import (  # noqa: E402
    canonical_era5_feature_names,
    load_era5_feature_schema,
    strip_all_era5_names,
)
from src.splits import chronological_split  # noqa: E402
from src.train import _xy, build_estimators, regression_metrics  # noqa: E402
from src.utils import ensure_ist, save_json, setup_logging  # noqa: E402
from src.weather_horizon import training_weather_alignment  # noqa: E402

LOGGER = setup_logging("train_era5_production_lightgbm")

HORIZONS = [1, 6, 24]
FAMILY_A = "lightgbm_era5_baseline"
FAMILY_B = "lightgbm_era5"


def _prod_feature_list() -> list[str]:
    cfg = load_config()
    path = resolve_path(cfg["paths"]["processed_dir"]) / "feature_columns.json"
    if path.exists():
        return list(json.loads(path.read_text(encoding="utf-8")))
    reg = resolve_path(cfg["paths"]["models_dir"]) / "registry" / "registry.json"
    if reg.exists():
        return list(json.loads(reg.read_text(encoding="utf-8")).get("features") or [])
    raise FileNotFoundError("No production feature_columns.json / registry features")


def _build_common_table(max_rows: int | None = None) -> tuple[pd.DataFrame, dict[str, Any]]:
    cfg = load_config()
    exp = load_era5_experiment_config()
    model_path = resolve_path(cfg["paths"]["processed_dir"]) / "model_table.parquet"
    era_path = era5_station_hourly_path()
    if not model_path.exists():
        raise FileNotFoundError(model_path)
    if not era_path.exists():
        raise FileNotFoundError(era_path)

    LOGGER.info("Loading model_table (experiment window filter after load)…")
    df = pd.read_parquet(model_path)
    df["timestamp"] = ensure_ist(df["timestamp"]).dt.floor("h")
    n0 = len(df)
    df = filter_experiment_window(df)
    LOGGER.info("Experiment window rows: %s → %s", f"{n0:,}", f"{len(df):,}")

    # Drop legacy optional ERA5 before joining canonical archive columns
    legacy_drop = [c for c in df.columns if str(c).startswith("era5_")]
    if legacy_drop:
        df = df.drop(columns=legacy_drop, errors="ignore")
        LOGGER.info("Dropped legacy/prior era5_* from model_table: %s", legacy_drop)

    era = pd.read_parquet(era_path)
    era["timestamp"] = ensure_ist(era["timestamp"]).dt.floor("h")
    era_cols = [c for c in era.columns if c not in ("station_id", "timestamp")]
    # Prefer coverage flag on joined frame
    era = era.drop_duplicates(["station_id", "timestamp"], keep="last")

    LOGGER.info("Joining canonical ERA5 (%s feature cols)…", len(era_cols))
    merged = df.merge(era, on=["station_id", "timestamp"], how="left")
    if "era5_archive_coverage_flag" not in merged.columns:
        if "era5_temperature" in merged.columns:
            merged["era5_archive_coverage_flag"] = merged["era5_temperature"].notna().astype(float)
        else:
            merged["era5_archive_coverage_flag"] = 0.0

    common = merged[merged["era5_archive_coverage_flag"].fillna(0) > 0.5].copy()
    LOGGER.info("Common ERA5-covered rows: %s", f"{len(common):,}")

    if max_rows and len(common) > max_rows:
        common = common.sort_values("timestamp").iloc[-max_rows:].copy()
        LOGGER.info("Chronological tail subsample to %s rows", f"{len(common):,}")

    meta = {
        "model_table": str(model_path),
        "era5_station_hourly": str(era_path),
        "experiment": exp,
        "n_model_table": int(n0),
        "n_experiment_window": int(len(df)),
        "n_common_era5_covered": int(len(common)),
        "timestamp_min": str(common["timestamp"].min()) if len(common) else None,
        "timestamp_max": str(common["timestamp"].max()) if len(common) else None,
        "n_stations": int(common["station_id"].nunique()) if len(common) else 0,
        "weather_training_alignment": training_weather_alignment(cfg),
        "schema_version": load_era5_feature_schema().get("schema_version"),
        "legacy_era5_dropped_before_join": legacy_drop,
        "note": (
            "A/B share identical common rows. ERA5 stays origin-time; "
            "primary weather may be horizon-aligned per config."
        ),
    }
    return common, meta


def _feature_sets(df: pd.DataFrame) -> dict[str, list[str]]:
    prod = _prod_feature_list()
    baseline = [
        c
        for c in strip_all_era5_names(prod)
        if c in df.columns
        and (pd.api.types.is_numeric_dtype(df[c]) or pd.api.types.is_bool_dtype(df[c]))
    ]

    canonical = [c for c in canonical_era5_feature_names() if c in df.columns]
    # Exclude non-numeric meta
    canonical = [
        c
        for c in canonical
        if c != "era5_archive_status"
        and (pd.api.types.is_numeric_dtype(df[c]) or pd.api.types.is_bool_dtype(df[c]))
    ]
    era5_b = sorted(set(baseline) | set(canonical))
    return {
        "A_baseline": baseline,
        "B_baseline_plus_era5": era5_b,
        "canonical_era5_present": canonical,
        "canonical_era5_missing": [
            c for c in canonical_era5_feature_names() if c not in df.columns and c != "era5_archive_status"
        ],
    }


def _aqi_bin(series: pd.Series) -> pd.Series:
    bins = [-np.inf, 50, 100, 200, 300, 400, np.inf]
    labels = ["0-50", "51-100", "101-200", "201-300", "301-400", "400+"]
    return pd.cut(series, bins=bins, labels=labels)


def _per_station_metrics(frame: pd.DataFrame, y_true: np.ndarray, y_pred: np.ndarray) -> list[dict[str, Any]]:
    tmp = frame[["station_id"]].copy()
    tmp["y_true"] = y_true
    tmp["y_pred"] = y_pred
    rows = []
    for sid, g in tmp.groupby("station_id", sort=False):
        m = regression_metrics(g["y_true"].to_numpy(), g["y_pred"].to_numpy())
        m["station_id"] = str(sid)
        rows.append(m)
    return rows


def _fit_family(
    *,
    family: str,
    cols: list[str],
    split,
    horizons: list[int],
    out_dir: Path,
    max_train: int,
    max_valid: int,
) -> dict[str, Any]:
    lgb_est = build_estimators(n_jobs=int(load_config()["models"]["n_jobs"])).get("lightgbm")
    if lgb_est is None:
        raise RuntimeError("lightgbm not available / not enabled in config")

    train = split.train
    valid = split.valid
    test = split.test
    if len(train) > max_train:
        train = train.sort_values("timestamp").iloc[-max_train:].copy()
    if len(valid) > max_valid:
        valid = valid.sort_values("timestamp").iloc[-max_valid:].copy()

    out_dir.mkdir(parents=True, exist_ok=True)
    family_reg: dict[str, Any] = {
        "family": family,
        "features": cols,
        "n_features": len(cols),
        "horizons": horizons,
        "models": [],
        "metrics": [],
        "per_station": {},
        "by_aqi_range": {},
        "feature_importance": {},
    }

    for horizon in horizons:
        tr, X_tr, y_tr = _xy(train, cols, horizon)
        va, X_va, y_va = _xy(valid, cols, horizon)
        te, X_te, y_te = _xy(test, cols, horizon)
        LOGGER.info("%s h=%s train=%s valid=%s test=%s", family, horizon, len(tr), len(va), len(te))

        medians = X_tr.median(numeric_only=True)
        # Never median-fill ERA5
        model = lgb_est.__class__(**lgb_est.get_params())
        model.fit(X_tr, y_tr)

        pred_va = np.asarray(model.predict(X_va), dtype=float)
        pred_te = np.asarray(model.predict(X_te), dtype=float)
        m_va = regression_metrics(y_va, pred_va)
        m_te = regression_metrics(y_te, pred_te)
        m_va.update({"model": family, "horizon": horizon, "split": "valid"})
        m_te.update({"model": family, "horizon": horizon, "split": "test"})
        family_reg["metrics"].append(m_va)
        family_reg["metrics"].append(m_te)

        fname = out_dir / f"{family}_h{horizon}.joblib"
        bundle = {
            "model": model,
            "features": cols,
            "horizon": horizon,
            "medians": {k: float(v) for k, v in medians.items() if not str(k).startswith("era5_")},
            "fillna": False,
            "fit_on": "train",
            "family": family,
            "schema_version": load_era5_feature_schema().get("schema_version"),
            "era5_role": "origin_as_of_t_historical_reanalysis_only",
            "future_meteorology": "open_meteo_primary_weather_columns",
            "promoted_to_production": False,
        }
        joblib.dump(bundle, fname)
        family_reg["models"].append(
            {
                "name": family,
                "version": datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ"),
                "horizon": horizon,
                "metrics_valid": m_va,
                "metrics_test": m_te,
                "path": str(fname.relative_to(resolve_path("."))),
                "hyperparameters": lgb_est.get_params(),
                "fit_on": "train",
            }
        )

        # Per-station + AQI range on TEST
        station_rows = _per_station_metrics(te, y_te, pred_te)
        family_reg["per_station"][str(horizon)] = station_rows
        te_aqi = te["aqi"].to_numpy() if "aqi" in te.columns else y_te
        bins = _aqi_bin(pd.Series(te_aqi))
        by_bin = []
        for label in bins.cat.categories:
            mask = bins.to_numpy() == label
            if not np.any(mask):
                continue
            mm = regression_metrics(y_te[mask], pred_te[mask])
            mm["aqi_range"] = str(label)
            by_bin.append(mm)
        family_reg["by_aqi_range"][str(horizon)] = by_bin

        if hasattr(model, "feature_importances_"):
            imp = pd.Series(model.feature_importances_, index=cols).sort_values(ascending=False)
            era_imp = imp[[c for c in imp.index if str(c).startswith("era5_")]].head(40)
            family_reg["feature_importance"][str(horizon)] = {
                "top_20": imp.head(20).to_dict(),
                "top_era5": era_imp.to_dict(),
                "era5_group_sums": _era5_group_sums(imp),
            }

        # free large frames
        del tr, X_tr, y_tr, va, X_va, y_va, te, X_te, y_te, pred_va, pred_te

    return family_reg


def _era5_group_sums(imp: pd.Series) -> dict[str, float]:
    groups = {
        "boundary_layer_height": ("blh", "boundary_layer"),
        "wind_speed": ("wind_speed",),
        "wind_direction": ("wind_direction",),
        "wind_u_v": ("wind_u", "wind_v"),
        "temperature": ("temperature",),
        "precipitation": ("precip",),
        "solar_radiation": ("solar",),
        "surface_pressure": ("pressure",),
        "cloud_cover": ("cloud",),
        "stagnation_proxy": ("stagnation",),
    }
    out: dict[str, float] = {}
    for g, toks in groups.items():
        cols = [
            c
            for c in imp.index
            if str(c).startswith("era5_") and any(t in str(c) for t in toks)
        ]
        out[g] = float(imp[cols].sum()) if cols else 0.0
    return out


def _comparison(reg_a: dict[str, Any], reg_b: dict[str, Any]) -> dict[str, Any]:
    rows = []
    for h in HORIZONS:
        a = next((m for m in reg_a["metrics"] if m["horizon"] == h and m["split"] == "test"), None)
        b = next((m for m in reg_b["metrics"] if m["horizon"] == h and m["split"] == "test"), None)
        if not a or not b:
            continue
        def imp(ba, er):
            if ba is None or er is None or ba == 0:
                return None
            return float(((ba - er) / ba) * 100.0)

        rows.append(
            {
                "horizon": h,
                "baseline_mae": a["mae"],
                "era5_mae": b["mae"],
                "mae_improvement_pct": imp(a["mae"], b["mae"]),
                "baseline_rmse": a["rmse"],
                "era5_rmse": b["rmse"],
                "rmse_improvement_pct": imp(a["rmse"], b["rmse"]),
                "baseline_r2": a["r2"],
                "era5_r2": b["r2"],
                "baseline_n": a["n"],
                "era5_n": b["n"],
            }
        )
    return {"test_comparison": rows, "note": "Positive improvement_pct means ERA5 lower error."}


def _station_summary(reg_a: dict[str, Any], reg_b: dict[str, Any], horizon: int = 24) -> dict[str, Any]:
    a_map = {r["station_id"]: r for r in reg_a.get("per_station", {}).get(str(horizon), [])}
    b_map = {r["station_id"]: r for r in reg_b.get("per_station", {}).get(str(horizon), [])}
    deltas = []
    for sid in sorted(set(a_map) & set(b_map)):
        am, bm = a_map[sid]["mae"], b_map[sid]["mae"]
        if am is None or bm is None:
            continue
        deltas.append(
            {
                "station_id": sid,
                "baseline_mae": am,
                "era5_mae": bm,
                "delta_mae": float(bm - am),
                "improvement_pct": float(((am - bm) / am) * 100.0) if am else None,
            }
        )
    if not deltas:
        return {}
    df = pd.DataFrame(deltas)
    return {
        "horizon": horizon,
        "n_stations": int(len(df)),
        "mean_improvement_pct": float(df["improvement_pct"].mean()),
        "median_improvement_pct": float(df["improvement_pct"].median()),
        "worst_stations_by_era5_mae": df.sort_values("era5_mae", ascending=False).head(5).to_dict(orient="records"),
        "best_improvement_stations": df.sort_values("improvement_pct", ascending=False).head(5).to_dict(orient="records"),
        "worst_improvement_stations": df.sort_values("improvement_pct", ascending=True).head(5).to_dict(orient="records"),
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--max-rows", type=int, default=None, help="Optional chronological tail cap")
    parser.add_argument("--fast", action="store_true", help="Fewer train rows / stations for smoke")
    args = parser.parse_args()

    cfg = load_config()
    max_train = int(cfg["models"].get("max_train_rows", 450_000))
    max_valid = int(cfg["models"].get("max_valid_rows", 120_000))
    if args.fast:
        max_train = min(max_train, 80_000)
        max_valid = min(max_valid, 20_000)

    df, meta = _build_common_table(max_rows=args.max_rows or (250_000 if args.fast else None))
    if args.fast:
        keep = df["station_id"].drop_duplicates().head(8)
        df = df[df["station_id"].isin(keep)].copy()
        LOGGER.info("Fast mode stations=%s rows=%s", keep.tolist(), f"{len(df):,}")

    feats = _feature_sets(df)
    LOGGER.info(
        "Features A=%s B=%s canonical_era5=%s missing=%s",
        len(feats["A_baseline"]),
        len(feats["B_baseline_plus_era5"]),
        len(feats["canonical_era5_present"]),
        feats["canonical_era5_missing"],
    )
    if not feats["canonical_era5_present"]:
        raise RuntimeError("No canonical ERA5 columns after join — refuse to train B")

    split = chronological_split(df)
    meta["split"] = {
        "method": "chronological",
        "train_end": str(split.cutoff_train),
        "valid_end": str(split.cutoff_valid),
        "n_train": int(len(split.train)),
        "n_valid": int(len(split.valid)),
        "n_test": int(len(split.test)),
    }

    models_root = resolve_path(cfg["paths"]["models_dir"]) / "trained"
    dir_a = models_root / FAMILY_A
    dir_b = models_root / FAMILY_B

    # Safety: never write into classic lightgbm_h*.joblib paths
    for forbidden in models_root.glob("lightgbm_h*.joblib"):
        LOGGER.info("Preserving production artifact: %s", forbidden.name)

    reg_a = _fit_family(
        family=FAMILY_A,
        cols=feats["A_baseline"],
        split=split,
        horizons=HORIZONS,
        out_dir=dir_a,
        max_train=max_train,
        max_valid=max_valid,
    )
    reg_b = _fit_family(
        family=FAMILY_B,
        cols=feats["B_baseline_plus_era5"],
        split=split,
        horizons=HORIZONS,
        out_dir=dir_b,
        max_train=max_train,
        max_valid=max_valid,
    )

    comparison = _comparison(reg_a, reg_b)
    station_sum = {
        str(h): _station_summary(reg_a, reg_b, h) for h in HORIZONS
    }

    reports = resolve_path(cfg["paths"]["reports_dir"]) / "era5_readiness"
    reports.mkdir(parents=True, exist_ok=True)

    # feature lists
    (dir_a / "feature_columns.json").write_text(json.dumps(feats["A_baseline"], indent=2), encoding="utf-8")
    (dir_b / "feature_columns.json").write_text(
        json.dumps(feats["B_baseline_plus_era5"], indent=2), encoding="utf-8"
    )
    save_json(feats, reports / "lightgbm_era5_feature_sets.json")

    candidate_registry = {
        "training_date": datetime.now(timezone.utc).isoformat(),
        "promoted_to_production": False,
        "production_model_untouched": "lightgbm",
        "candidate_default": FAMILY_B,
        "families": {
            FAMILY_A: reg_a,
            FAMILY_B: reg_b,
        },
        "data": meta,
        "feature_sets": {
            "n_A": len(feats["A_baseline"]),
            "n_B": len(feats["B_baseline_plus_era5"]),
            "n_canonical_era5": len(feats["canonical_era5_present"]),
            "canonical_era5_missing": feats["canonical_era5_missing"],
        },
        "comparison_test": comparison,
        "per_station_summary": station_sum,
        "recommendation_pending": True,
        "note": "Do NOT set registry.production_model to lightgbm_era5 without explicit approval.",
    }
    save_json(
        candidate_registry,
        resolve_path(cfg["paths"]["models_dir"]) / "registry" / "era5_candidate_registry.json",
    )
    save_json(candidate_registry, reports / "lightgbm_era5_candidate_registry.json")
    save_json(comparison, reports / "lightgbm_era5_comparison.json")
    pd.DataFrame(comparison["test_comparison"]).to_csv(
        reports / "lightgbm_era5_comparison.csv", index=False
    )
    save_json(reg_b.get("feature_importance", {}), reports / "lightgbm_era5_feature_importance.json")
    save_json(station_sum, reports / "lightgbm_era5_per_station_summary.json")

    print(json.dumps(comparison, indent=2))
    LOGGER.info("Done. Production lightgbm_h*.joblib untouched. Candidate under %s", dir_b)


if __name__ == "__main__":
    main()

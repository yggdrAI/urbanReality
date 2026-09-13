"""Train/evaluate horizon-specific LightGBM candidates (h12/h48/h72).

Does NOT overwrite production lightgbm_h*.joblib or registry.production_model.
Artifacts: models/trained/horizon_candidates/h{12,48,72}/
Reports: reports/horizon_models/
"""

from __future__ import annotations

import argparse
import hashlib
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

from src.aqi_calculator import category_from_aqi  # noqa: E402
from src.config import load_config, resolve_path  # noqa: E402
from src.era5.experiment import filter_experiment_window  # noqa: E402
from src.era5.join import era5_station_hourly_path  # noqa: E402
from src.era5.schema import load_era5_feature_schema  # noqa: E402
from src.horizon_models.leakage import build_feature_contract, run_leakage_suite  # noqa: E402
from src.horizon_models.metrics import full_eval_bundle, improvement_pct  # noqa: E402
from src.horizon_models.recipes import (  # noqa: E402
    ablation_specs,
    build_feature_list,
    classify_recipe_group,
    load_horizon_recipes,
    primary_recipe_flags,
)
from src.horizon_models.selector import candidates_root, staging_forecast_payload  # noqa: E402
from src.splits import chronological_split  # noqa: E402
from src.train import _xy, build_estimators, regression_metrics  # noqa: E402
from src.utils import ensure_ist, save_json, setup_logging  # noqa: E402
from src.weather_horizon import training_weather_alignment  # noqa: E402

LOGGER = setup_logging("train_horizon_candidates")

HORIZONS = [12, 48, 72]


def _fingerprint(df: pd.DataFrame) -> str:
    tip = f"{len(df)}|{df['timestamp'].min()}|{df['timestamp'].max()}|{df['station_id'].nunique()}"
    return hashlib.sha256(tip.encode()).hexdigest()[:16]


def _load_fair_table(*, require_era5_coverage: bool) -> tuple[pd.DataFrame, dict[str, Any]]:
    cfg = load_config()
    cached = resolve_path("data/processed/era5/horizon_fair_table.parquet")
    meta_path = resolve_path("reports/horizon_models/fair_table_meta.json")
    if cached.exists():
        LOGGER.info("Loading cached fair table %s", cached)
        df = pd.read_parquet(cached)
        df["timestamp"] = ensure_ist(df["timestamp"]).dt.floor("h")
        meta = {}
        if meta_path.exists():
            meta = json.loads(meta_path.read_text(encoding="utf-8"))
        meta.update(
            {
                "n_final": int(len(df)),
                "n_stations": int(df["station_id"].nunique()),
                "timestamp_min": str(df["timestamp"].min()),
                "timestamp_max": str(df["timestamp"].max()),
                "fingerprint": _fingerprint(df),
                "weather_future_mode": meta.get("weather_future_mode")
                or "observed_at_target_as_forecast_proxy",
                "weather_training_alignment": training_weather_alignment(cfg),
                "era5_schema_version": load_era5_feature_schema().get("schema_version"),
                "source": str(cached),
            }
        )
        if require_era5_coverage and "era5_archive_coverage_flag" in df.columns:
            before = len(df)
            df = df[df["era5_archive_coverage_flag"].fillna(0) > 0.5].copy()
            meta["rows_dropped_missing_era5"] = int(before - len(df))
        return df, meta

    model_path = resolve_path(cfg["paths"]["processed_dir"]) / "model_table.parquet"
    df = pd.read_parquet(model_path)
    df["timestamp"] = ensure_ist(df["timestamp"]).dt.floor("h")
    n0 = len(df)
    df = filter_experiment_window(df)
    n_win = len(df)

    # Drop legacy optional ERA5 before canonical join
    legacy = [c for c in df.columns if str(c).startswith("era5_")]
    if legacy:
        df = df.drop(columns=legacy, errors="ignore")

    era_path = era5_station_hourly_path()
    coverage_note = {}
    if era_path.exists():
        era = pd.read_parquet(era_path)
        era["timestamp"] = ensure_ist(era["timestamp"]).dt.floor("h")
        era = era.drop_duplicates(["station_id", "timestamp"], keep="last")
        era_cols = [c for c in era.columns if c not in ("station_id", "timestamp")]
        df = df.merge(era, on=["station_id", "timestamp"], how="left")
        if "era5_archive_coverage_flag" not in df.columns:
            df["era5_archive_coverage_flag"] = (
                df["era5_temperature"].notna().astype(float) if "era5_temperature" in df.columns else 0.0
            )
        coverage_note["era5_cols_joined"] = len(era_cols)
    else:
        df["era5_archive_coverage_flag"] = 0.0
        coverage_note["era5_cols_joined"] = 0

    n_before = len(df)
    if require_era5_coverage:
        df = df[df["era5_archive_coverage_flag"].fillna(0) > 0.5].copy()
        coverage_note["rows_dropped_missing_era5"] = int(n_before - len(df))
        coverage_note["rows_kept_era5_covered"] = int(len(df))
    else:
        coverage_note["rows_dropped_missing_era5"] = 0
        coverage_note["rows_kept_era5_covered"] = int((df["era5_archive_coverage_flag"].fillna(0) > 0.5).sum())

    for c in df.select_dtypes(include=["float64"]).columns:
        df[c] = df[c].astype("float32")

    hf_path = resolve_path(cfg["paths"]["processed_dir"]) / "weather" / "historical_forecast_hourly.parquet"
    weather_mode = "observed_at_target_as_forecast_proxy"
    if hf_path.exists():
        weather_mode = "historical_forecast"
        coverage_note["historical_forecast_parquet"] = str(hf_path)
    else:
        coverage_note["historical_forecast_parquet"] = None
        coverage_note["weather_future_note"] = (
            "No historical_forecast parquet; using same observed→t+h proxy as production "
            "via weather.training_alignment=target_horizon. Serving still injects Open-Meteo "
            "current_forecast into the same column names."
        )

    meta = {
        "n_model_table": n0,
        "n_experiment_window": n_win,
        "n_final": int(len(df)),
        "n_stations": int(df["station_id"].nunique()),
        "timestamp_min": str(df["timestamp"].min()),
        "timestamp_max": str(df["timestamp"].max()),
        "fingerprint": _fingerprint(df),
        "weather_future_mode": weather_mode,
        "weather_training_alignment": training_weather_alignment(cfg),
        "era5_schema_version": load_era5_feature_schema().get("schema_version"),
        **coverage_note,
    }
    return df, meta


def _numeric_cols(df: pd.DataFrame, cols: list[str]) -> list[str]:
    out = []
    for c in cols:
        if c not in df.columns:
            continue
        if pd.api.types.is_numeric_dtype(df[c]) or pd.api.types.is_bool_dtype(df[c]):
            out.append(c)
    return out


def _load_production_bundle(horizon: int) -> dict[str, Any]:
    path = resolve_path(load_config()["paths"]["models_dir"]) / "trained" / f"lightgbm_h{horizon}.joblib"
    if not path.exists():
        raise FileNotFoundError(path)
    return joblib.load(path)


def _predict_bundle(bundle: dict[str, Any], frame: pd.DataFrame, cols: list[str]) -> np.ndarray:
    use = [c for c in cols if c in frame.columns]
    X = frame[use].apply(pd.to_numeric, errors="coerce").astype("float32")
    # align to bundle feature order; missing → NaN
    ordered = []
    for c in bundle["features"]:
        if c in X.columns:
            ordered.append(c)
        else:
            X[c] = np.nan
            ordered.append(c)
    X = X[ordered]
    if bundle.get("fillna"):
        med = pd.Series({k: v for k, v in (bundle.get("medians") or {}).items() if not str(k).startswith("era5_")})
        X = X.fillna(med)
    return np.asarray(bundle["model"].predict(X), dtype=float)


def _fit_lgbm(X_tr, y_tr, estimator):
    model = estimator.__class__(**estimator.get_params())
    model.fit(X_tr, y_tr)
    return model


def _eval_split(model, X, y, meta_frame: pd.DataFrame) -> dict[str, Any]:
    pred = np.asarray(model.predict(X), dtype=float)
    return full_eval_bundle(
        y_true=y,
        y_pred=pred,
        station_ids=meta_frame["station_id"],
        timestamps=meta_frame["timestamp"],
    )


def _group_importance(model, cols: list[str]) -> dict[str, Any]:
    if not hasattr(model, "feature_importances_"):
        return {}
    imp = pd.Series(model.feature_importances_, index=cols).sort_values(ascending=False)
    groups: dict[str, float] = {}
    for c, v in imp.items():
        g = classify_recipe_group(c)
        groups[g] = groups.get(g, 0.0) + float(v)
    total = sum(groups.values()) or 1.0
    return {
        "top_30": imp.head(30).to_dict(),
        "group_sums": groups,
        "group_pct": {k: round(100.0 * v / total, 2) for k, v in sorted(groups.items(), key=lambda x: -x[1])},
        "top_era5": imp[[c for c in imp.index if str(c).startswith("era5_")]].head(20).to_dict(),
        "top_weather": imp[[c for c in imp.index if classify_recipe_group(c) == "weather"]].head(15).to_dict(),
        "top_pollution": imp[[c for c in imp.index if classify_recipe_group(c) == "pollution"]].head(15).to_dict(),
    }


def run_horizon(
    horizon: int,
    df: pd.DataFrame,
    data_meta: dict[str, Any],
    *,
    max_train: int,
    max_valid: int,
    fast: bool,
) -> dict[str, Any]:
    LOGGER.info("=== Horizon h=%s ===", horizon)
    need_era5 = primary_recipe_flags(horizon)["include_era5"]
    # For fair ERA5 vs production: use ERA5-covered rows when recipe needs ERA5;
    # for h12 (no ERA5) still use same covered rows so station/time universe matches h48/h72.
    work = df
    if "era5_archive_coverage_flag" in work.columns:
        work = work[work["era5_archive_coverage_flag"].fillna(0) > 0.5].copy()

    split = chronological_split(work)
    train, valid, test = split.train, split.valid, split.test
    if len(train) > max_train:
        train = train.sort_values("timestamp").iloc[-max_train:].copy()
    if len(valid) > max_valid:
        valid = valid.sort_values("timestamp").iloc[-max_valid:].copy()

    available = list(work.columns)
    # Production baseline features present in frame
    prod_bundle = _load_production_bundle(horizon)
    prod_feats = _numeric_cols(work, list(prod_bundle["features"]))

    lgb = build_estimators(n_jobs=int(load_config()["models"]["n_jobs"])).get("lightgbm")
    if lgb is None:
        raise RuntimeError("LightGBM unavailable")

    # --- Ablations on VALID only (selection) ---
    abl_results = []
    specs = ablation_specs(horizon)
    if fast:
        # Keep A, primary-ish, and production only
        keep_keys = list(specs.keys())[:3] + (["D_production_family"] if horizon == 12 else ["F_full_recipe"])
        specs = {k: specs[k] for k in specs if k in set(keep_keys)}

    for name, flags in specs.items():
        if flags.get("production_baseline"):
            cols = prod_feats
        else:
            cols = _numeric_cols(
                work,
                build_feature_list(
                    available,
                    horizon=horizon,
                    include_era5=flags["include_era5"],
                    include_future_weather=flags["include_future_weather"],
                    include_spatial=flags["include_spatial"],
                    include_interactions=flags["include_interactions"],
                ),
            )
        if len(cols) < 5:
            abl_results.append({"name": name, "ok": False, "reason": "too_few_features", "n_features": len(cols)})
            continue
        tr, X_tr, y_tr = _xy(train, cols, horizon)
        va, X_va, y_va = _xy(valid, cols, horizon)
        model = _fit_lgbm(X_tr, y_tr, lgb)
        m_va = regression_metrics(y_va, np.asarray(model.predict(X_va), dtype=float))
        abl_results.append(
            {
                "name": name,
                "ok": True,
                "n_features": len(cols),
                "valid_mae": m_va["mae"],
                "valid_rmse": m_va["rmse"],
                "valid_r2": m_va["r2"],
                "flags": {k: v for k, v in flags.items() if k != "production_baseline"},
                "production_baseline": bool(flags.get("production_baseline")),
            }
        )
        LOGGER.info("Ablation %s h=%s valid MAE=%.3f n_feat=%s", name, horizon, m_va["mae"] or -1, len(cols))

    # Select best non-production ablation on VALID MAE
    trainable = [a for a in abl_results if a.get("ok") and not a.get("production_baseline") and a.get("valid_mae") is not None]
    if not trainable:
        raise RuntimeError(f"No trainable ablations for h={horizon}")
    best = sorted(trainable, key=lambda a: a["valid_mae"])[0]
    best_flags = best.get("flags") or primary_recipe_flags(horizon)

    # Primary recipe (config) — also train even if not best ablation
    primary_flags = primary_recipe_flags(horizon)
    candidate_flags = best_flags if best["name"] != "F_full_recipe" else primary_flags
    # Prefer configured primary recipe as the reported candidate; store best ablation separately
    cand_cols = _numeric_cols(
        work,
        build_feature_list(available, horizon=horizon, **primary_flags),
    )
    # If primary empty somehow, fall back to best ablation flags
    if len(cand_cols) < 5:
        cand_cols = _numeric_cols(work, build_feature_list(available, horizon=horizon, **candidate_flags))

    tr, X_tr, y_tr = _xy(train, cand_cols, horizon)
    va, X_va, y_va = _xy(valid, cand_cols, horizon)
    te, X_te, y_te = _xy(test, cand_cols, horizon)
    cand_model = _fit_lgbm(X_tr, y_tr, lgb)
    cand_valid = _eval_split(cand_model, X_va, y_va, va)
    cand_test = _eval_split(cand_model, X_te, y_te, te)

    # Production baseline on SAME test rows (features from production schema)
    # Build X for production on the same te index rows
    te_prod, X_te_prod, y_te_prod = _xy(test, prod_feats, horizon)
    # Restrict to intersection of timestamps/stations with candidate test if lengths differ
    prod_pred = _predict_bundle(prod_bundle, te_prod, prod_feats)
    # Align lengths: use te_prod evaluation
    prod_test = full_eval_bundle(
        y_true=y_te_prod,
        y_pred=prod_pred,
        station_ids=te_prod["station_id"],
        timestamps=te_prod["timestamp"],
    )

    # Align candidate vs production on common (station, timestamp) for fair delta
    key_c = te[["station_id", "timestamp"]].copy()
    key_c["y_c"] = y_te
    key_c["p_c"] = np.asarray(cand_model.predict(X_te), dtype=float)
    key_p = te_prod[["station_id", "timestamp"]].copy()
    key_p["y_p"] = y_te_prod
    key_p["p_p"] = prod_pred
    merged = key_c.merge(key_p, on=["station_id", "timestamp"], how="inner")
    fair = {}
    if len(merged):
        fair = {
            "n": int(len(merged)),
            "baseline": full_eval_bundle(
                y_true=merged["y_p"].to_numpy(),
                y_pred=merged["p_p"].to_numpy(),
                station_ids=merged["station_id"],
                timestamps=merged["timestamp"],
            ),
            "candidate": full_eval_bundle(
                y_true=merged["y_c"].to_numpy(),
                y_pred=merged["p_c"].to_numpy(),
                station_ids=merged["station_id"],
                timestamps=merged["timestamp"],
            ),
        }
        fair["mae_improvement_pct"] = improvement_pct(fair["baseline"]["mae"], fair["candidate"]["mae"])
        fair["rmse_improvement_pct"] = improvement_pct(fair["baseline"]["rmse"], fair["candidate"]["rmse"])

    leakage = run_leakage_suite(work, cand_cols, horizon)
    contract = build_feature_contract(cand_cols, horizon=horizon, weather_mode=data_meta["weather_future_mode"])
    importance = _group_importance(cand_model, cand_cols)

    # Persist artifacts
    out_dir = candidates_root() / f"h{horizon}"
    out_dir.mkdir(parents=True, exist_ok=True)
    version = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    bundle = {
        "model": cand_model,
        "features": cand_cols,
        "horizon": horizon,
        "fillna": False,
        "fit_on": "train",
        "family": f"horizon_h{horizon}",
        "promoted_to_production": False,
        "weather_future_mode": data_meta["weather_future_mode"],
        "era5_role": "origin_as_of_t_only" if primary_flags["include_era5"] else "not_used",
        "schema_version": load_horizon_recipes().get("schema_version"),
    }
    model_path = out_dir / f"candidate_h{horizon}.joblib"
    joblib.dump(bundle, model_path)
    (out_dir / "feature_columns.json").write_text(json.dumps(cand_cols, indent=2), encoding="utf-8")
    save_json(contract, out_dir / "feature_contract.json")

    metadata = {
        "horizon": horizon,
        "family": f"horizon_h{horizon}",
        "version": version,
        "trained_at": datetime.now(timezone.utc).isoformat(),
        "promoted_to_production": False,
        "recipe_flags": primary_flags,
        "best_validation_ablation": best,
        "ablations_valid": abl_results,
        "n_features": len(cand_cols),
        "split": {
            "train_end": str(split.cutoff_train),
            "valid_end": str(split.cutoff_valid),
            "n_train_fit": int(len(tr)),
            "n_valid": int(len(va)),
            "n_test": int(len(te)),
            "n_fair_common": fair.get("n"),
        },
        "data": data_meta,
        "hyperparameters": lgb.get_params(),
        "metrics_valid": {k: cand_valid[k] for k in ("n", "mae", "rmse", "r2", "category_accuracy") if k in cand_valid},
        "metrics_test": {k: cand_test[k] for k in ("n", "mae", "rmse", "r2", "category_accuracy") if k in cand_test},
        "fair_comparison_test": {
            "baseline_mae": fair.get("baseline", {}).get("mae"),
            "candidate_mae": fair.get("candidate", {}).get("mae"),
            "mae_improvement_pct": fair.get("mae_improvement_pct"),
            "baseline_rmse": fair.get("baseline", {}).get("rmse"),
            "candidate_rmse": fair.get("candidate", {}).get("rmse"),
            "rmse_improvement_pct": fair.get("rmse_improvement_pct"),
            "baseline_high_aqi_f1": (fair.get("baseline") or {}).get("high_aqi", {}).get("f1"),
            "candidate_high_aqi_f1": (fair.get("candidate") or {}).get("high_aqi", {}).get("f1"),
            "n": fair.get("n"),
        },
        "leakage": leakage,
        "feature_importance": importance,
        "artifact": str(model_path.relative_to(resolve_path("."))),
        "production_artifact_untouched": f"models/trained/lightgbm_h{horizon}.joblib",
    }
    save_json(metadata, out_dir / "metadata.json")
    save_json(
        {
            "valid": cand_valid,
            "test": cand_test,
            "fair": {
                "baseline": {k: fair["baseline"][k] for k in fair["baseline"] if k not in ("per_station",)} if fair else {},
                "candidate": {k: fair["candidate"][k] for k in fair["candidate"] if k not in ("per_station",)} if fair else {},
                "mae_improvement_pct": fair.get("mae_improvement_pct"),
                "rmse_improvement_pct": fair.get("rmse_improvement_pct"),
            }
            if fair
            else {},
        },
        out_dir / "metrics.json",
    )

    # Inference smoke (staging)
    smoke_row = te.iloc[[0]].copy()
    for c in cand_cols:
        if c not in smoke_row.columns:
            smoke_row[c] = np.nan
    smoke_pred = float(cand_model.predict(smoke_row[cand_cols].astype("float32"))[0])
    cat, _ = category_from_aqi(smoke_pred)
    smoke = staging_forecast_payload(
        horizon=horizon,
        predicted_aqi=round(smoke_pred, 2),
        category=cat,
        model_version=f"horizon_h{horizon}:{version}",
        dominant_factors=[{"feature": k, "importance": v} for k, v in list(importance.get("top_30", {}).items())[:5]],
    )
    save_json(smoke, out_dir / "inference_smoke.json")

    # Recommendation gate for this horizon
    improve = fair.get("mae_improvement_pct")
    high_ok = True
    if fair:
        bf = (fair["baseline"].get("high_aqi") or {}).get("f1")
        cf = (fair["candidate"].get("high_aqi") or {}).get("f1")
        if bf is not None and cf is not None and cf + 1e-9 < bf - 0.02:
            high_ok = False
    recommend = bool(
        leakage.get("all_passed")
        and improve is not None
        and improve > 1.0
        and high_ok
    )
    metadata["recommend_promote"] = recommend
    metadata["recommend_reason"] = (
        f"test MAE improvement {improve}% ; high_aqi_ok={high_ok}; leakage={leakage.get('all_passed')}"
    )
    save_json(metadata, out_dir / "metadata.json")

    return metadata


def _write_reports(results: dict[int, dict[str, Any]], data_meta: dict[str, Any]) -> None:
    reports = resolve_path(load_config()["paths"]["reports_dir"]) / "horizon_models"
    reports.mkdir(parents=True, exist_ok=True)

    comparison = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "data": data_meta,
        "horizons": {},
        "recommended": {},
        "production_untouched": True,
    }
    for h, meta in results.items():
        fair = meta.get("fair_comparison_test") or {}
        comparison["horizons"][str(h)] = fair
        comparison["recommended"][str(h)] = (
            f"horizon_h{h}" if meta.get("recommend_promote") else "production_lightgbm"
        )
        md = [
            f"# H{h} Horizon Candidate Results",
            "",
            f"**Candidate:** `models/trained/horizon_candidates/h{h}/`",
            f"**Production untouched:** `models/trained/lightgbm_h{h}.joblib`",
            "",
            "## Fair test comparison (common rows)",
            "",
            f"| Metric | Production | Candidate | Improvement |",
            f"|--------|------------|-----------|-------------|",
            f"| MAE | {fair.get('baseline_mae')} | {fair.get('candidate_mae')} | {fair.get('mae_improvement_pct')}% |",
            f"| RMSE | {fair.get('baseline_rmse')} | {fair.get('candidate_rmse')} | {fair.get('rmse_improvement_pct')}% |",
            f"| High-AQI F1 | {fair.get('baseline_high_aqi_f1')} | {fair.get('candidate_high_aqi_f1')} | |",
            f"| N | {fair.get('n')} | | |",
            "",
            f"**Recipe flags:** `{meta.get('recipe_flags')}`",
            f"**Weather mode:** `{data_meta.get('weather_future_mode')}`",
            f"**Leakage:** `{meta.get('leakage', {}).get('all_passed')}`",
            f"**Recommend promote:** `{meta.get('recommend_promote')}` — {meta.get('recommend_reason')}",
            "",
            "## Ablations (validation MAE only)",
            "",
            "```json",
            json.dumps(meta.get("ablations_valid"), indent=2)[:8000],
            "```",
            "",
            "## Feature importance groups",
            "",
            "```json",
            json.dumps((meta.get("feature_importance") or {}).get("group_pct"), indent=2),
            "```",
            "",
            "## Promote command (DO NOT run without approval)",
            "",
            "```",
            f"# Explicit approval required — script will still refuse without flags",
            f"python scripts/promote_horizon_candidate.py --horizon {h} --i-approve-promote --dry-run",
            "```",
        ]
        (reports / f"H{h}_RESULTS.md").write_text("\n".join(md), encoding="utf-8")

    save_json(comparison, reports / "HORIZON_COMPARISON.json")
    lines = [
        "# Horizon Model Comparison (h12 / h48 / h72)",
        "",
        "**Production models were NOT modified.**",
        "",
        f"Dataset fingerprint: `{data_meta.get('fingerprint')}`",
        f"Rows: {data_meta.get('n_final')} | Stations: {data_meta.get('n_stations')}",
        f"Weather future mode: `{data_meta.get('weather_future_mode')}`",
        "",
        "| Horizon | Baseline MAE | Candidate MAE | MAE Δ% | Baseline RMSE | Candidate RMSE | RMSE Δ% | Recommended |",
        "|---------|--------------|---------------|--------|---------------|----------------|---------|-------------|",
    ]
    for h in HORIZONS:
        fair = (results.get(h) or {}).get("fair_comparison_test") or {}
        lines.append(
            f"| h{h} | {fair.get('baseline_mae')} | {fair.get('candidate_mae')} | "
            f"{fair.get('mae_improvement_pct')} | {fair.get('baseline_rmse')} | "
            f"{fair.get('candidate_rmse')} | {fair.get('rmse_improvement_pct')} | "
            f"{comparison['recommended'].get(str(h))} |"
        )
    lines.extend(
        [
            "",
            "## Decision logic",
            "",
            "- Promote only if test MAE improves >1%, leakage passes, high-AQI F1 not materially worse.",
            "- Different horizons may recommend different families (valid outcome).",
            "- Staging selector: `src.horizon_models.selector` (production traffic disabled).",
            "",
            "## Risks / limitations",
            "",
            f"- Weather: {data_meta.get('weather_future_note') or data_meta.get('weather_future_mode')}",
            "- Candidates cover only the trained horizon (12/48/72), not a full 1–72 recursive stack.",
            "- ERA5 unavailable at live origin → Era5OperationalUnavailable for ERA5 recipes.",
            "",
            "## STOP",
            "",
            "No production overwrite. No registry flip. Awaiting explicit approval.",
        ]
    )
    (reports / "HORIZON_COMPARISON.md").write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--fast", action="store_true")
    parser.add_argument("--horizons", default="12,48,72")
    args = parser.parse_args()
    horizons = [int(x) for x in args.horizons.split(",") if x.strip()]

    cfg = load_config()
    max_train = int(cfg["models"].get("max_train_rows", 450_000))
    max_valid = int(cfg["models"].get("max_valid_rows", 120_000))
    if args.fast:
        max_train = min(80_000, max_train)
        max_valid = min(20_000, max_valid)

    # Always build ERA5-joined table; filter coverage per run
    df, data_meta = _load_fair_table(require_era5_coverage=True)
    if args.fast:
        keep = df["station_id"].drop_duplicates().head(8)
        df = df[df["station_id"].isin(keep)].copy()
        data_meta["fast_stations"] = keep.tolist()
        data_meta["n_final"] = len(df)

    LOGGER.info(
        "Fair table rows=%s stations=%s weather_mode=%s",
        f"{len(df):,}",
        data_meta["n_stations"],
        data_meta["weather_future_mode"],
    )

    results: dict[int, dict[str, Any]] = {}
    for h in horizons:
        try:
            results[h] = run_horizon(h, df, data_meta, max_train=max_train, max_valid=max_valid, fast=args.fast)
        except Exception as exc:  # noqa: BLE001
            LOGGER.exception("Horizon h=%s failed: %s", h, exc)
            results[h] = {"horizon": h, "ok": False, "error": str(exc), "recommend_promote": False}

    _write_reports(results, data_meta)
    summary = {
        str(h): {
            "fair": (results[h].get("fair_comparison_test") if isinstance(results[h], dict) else None),
            "recommend": results[h].get("recommend_promote") if isinstance(results[h], dict) else False,
            "error": results[h].get("error"),
        }
        for h in results
    }
    print(json.dumps(summary, indent=2))
    LOGGER.info("Done. Production untouched. Reports under reports/horizon_models/")


if __name__ == "__main__":
    main()

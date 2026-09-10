"""SHAP explainability + group-level predictive importance shares."""

from __future__ import annotations

import json
from datetime import timedelta
from typing import Any

import joblib
import numpy as np
import pandas as pd

from src.config import load_config, resolve_path
from src.factors.availability import classify_feature, group_importance
from src.splits import chronological_split
from src.train import _xy, feature_columns, load_feature_table
from src.utils import save_json, setup_logging
from src.weather_modes import apply_forecast_weather_to_features

LOGGER = setup_logging("explainability")


def _load_production(horizon: int = 1):
    cfg = load_config()
    registry = resolve_path(cfg["paths"]["models_dir"]) / "registry" / "registry.json"
    family = "lightgbm"
    if registry.exists():
        payload = json.loads(registry.read_text(encoding="utf-8"))
        family = payload.get("production_model") or family
    path = resolve_path(cfg["paths"]["models_dir"]) / "trained" / f"{family}_h{horizon}.joblib"
    if not path.exists():
        path = resolve_path(cfg["paths"]["models_dir"]) / "trained" / f"{family}_h1.joblib"
    if not path.exists():
        candidates = list((resolve_path(cfg["paths"]["models_dir"]) / "trained").glob(f"*_h{horizon}.joblib"))
        if not candidates:
            candidates = list((resolve_path(cfg["paths"]["models_dir"]) / "trained").glob("*_h1.joblib"))
        if not candidates:
            raise FileNotFoundError(f"No trained model for horizon={horizon}.")
        path = candidates[0]
    return joblib.load(path), path


def explain(top_k: int | None = None) -> dict:
    cfg = load_config()
    top_k = top_k or int(cfg["explainability"]["top_k"])
    sample_size = int(cfg["explainability"]["shap_sample_size"])
    bundle, model_path = _load_production(1)
    model = bundle["model"]
    df = load_feature_table()
    cols = [c for c in bundle.get("features") or feature_columns(df) if c in df.columns]
    split = chronological_split(df)
    va, X_va, _y = _xy(split.valid, cols, horizon=1)
    sample = X_va.sample(n=min(sample_size, len(X_va)), random_state=42)

    native = None
    native_full = None
    if hasattr(model, "feature_importances_"):
        native_full = pd.Series(model.feature_importances_, index=cols)
        native = native_full.sort_values(ascending=False).head(top_k)

    shap_mean = None
    shap_full = None
    shap_error = None
    try:
        import shap

        explainer = shap.TreeExplainer(model)
        values = explainer.shap_values(sample)
        if isinstance(values, list):
            values = values[0]
        shap_full = pd.Series(np.abs(values).mean(axis=0), index=sample.columns)
        shap_mean = shap_full.sort_values(ascending=False).head(top_k)
    except Exception as exc:  # noqa: BLE001
        shap_error = str(exc)
        LOGGER.warning("SHAP unavailable (%s). Using native importance.", exc)

    source = shap_full if shap_full is not None else native_full
    grouped = group_importance(source.to_dict()) if source is not None else {}
    feature_groups = {c: classify_feature(c) for c in cols}

    out_dir = resolve_path(cfg["paths"]["reports_dir"]) / "explainability"
    out_dir.mkdir(parents=True, exist_ok=True)
    payload = {
        "model_path": str(model_path),
        "top_native_importance": None if native is None else native.to_dict(),
        "top_shap_mean_abs": None if shap_mean is None else shap_mean.to_dict(),
        "group_importance_pct": grouped,
        "feature_group_map_sample": {k: feature_groups[k] for k in list(feature_groups)[:50]},
        "shap_error": shap_error,
        "n_samples": int(len(sample)),
        "note": (
            "SHAP / importance values explain the 1-hour model on a validation sample. "
            "group_importance_pct values are predictive feature-importance shares "
            "(normalised absolute importance by factor group). They are associations, "
            "NOT causal source-apportionment percentages."
        ),
    }
    save_json(payload, out_dir / "global_importance.json")
    save_json(
        {
            "group_importance_pct": grouped,
            "language_required": (
                "Traffic-related features contributed X% of the model's predictive "
                "feature importance — not 'traffic causes X% of Delhi AQI'."
            ),
        },
        out_dir / "group_importance.json",
    )
    if shap_mean is not None:
        shap_mean.rename("mean_abs_shap").to_csv(out_dir / "shap_top_features.csv", header=True)
    elif native is not None:
        native.rename("importance").to_csv(out_dir / "native_top_features.csv", header=True)
    if grouped:
        pd.Series(grouped, name="pct").to_csv(out_dir / "group_importance_pct.csv", header=True)
    LOGGER.info("Wrote explainability artifacts to %s", out_dir)
    return payload


def explain_local(
    station_id: str,
    *,
    horizon: int = 1,
    top_k: int | None = None,
    weather_fc: pd.DataFrame | None = None,
) -> dict[str, Any]:
    """Local explanation for one station's latest origin ('what is driving this forecast?').

    Associations only — not causal claims.
    """
    cfg = load_config()
    top_k = top_k or int(cfg["explainability"]["top_k"])
    bundle, model_path = _load_production(horizon)
    model = bundle["model"]
    df = load_feature_table()
    origin = df[df["station_id"] == station_id].sort_values("timestamp").tail(1)
    if origin.empty:
        raise KeyError(f"No feature rows for station {station_id}")

    origin_ts = origin["timestamp"].iloc[0]
    target_ts = origin_ts + timedelta(hours=int(horizon))
    row, wx_meta = apply_forecast_weather_to_features(origin, weather_fc, target_ts)

    cols = [c for c in bundle.get("features") or [] if c in row.columns]
    X = row[cols].apply(pd.to_numeric, errors="coerce")
    if bundle.get("fillna"):
        X = X.fillna(pd.Series(bundle.get("medians", {})))

    pred = float(np.asarray(model.predict(X), dtype=float)[0])
    contributions: dict[str, float] = {}
    method = "unavailable"
    shap_error = None

    try:
        import shap

        explainer = shap.TreeExplainer(model)
        values = explainer.shap_values(X)
        if isinstance(values, list):
            values = values[0]
        vec = np.asarray(values).reshape(-1)
        contributions = {c: float(v) for c, v in zip(cols, vec)}
        method = "shap_tree_explainer"
    except Exception as exc:  # noqa: BLE001
        shap_error = str(exc)
        LOGGER.warning("Local SHAP failed (%s); falling back to native × value heuristic.", exc)
        if hasattr(model, "feature_importances_"):
            imp = np.asarray(model.feature_importances_, dtype=float)
            med = pd.Series(bundle.get("medians") or {})
            signed = []
            for c, w in zip(cols, imp):
                x = float(X[c].iloc[0]) if pd.notna(X[c].iloc[0]) else 0.0
                center = float(med[c]) if c in med.index else 0.0
                signed.append(float(w) * (x - center))
            contributions = {c: float(v) for c, v in zip(cols, signed)}
            method = "native_importance_x_deviation"

    series = pd.Series(contributions)
    top_pos = series.sort_values(ascending=False).head(top_k)
    top_neg = series.sort_values(ascending=True).head(top_k)
    abs_grouped = group_importance({k: abs(v) for k, v in contributions.items()})

    payload: dict[str, Any] = {
        "station_id": station_id,
        "horizon": int(horizon),
        "origin_timestamp": str(origin_ts),
        "target_timestamp": str(target_ts),
        "predicted_aqi": pred,
        "model_path": str(model_path),
        "method": method,
        "shap_error": shap_error,
        "weather_input_mode": wx_meta.get("weather_input_mode"),
        "weather_forecast_applied": wx_meta.get("weather_forecast_applied"),
        "top_positive_contributions": top_pos.to_dict(),
        "top_negative_contributions": top_neg.to_dict(),
        "group_importance_pct": abs_grouped,
        "note": (
            "Local contributions explain this model prediction for this station/horizon. "
            "They are predictive associations, NOT causal statements about emission sources."
        ),
        "data_role": (cfg.get("data") or {}).get("role", "DEVELOPMENT_INTERIM"),
    }

    out_dir = resolve_path(cfg["paths"]["reports_dir"]) / "explainability" / "local"
    out_dir.mkdir(parents=True, exist_ok=True)
    save_json(payload, out_dir / f"{station_id}_h{horizon}.json")
    return payload


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("--station", default=None)
    parser.add_argument("--horizon", type=int, default=1)
    args = parser.parse_args()
    if args.station:
        print(json.dumps(explain_local(args.station, horizon=args.horizon), indent=2, default=str))
    else:
        explain()

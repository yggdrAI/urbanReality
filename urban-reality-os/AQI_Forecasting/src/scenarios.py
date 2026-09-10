"""MODEL SCENARIO (what-if) analysis — not causal claims.

Perturb proxy / observable features on an origin row and re-score the
trained 1-hour (or direct-horizon) model. Labels must say MODEL SCENARIO.
"""

from __future__ import annotations

from typing import Any

import joblib
import numpy as np
import pandas as pd

from src.config import load_config, resolve_path
from src.train import load_feature_table
from src.utils import save_json, setup_logging

LOGGER = setup_logging("scenarios")

# Allowed multiplicative perturbations for documented scenario knobs.
SCENARIO_KNOBS = {
    "traffic_intensity_proxy": {
        "label": "Traffic-related PROXY intensity",
        "status": "PROXY",
    },
    "upwind_fire_frp_weighted_24h": {
        "label": "Upwind fire FRP (FIRMS-weighted)",
        "status": "PARTIALLY_AVAILABLE",
    },
    "fire_influence_index": {
        "label": "Fire influence index",
        "status": "PARTIALLY_AVAILABLE",
    },
    "wind_speed": {
        "label": "Wind speed",
        "status": "AVAILABLE",
    },
    "precipitation": {
        "label": "Precipitation",
        "status": "AVAILABLE",
    },
    "industry_density_50km_proxy": {
        "label": "Industrial density PROXY",
        "status": "PROXY",
    },
    "dust_risk_proxy": {
        "label": "Dust-risk PROXY",
        "status": "PARTIALLY_AVAILABLE",
    },
    "dispersion_stagnation_index": {
        "label": "Stagnation index",
        "status": "PARTIALLY_AVAILABLE",
    },
}


def _load_h1_model():
    cfg = load_config()
    registry = resolve_path(cfg["paths"]["models_dir"]) / "registry" / "registry.json"
    family = "lightgbm"
    if registry.exists():
        import json

        family = json.loads(registry.read_text(encoding="utf-8")).get("production_model") or family
    path = resolve_path(cfg["paths"]["models_dir"]) / "trained" / f"{family}_h1.joblib"
    if not path.exists():
        # Prefer full ablation D if present
        alt = resolve_path(cfg["paths"]["models_dir"]) / "trained" / "ablation" / "D_full_external_h1.joblib"
        if alt.exists():
            return joblib.load(alt), alt
        candidates = list((resolve_path(cfg["paths"]["models_dir"]) / "trained").glob("*_h1.joblib"))
        if not candidates:
            raise FileNotFoundError("No h=1 model for scenarios.")
        path = candidates[0]
    return joblib.load(path), path


def run_scenarios(
    station_id: str = "DEL_AV",
    perturbations: dict[str, float] | None = None,
) -> dict[str, Any]:
    """Apply multiplicative factors to knobs (e.g. traffic_intensity_proxy: 0.8)."""
    perturbations = perturbations or {
        "traffic_intensity_proxy": 0.8,
        "upwind_fire_frp_weighted_24h": 1.5,
        "fire_influence_index": 1.5,
        "wind_speed": 1.3,
        "precipitation": 2.0,
        "industry_density_50km_proxy": 0.8,
    }
    bundle, model_path = _load_h1_model()
    model = bundle["model"]
    cols = bundle["features"]
    df = load_feature_table()
    origin = df[df["station_id"] == station_id].sort_values("timestamp").tail(1)
    if origin.empty:
        raise KeyError(station_id)

    X0 = origin.reindex(columns=cols)
    if bundle.get("fillna"):
        X0 = X0.fillna(pd.Series(bundle.get("medians", {})))
    base_pred = float(model.predict(X0)[0])

    results = []
    for knob, factor in perturbations.items():
        meta = SCENARIO_KNOBS.get(knob, {"label": knob, "status": "UNKNOWN"})
        X = X0.copy()
        applied = []
        if knob in X.columns:
            X[knob] = X[knob] * float(factor)
            applied.append(knob)
        # Related interaction columns that contain the knob name
        for c in X.columns:
            if c == knob:
                continue
            related = (knob in c) or (knob.replace("_proxy", "") in c and "_x_" in c)
            if related:
                X[c] = X[c] * float(factor)
                applied.append(c)
        pred = float(model.predict(X)[0])
        results.append(
            {
                "scenario": f"{meta['label']} × {factor}",
                "knob": knob,
                "factor": factor,
                "data_status": meta.get("status"),
                "baseline_predicted_aqi_h1": round(base_pred, 2),
                "scenario_predicted_aqi_h1": round(pred, 2),
                "delta_aqi": round(pred - base_pred, 2),
                "columns_scaled": sorted(set(applied)),
            }
        )

    payload = {
        "disclaimer": (
            "MODEL SCENARIOS only. These are counterfactual model scores after "
            "scaling selected features. They are NOT causal estimates of real-world "
            "AQI changes and MUST NOT be reported as 'traffic causes X% of AQI'."
        ),
        "station_id": station_id,
        "origin_timestamp": str(origin["timestamp"].iloc[0]),
        "model_path": str(model_path),
        "baseline_predicted_aqi_h1": round(base_pred, 2),
        "scenarios": results,
    }
    out = resolve_path(load_config()["paths"]["reports_dir"]) / "scenarios" / f"{station_id}_whatif.json"
    save_json(payload, out)
    LOGGER.info("Wrote scenarios to %s", out)
    return payload


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("--station", default="DEL_AV")
    args = parser.parse_args()
    print(run_scenarios(station_id=args.station))

"""Tests for local forecast explanation helpers."""

from __future__ import annotations

from unittest.mock import MagicMock

import numpy as np
import pandas as pd

from src.explainability import explain_local


def test_explain_local_smoke(monkeypatch, tmp_path):
    # Minimal fake bundle + feature table
    class _M:
        feature_importances_ = np.array([0.5, 0.5])

        def predict(self, X):
            return np.array([200.0])

    bundle = {
        "model": _M(),
        "features": ["aqi", "pm25"],
        "medians": {"aqi": 100.0, "pm25": 50.0},
        "fillna": False,
    }
    monkeypatch.setattr("src.explainability._load_production", lambda horizon=1: (bundle, tmp_path / "m.joblib"))

    ts = pd.Timestamp("2019-02-20 10:00", tz="Asia/Kolkata")
    df = pd.DataFrame(
        {
            "timestamp": [ts],
            "station_id": ["DEL_AV"],
            "aqi": [180.0],
            "pm25": [90.0],
        }
    )
    monkeypatch.setattr("src.explainability.load_feature_table", lambda: df)
    monkeypatch.setattr(
        "src.explainability.apply_forecast_weather_to_features",
        lambda row, fc, target_ts: (row, {"weather_input_mode": "unavailable", "weather_forecast_applied": False}),
    )
    # Force native fallback (no shap dependency in unit path)
    monkeypatch.setattr("src.explainability.shap", None, raising=False)

    import builtins

    real_import = builtins.__import__

    def fake_import(name, *a, **k):
        if name == "shap":
            raise ImportError("shap disabled in test")
        return real_import(name, *a, **k)

    monkeypatch.setattr(builtins, "__import__", fake_import)

    out = explain_local("DEL_AV", horizon=1, top_k=2)
    assert out["station_id"] == "DEL_AV"
    assert out["predicted_aqi"] == 200.0
    assert out["method"] == "native_importance_x_deviation"
    assert "top_positive_contributions" in out
    assert "note" in out and "NOT causal" in out["note"]

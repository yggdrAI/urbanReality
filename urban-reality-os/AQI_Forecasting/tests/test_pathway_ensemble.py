"""Tests for ensemble weight fitting and pollutant→AQI pathway helpers."""

from __future__ import annotations

import numpy as np
import pandas as pd

from src.aqi_calculator import calculate_aqi
from src.ensemble import _fit_weights
from src.pollutant_pathway import _aqi_from_predicted_pollutants


def test_ensemble_weights_sum_to_one():
    rng = np.random.RandomState(0)
    y = rng.normal(200, 20, size=200)
    p1 = y + rng.normal(0, 5, size=200)
    p2 = y + rng.normal(0, 8, size=200)
    w = _fit_weights(np.column_stack([p1, p2]), y, grid=9)
    assert abs(w.sum() - 1.0) < 1e-9
    assert (w >= -1e-9).all()


def test_aqi_from_predicted_pollutants_uses_predictions():
    frame = pd.DataFrame({"pm25": [100.0, 100.0], "pm10": [150.0, 150.0], "no2": [40.0, 40.0]})
    # High predicted PM should raise AQI vs origin mid values
    preds = {"pm25": np.array([300.0, 40.0]), "pm10": np.array([400.0, 50.0])}
    aqi = _aqi_from_predicted_pollutants(frame, preds)
    assert aqi[0] > aqi[1]
    # Spot-check CPCB path
    ref = calculate_aqi({"pm25": 300.0, "pm10": 400.0, "no2": 40.0}, min_pollutants=2)
    assert abs(aqi[0] - float(ref.aqi)) < 1e-6

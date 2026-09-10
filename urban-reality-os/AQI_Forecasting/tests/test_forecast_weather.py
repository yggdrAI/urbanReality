"""Regression tests for forecast weather → feature-schema injection."""

from __future__ import annotations

from datetime import timedelta
from unittest.mock import MagicMock

import numpy as np
import pandas as pd

from src.forecast import forecast_station
from src.weather_modes import (
    WEATHER_MODE_CURRENT_FORECAST,
    WEATHER_MODE_UNAVAILABLE,
    apply_forecast_weather_to_features,
    match_forecast_row,
)


def test_match_forecast_row_exact_and_nearest():
    ts0 = pd.Timestamp("2019-02-20 10:00", tz="Asia/Kolkata")
    fc = pd.DataFrame(
        {
            "timestamp": [ts0, ts0 + timedelta(hours=1), ts0 + timedelta(hours=2)],
            "temperature": [10.0, 11.0, 12.0],
            "wind_speed": [1.0, 2.0, 3.0],
        }
    )
    row = match_forecast_row(fc, ts0 + timedelta(hours=1))
    assert row is not None
    assert float(row["temperature"]) == 11.0
    near = match_forecast_row(fc, ts0 + timedelta(minutes=20))
    assert near is not None
    assert float(near["temperature"]) == 10.0
    assert match_forecast_row(fc, ts0 + timedelta(days=5)) is None


def test_apply_forecast_weather_updates_schema_columns():
    origin_ts = pd.Timestamp("2019-02-20 08:00", tz="Asia/Kolkata")
    target_ts = origin_ts + timedelta(hours=6)
    origin = pd.DataFrame(
        [
            {
                "timestamp": origin_ts,
                "station_id": "DEL_TEST",
                "aqi": 180.0,
                "pm25": 90.0,
                "temperature": 5.0,
                "humidity": 80.0,
                "wind_speed": 1.0,
                "wind_direction": 90.0,
                "precipitation": 0.0,
                "pressure": 1010.0,
                "hour": 8,
                "hour_sin": np.sin(2 * np.pi * 8 / 24),
                "hour_cos": np.cos(2 * np.pi * 8 / 24),
                "pm25_x_wind_speed": 90.0 / 2.0,
                "pm25_x_humidity": 90.0 * 0.8,
                "wind_sin": 1.0,
                "wind_cos": 0.0,
            }
        ]
    )
    fc = pd.DataFrame(
        [
            {
                "timestamp": target_ts,
                "temperature": 22.5,
                "humidity": 40.0,
                "wind_speed": 5.0,
                "wind_direction": 270.0,
                "precipitation": 1.2,
                "pressure": 1005.0,
            }
        ]
    )
    out, meta = apply_forecast_weather_to_features(origin, fc, target_ts)
    assert meta["weather_forecast_applied"] is True
    assert meta["weather_input_mode"] == WEATHER_MODE_CURRENT_FORECAST
    assert float(out["temperature"].iloc[0]) == 22.5
    assert float(out["humidity"].iloc[0]) == 40.0
    assert float(out["wind_speed"].iloc[0]) == 5.0
    assert int(out["hour"].iloc[0]) == 14  # 08:00 + 6h
    # Interaction refreshed from new wind/humidity
    assert abs(float(out["pm25_x_wind_speed"].iloc[0]) - (90.0 / 6.0)) < 1e-6
    assert abs(float(out["pm25_x_humidity"].iloc[0]) - (90.0 * 0.4)) < 1e-6


def test_apply_forecast_weather_unavailable_keeps_origin():
    origin = pd.DataFrame([{"temperature": 9.0, "wind_speed": 2.0, "aqi": 100.0}])
    out, meta = apply_forecast_weather_to_features(
        origin, pd.DataFrame(), pd.Timestamp("2019-02-20 10:00", tz="Asia/Kolkata")
    )
    assert meta["weather_forecast_applied"] is False
    assert meta["weather_input_mode"] == WEATHER_MODE_UNAVAILABLE
    assert float(out["temperature"].iloc[0]) == 9.0


def test_forecast_station_injects_weather_before_predict(monkeypatch):
    """Ensure predict sees forecast temperature, not the dead-code path."""
    origin_ts = pd.Timestamp("2019-02-20 08:00", tz="Asia/Kolkata")
    df = pd.DataFrame(
        [
            {
                "timestamp": origin_ts,
                "station_id": "DEL_TEST",
                "aqi": 150.0,
                "temperature": 5.0,
                "humidity": 70.0,
                "wind_speed": 1.0,
                "wind_direction": 90.0,
                "dominant_pollutant": "pm25",
            }
        ]
    )
    weather_fc = pd.DataFrame(
        {
            "timestamp": [origin_ts + timedelta(hours=h) for h in range(1, 5)],
            "temperature": [10.0, 20.0, 30.0, 40.0],
            "humidity": [50.0, 50.0, 50.0, 50.0],
            "wind_speed": [3.0, 3.0, 3.0, 3.0],
            "wind_direction": [180.0, 180.0, 180.0, 180.0],
        }
    )

    seen_temps: list[float] = []

    class _Model:
        def predict(self, X):
            seen_temps.append(float(X["temperature"].iloc[0]))
            return np.array([200.0])

    bundle = {"model": _Model(), "features": ["temperature", "humidity", "wind_speed", "aqi"], "fillna": False}

    monkeypatch.setattr("src.forecast._load_model", lambda family, horizon: bundle)
    monkeypatch.setattr(
        "src.forecast.station_index",
        lambda: {"DEL_TEST": {"location_id": "delhi", "station_name": "Test"}},
    )
    monkeypatch.setattr("src.forecast.location_for_station", lambda sid: "delhi")
    monkeypatch.setattr(
        "src.forecast.load_config",
        lambda: {
            "project": {"forecast_horizon_hours": 3},
            "models": {"direct_horizons": [1, 2, 3]},
        },
    )

    out = forecast_station(df, "DEL_TEST", "xgboost", widths={1: 10, 2: 10, 3: 10}, weather_fc=weather_fc)
    assert len(out) == 3
    assert out["weather_forecast_applied"].all()
    assert (out["weather_input_mode"] == WEATHER_MODE_CURRENT_FORECAST).all()
    # Predictions for h=1,2,3 must have used forecast temps 10, 20, 30 — not origin 5.
    assert seen_temps == [10.0, 20.0, 30.0]

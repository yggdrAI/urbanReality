"""Regression tests for train-only selection, conformal calibration, recursive lags."""

from __future__ import annotations

from datetime import timedelta
from unittest.mock import MagicMock

import numpy as np
import pandas as pd

from src.forecast import conformal_width, forecast_station
from src.recursive_features import (
    append_aqi_prediction,
    apply_aqi_history_to_features,
    build_aqi_history_from_row,
)
from src.weather_modes import apply_forecast_weather_to_features


def test_build_and_apply_aqi_history_advances_lags():
    origin = pd.DataFrame(
        [
            {
                "aqi": 100.0,
                "aqi_lag_1h": 90.0,
                "aqi_lag_2h": 80.0,
                "aqi_lag_6h": 70.0,
                "aqi_roll_3h_mean": 90.0,
                "aqi_roll_3h_max": 100.0,
            }
        ]
    )
    hist = build_aqi_history_from_row(origin)
    assert hist[-1] == 100.0
    assert hist[-2] == 90.0
    assert hist[-3] == 80.0

    hist = append_aqi_prediction(hist, 110.0)
    updated = apply_aqi_history_to_features(origin, hist)
    assert float(updated["aqi"].iloc[0]) == 110.0
    assert float(updated["aqi_lag_1h"].iloc[0]) == 100.0
    assert float(updated["aqi_lag_2h"].iloc[0]) == 90.0
    # Last 3 values ending at now: 90, 100, 110
    assert abs(float(updated["aqi_roll_3h_mean"].iloc[0]) - 100.0) < 1e-6
    assert float(updated["aqi_roll_3h_max"].iloc[0]) == 110.0


def test_calendar_updates_without_weather_match():
    origin_ts = pd.Timestamp("2019-02-20 08:00", tz="Asia/Kolkata")
    target_ts = origin_ts + timedelta(hours=5)
    origin = pd.DataFrame(
        [
            {
                "temperature": 9.0,
                "wind_speed": 2.0,
                "aqi": 100.0,
                "hour": 8,
                "hour_sin": np.sin(2 * np.pi * 8 / 24),
                "hour_cos": np.cos(2 * np.pi * 8 / 24),
                "dayofweek": 2,
            }
        ]
    )
    out, meta = apply_forecast_weather_to_features(origin, pd.DataFrame(), target_ts)
    assert meta["weather_forecast_applied"] is False
    assert meta["calendar_updated"] is True
    assert int(out["hour"].iloc[0]) == 13
    assert float(out["temperature"].iloc[0]) == 9.0


def test_recursive_rollout_updates_lag_features(monkeypatch):
    origin_ts = pd.Timestamp("2019-02-20 08:00", tz="Asia/Kolkata")
    df = pd.DataFrame(
        [
            {
                "timestamp": origin_ts,
                "station_id": "DEL_TEST",
                "aqi": 100.0,
                "aqi_lag_1h": 90.0,
                "aqi_lag_2h": 80.0,
                "temperature": 5.0,
                "dominant_pollutant": "pm25",
            }
        ]
    )

    seen_aqi: list[float] = []
    seen_lag1: list[float] = []

    class _Model:
        def predict(self, X):
            seen_aqi.append(float(X["aqi"].iloc[0]))
            seen_lag1.append(float(X["aqi_lag_1h"].iloc[0]))
            # Emit rising predictions so history is observably different each step.
            return np.array([100.0 + 10.0 * len(seen_aqi)])

    bundle = {
        "model": _Model(),
        "features": ["aqi", "aqi_lag_1h", "aqi_lag_2h", "temperature"],
        "fillna": False,
    }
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
            # Only h=1 direct → h=2,3 must recurse with updated lags.
            "models": {"direct_horizons": [1]},
        },
    )

    out = forecast_station(df, "DEL_TEST", "xgboost", widths={1: 10, 2: 10, 3: 10}, weather_fc=pd.DataFrame())
    assert list(out["method"]) == ["direct", "recursive", "recursive"]
    # h=1 direct: origin aqi/lag
    assert seen_aqi[0] == 100.0
    assert seen_lag1[0] == 90.0
    # h=2 recursive: current aqi = pred(h=1)=110, lag1 = origin aqi=100
    assert seen_aqi[1] == 110.0
    assert seen_lag1[1] == 100.0
    # h=3: aqi = pred(h=2)=120, lag1 = pred(h=1)=110
    assert seen_aqi[2] == 120.0
    assert seen_lag1[2] == 110.0


def test_conformal_width_refits_train_only(monkeypatch):
    """Conformal must not score the disk bundle on valid if that bundle saw valid."""
    ts = pd.date_range("2019-01-01", periods=100, freq="h", tz="Asia/Kolkata")
    df = pd.DataFrame(
        {
            "timestamp": ts,
            "station_id": ["S"] * 100,
            "aqi": np.linspace(50, 150, 100),
            "f1": np.linspace(1, 2, 100),
            "target_aqi_h1": np.linspace(51, 151, 100),
        }
    )

    fit_sizes: list[int] = []

    class _Est:
        def get_params(self, deep=True):
            return {}

        def set_params(self, **kwargs):
            return self

        def fit(self, X, y):
            fit_sizes.append(len(X))
            self._y_mean = float(np.mean(y))
            return self

        def predict(self, X):
            return np.full(len(X), self._y_mean)

    # Pretend disk model was already "fit"; conformal must clone+refit on train.
    disk = _Est()
    disk.fit(df[["f1"]].iloc[:80], df["target_aqi_h1"].iloc[:80])
    fit_sizes.clear()

    monkeypatch.setattr(
        "src.forecast._load_model",
        lambda family, horizon: {"model": disk, "features": ["f1"], "fillna": False},
    )
    monkeypatch.setattr(
        "src.forecast.chronological_split",
        lambda frame: MagicMock(
            train=frame.iloc[:70],
            valid=frame.iloc[70:85],
            test=frame.iloc[85:],
        ),
    )
    monkeypatch.setattr("src.forecast.clone", lambda est: _Est())

    w = conformal_width(df, "xgboost", 1, 0.9)
    assert fit_sizes == [70]  # train rows only
    assert w >= 0.0

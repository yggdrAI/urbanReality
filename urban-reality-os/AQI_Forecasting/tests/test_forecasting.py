"""Forecast schema and baseline leakage-safety."""

import pandas as pd

from src.aqi_calculator import category_from_aqi
from src.baselines import persistence_predict, seasonal_naive_predict


def test_persistence_copies_origin():
    s = pd.Series([120.0, 130.0, 140.0])
    out = persistence_predict(s, horizon=12)
    assert list(out) == [120.0, 130.0, 140.0]


def test_seasonal_naive_does_not_use_future_for_h48():
    df = pd.DataFrame(
        {
            "station_id": ["A"] * 50,
            "aqi": range(50),
        }
    )
    pred = seasonal_naive_predict(df, horizon=48)
    # For h=48, k=2, origin_lag = 48-48=0 → uses AQI(t), never t+24.
    assert list(pred) == list(df["aqi"].astype(float))


def test_forecast_schema_keys():
    required = {
        "timestamp",
        "forecast_hour",
        "predicted_aqi",
        "lower_bound",
        "upper_bound",
        "aqi_category",
        "dominant_pollutant",
    }
    sample = {
        "timestamp": "2019-02-23T19:00:00+05:30",
        "forecast_hour": 1,
        "location": "delhi",
        "station": "DEL_AV",
        "forecast_generated_at": "2019-02-23T18:00:00+05:30",
        "forecast_horizon_hours": 1,
        "predicted_aqi": 320.0,
        "lower_bound": 280.0,
        "upper_bound": 360.0,
        "aqi_category": category_from_aqi(320)[0],
        "dominant_pollutant": "pm25",
    }
    assert required.issubset(sample.keys())
    assert sample["forecast_hour"] == 1
    assert sample["aqi_category"] == "Very Poor"

"""Tests for yearly weather in preprocessing and horizon training alignment."""

from __future__ import annotations

import numpy as np
import pandas as pd

from src.preprocessing import merge_weather
from src.weather_horizon import (
    ALIGNMENT_TARGET_HORIZON,
    align_frame_weather_to_horizon,
    training_weather_alignment,
)
from src.weather_modes import WEATHER_MODE_HISTORICAL_OBSERVATION


def test_merge_weather_uses_yearly_grid_and_greater_noida_fallback():
    ts = pd.Timestamp("2018-01-01 05:30", tz="Asia/Kolkata")
    pollution = pd.DataFrame(
        {
            "timestamp": [ts, ts],
            "station_id": ["DEL_AV", "GR_NOIDA_KP3"],
            "location_id": ["delhi", "greater_noida"],
            "temperature_C": [1.0, 1.0],
        }
    )
    weather = pd.DataFrame(
        {
            "timestamp": [ts, ts],
            "location_id": ["delhi", "noida"],
            "temperature": [20.0, 22.0],
            "humidity": [40.0, 41.0],
            "wind_speed": [2.0, 3.0],
            "wind_direction": [90.0, 100.0],
            "pressure": [1000.0, 1001.0],
            "precipitation": [0.0, 0.0],
            "cloud_cover": [10.0, 11.0],
            "weather_source": ["yearly_csv_interim", "yearly_csv_interim"],
            "weather_input_mode": [WEATHER_MODE_HISTORICAL_OBSERVATION] * 2,
        }
    )
    out = merge_weather(pollution, weather)
    assert float(out.loc[out["station_id"] == "DEL_AV", "temperature"].iloc[0]) == 20.0
    # Greater Noida joins Noida grid
    assert float(out.loc[out["station_id"] == "GR_NOIDA_KP3", "temperature"].iloc[0]) == 22.0
    assert out.loc[out["station_id"] == "GR_NOIDA_KP3", "weather_grid_fallback"].iloc[0] == "noida"
    assert (out["weather_source"] == "yearly_csv_interim").all()


def test_align_frame_weather_to_horizon_shifts_weather_not_aqi():
    ts = pd.date_range("2018-01-01", periods=4, freq="h", tz="Asia/Kolkata")
    df = pd.DataFrame(
        {
            "timestamp": ts,
            "station_id": ["S"] * 4,
            "aqi": [100.0, 110.0, 120.0, 130.0],
            "temperature": [10.0, 11.0, 12.0, 13.0],
            "humidity": [40.0, 41.0, 42.0, 43.0],
            "wind_speed": [1.0, 2.0, 3.0, 4.0],
            "hour": [0, 1, 2, 3],
            "pm25": [50.0, 50.0, 50.0, 50.0],
            "pm25_x_humidity": [20.0, 20.0, 20.0, 20.0],
        }
    )
    out = align_frame_weather_to_horizon(df, horizon=2)
    # Row 0 gets temperature from t+2
    assert float(out.loc[0, "temperature"]) == 12.0
    assert float(out.loc[0, "aqi"]) == 100.0  # pollution unchanged
    assert int(out.loc[0, "hour"]) == 2  # calendar at target
    # Interaction refreshed from new humidity
    assert abs(float(out.loc[0, "pm25_x_humidity"]) - (50.0 * 0.42)) < 1e-6


def test_config_default_training_alignment_is_target_horizon():
    assert training_weather_alignment() == ALIGNMENT_TARGET_HORIZON

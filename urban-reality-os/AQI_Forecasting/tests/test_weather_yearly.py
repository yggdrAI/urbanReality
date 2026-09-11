"""Tests for yearly historical weather ingest (UTC→IST, leap year, mapping, leakage)."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from src.weather_ingest import (
    GREATER_NOIDA_WEATHER_FALLBACK,
    VALID_RANGES,
    WEATHER_GRID_LOCATION_IDS,
    expected_hours_for_year,
    inventory_weather_file,
    normalize_weather_year,
    parse_weather_timestamp_utc,
    range_violation_rate,
    weather_location_for_station_location,
)
from src.weather_modes import WEATHER_MODE_HISTORICAL_OBSERVATION


def _sample_raw(rows: list[dict]) -> pd.DataFrame:
    return pd.DataFrame(rows)


def test_parse_weather_timestamp_utc_not_ist():
    """Raw date with +00:00 must stay UTC; IST is +5:30 later."""
    ts = parse_weather_timestamp_utc(pd.Series(["2016-01-01 00:00:00+00:00"]))
    assert str(ts.iloc[0]) == "2016-01-01 00:00:00+00:00"
    ist = ts.dt.tz_convert("Asia/Kolkata")
    assert str(ist.iloc[0]) == "2016-01-01 05:30:00+05:30"


def test_normalize_creates_utc_and_ist_and_renames():
    raw = _sample_raw(
        [
            {
                "city": "Delhi",
                "latitude": 28.57,
                "longitude": 77.18,
                "date": "2016-06-01 00:00:00+00:00",
                "temperature_2m": 32.0,
                "relative_humidity_2m": 40.0,
                "dew_point_2m": 16.0,
                "precipitation": 0.0,
                "surface_pressure": 1000.0,
                "cloud_cover": 10.0,
                "visibility": np.nan,
                "wind_speed_10m": 3.0,
                "wind_direction_10m": 270.0,
                "wind_gusts_10m": 5.0,
                "boundary_layer_height": 800.0,
                "is_day": 0.0,
                "sunshine_duration": 0.0,
                "wind_speed_925hPa": np.nan,
                "wind_direction_925hPa": np.nan,
                "wind_speed_850hPa": np.nan,
                "wind_direction_850hPa": np.nan,
            }
        ]
    )
    out = normalize_weather_year(raw, source_file="weather_2016.csv", year=2016)
    assert out["timestamp_utc"].dt.tz is not None
    assert str(out["timestamp"].dt.tz) == "Asia/Kolkata"
    assert float(out["temperature"].iloc[0]) == 32.0
    assert float(out["humidity"].iloc[0]) == 40.0
    assert float(out["pbl_height"].iloc[0]) == 800.0
    assert out["location_id"].iloc[0] == "delhi"
    assert out["weather_input_mode"].iloc[0] == WEATHER_MODE_HISTORICAL_OBSERVATION
    assert int(out["visibility_available"].iloc[0]) == 0
    assert int(out["pbl_height_available"].iloc[0]) == 1
    assert int(out["wind_speed_925hPa_available"].iloc[0]) == 0


def test_duplicate_city_hour_prevention():
    raw = _sample_raw(
        [
            {
                "city": "Noida",
                "latitude": 28.5,
                "longitude": 77.4,
                "date": "2016-01-01 01:00:00+00:00",
                "temperature_2m": 10.0,
                "relative_humidity_2m": 50.0,
                "dew_point_2m": 0.0,
                "precipitation": 0.0,
                "surface_pressure": 1000.0,
                "cloud_cover": 0.0,
                "visibility": np.nan,
                "wind_speed_10m": 1.0,
                "wind_direction_10m": 90.0,
                "wind_gusts_10m": 2.0,
                "boundary_layer_height": 100.0,
                "is_day": 0.0,
                "sunshine_duration": 0.0,
                "wind_speed_925hPa": np.nan,
                "wind_direction_925hPa": np.nan,
                "wind_speed_850hPa": np.nan,
                "wind_direction_850hPa": np.nan,
            },
            {
                "city": "Noida",
                "latitude": 28.5,
                "longitude": 77.4,
                "date": "2016-01-01 01:00:00+00:00",
                "temperature_2m": 11.0,  # duplicate hour — keep last
                "relative_humidity_2m": 50.0,
                "dew_point_2m": 0.0,
                "precipitation": 0.0,
                "surface_pressure": 1000.0,
                "cloud_cover": 0.0,
                "visibility": np.nan,
                "wind_speed_10m": 1.0,
                "wind_direction_10m": 90.0,
                "wind_gusts_10m": 2.0,
                "boundary_layer_height": 100.0,
                "is_day": 0.0,
                "sunshine_duration": 0.0,
                "wind_speed_925hPa": np.nan,
                "wind_direction_925hPa": np.nan,
                "wind_speed_850hPa": np.nan,
                "wind_direction_850hPa": np.nan,
            },
        ]
    )
    out = normalize_weather_year(raw, source_file="dup.csv", year=2016)
    assert len(out) == 1
    assert float(out["temperature"].iloc[0]) == 11.0


def test_city_station_mapping_and_greater_noida_fallback():
    assert set(WEATHER_GRID_LOCATION_IDS) == {"delhi", "noida", "gurugram", "ghaziabad", "faridabad"}
    loc, note = weather_location_for_station_location("greater_noida")
    assert loc == GREATER_NOIDA_WEATHER_FALLBACK == "noida"
    assert note is not None and "Greater Noida" in note
    loc2, note2 = weather_location_for_station_location("delhi")
    assert loc2 == "delhi" and note2 is None


def test_unit_range_validation_helpers():
    s = pd.Series([25.0, 60.0, -5.0])  # 60 out of temp range
    rate = range_violation_rate(s, *VALID_RANGES["temperature"])
    assert rate == pytest.approx(1 / 3)


def test_leap_year_2024_expected_hours():
    assert expected_hours_for_year(2024, n_cities=5) == 366 * 24 * 5
    assert expected_hours_for_year(2023, n_cities=5) == 365 * 24 * 5


def test_interim_2024_leap_coverage_if_present():
    path = Path("data/interim/weather/weather_ncr_2024.parquet")
    if not path.exists():
        pytest.skip("interim 2024 weather not built")
    df = pd.read_parquet(path)
    assert len(df) == expected_hours_for_year(2024, n_cities=5)
    assert df["location_id"].nunique() == 5
    # Full UTC year span
    assert df["timestamp_utc"].min() == pd.Timestamp("2024-01-01 00:00:00+00:00")
    assert df["timestamp_utc"].max() >= pd.Timestamp("2024-12-31 23:00:00+00:00")


def test_no_future_weather_leakage_into_join_semantics():
    """At pollution hour t (IST), only weather with timestamp<=t may be used.

    Normalized frames are hourly; a left join on exact hour never pulls t+1.
    This test locks the contract: future UTC hours must not match an earlier IST hour.
    """
    raw = _sample_raw(
        [
            {
                "city": "Delhi",
                "latitude": 28.57,
                "longitude": 77.18,
                "date": "2018-11-05 04:00:00+00:00",  # 09:30 IST
                "temperature_2m": 20.0,
                "relative_humidity_2m": 40.0,
                "dew_point_2m": 5.0,
                "precipitation": 0.0,
                "surface_pressure": 1000.0,
                "cloud_cover": 0.0,
                "visibility": np.nan,
                "wind_speed_10m": 2.0,
                "wind_direction_10m": 180.0,
                "wind_gusts_10m": 3.0,
                "boundary_layer_height": 200.0,
                "is_day": 1.0,
                "sunshine_duration": 0.0,
                "wind_speed_925hPa": np.nan,
                "wind_direction_925hPa": np.nan,
                "wind_speed_850hPa": np.nan,
                "wind_direction_850hPa": np.nan,
            },
            {
                "city": "Delhi",
                "latitude": 28.57,
                "longitude": 77.18,
                "date": "2018-11-05 05:00:00+00:00",  # 10:30 IST — future vs 09:30
                "temperature_2m": 99.0,
                "relative_humidity_2m": 40.0,
                "dew_point_2m": 5.0,
                "precipitation": 0.0,
                "surface_pressure": 1000.0,
                "cloud_cover": 0.0,
                "visibility": np.nan,
                "wind_speed_10m": 2.0,
                "wind_direction_10m": 180.0,
                "wind_gusts_10m": 3.0,
                "boundary_layer_height": 200.0,
                "is_day": 1.0,
                "sunshine_duration": 0.0,
                "wind_speed_925hPa": np.nan,
                "wind_direction_925hPa": np.nan,
                "wind_speed_850hPa": np.nan,
                "wind_direction_850hPa": np.nan,
            },
        ]
    )
    wx = normalize_weather_year(raw, source_file="t.csv", year=2018)
    pollution_hour = pd.Timestamp("2018-11-05 09:30", tz="Asia/Kolkata")
    matched = wx[wx["timestamp"] == pollution_hour]
    assert len(matched) == 1
    assert float(matched["temperature"].iloc[0]) == 20.0
    # Future hour must not equal this pollution timestamp
    assert pollution_hour not in set(wx.loc[wx["temperature"] == 99.0, "timestamp"])


def test_inventory_raw_file_if_present():
    path = Path("data/raw/weather/weather_2024.csv")
    if not path.exists():
        pytest.skip("raw 2024 weather missing")
    inv = inventory_weather_file(path)
    assert inv["year"] == 2024
    assert inv["year_complete"] is True
    assert "Delhi" in inv["cities"]
    assert inv["missingness"]["visibility"] == pytest.approx(1.0)
    assert inv["missingness"]["wind_speed_925hPa"] == pytest.approx(1.0)

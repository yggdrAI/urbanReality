"""Tests for forecast-vintage archive infrastructure."""

from __future__ import annotations

from unittest.mock import patch

import pandas as pd
import pytest

from src.weather_forecast_archive.collect import plan_going_forward, provider_capability_report
from src.weather_forecast_archive.contract import assert_h12_vintage_row, select_h12_vintage
from src.weather_forecast_archive.schema import (
    compute_lead_hours,
    floor_hour_utc,
    to_utc,
    validate_frame,
)
from src.weather_forecast_archive.store import merge_into_archive


def test_utc_floor_and_lead_hours():
    origin = floor_hour_utc("2026-09-14 00:30:00+00:00")
    target = to_utc("2026-09-14 12:00:00+00:00")
    assert origin.hour == 0
    assert compute_lead_hours(origin, target) == 12.0


def test_forecast_origin_must_precede_target():
    df = pd.DataFrame(
        {
            "station_id": ["DEL_AV"],
            "forecast_origin": [to_utc("2026-09-14 12:00:00+00:00")],
            "target_timestamp": [to_utc("2026-09-14 00:00:00+00:00")],
            "lead_hours": [-12],
            "forecast_provider": ["open_meteo"],
        }
    )
    rep = validate_frame(df)
    assert rep["ok"] is False


def test_valid_h12_row_contract():
    row = {
        "forecast_origin": to_utc("2026-09-14 00:00:00+00:00"),
        "target_timestamp": to_utc("2026-09-14 12:00:00+00:00"),
        "lead_hours": 12,
    }
    assert_h12_vintage_row(row)


def test_dry_run_plan_zero_network():
    with patch("src.weather_forecast_archive.collect.fetch_open_meteo_forecast") as mocked:
        plan = plan_going_forward(station_ids=["DEL_AV", "GUR_NISE"], forecast_days=4)
        assert plan["network_calls"] == 0
        assert plan["planned_api_calls"] == 2
        assert plan["expected_rows_upper_bound"] == 2 * 96
        assert plan["output_path"]
        mocked.assert_not_called()


def test_idempotent_merge(tmp_path):
    path = tmp_path / "archive.parquet"
    origin = to_utc("2026-09-14 00:00:00+00:00")
    target = to_utc("2026-09-14 12:00:00+00:00")
    rows = pd.DataFrame(
        [
            {
                "station_id": "DEL_AV",
                "location_id": "delhi",
                "latitude": 28.6,
                "longitude": 77.2,
                "forecast_origin": origin,
                "target_timestamp": target,
                "lead_hours": 12,
                "temperature": 30.0,
                "humidity": 50.0,
                "dew_point": 18.0,
                "precipitation": 0.0,
                "pressure": 1005.0,
                "surface_pressure": 990.0,
                "cloud_cover": 10.0,
                "visibility": 8000.0,
                "wind_speed": 2.0,
                "wind_direction": 90.0,
                "wind_gusts": 3.0,
                "shortwave_radiation": 100.0,
                "forecast_provider": "open_meteo",
                "forecast_source": "current_forecast",
                "vintage_quality": "genuine_as_of_collection",
                "weather_input_mode": "current_forecast",
                "schema_version": "1.1.0",
                "retrieved_at": "2026-09-14T00:00:00Z",
            }
        ]
    )
    r1 = merge_into_archive(rows, path=path, write_shard=False)
    r2 = merge_into_archive(rows, path=path, write_shard=False)
    assert r1["n_after"] == 1
    assert r2["n_after"] == 1
    assert r2["n_added_net"] == 0


def test_select_h12_vintage():
    origin = to_utc("2026-09-14 00:00:00+00:00")
    df = pd.DataFrame(
        [
            {
                "station_id": "DEL_AV",
                "forecast_origin": origin,
                "target_timestamp": to_utc("2026-09-14 12:00:00+00:00"),
                "lead_hours": 12,
                "temperature": 31.0,
            },
            {
                "station_id": "DEL_AV",
                "forecast_origin": origin,
                "target_timestamp": to_utc("2026-09-14 06:00:00+00:00"),
                "lead_hours": 6,
                "temperature": 28.0,
            },
        ]
    )
    hit = select_h12_vintage(df, station_id="DEL_AV", forecast_origin=origin)
    assert hit is not None
    assert float(hit["temperature"]) == 31.0


def test_provider_capabilities_honest():
    rep = provider_capability_report()
    assert rep["going_forward_current_forecast"]["historical_backfill"] is False
    assert rep["open_meteo_historical_forecast_api"]["write_to_main_archive"] is False
    assert rep["open_meteo_previous_runs"]["exact_lead_hours_12"] is False


def test_experimental_join_flag_off_by_default():
    from src.weather_forecast_archive.join_experimental import experimental_flag_enabled

    assert experimental_flag_enabled() is False

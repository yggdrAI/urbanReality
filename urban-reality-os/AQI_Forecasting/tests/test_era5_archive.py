"""Tests for ERA5 archive discovery, mapping, features, merge, and leakage safety."""

from __future__ import annotations

import numpy as np
import pandas as pd
import pytest

from src.era5.discovery import discover_era5_files, map_preferred_variables
from src.era5.experiment import (
    ERA5_EXPERIMENT_END,
    ERA5_EXPERIMENT_START,
    classify_year,
    era5_experiment_month_range,
    intentionally_excluded_years,
)
from src.era5.features import add_causal_era5_features, prefix_era5_columns
from src.era5.grid import build_station_grid_map
from src.era5.join import assert_era5_compatible
from src.era5.qc import run_era5_qc
from src.factors.era5_optional import _nearest_grid_indices


def test_discover_era5_files_recursive():
    files = discover_era5_files()
    assert isinstance(files, list)
    if not files:
        pytest.skip("ERA5 archive not present on this machine")
    assert all(p.suffix.lower() in {".nc", ".nc4"} for p in files)
    assert any("era5_Data" in p.as_posix() for p in files)


def test_variable_mapping_known_and_missing():
    observed = {"t2m", "u10", "v10", "sp", "tcc", "blh", "tp", "ssrd"}
    result = map_preferred_variables(observed)
    assert result["mapping"]["t2m"]["status"] == "AVAILABLE"
    assert result["mapping"]["t2m"]["netcdf_variable"] == "t2m"
    assert result["mapping"]["d2m"]["status"] == "UNAVAILABLE"
    assert "d2m" in result["missing_preferred"]


def test_nearest_grid_deterministic():
    lats = np.array([28.0, 28.25, 28.5])
    lons = np.array([77.0, 77.25, 77.5])
    i, j = _nearest_grid_indices(lats, lons, 28.26, 77.24)
    assert (i, j) == (1, 1)
    i2, j2 = _nearest_grid_indices(lats, lons, 28.26, 77.24)
    assert (i, j) == (i2, j2)


def test_station_grid_map_when_archive_present():
    files = discover_era5_files()
    if not files:
        pytest.skip("ERA5 archive not present")
    m = build_station_grid_map(write=False)
    assert len(m) >= 1
    assert m["mapped"].all()
    assert m["era5_lat"].notna().all()


def test_causal_lag_no_future_leakage():
    ts = pd.date_range("2024-01-01", periods=30, freq="h", tz="Asia/Kolkata")
    df = pd.DataFrame(
        {
            "station_id": "DEL_AV",
            "timestamp": ts,
            "wind_speed": np.arange(30, dtype=float),
            "temperature": np.arange(30, dtype=float) + 10,
            "boundary_layer_height": np.full(30, 400.0),
            "precipitation": np.ones(30),
        }
    )
    out = add_causal_era5_features(df)
    assert out.loc[10, "wind_speed_lag_3h"] == 7.0
    assert pd.isna(out.loc[0, "wind_speed_lag_1h"])
    assert abs(out.loc[5, "precipitation_roll_6h"] - 6.0) < 1e-9
    assert "blh_lag_1h" in out.columns
    assert "stagnation_proxy" in out.columns


def test_prefix_and_merge_pollution():
    ts = pd.date_range("2024-01-01", periods=5, freq="h", tz="Asia/Kolkata")
    era = prefix_era5_columns(
        pd.DataFrame(
            {
                "station_id": ["DEL_AV"] * 5,
                "timestamp": ts,
                "era5_lat": 28.5,
                "era5_lon": 77.25,
                "temperature": [20, 21, 22, 23, 24],
                "wind_speed": [1, 2, 3, 4, 5],
            }
        )
    )
    poll = pd.DataFrame(
        {
            "station_id": ["DEL_AV"] * 5,
            "timestamp": ts,
            "aqi": [100, 110, 120, 130, 140],
            "temperature": [19, 20, 21, 22, 23],
        }
    )
    merged = poll.merge(
        era[["station_id", "timestamp", "era5_temperature", "era5_wind_speed"]],
        on=["station_id", "timestamp"],
        how="left",
    )
    assert "era5_temperature" in merged.columns
    assert merged["temperature"].iloc[0] == 19
    assert merged["era5_temperature"].iloc[0] == 20


def test_assert_era5_compatible_raises():
    with pytest.raises(RuntimeError, match="ERA5 features"):
        assert_era5_compatible(["aqi", "era5_wind_speed"], pd.DataFrame({"aqi": [1.0]}))


def test_era5_origin_ready_fails_without_fabrication():
    from src.era5.modes import Era5OperationalUnavailable, assert_era5_origin_ready_for_inference

    frame = pd.DataFrame(
        {
            "aqi": [100.0],
            "era5_wind_speed": [np.nan],
            "era5_temperature": [np.nan],
            "era5_archive_coverage_flag": [0.0],
        }
    )
    with pytest.raises(Era5OperationalUnavailable, match="Refusing to invent"):
        assert_era5_origin_ready_for_inference(frame, ["aqi", "era5_wind_speed", "era5_temperature"])


def test_horizon_align_never_lists_era5():
    from src.weather_horizon import HORIZON_WEATHER_COLUMNS

    assert not any(str(c).startswith("era5_") for c in HORIZON_WEATHER_COLUMNS)


def test_qc_flags_duplicates_and_impossible():
    ts = pd.date_range("2024-01-01", periods=3, freq="h", tz="Asia/Kolkata")
    df = pd.DataFrame(
        {
            "station_id": ["A", "A", "A"],
            "timestamp": [ts[0], ts[0], ts[1]],
            "temperature": [20.0, 20.0, 99.0],
            "wind_speed": [1.0, 1.0, -3.0],
            "precipitation": [0.0, 0.0, 0.0],
            "boundary_layer_height": [500.0, 500.0, 500.0],
        }
    )
    report = run_era5_qc(df)
    assert report["checks"]["duplicate_station_timestamps"] == 1
    assert report["checks"]["impossible_values"]["negative_wind_speed"] == 1


def test_timestamp_alignment_utc_to_ist():
    from src.utils import ensure_ist

    utc = pd.Series(pd.to_datetime(["2024-01-01T00:00:00Z", "2024-01-01T01:00:00Z"]))
    ist = ensure_ist(utc)
    assert str(ist.dt.tz) == "Asia/Kolkata"
    assert ist.iloc[0].hour == 5


def test_experiment_window_excludes_2019_2020():
    assert ERA5_EXPERIMENT_START == "2021-01-01"
    assert ERA5_EXPERIMENT_END == "2025-12-31"
    assert 2019 in intentionally_excluded_years()
    assert 2020 in intentionally_excluded_years()
    assert classify_year(2019) == "intentionally_excluded"
    assert classify_year(2020) == "intentionally_excluded"
    assert classify_year(2017) == "older_archive"
    assert classify_year(2023) == "experiment_window"
    months = [str(p) for p in era5_experiment_month_range()]
    assert months[0] == "2021-01"
    assert months[-1] == "2025-12"
    assert "2019-01" not in months
    assert "2020-06" not in months

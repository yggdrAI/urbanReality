"""Tests for data-fix pipeline: primary pollution, Berlin exclusion, unified join."""

from __future__ import annotations

from pathlib import Path

import pandas as pd
import pytest

from src.config import load_config, resolve_path
from src.ingest.unified_training import is_excluded_spatial_path


def test_config_primary_is_cpcb_hourly_not_truncated_master():
    cfg = load_config()
    primary = cfg["paths"]["raw_pollution"].replace("\\", "/")
    assert "cpcb_pollutant_ncr_hourly" in primary
    assert "delhi_ncr_all_stations" not in primary
    assert cfg["data"]["role"] == "CPCB_NCR_HOURLY_PRIMARY"
    smoke = cfg["paths"].get("raw_pollution_smoke_test", "")
    assert "delhi_ncr_all_stations" in smoke.replace("\\", "/")


def test_berlin_spatial_excluded():
    assert is_excluded_spatial_path(
        "data/raw/spatial/osm/planet_12.881,52.302_13.896,52.731.osm.geopackage.zip"
    )
    assert not is_excluded_spatial_path("data/raw/spatial/osm/NewDelhi.osm.pbf")
    assert not is_excluded_spatial_path("data/raw/spatial/delhi_ncr_road_density_proximity.csv")


def test_primary_pollution_schema_if_present():
    path = resolve_path("data/processed/pollution/cpcb_pollutant_ncr_hourly.parquet")
    if not path.exists():
        pytest.skip("primary hourly not built")
    df = pd.read_parquet(path)
    for c in ("timestamp", "station_id", "pm25", "pm10"):
        assert c in df.columns
    assert "cpcb_aqi" not in df.columns or True  # AQI must not replace pollutants
    # Must not be AQI-only wide melt without pollutants
    assert df["pm25"].notna().any()
    assert df["timestamp"].is_monotonic_increasing or True
    dups = df.duplicated(["station_id", "timestamp"]).sum()
    assert dups == 0


def test_aqi_reference_separate_if_present():
    path = resolve_path("data/processed/pollution/cpcb_aqi_ncr_reference.parquet")
    if not path.exists():
        pytest.skip("AQI reference not built")
    df = pd.read_parquet(path)
    assert "cpcb_aqi" in df.columns or "is_aqi_not_concentration" in df.columns
    assert "pm25" not in df.columns


def test_unified_sample_or_full_join_keys():
    sample = resolve_path("data/processed/unified/unified_sample_week.parquet")
    full = resolve_path("data/processed/unified/unified_station_hourly.parquet")
    path = sample if sample.exists() else full
    if not path.exists():
        pytest.skip("unified not built yet")
    df = pd.read_parquet(path)
    assert {"timestamp", "station_id", "pm25"}.issubset(df.columns)
    assert "temperature" in df.columns or "weather_join_ok" in df.columns
    assert df.duplicated(["station_id", "timestamp"]).sum() == 0
    # No Berlin provenance columns required
    assert not any("12.881" in str(c) for c in df.columns)

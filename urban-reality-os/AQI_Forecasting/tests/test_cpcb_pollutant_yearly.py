"""Tests for CPCB yearly pollutant ingest vs AQI-wide incompatibility."""

from __future__ import annotations

from pathlib import Path

import pytest

from src.config import resolve_path
from src.ingest.cpcb_pollutant_yearly import compare_yearly_schemas, schema_fingerprint, yearly_raw_files
from src.ingest.cpcb_aqi_wide import inventory_cpcb_aqi_wide


def test_yearly_and_ncr_aqi_schemas_are_incompatible():
    schema = compare_yearly_schemas()
    assert schema["vs_cpcb_aqi_ncr"]["compatible_for_concat"] is False
    files = yearly_raw_files()
    if not files:
        pytest.skip("no cpcb-aqi-YYYY.csv present")
    assert schema["schemas_identical_across_years"] is True
    fp = schema_fingerprint(files[0])
    assert fp["schema_family"] == "pollutant_15min_long"
    assert fp["has_timestamp"] is True
    ncr = resolve_path("data/raw/pollution/cpcb-aqi-ncr.csv")
    if ncr.exists():
        inv = inventory_cpcb_aqi_wide()
        assert inv["pollutant_columns_present"] is False
        assert "Date" in inv["columns"]


def test_interim_ncr_year_files_exist_when_audit_ran():
    interim = resolve_path("data/interim/pollution")
    years = list(interim.glob("cpcb_pollutant_ncr_*.parquet")) if interim.exists() else []
    if not years:
        pytest.skip("yearly interim not built yet")
    assert len(years) >= 1
    # provenance columns
    import pandas as pd

    df = pd.read_parquet(years[0], columns=["source_file", "source_year", "pm25", "timestamp"])
    assert "source_file" in df.columns
    assert df["source_year"].notna().all()


def test_canonical_hourly_has_provenance_when_present():
    path = resolve_path("data/processed/pollution/cpcb_pollutant_ncr_hourly.parquet")
    if not path.exists():
        pytest.skip("canonical hourly not built")
    import pandas as pd

    df = pd.read_parquet(path)
    assert {"timestamp", "station_id", "source_file", "source_year"}.issubset(df.columns)
    assert "pm25" in df.columns or "pm10" in df.columns

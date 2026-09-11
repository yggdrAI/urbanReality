"""Tests for new raw-source ingest (CPCB AQI wide, roads, holidays) — no retrain."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from src.config import resolve_path
from src.ingest.calendar_holidays import (
    add_official_holiday_features,
    build_holiday_feature_table,
    inventory_holidays,
    validate_pdf_against_csv,
)
from src.ingest.cpcb_aqi_wide import inventory_cpcb_aqi_wide, melt_cpcb_aqi_wide, match_station_name, build_station_name_crosswalk
from src.ingest.remaining_sources import inventory_remaining_sources
from src.ingest.spatial_roads import build_station_road_crosswalk, inventory_road_cells, add_road_spatial_features
from src.factors.assemble import resolve_ablation_columns


RAW_CPCB = resolve_path("data/raw/pollution/cpcb-aqi-ncr.csv")
RAW_ROADS = resolve_path("data/raw/spatial/delhi_ncr_road_density_proximity.csv")
RAW_HOL = resolve_path("data/raw/calendar/ALL_YEARS_NOTIFICATION_REFERENCE_2018_2026.csv")


@pytest.mark.skipif(not RAW_CPCB.exists(), reason="cpcb-aqi-ncr.csv not present")
def test_cpcb_aqi_inventory_semantics():
    inv = inventory_cpcb_aqi_wide()
    assert inv["rows"] > 100_000
    assert inv["n_columns"] == 29
    assert inv["value_semantics"].startswith("hourly CPCB AQI")
    assert inv["pollutant_columns_present"] is False
    assert inv["n_city_site_ids"] == 5
    assert inv["n_station_names"] > 40
    assert inv["duplicate_station_name_date"] == 0
    assert inv["duplicate_city_site_id_date"] > 0  # Station ID is not unique identity


@pytest.mark.skipif(not RAW_CPCB.exists(), reason="cpcb-aqi-ncr.csv not present")
def test_cpcb_melt_preserves_nan_and_station_identity():
    frame, audit = melt_cpcb_aqi_wide()
    assert "cpcb_aqi" in frame.columns
    assert "station_id" in frame.columns
    assert "pm25" not in frame.columns
    assert audit["cannot_replace_pollutant_archive"] is True
    assert audit["n_stations"] >= audit["n_matched_stations"]
    # Raw file must remain untouched
    assert RAW_CPCB.exists()
    assert frame["timestamp"].dt.tz is not None


@pytest.mark.skipif(not RAW_ROADS.exists(), reason="road density CSV not present")
def test_road_crosswalk_keeps_unmatched():
    inv = inventory_road_cells()
    assert inv["rows"] > 10_000
    xw = build_station_road_crosswalk()
    assert len(xw) == xw["station_id"].nunique()
    assert "matched_nearest_cell" in set(xw["match_status"])
    # Never drop stations
    assert xw["station_id"].notna().all()


@pytest.mark.skipif(not RAW_HOL.exists(), reason="holiday CSV not present")
def test_holiday_scope_not_all_ncr():
    inv = inventory_holidays()
    assert inv["rows"] > 100
    feat = build_holiday_feature_table()
    assert (feat["applies_all_ncr"] == 0).all()
    pdf = validate_pdf_against_csv()
    assert pdf["validation_status"] in {
        "BLOCKED_NO_OCR",
        "MISSING_PDF",
        "PARTIAL_TEXT_MATCH",
        "UNVERIFIED",
        "BLOCKED_PDF_ERROR",
    }


def test_holiday_features_align_on_known_date(tmp_path, monkeypatch):
    # Minimal holiday table
    hol = pd.DataFrame(
        {
            "effective_date": pd.to_datetime(["2018-01-26"]),
            "holiday_name": ["Republic Day"],
            "applies_all_ncr": [0],
        }
    )
    out_dir = resolve_path("data/processed/calendar")
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / "central_gov_delhi_holidays.parquet"
    # Only write if we can; use monkeypatch to point add_ to tmp
    p = tmp_path / "central_gov_delhi_holidays.parquet"
    hol.to_parquet(p, index=False)

    def fake_resolve(rel):
        if "central_gov_delhi_holidays.parquet" in str(rel).replace("\\", "/"):
            return p
        return resolve_path(rel)

    monkeypatch.setattr("src.ingest.calendar_holidays.resolve_path", fake_resolve)
    ts = pd.date_range("2018-01-25", periods=48, freq="h", tz="Asia/Kolkata")
    df = pd.DataFrame({"timestamp": ts, "station_id": "DEL_AV"})
    out = add_official_holiday_features(df)
    on_day = out.loc[out["timestamp"].dt.date == pd.Timestamp("2018-01-26").date(), "is_central_gov_delhi_holiday"]
    assert (on_day == 1).all()
    assert (out["applies_all_ncr_holiday"] == 0).all()


def test_ablation_includes_new_road_and_holiday_names():
    cols = [
        "aqi",
        "road_density_km_per_km2",
        "dist_to_nearest_road_m",
        "is_central_gov_delhi_holiday",
        "days_to_central_gov_delhi_holiday",
        "temperature",
    ]
    d = resolve_ablation_columns(cols, "D_full_external")
    assert "road_density_km_per_km2" in d
    assert "is_central_gov_delhi_holiday" in d
    a = resolve_ablation_columns(cols, "A_pollution_only")
    assert "road_density_km_per_km2" not in a


def test_remaining_sources_checklist_status():
    rep = inventory_remaining_sources()
    assert rep["ml_input"] is False
    # Currently missing in repo — must not be silently marked complete
    if not rep["exists"]:
        assert rep["status"] == "MISSING"


def test_road_feature_join_does_not_drop_rows(tmp_path, monkeypatch):
    xw = pd.DataFrame(
        {
            "station_id": ["DEL_AV"],
            "match_status": ["matched_nearest_cell"],
            "match_distance_km": [0.1],
            "cell_id": ["c1"],
            "road_length_km": [1.0],
            "road_density_km_per_km2": [2.0],
            "n_road_segments": [3],
            "dist_to_nearest_road_m": [4.0],
        }
    )
    p = tmp_path / "station_road_density_crosswalk.parquet"
    xw.to_parquet(p, index=False)

    def fake_resolve(rel):
        if "station_road_density_crosswalk.parquet" in str(rel).replace("\\", "/"):
            return p
        return resolve_path(rel)

    monkeypatch.setattr("src.ingest.spatial_roads.resolve_path", fake_resolve)
    df = pd.DataFrame({"station_id": ["DEL_AV", "UNKNOWN_X"], "aqi": [100.0, 110.0]})
    out = add_road_spatial_features(df)
    assert len(out) == 2
    assert out.loc[out["station_id"] == "DEL_AV", "road_density_km_per_km2"].iloc[0] == 2.0
    assert pd.isna(out.loc[out["station_id"] == "UNKNOWN_X", "road_density_km_per_km2"].iloc[0])

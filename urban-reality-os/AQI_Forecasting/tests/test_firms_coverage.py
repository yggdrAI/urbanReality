"""Regression tests for FIRMS coverage, ingest, and North-India interim data."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from src.factors.fires import (
    CONFIDENCE_THRESHOLD,
    NORTH_INDIA_BBOX,
    RADII_KM,
    SOURCE_RADIUS_KM,
    add_fire_features,
    filter_bbox,
    infer_firms_coverage_windows,
    load_firms_coverage_windows,
    parse_firms_timestamp_utc,
    stubble_season_window,
    timestamp_in_firms_coverage,
    write_firms_coverage_manifest,
)


def _station_hours(start: str, periods: int) -> pd.DataFrame:
    ts = pd.date_range(start, periods=periods, freq="h", tz="Asia/Kolkata")
    return pd.DataFrame(
        {
            "timestamp": ts,
            "station_id": "DEL_TEST",
            "latitude": 28.65,
            "longitude": 77.23,
            "wind_speed": 2.0,
            "wind_direction": 270.0,
            "is_stubble_season": (ts.month.isin([10, 11])).astype(int),
        }
    )


def _isolate_coverage(monkeypatch, tmp_path: Path) -> Path:
    """Point all coverage loaders at an empty temp tree (ignore on-disk interim CSV)."""
    monkeypatch.setattr("src.factors.fires.coverage_manifest_csv_path", lambda: tmp_path / "missing.csv")
    monkeypatch.setattr("src.factors.fires.interim_coverage_json_path", lambda: tmp_path / "missing.json")
    manifest = tmp_path / "firms_coverage.json"
    monkeypatch.setattr("src.factors.fires.coverage_manifest_path", lambda: manifest)
    return manifest


def test_parse_firms_timestamp_utc_not_india_local():
    """acq_time 0830 on 2018-11-05 must be 08:30 UTC, not IST."""
    ts = parse_firms_timestamp_utc(pd.Series(["2018-11-05"]), pd.Series([830]))
    assert ts.dt.tz is not None
    assert str(ts.iloc[0]) == "2018-11-05 08:30:00+00:00"
    # Zero-pad short times
    ts2 = parse_firms_timestamp_utc(pd.Series(["2018-11-05"]), pd.Series([45]))
    assert str(ts2.iloc[0]) == "2018-11-05 00:45:00+00:00"


def test_north_india_bbox_filter():
    west, south, east, north = NORTH_INDIA_BBOX
    df = pd.DataFrame(
        {
            "latitude": [28.6, 20.0, 33.0, 28.6],
            "longitude": [77.2, 77.2, 77.2, 85.0],  # last is east of bbox
        }
    )
    out = filter_bbox(df, west, south, east, north)
    assert len(out) == 2
    assert out["latitude"].tolist() == [28.6, 33.0]


def test_radii_include_500_and_legacy_rings():
    assert SOURCE_RADIUS_KM == 500
    assert RADII_KM == (25, 50, 100, 200, 500)
    assert CONFIDENCE_THRESHOLD is None


def test_coverage_flag_only_inside_window_not_because_any_fire_exists(tmp_path, monkeypatch):
    """Fires in Nov 2018 must not mark January hours as covered."""
    _isolate_coverage(monkeypatch, tmp_path)
    fires = pd.DataFrame(
        {
            "timestamp": pd.to_datetime(
                ["2018-11-05 10:00", "2018-11-05 11:00"], utc=True
            ).tz_convert("Asia/Kolkata"),
            "latitude": [29.5, 29.6],
            "longitude": [76.0, 76.1],
            "frp": [12.0, 8.0],
            "season_year": [2018, 2018],
        }
    )
    start, end = stubble_season_window(2018)
    write_firms_coverage_manifest(
        [{"start": start.isoformat(), "end": end.isoformat(), "year": 2018}],
        source="test",
    )

    jan = _station_hours("2018-01-15", 24)
    nov = _station_hours("2018-11-05", 24)
    df = pd.concat([jan, nov], ignore_index=True)

    out = add_fire_features(df, fires=fires)
    jan_mask = out["timestamp"] < pd.Timestamp("2018-10-01", tz="Asia/Kolkata")
    nov_mask = (out["timestamp"] >= start) & (out["timestamp"] <= end)

    assert (out.loc[jan_mask, "firms_coverage_flag"] == 0).all()
    assert (out.loc[nov_mask, "firms_coverage_flag"] == 1).all()
    assert out.loc[jan_mask, "fire_count_200km_24h"].fillna(0).eq(0).all()


def test_zero_fires_inside_coverage_still_flagged_covered(tmp_path, monkeypatch):
    """Coverage=1 with zero counts means observed no fires, not missing FIRMS."""
    _isolate_coverage(monkeypatch, tmp_path)
    fires = pd.DataFrame(
        {
            "timestamp": pd.to_datetime(["2018-11-10 06:00"], utc=True).tz_convert("Asia/Kolkata"),
            "latitude": [32.0],
            "longitude": [74.0],
            "frp": [20.0],
            "season_year": [2018],
        }
    )
    start, end = stubble_season_window(2018)
    write_firms_coverage_manifest(
        [{"start": start.isoformat(), "end": end.isoformat(), "year": 2018}],
        source="test",
    )
    df = _station_hours("2018-11-10", 6)
    out = add_fire_features(df, fires=fires)
    assert (out["firms_coverage_flag"] == 1).all()
    assert (out["fire_count_200km_24h"] == 0).all()
    assert (out["fire_influence_index"] == 0).all()


def test_covered_zero_vs_uncovered(tmp_path, monkeypatch):
    """Empty detections + CSV manifest: covered hours flag=1; outside flag=0."""
    csv_path = tmp_path / "firms_coverage_manifest.csv"
    pd.DataFrame(
        [
            {
                "source_file": "viirs-snpp_2018_India.csv",
                "year": 2018,
                "date_start_utc": "2018-01-01T00:00:00+00:00",
                "date_end_utc": "2018-12-31T23:59:00+00:00",
                "bbox_west": 72.0,
                "bbox_south": 24.5,
                "bbox_east": 82.0,
                "bbox_north": 34.0,
                "row_count_raw": 1,
                "row_count_valid": 1,
                "row_count_filtered": 0,
                "download_status": "ok",
                "notes": "test",
            }
        ]
    ).to_csv(csv_path, index=False)
    monkeypatch.setattr("src.factors.fires.coverage_manifest_csv_path", lambda: csv_path)
    monkeypatch.setattr("src.factors.fires.interim_coverage_json_path", lambda: tmp_path / "x.json")
    monkeypatch.setattr("src.factors.fires.coverage_manifest_path", lambda: tmp_path / "y.json")

    covered = _station_hours("2018-06-01", 3)
    uncovered = _station_hours("2015-06-01", 3)
    df = pd.concat([covered, uncovered], ignore_index=True)
    out = add_fire_features(df, fires=pd.DataFrame())
    assert (out.loc[out["timestamp"].dt.year == 2018, "firms_coverage_flag"] == 1).all()
    assert (out.loc[out["timestamp"].dt.year == 2015, "firms_coverage_flag"] == 0).all()
    assert (out["fire_count_500km_24h"] == 0).all()


def test_failed_manifest_row_does_not_cover(tmp_path, monkeypatch):
    csv_path = tmp_path / "firms_coverage_manifest.csv"
    pd.DataFrame(
        [
            {
                "source_file": "viirs-snpp_2019_India.csv",
                "year": 2019,
                "date_start_utc": "2019-01-01T00:00:00+00:00",
                "date_end_utc": "2019-12-31T23:59:00+00:00",
                "bbox_west": 72.0,
                "bbox_south": 24.5,
                "bbox_east": 82.0,
                "bbox_north": 34.0,
                "row_count_raw": 0,
                "row_count_valid": 0,
                "row_count_filtered": 0,
                "download_status": "failed_empty",
                "notes": "test",
            }
        ]
    ).to_csv(csv_path, index=False)
    monkeypatch.setattr("src.factors.fires.coverage_manifest_csv_path", lambda: csv_path)
    monkeypatch.setattr("src.factors.fires.interim_coverage_json_path", lambda: tmp_path / "x.json")
    monkeypatch.setattr("src.factors.fires.coverage_manifest_path", lambda: tmp_path / "y.json")
    df = _station_hours("2019-06-01", 4)
    out = add_fire_features(df, fires=pd.DataFrame())
    assert (out["firms_coverage_flag"] == 0).all()


def test_no_firms_data_coverage_zero(tmp_path, monkeypatch):
    _isolate_coverage(monkeypatch, tmp_path)
    df = _station_hours("2018-11-01", 12)
    out = add_fire_features(df, fires=pd.DataFrame())
    assert (out["firms_coverage_flag"] == 0).all()


def test_infer_windows_from_season_year():
    fires = pd.DataFrame(
        {
            "timestamp": pd.to_datetime(["2018-11-01"], utc=True).tz_convert("Asia/Kolkata"),
            "season_year": [2018],
        }
    )
    windows = infer_firms_coverage_windows(fires)
    assert len(windows) == 1
    assert windows[0][0] == stubble_season_window(2018)[0]
    assert windows[0][1] == stubble_season_window(2018)[1]


def test_timestamp_in_coverage_mask():
    start, end = stubble_season_window(2018)
    ts = pd.DatetimeIndex(
        [
            pd.Timestamp("2018-01-01", tz="Asia/Kolkata"),
            pd.Timestamp("2018-11-15", tz="Asia/Kolkata"),
        ]
    )
    mask = timestamp_in_firms_coverage(ts, [(start, end)])
    assert mask.tolist() == [False, True]


def test_500km_ring_features_present(tmp_path, monkeypatch):
    _isolate_coverage(monkeypatch, tmp_path)
    start, end = stubble_season_window(2018)
    write_firms_coverage_manifest(
        [{"start": start.isoformat(), "end": end.isoformat(), "year": 2018}],
        source="test",
    )
    # Fire ~350 km NW of Delhi — outside 200 km, inside 500 km; within station hours
    fires = pd.DataFrame(
        {
            "timestamp": [pd.Timestamp("2018-11-05 03:00", tz="Asia/Kolkata")],
            "latitude": [31.5],
            "longitude": [74.5],
            "frp": [40.0],
        }
    )
    df = _station_hours("2018-11-05", 6)
    out = add_fire_features(df, fires=fires)
    assert "fire_count_500km_24h" in out.columns
    assert "fire_frp_dist_wind_time_weighted_500km_24h" in out.columns
    assert out["fire_count_500km_24h"].max() >= 1
    assert out["fire_count_200km_24h"].max() == 0


def test_spatial_coverage_requires_bbox_or_radius(tmp_path, monkeypatch):
    """Date match alone is not enough if the station is far from the ingest bbox."""
    csv_path = tmp_path / "firms_coverage_manifest.csv"
    pd.DataFrame(
        [
            {
                "source_file": "viirs-snpp_2018_India.csv",
                "year": 2018,
                "date_start_utc": "2018-01-01T00:00:00+00:00",
                "date_end_utc": "2018-12-31T23:59:00+00:00",
                "bbox_west": 72.0,
                "bbox_south": 24.5,
                "bbox_east": 82.0,
                "bbox_north": 34.0,
                "row_count_raw": 1,
                "row_count_valid": 1,
                "row_count_filtered": 1,
                "download_status": "ok",
                "notes": "test",
            }
        ]
    ).to_csv(csv_path, index=False)
    monkeypatch.setattr("src.factors.fires.coverage_manifest_csv_path", lambda: csv_path)
    monkeypatch.setattr("src.factors.fires.interim_coverage_json_path", lambda: tmp_path / "x.json")
    monkeypatch.setattr("src.factors.fires.coverage_manifest_path", lambda: tmp_path / "y.json")

    from src.factors.fires import load_firms_coverage_regions, station_spatially_covered

    regions = load_firms_coverage_regions(pd.DataFrame())
    assert len(regions) == 1
    assert station_spatially_covered(28.65, 77.23, regions[0]) is True  # Delhi inside bbox
    assert station_spatially_covered(10.0, 77.0, regions[0]) is False  # far south of bbox

    # Far station: time covered but spatial fail → flag 0
    df = pd.DataFrame(
        {
            "timestamp": pd.date_range("2018-06-01", periods=3, freq="h", tz="Asia/Kolkata"),
            "station_id": ["FAR_AWAY"] * 3,
            "latitude": [10.0] * 3,
            "longitude": [77.0] * 3,
            "wind_speed": [1.0] * 3,
            "wind_direction": [90.0] * 3,
        }
    )
    out = add_fire_features(df, fires=pd.DataFrame())
    assert (out["firms_coverage_flag"] == 0).all()

    # Delhi station: covered
    df2 = df.copy()
    df2["station_id"] = "DEL_TEST"
    df2["latitude"] = 28.65
    df2["longitude"] = 77.23
    out2 = add_fire_features(df2, fires=pd.DataFrame())
    assert (out2["firms_coverage_flag"] == 1).all()


def test_interim_manifest_covers_2016_2024():
    """On-disk interim manifest from prepare_firms_north_india (skip if absent)."""
    from src.factors.fires import coverage_manifest_csv_path, interim_fires_dir, load_firms_coverage_windows

    csv_path = coverage_manifest_csv_path()
    if not csv_path.exists():
        pytest.skip("interim firms_coverage_manifest.csv not present")
    manifest = pd.read_csv(csv_path)
    years = sorted(int(y) for y in manifest["year"].dropna().unique())
    assert years == list(range(2016, 2025))
    assert (manifest["download_status"].astype(str).str.startswith("ok")).all()
    for y in range(2016, 2025):
        pq = interim_fires_dir() / f"firms_north_india_{y}.parquet"
        assert pq.exists(), f"missing {pq.name}"
    windows = load_firms_coverage_windows(fires=pd.DataFrame())
    assert len(windows) == 9


def test_future_fire_does_not_leak_into_past_hour(tmp_path, monkeypatch):
    """Detection at t+2 must not affect fire_count at origin t (rolling past-only)."""
    _isolate_coverage(monkeypatch, tmp_path)
    start = pd.Timestamp("2018-11-05 00:00", tz="Asia/Kolkata")
    end = pd.Timestamp("2018-11-05 23:00", tz="Asia/Kolkata")
    write_firms_coverage_manifest(
        [{"start": start.isoformat(), "end": end.isoformat(), "year": 2018}],
        source="test",
    )
    origin = pd.Timestamp("2018-11-05 10:00", tz="Asia/Kolkata")
    fires = pd.DataFrame(
        {
            "timestamp": [origin + pd.Timedelta(hours=2)],
            "latitude": [28.7],
            "longitude": [77.2],
            "frp": [99.0],
        }
    )
    df = _station_hours("2018-11-05 08:00", 6)
    out = add_fire_features(df, fires=fires)
    at_origin = out.loc[out["timestamp"] == origin].iloc[0]
    # Future fire is at hour 12; rolling at 10:00 must not include it.
    assert at_origin["fire_count_25km_24h"] == 0
    later = out.loc[out["timestamp"] == origin + pd.Timedelta(hours=2)].iloc[0]
    assert later["fire_count_25km_24h"] >= 1

"""Regression tests for FIRMS coverage flag semantics."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from src.factors.fires import (
    add_fire_features,
    infer_firms_coverage_windows,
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


def test_coverage_flag_only_inside_window_not_because_any_fire_exists(tmp_path, monkeypatch):
    """Fires in Nov 2018 must not mark January hours as covered."""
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
    # Explicit window Oct–Nov 2018 (download semantics).
    start, end = stubble_season_window(2018)
    manifest = tmp_path / "firms_coverage.json"
    monkeypatch.setattr(
        "src.factors.fires.coverage_manifest_path",
        lambda: manifest,
    )
    write_firms_coverage_manifest(
        [{"start": start.isoformat(), "end": end.isoformat(), "year": 2018}],
        source="test",
    )

    # January (outside) + early November (inside)
    jan = _station_hours("2018-01-15", 24)
    nov = _station_hours("2018-11-05", 24)
    df = pd.concat([jan, nov], ignore_index=True)

    out = add_fire_features(df, fires=fires)
    jan_mask = out["timestamp"] < pd.Timestamp("2018-10-01", tz="Asia/Kolkata")
    nov_mask = (out["timestamp"] >= start) & (out["timestamp"] <= end)

    assert (out.loc[jan_mask, "firms_coverage_flag"] == 0).all()
    assert (out.loc[nov_mask, "firms_coverage_flag"] == 1).all()
    # Outside coverage, zeros are not observed-zero.
    assert out.loc[jan_mask, "fire_count_200km_24h"].fillna(0).eq(0).all()


def test_zero_fires_inside_coverage_still_flagged_covered(tmp_path, monkeypatch):
    """Coverage=1 with zero counts means observed no fires, not missing FIRMS."""
    # Fire far away (>200 km) so station has no local detections, but coverage window applies.
    fires = pd.DataFrame(
        {
            "timestamp": pd.to_datetime(["2018-11-10 06:00"], utc=True).tz_convert("Asia/Kolkata"),
            "latitude": [32.0],  # far north of Delhi
            "longitude": [74.0],
            "frp": [20.0],
            "season_year": [2018],
        }
    )
    start, end = stubble_season_window(2018)
    manifest = tmp_path / "firms_coverage.json"
    monkeypatch.setattr("src.factors.fires.coverage_manifest_path", lambda: manifest)
    write_firms_coverage_manifest(
        [{"start": start.isoformat(), "end": end.isoformat(), "year": 2018}],
        source="test",
    )
    df = _station_hours("2018-11-10", 6)
    out = add_fire_features(df, fires=fires)
    assert (out["firms_coverage_flag"] == 1).all()
    assert (out["fire_count_200km_24h"] == 0).all()
    assert (out["fire_influence_index"] == 0).all()


def test_no_firms_data_coverage_zero(tmp_path, monkeypatch):
    monkeypatch.setattr("src.factors.fires.coverage_manifest_path", lambda: tmp_path / "missing.json")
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

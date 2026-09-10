"""Tests for walk-forward splits and error-regime tagging."""

from __future__ import annotations

import pandas as pd

from src.error_analysis import _fire_regime, _season_label, _weather_regime, summarize_errors
from src.splits import walk_forward_splits
from src.walk_forward import iter_walk_forward_frames


def test_walk_forward_folds_are_chronological():
    ts = pd.date_range("2018-01-01", periods=100, freq="h", tz="Asia/Kolkata")
    df = pd.DataFrame({"timestamp": ts, "aqi": range(100)})
    folds = list(walk_forward_splits(df))
    assert len(folds) == 3
    for fold, t_tr, t_te0, t_te1 in folds:
        assert t_tr < t_te0 <= t_te1
        assert fold >= 1


def test_iter_walk_forward_frames_no_overlap():
    ts = pd.date_range("2018-01-01", periods=120, freq="h", tz="Asia/Kolkata")
    df = pd.DataFrame({"timestamp": ts, "aqi": range(120), "station_id": "S1"})
    for fold, train, test, t_tr, t_te0, t_te1 in iter_walk_forward_frames(df):
        assert train["timestamp"].max() <= t_tr
        assert test["timestamp"].min() >= t_te0
        assert set(train["timestamp"]).isdisjoint(set(test["timestamp"]))


def test_regime_helpers():
    assert _season_label(1) == "winter"
    assert _season_label(7) == "monsoon"
    assert _season_label(11) == "post_monsoon"
    assert _weather_regime(pd.Series({"wind_speed": 5.0, "precipitation": 0})) == "high_wind"
    assert _weather_regime(pd.Series({"wind_speed": 1.0, "precipitation": 2.0})) == "rainfall"
    assert _fire_regime(pd.Series({"firms_coverage_flag": 0, "fire_influence_index": 0})) == "firms_uncovered"
    assert _fire_regime(pd.Series({"firms_coverage_flag": 1, "fire_influence_index": 3})) == "fire_active"


def test_summarize_errors_groups():
    detail = pd.DataFrame(
        {
            "horizon": [1, 1, 6, 6],
            "season": ["winter", "winter", "monsoon", "monsoon"],
            "aqi_category": ["Poor", "Poor", "Good", "Good"],
            "pollution_episode": ["below_severe"] * 4,
            "weather_regime": ["moderate_wind"] * 4,
            "fire_regime": ["firms_uncovered"] * 4,
            "y_true": [100.0, 110.0, 50.0, 55.0],
            "y_pred": [105.0, 100.0, 52.0, 60.0],
            "model": ["xgboost"] * 4,
        }
    )
    summary = summarize_errors(detail)
    assert not summary.empty
    assert "by_horizon" in set(summary["group"])
    assert "mae" in summary.columns

"""Tests for offline experiment split + temporal diagnostics helpers."""

from __future__ import annotations

import numpy as np
import pandas as pd

from src.factors.fire_impact_live import build_station_fire_aqi_series
from src.factors.fire_ml_features import time_based_split_by_timestamp


def test_time_based_split_no_future_in_train():
    ts = pd.date_range("2020-01-01", periods=100, freq="h", tz="UTC")
    frame = pd.DataFrame(
        {
            "timestamp": list(ts) + list(ts),
            "station_id": ["A"] * 100 + ["B"] * 100,
            "aqi": np.arange(200),
        }
    )
    train_idx, val_idx, test_idx = time_based_split_by_timestamp(frame["timestamp"])
    train_max = pd.to_datetime(frame.loc[train_idx, "timestamp"]).max()
    val_min = pd.to_datetime(frame.loc[val_idx, "timestamp"]).min()
    test_min = pd.to_datetime(frame.loc[test_idx, "timestamp"]).min()
    assert train_max <= val_min
    assert val_min <= test_min or len(val_idx) == 0


def test_temporal_frame_has_lags_and_station_isolation():
    ts = pd.date_range("2020-10-01", periods=50, freq="h", tz="UTC")
    df = pd.DataFrame(
        {
            "timestamp": list(ts) + list(ts),
            "station_id": ["DEL_DWK"] * 50 + ["DEL_AV"] * 50,
            "aqi": np.linspace(100, 200, 50).tolist() + np.linspace(50, 80, 50).tolist(),
            "upwind_fire_count_200km_24h": np.arange(50).tolist() + (np.arange(50) * 0).tolist(),
            "upwind_fire_frp_weighted_24h": (np.arange(50) * 2.0).tolist() + [0.0] * 50,
            "wind_direction": [315.0] * 100,
            "wind_speed": [3.0] * 100,
        }
    )
    a = build_station_fire_aqi_series(df, "DEL_DWK")
    b = build_station_fire_aqi_series(df, "DEL_AV")
    assert len(a) == 50 and len(b) == 50
    assert "fire_activity_24h" in a.columns
    assert a["fire_count_upwind"].sum() > b["fire_count_upwind"].sum()
    assert "aerosol_index_lag_6h" in a.columns

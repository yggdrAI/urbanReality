"""Automated temporal leakage proofs (future observations must not enter features at t)."""

from __future__ import annotations

import numpy as np
import pandas as pd

from src.feature_engineering import add_lag_rolling, add_targets
from src.factors.fires import add_fire_features, stubble_season_window, write_firms_coverage_manifest
from src.factors.regional_transport import add_regional_transport_features
from src.train import feature_columns as train_feature_columns


def test_future_spike_cannot_enter_lag_or_roll():
    """Unique future spike at t=50 must be invisible to lag/roll features at t=40."""
    n = 80
    ts = pd.date_range("2018-01-01", periods=n, freq="h", tz="Asia/Kolkata")
    aqi = np.arange(n, dtype=float)
    spike_t = 50
    aqi[spike_t] = 9999.0  # unique future marker
    df = pd.DataFrame({"timestamp": ts, "station_id": "S1", "aqi": aqi, "pm25": aqi.copy()})

    out, catalog = add_lag_rolling(df, ["aqi"], [1, 6, 12], [3, 6, 12], ["mean", "max"], group_col="station_id")
    t = 40
    # Lags at t=40 only see values ≤ 40
    assert out.loc[t, "aqi_lag_1h"] == 39.0
    assert out.loc[t, "aqi_lag_6h"] == 34.0
    assert 9999.0 not in {
        out.loc[t, "aqi_lag_1h"],
        out.loc[t, "aqi_lag_6h"],
        out.loc[t, "aqi_lag_12h"],
        out.loc[t, "aqi_roll_3h_mean"],
        out.loc[t, "aqi_roll_6h_mean"],
        out.loc[t, "aqi_roll_12h_max"],
    }
    # Rolling max through t=40 cannot be the future spike
    assert out.loc[t, "aqi_roll_12h_max"] == 40.0
    assert all(item["available_at_origin"] for item in catalog)


def test_target_sees_future_but_is_not_a_feature():
    ts = pd.date_range("2018-01-01", periods=30, freq="h", tz="Asia/Kolkata")
    df = pd.DataFrame({"timestamp": ts, "station_id": "S1", "aqi": np.arange(30, dtype=float)})
    df = add_targets(df, [1, 6])
    assert df.loc[10, "target_aqi_h1"] == 11.0
    assert df.loc[10, "target_aqi_h6"] == 16.0
    cols = [c for c in df.columns if c.startswith("target_")]
    feat = [c for c in df.columns if not str(c).startswith("target_")]
    assert "target_aqi_h1" not in feat
    assert cols  # targets exist on the frame

def test_train_feature_columns_excludes_targets_and_ids(tmp_path, monkeypatch):
    # Force fallback path (ignore on-disk feature_columns.json from prior runs).
    from src.config import resolve_path as real_resolve

    def fake_resolve(rel):
        path = real_resolve(rel)
        if path.name == "processed" or str(rel).endswith("processed") or "processed" in str(rel).replace("\\", "/"):
            # Point processed_dir at empty tmp so feature_columns.json is missing
            return tmp_path
        return path

    monkeypatch.setattr("src.train.resolve_path", fake_resolve)
    ts = pd.date_range("2018-01-01", periods=10, freq="h", tz="Asia/Kolkata")
    df = pd.DataFrame(
        {
            "timestamp": ts,
            "station_id": "S1",
            "location_id": "delhi",
            "aqi": np.arange(10.0),
            "pm25": np.arange(10.0),
            "target_aqi_h1": np.arange(1.0, 11.0),
            "aqi_category": ["Good"] * 10,
        }
    )
    cols = train_feature_columns(df)
    assert "target_aqi_h1" not in cols
    assert "timestamp" not in cols
    assert "station_id" not in cols
    assert "aqi" in cols and "pm25" in cols

def test_regional_ignores_future_neighbour():
    """Neighbour spike at t+1 must not affect regional features at t."""
    ts = pd.date_range("2018-06-01", periods=5, freq="h", tz="Asia/Kolkata")
    rows = []
    for i, t in enumerate(ts):
        rows.append(
            {
                "timestamp": t,
                "station_id": "A",
                "latitude": 28.65,
                "longitude": 77.23,
                "aqi": 100.0,
                "pm25": 50.0,
                "pm10": 80.0,
                "wind_direction": 270.0,  # from west
            }
        )
        # Neighbour due west (~10 km)
        aqi_b = 100.0
        if i == 3:  # future relative to i==2
            aqi_b = 8888.0
        rows.append(
            {
                "timestamp": t,
                "station_id": "B",
                "latitude": 28.65,
                "longitude": 77.12,
                "aqi": aqi_b,
                "pm25": aqi_b / 2,
                "pm10": aqi_b,
                "wind_direction": 270.0,
            }
        )
    df = pd.DataFrame(rows)
    out = add_regional_transport_features(df)
    # At timestamp index i=2 for station A, neighbour B aqi is 100 (not 8888)
    t2 = ts[2]
    row_a = out[(out["station_id"] == "A") & (out["timestamp"] == t2)].iloc[0]
    assert row_a["neighbor_aqi_idw"] != 8888.0
    assert abs(float(row_a["neighbor_aqi_idw"]) - 100.0) < 1e-6


def test_firms_ignores_future_fires(tmp_path, monkeypatch):
    """Fire after origin hour must not enter 24h lookback counts at origin."""
    start, end = stubble_season_window(2018)
    monkeypatch.setattr("src.factors.fires.coverage_manifest_csv_path", lambda: tmp_path / "missing.csv")
    monkeypatch.setattr("src.factors.fires.interim_coverage_json_path", lambda: tmp_path / "missing.json")
    manifest = tmp_path / "firms_coverage.json"
    monkeypatch.setattr("src.factors.fires.coverage_manifest_path", lambda: manifest)
    write_firms_coverage_manifest(
        [{"start": start.isoformat(), "end": end.isoformat(), "year": 2018}],
        source="test",
    )
    origin = pd.Timestamp("2018-11-10 12:00", tz="Asia/Kolkata")
    ts = pd.date_range(origin - pd.Timedelta(hours=5), periods=6, freq="h", tz="Asia/Kolkata")
    df = pd.DataFrame(
        {
            "timestamp": ts,
            "station_id": "DEL_TEST",
            "latitude": 28.65,
            "longitude": 77.23,
            "wind_speed": 2.0,
            "wind_direction": 270.0,
        }
    )
    # Past fire (should count) + future fire (must not count at origin)
    fires = pd.DataFrame(
        {
            "timestamp": [
                origin - pd.Timedelta(hours=2),
                origin + pd.Timedelta(hours=3),  # future
            ],
            "latitude": [28.70, 28.70],
            "longitude": [77.20, 77.20],
            "frp": [15.0, 999.0],
            "season_year": [2018, 2018],
        }
    )
    out = add_fire_features(df, fires=fires)
    at_origin = out[out["timestamp"] == origin].iloc[0]
    assert at_origin["firms_coverage_flag"] == 1.0
    # Only the past fire is in the lookback at origin
    assert at_origin["fire_count_200km_24h"] == 1.0
    assert at_origin["fire_frp_sum_200km_24h"] == 15.0


def test_feature_engineering_module_documents_leakage_rule():
    import src.feature_engineering as fe

    assert "before t" in (fe.__doc__ or "").lower() or "at or before" in (fe.__doc__ or "").lower()

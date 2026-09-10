"""Leakage checks for lag/rolling features."""

import pandas as pd

from src.feature_engineering import add_calendar_features, add_lag_rolling, add_targets


def _toy_frame() -> pd.DataFrame:
    ts = pd.date_range("2024-01-01", periods=80, freq="h", tz="Asia/Kolkata")
    return pd.DataFrame(
        {
            "timestamp": ts,
            "station_id": "DEL_AV",
            "aqi": range(80),
            "pm25": range(80),
        }
    )


def test_lag_uses_only_past():
    df, catalog = add_lag_rolling(_toy_frame(), ["aqi"], [3], [], [], group_col="station_id")
    # At row t=10, lag 3 must equal aqi[7]
    assert df.loc[10, "aqi_lag_3h"] == 7
    assert all(item["available_at_origin"] for item in catalog)


def test_rolling_does_not_look_ahead():
    df, _ = add_lag_rolling(_toy_frame(), ["aqi"], [], [3], ["mean"], group_col="station_id")
    # Rolling mean at t=5 of values 3,4,5 = 4 (includes current, not future)
    assert abs(df.loc[5, "aqi_roll_3h_mean"] - 4.0) < 1e-9
    assert df.loc[5, "aqi_roll_3h_mean"] != df.loc[6, "aqi"]


def test_target_is_future_shift():
    df = add_targets(_toy_frame(), [2])
    assert df.loc[10, "target_aqi_h2"] == 12
    assert pd.isna(df.loc[79, "target_aqi_h2"])


def test_calendar_features_from_origin_timestamp():
    df = add_calendar_features(_toy_frame())
    assert df.loc[0, "hour"] == 0
    assert {"hour_sin", "hour_cos", "is_weekend", "is_stubble_season"} <= set(df.columns)

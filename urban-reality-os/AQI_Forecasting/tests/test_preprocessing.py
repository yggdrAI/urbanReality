"""Preprocessing timezone and hourly alignment tests."""

import pandas as pd

from src.preprocessing import align_hourly
from src.utils import ensure_ist


def test_naive_timestamps_localized_to_kolkata():
    series = pd.Series(["2016-01-01 00:00:00", "2016-01-01 01:00:00"])
    ist = ensure_ist(series)
    assert str(ist.dt.tz) == "Asia/Kolkata"
    assert ist.iloc[0].hour == 0


def test_align_hourly_inserts_gap():
    df = pd.DataFrame(
        {
            "timestamp": pd.to_datetime(
                ["2016-01-01 00:00", "2016-01-01 02:00"], utc=False
            ).tz_localize("Asia/Kolkata"),
            "station_id": ["DEL_AV", "DEL_AV"],
            "pm25": [10.0, 30.0],
        }
    )
    aligned = align_hourly(df)
    assert len(aligned) == 3
    gap = aligned[aligned["timestamp"] == pd.Timestamp("2016-01-01 01:00", tz="Asia/Kolkata")]
    assert pd.isna(gap["pm25"].iloc[0])

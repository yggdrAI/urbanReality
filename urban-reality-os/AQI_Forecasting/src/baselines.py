"""Naive forecasting baselines used as the minimum bar for ML models."""

from __future__ import annotations

import numpy as np
import pandas as pd


def persistence_predict(origin_aqi: pd.Series, horizon: int) -> pd.Series:
    """AQI(t+h) = AQI(t)."""
    return origin_aqi.astype(float)


def seasonal_naive_predict(df: pd.DataFrame, horizon: int, aqi_col: str = "aqi") -> pd.Series:
    """AQI(t+h) = AQI(t+h-24) when available, else AQI(t)."""
    lag = 24 - (horizon % 24)
    # At origin t we only know values up to t, so the seasonal copy of hour-of-day
    # is AQI(t - (24 - horizon % 24)) which equals AQI(t+h-24) only when horizon % 24 == 0.
    # For h=24,48,72 this is exactly yesterday/2d/3d ago at the same hour.
    # For other horizons it is the most recent same-hour observation (t-(24-h%24)).
    shift = 24 if horizon % 24 == 0 else (horizon % 24)
    # Use value at t-(24-horizon%24) wait:
    # We want AQI(t+h-24) which is in the future if h<24. That would leak.
    # Correct seasonal naive at origin t: use AQI at the same hour of day from the last
    # complete cycle, i.e. AQI(t - 24 + (h % 24))? No - that can be after t if h%24>0.
    # Safe rule: AQI(t+h) ≈ AQI(t+h-24k) for the smallest k such that t+h-24k <= t
    # i.e. lag = 24*ceil(h/24) - wait, we need lag hours back from t+h that lands on or before t:
    # lag_from_origin = 24 * ceil(h/24) - h ... actually from origin: go back (24 - h%24)%24 plus extra days.
    # Simplest leakage-safe seasonal naive: use AQI(t) for h<24 and AQI(t+h-24) via lag of (24-h? no)
    # AQI(t+h-24) is known at t iff h-24 <= 0 iff h <= 24. For h=24, AQI(t) is the seasonal naive.
    # For h=48, AQI(t+24) is NOT known. We need AQI(t+48-48)=AQI(t) or AQI(t+48-24)=AQI(t+24) unknown.
    # So seasonal naive for h=48 is AQI(t), same as persistence, OR AQI(t) at same hour which is AQI(t).
    # The prompt asked for AQI(t+h) = AQI(t+h-24). That leaks for h<24.
    # We implement the leakage-safe version: AQI(t+h) = AQI(t + h - 24*k) where k = ceil(h/24)
    # which always equals AQI(t - (24k - h)) and 24k-h >= 0.
    k = int(np.ceil(horizon / 24))
    origin_lag = 24 * k - horizon
    if origin_lag == 0:
        return df[aqi_col].astype(float)
    lagged = df.groupby("station_id")[aqi_col].shift(origin_lag)
    return lagged.fillna(df[aqi_col]).astype(float)


def moving_average_predict(df: pd.DataFrame, window: int = 24, aqi_col: str = "aqi") -> pd.Series:
    return (
        df.groupby("station_id")[aqi_col]
        .transform(lambda s: s.rolling(window, min_periods=1).mean())
        .astype(float)
    )


def baseline_forecast_frame(df: pd.DataFrame, horizon: int, window: int = 24) -> pd.DataFrame:
    out = pd.DataFrame(
        {
            "timestamp": df["timestamp"],
            "station_id": df["station_id"],
            "horizon": horizon,
            "y_true": df.get(f"target_aqi_h{horizon}"),
            "persistence": persistence_predict(df["aqi"], horizon),
            "seasonal_naive": seasonal_naive_predict(df, horizon),
            "moving_average": moving_average_predict(df, window=window),
        }
    )
    return out

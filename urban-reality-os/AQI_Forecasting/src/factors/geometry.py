"""Shared geometry helpers for multi-factor features."""

from __future__ import annotations

import numpy as np
import pandas as pd


def haversine_km(
    lat1: float | np.ndarray | pd.Series,
    lon1: float | np.ndarray | pd.Series,
    lat2: float | np.ndarray | pd.Series,
    lon2: float | np.ndarray | pd.Series,
) -> np.ndarray:
    """Great-circle distance in kilometres."""
    r = 6371.0
    lat1_r = np.radians(np.asarray(lat1, dtype=float))
    lon1_r = np.radians(np.asarray(lon1, dtype=float))
    lat2_r = np.radians(np.asarray(lat2, dtype=float))
    lon2_r = np.radians(np.asarray(lon2, dtype=float))
    dlat = lat2_r - lat1_r
    dlon = lon2_r - lon1_r
    a = np.sin(dlat / 2) ** 2 + np.cos(lat1_r) * np.cos(lat2_r) * np.sin(dlon / 2) ** 2
    return 2 * r * np.arcsin(np.sqrt(np.clip(a, 0.0, 1.0)))


def bearing_deg(
    lat1: float | np.ndarray,
    lon1: float | np.ndarray,
    lat2: float | np.ndarray,
    lon2: float | np.ndarray,
) -> np.ndarray:
    """Initial bearing from point 1 to point 2, degrees from north [0, 360)."""
    lat1_r = np.radians(np.asarray(lat1, dtype=float))
    lon1_r = np.radians(np.asarray(lon1, dtype=float))
    lat2_r = np.radians(np.asarray(lat2, dtype=float))
    lon2_r = np.radians(np.asarray(lon2, dtype=float))
    dlon = lon2_r - lon1_r
    x = np.sin(dlon) * np.cos(lat2_r)
    y = np.cos(lat1_r) * np.sin(lat2_r) - np.sin(lat1_r) * np.cos(lat2_r) * np.cos(dlon)
    return (np.degrees(np.arctan2(x, y)) + 360.0) % 360.0


def angular_diff_deg(a: float | np.ndarray, b: float | np.ndarray) -> np.ndarray:
    """Smallest absolute angular difference in degrees."""
    d = (np.asarray(a, dtype=float) - np.asarray(b, dtype=float) + 180.0) % 360.0 - 180.0
    return np.abs(d)


def is_upwind(
    wind_from_deg: float | np.ndarray,
    bearing_to_source_deg: float | np.ndarray,
    tolerance_deg: float = 45.0,
) -> np.ndarray:
    """True when wind arrives from the direction of the source (within tolerance).

    Meteorological wind direction is the direction the wind comes FROM.
    A source is upwind if bearing(station → source) ≈ wind_from.
    """
    return angular_diff_deg(wind_from_deg, bearing_to_source_deg) <= tolerance_deg


def distance_decay(distance_km: np.ndarray, length_scale_km: float = 50.0) -> np.ndarray:
    """Exponential distance weight; nearer sources matter more."""
    d = np.asarray(distance_km, dtype=float)
    return np.exp(-d / max(length_scale_km, 1e-6))


def time_decay_hours(age_hours: np.ndarray, half_life_hours: float = 12.0) -> np.ndarray:
    age = np.asarray(age_hours, dtype=float)
    return 0.5 ** (age / max(half_life_hours, 1e-6))

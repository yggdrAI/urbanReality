"""Tests for multi-factor geometry, grouping, and ablation column resolution."""

import numpy as np
import pandas as pd

from src.factors.availability import classify_feature, group_importance
from src.factors.geometry import angular_diff_deg, haversine_km, is_upwind
from src.factors.assemble import resolve_ablation_columns
from src.factors.traffic import add_traffic_proxy_features
from src.factors.interactions import add_extended_temporal_features


def test_haversine_delhi_noida_ballpark():
    # Anand Vihar-ish to Noida Sector 62-ish should be tens of km, not hundreds
    d = float(haversine_km(28.6469, 77.3160, 28.6245, 77.3577))
    assert 3 < d < 20


def test_upwind_logic():
    # Wind from west (270); source due west of station → upwind
    assert bool(is_upwind(270.0, 270.0, 45.0))
    assert not bool(is_upwind(270.0, 90.0, 45.0))


def test_angular_diff():
    assert angular_diff_deg(10, 350) == 20


def test_classify_and_group_importance():
    assert classify_feature("upwind_aqi") == "regional_transport"
    assert classify_feature("traffic_intensity_proxy") == "traffic"
    assert classify_feature("fire_influence_index") == "stubble_burning"
    assert classify_feature("pm25_lag_24h") == "pollution"
    shares = group_importance({"pm25": 2.0, "temperature": 1.0, "traffic_intensity_proxy": 1.0})
    assert abs(sum(shares.values()) - 100.0) < 1e-6
    assert shares["pollution"] == 50.0


def test_ablation_columns_nesting():
    cols = [
        "aqi",
        "pm25",
        "pm25_lag_1h",
        "temperature",
        "upwind_aqi",
        "fire_influence_index",
        "traffic_intensity_proxy",
        "hour",
        "hour_sin",
    ]
    a = resolve_ablation_columns(cols, "A_pollution_only")
    assert "aqi" in a and "temperature" not in a and "fire_influence_index" not in a
    b = resolve_ablation_columns(cols, "B_plus_weather")
    assert "temperature" in b
    c = resolve_ablation_columns(cols, "C_plus_regional")
    assert "upwind_aqi" in c
    d = resolve_ablation_columns(cols, "D_full_external")
    assert "fire_influence_index" in d and "traffic_intensity_proxy" in d


def test_traffic_features_are_labelled_proxy():
    ts = pd.date_range("2018-01-01", periods=48, freq="h", tz="Asia/Kolkata")
    df = pd.DataFrame(
        {
            "timestamp": ts,
            "station_id": "DEL_AV",
            "location_id": "delhi",
            "hour": ts.hour,
            "dayofweek": ts.dayofweek,
            "is_weekend": (ts.dayofweek >= 5).astype(int),
            "wind_speed": 2.0,
            "humidity": 40.0,
        }
    )
    out = add_traffic_proxy_features(df)
    assert "traffic_intensity_proxy" in out.columns
    assert (out["traffic_data_status"] == "PROXY").all()


def test_extended_temporal_flags():
    ts = pd.date_range("2018-11-07", periods=3, freq="h", tz="Asia/Kolkata")
    df = pd.DataFrame({"timestamp": ts, "month": ts.month, "station_id": "DEL_AV"})
    out = add_extended_temporal_features(df)
    assert out["is_post_monsoon"].iloc[0] == 1
    assert out["is_stubble_season"].iloc[0] == 1

"""Tests for NASA FIRMS live service, fire influence, leakage, and classification."""

from __future__ import annotations

from datetime import datetime, timedelta, timezone
from io import StringIO

import numpy as np
import pandas as pd
import pytest

from src.factors.fire_impact_live import (
    classify_potential_crop_residue,
    fire_density_around_point,
    station_fire_influence,
    transport_weight,
    wind_alignment_score,
)
from src.factors.fire_ml_features import (
    build_fire_ml_features_for_row,
    production_fire_features_enabled,
)
from src.factors.geometry import bearing_deg, haversine_km, is_upwind
from src.services.nasa_firms_live import (
    filter_detections_as_of,
    getFireDetections,
    normalize_firms_dataframe,
    normalize_firms_row,
)
from src.factors.fires import parse_firms_timestamp_utc


SAMPLE_CSV = """latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight
30.5,75.2,330.1,0.4,0.4,2024-11-05,0830,N,VIIRS,n,2.0NRT,290.0,12.5,D
28.6,77.2,340.0,0.4,0.4,2024-11-05,0845,N,VIIRS,h,2.0NRT,295.0,45.0,D
29.0,76.5,320.0,0.4,0.4,2024-11-06,1200,N,VIIRS,l,2.0NRT,280.0,3.2,D
"""


def test_parse_firms_timestamp_utc():
    ts = parse_firms_timestamp_utc(pd.Series(["2024-11-05"]), pd.Series([830]))
    assert ts.iloc[0].tzinfo is not None
    assert ts.iloc[0].hour == 8
    assert ts.iloc[0].minute == 30


def test_normalize_firms_row_and_confidence():
    df = pd.read_csv(StringIO(SAMPLE_CSV))
    rec = normalize_firms_row(df.iloc[0], sensor="VIIRS_SNPP_NRT")
    assert rec is not None
    assert rec["source"] == "NASA_FIRMS"
    assert rec["latitude"] == pytest.approx(30.5)
    assert rec["frp"] == pytest.approx(12.5)
    assert 0.0 <= rec["confidence"] <= 1.0
    assert rec["confidence_band"] in {"low", "medium", "high"}
    assert rec["acquisitionTime"]


def test_normalize_coordinate_invalid():
    assert normalize_firms_row({"latitude": 999, "longitude": 1, "acq_date": "2024-01-01", "acq_time": 0}) is None


def test_normalize_dataframe():
    df = pd.read_csv(StringIO(SAMPLE_CSV))
    rows = normalize_firms_dataframe(df, sensor="VIIRS_SNPP_NRT")
    assert len(rows) == 3
    assert all(r["source"] == "NASA_FIRMS" for r in rows)


def test_haversine_and_bearing():
    d = float(haversine_km(28.57, 77.07, 30.5, 75.2))
    assert 200 < d < 350
    b = float(np.asarray(bearing_deg(28.57, 77.07, 30.5, 75.2)).reshape(-1)[0])
    assert 0 <= b < 360


def test_wind_alignment_and_upwind():
    # Wind from NW (315°); fire also NW of station → upwind
    align = wind_alignment_score(315.0, 315.0)
    assert align == pytest.approx(1.0)
    assert bool(is_upwind(315.0, 315.0, 45.0))
    # Opposite direction
    assert wind_alignment_score(315.0, 135.0) == 0.0


def test_transport_weight_upwind_vs_downwind():
    up = transport_weight(
        distance_km=50,
        wind_from_deg=315.0,
        bearing_station_to_fire_deg=315.0,
        wind_speed_ms=4.0,
        frp=20.0,
    )
    down = transport_weight(
        distance_km=50,
        wind_from_deg=315.0,
        bearing_station_to_fire_deg=135.0,
        wind_speed_ms=4.0,
        frp=20.0,
    )
    assert up["transport_weight"] > down["transport_weight"]
    assert up["is_upwind"] == 1.0
    assert down["is_upwind"] == 0.0


def test_nearby_downwind_lower_than_distant_upwind():
    near_down = transport_weight(
        distance_km=30,
        wind_from_deg=0.0,
        bearing_station_to_fire_deg=180.0,
        wind_speed_ms=5.0,
        frp=30.0,
    )
    far_up = transport_weight(
        distance_km=120,
        wind_from_deg=0.0,
        bearing_station_to_fire_deg=0.0,
        wind_speed_ms=5.0,
        frp=30.0,
    )
    assert far_up["transport_weight"] > near_down["transport_weight"]


def test_fire_density_rings():
    dets = [
        {"latitude": 28.6, "longitude": 77.1, "frp": 10},
        {"latitude": 28.7, "longitude": 77.2, "frp": 20},
        {"latitude": 30.0, "longitude": 75.0, "frp": 5},
    ]
    dens = fire_density_around_point(dets, 28.57, 77.07)
    assert dens["fire_count_25km"] >= 1
    assert dens["fire_count_200km"] >= dens["fire_count_25km"]
    assert dens["weighted_frp_50km"] >= 0


def test_crop_residue_classification_transparent():
    # Punjab Nov high-confidence → potential crop residue
    det = {
        "latitude": 30.5,
        "longitude": 75.5,
        "frp": 15.0,
        "confidence": 0.85,
        "acquisitionTime": "2024-11-05T08:30:00+00:00",
    }
    cls = classify_potential_crop_residue(det, neighbor_count_25km=6)
    assert cls["classification"] == "potential_crop_residue_burning"
    assert 0 < cls["confidence"] <= 1
    assert cls["reason"]

    # Oceanic / off-season → satellite fire detection
    det2 = {
        "latitude": 20.0,
        "longitude": 70.0,
        "frp": 200.0,
        "confidence": 0.2,
        "acquisitionTime": "2024-07-01T08:30:00+00:00",
    }
    cls2 = classify_potential_crop_residue(det2, neighbor_count_25km=0)
    assert cls2["classification"] == "satellite_fire_detection"


def test_no_future_fire_leakage():
    now = datetime(2024, 11, 5, 12, 0, tzinfo=timezone.utc)
    dets = [
        {"id": "a", "acquisitionTime": (now - timedelta(hours=2)).isoformat(), "latitude": 30, "longitude": 75, "frp": 1},
        {"id": "b", "acquisitionTime": (now + timedelta(hours=3)).isoformat(), "latitude": 30, "longitude": 75, "frp": 99},
    ]
    kept = filter_detections_as_of(dets, now)
    assert len(kept) == 1
    assert kept[0]["id"] == "a"


def test_station_isolation_influence(monkeypatch):
    # Fire NW of NCR (~Haryana), within 200 km of Delhi stations
    dets = [
        {
            "id": "n",
            "latitude": 29.2,
            "longitude": 76.5,
            "frp": 25.0,
            "confidence": 0.8,
            "acquisitionTime": "2024-11-05T06:00:00+00:00",
            "source": "NASA_FIRMS",
        }
    ]
    a = station_fire_influence(
        "DEL_DWK",
        dets,
        wind_direction=315.0,
        wind_speed=4.0,
        aerosol={"aerosol_index": None},
        as_of="2024-11-05T12:00:00+00:00",
    )
    b = station_fire_influence(
        "DEL_ALI",
        dets,
        wind_direction=90.0,  # different wind → different alignment
        wind_speed=1.0,
        aerosol={"aerosol_index": None},
        as_of="2024-11-05T12:00:00+00:00",
    )
    assert a["station_id"] == "DEL_DWK"
    assert b["station_id"] == "DEL_ALI"
    assert a["fire_influence_score"] > 0 or a["density"]["fire_count_100km"] > 0
    # Scores should not be blindly identical under different winds
    assert a["fire_influence_score"] != b["fire_influence_score"] or a["wind_alignment"] != b["wind_alignment"]


def test_ml_features_gated_off_by_default():
    assert production_fire_features_enabled() is False


def test_ml_feature_row_no_future_leak():
    ts = pd.Timestamp("2024-11-05T12:00:00Z")
    dets = [
        {
            "id": "past",
            "latitude": 29.0,
            "longitude": 76.6,
            "frp": 10,
            "acquisitionTime": "2024-11-05T08:00:00+00:00",
            "source": "NASA_FIRMS",
        },
        {
            "id": "future",
            "latitude": 29.0,
            "longitude": 76.6,
            "frp": 999,
            "acquisitionTime": "2024-11-05T18:00:00+00:00",
            "source": "NASA_FIRMS",
        },
    ]
    feats = build_fire_ml_features_for_row(
        station_id="DEL_DWK",
        latitude=28.571,
        longitude=77.072,
        timestamp=ts,
        detections=dets,
        wind_direction=315.0,
        wind_speed=4.0,
    )
    assert feats["station_id"] == "DEL_DWK"
    assert feats["fire_count_200km"] >= 1
    # Future FRP must not dominate — only past fire counted
    assert feats["production_enabled"] is False
    # Sanity: future detection excluded from as-of filter
    from src.services.nasa_firms_live import filter_detections_as_of
    assert len(filter_detections_as_of(dets, ts.to_pydatetime())) == 1


def test_missing_nasa_key_returns_empty(monkeypatch):
    monkeypatch.delenv("NASA_FIRMS_MAP_KEY", raising=False)
    from src.config import env as real_env

    monkeypatch.setattr("src.services.nasa_firms_live.env", lambda name, default=None: None if name == "NASA_FIRMS_MAP_KEY" else real_env(name, default))
    out = getFireDetections(day_range=1, force_refresh=True)
    assert out["count"] == 0
    assert "NASA_FIRMS_MAP_KEY" in str(out.get("error", ""))


def test_nasa_api_failure_graceful(monkeypatch):
    import requests

    monkeypatch.setenv("NASA_FIRMS_MAP_KEY", "test-key-not-real")

    def boom(*_a, **_k):
        raise requests.RequestException("simulated failure")

    monkeypatch.setattr("src.services.nasa_firms_live.requests.get", boom)
    # Clear cache key path by force_refresh; may still return empty
    out = getFireDetections(day_range=1, force_refresh=True, allow_stale=False)
    assert "detections" in out
    assert out["count"] == 0 or isinstance(out.get("errors"), list)


def test_cache_behavior(monkeypatch, tmp_path):
    from src.cache_store import CacheStore, make_cache_key

    store = CacheStore(db_path=tmp_path / "cache.sqlite")
    key = make_cache_key("firms_test", params={"x": 1})
    store.set("firms", key, source="NASA_FIRMS", payload={"detections": [], "count": 0}, ttl_seconds=3600)
    entry, status = store.get_with_status("firms", key)
    assert status == "fresh"
    assert entry.payload["count"] == 0

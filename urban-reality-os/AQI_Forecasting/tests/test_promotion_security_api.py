"""Promotion gates, model loading, and API cache fallback."""

from __future__ import annotations

from pathlib import Path
from unittest.mock import patch

import pandas as pd
from fastapi.testclient import TestClient

from api.app import app
from src.cache_store import CacheStore, make_cache_key
from src.promotion import decide_promotion
from src.utils import now_ist


def test_promotion_retains_when_worse():
    previous = {
        "production_model": "xgboost",
        "models": [{"name": "xgboost", "horizon": 1, "metrics_valid": {"mae": 5.0}}],
    }
    candidate = {
        "production_model": "lightgbm",
        "models": [{"name": "lightgbm", "horizon": 1, "metrics_valid": {"mae": 6.0}}],
    }
    d = decide_promotion(previous, candidate)
    assert d["promote"] is False
    assert d["retained_production"] == "xgboost"


def test_promotion_accepts_improvement():
    previous = {
        "production_model": "xgboost",
        "models": [{"name": "xgboost", "horizon": 1, "metrics_valid": {"mae": 6.0}}],
    }
    candidate = {
        "production_model": "lightgbm",
        "models": [{"name": "lightgbm", "horizon": 1, "metrics_valid": {"mae": 5.0}}],
    }
    d = decide_promotion(previous, candidate)
    assert d["promote"] is True


def test_model_bundle_loads_and_predicts():
    import joblib
    from src.config import resolve_path

    path = resolve_path("models/trained/xgboost_h1.joblib")
    if not path.exists():
        import pytest

        pytest.skip("No trained xgboost_h1.joblib in this workspace")
    bundle = joblib.load(path)
    assert "model" in bundle and "features" in bundle
    # One-row frame for smoke predict (avoid fragmented inserts)
    X = pd.DataFrame([{c: 0.0 for c in bundle["features"]}])
    pred = bundle["model"].predict(X)
    assert len(pred) == 1


def test_api_cache_stale_status_metadata(tmp_path):
    store = CacheStore(db_path=tmp_path / "c.sqlite")
    key = make_cache_key("cpcb_realtime", "Delhi")
    from datetime import timedelta

    store.set(
        "cpcb_realtime",
        key,
        source="test",
        payload=[{"station": "Test", "pollutant_avg": 55}],
        ttl_seconds=1,
        retrieved_at=now_ist() - timedelta(hours=2),
        validation_status="ok",
    )
    entry, status = store.get_with_status("cpcb_realtime", key, allow_stale=True)
    assert status == "stale"
    assert entry is not None
    assert entry.payload[0]["pollutant_avg"] == 55
    meta = entry.freshness(note="API failed; stale cache")
    assert meta["status"] == "stale"
    assert "not fabricated" in meta["note"].lower() or "stale" in meta["note"].lower()


client = TestClient(app)


def test_v1_model_info_mentions_interim():
    res = client.get("/api/v1/model-info")
    assert res.status_code == 200
    body = res.json()
    assert "INTERIM" in (body.get("note") or "") or body.get("data_role") == "DEVELOPMENT_INTERIM"

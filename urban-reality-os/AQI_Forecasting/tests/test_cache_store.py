"""Tests for durable SQLite cache behaviour."""

from __future__ import annotations

from datetime import timedelta

from src.cache_store import CacheStore, make_cache_key
from src.utils import now_ist


def test_cache_set_get_fresh(tmp_path):
    store = CacheStore(db_path=tmp_path / "t.sqlite")
    key = make_cache_key("demo", "delhi")
    store.set(
        "demo",
        key,
        source="unit-test",
        payload={"ok": True},
        request_params={"location": "delhi"},
        ttl_seconds=60,
        validation_status="ok",
    )
    entry, status = store.get_with_status("demo", key)
    assert status == "fresh"
    assert entry is not None
    assert entry.payload == {"ok": True}
    assert entry.freshness()["status"] == "fresh"


def test_cache_stale_fallback_not_fabricated(tmp_path):
    store = CacheStore(db_path=tmp_path / "t.sqlite")
    key = make_cache_key("demo", "x")
    past = now_ist() - timedelta(hours=2)
    store.set(
        "demo",
        key,
        source="unit-test",
        payload={"value": 42},
        ttl_seconds=1,
        retrieved_at=past,
        validation_status="ok",
    )
    # Force expiry in the past
    entry = store.get("demo", key)
    assert entry is not None
    # Manually expire by rewriting with tiny TTL in the past
    store.set(
        "demo",
        key,
        source="unit-test",
        payload={"value": 42},
        ttl_seconds=1,
        retrieved_at=past,
        validation_status="ok",
    )
    entry2, status = store.get_with_status("demo", key, allow_stale=True)
    assert status == "stale"
    assert entry2 is not None
    assert entry2.payload["value"] == 42  # same cached payload, not invented


def test_cache_miss(tmp_path):
    store = CacheStore(db_path=tmp_path / "miss.sqlite")
    entry, status = store.get_with_status("missing", "nope")
    assert entry is None and status == "miss"

"""Durable stdlib SQLite cache for external API payloads.

Stores request keys, source, timestamps, TTL, and payload (JSON or on-disk path).
Never fabricates values: on miss/expiry callers decide whether to use stale data.
"""

from __future__ import annotations

import hashlib
import json
import sqlite3
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Literal
from zoneinfo import ZoneInfo

from src.config import load_config, resolve_path, timezone_name
from src.utils import setup_logging

LOGGER = setup_logging("cache_store")

CacheStatus = Literal["fresh", "stale", "miss", "unavailable"]


def _ist() -> ZoneInfo:
    return ZoneInfo(timezone_name())


def _now() -> datetime:
    return datetime.now(tz=_ist())


def make_cache_key(*parts: Any, params: dict[str, Any] | None = None) -> str:
    payload = {"parts": [str(p) for p in parts], "params": params or {}}
    raw = json.dumps(payload, sort_keys=True, default=str)
    return hashlib.sha256(raw.encode("utf-8")).hexdigest()[:40]


@dataclass
class CacheEntry:
    namespace: str
    cache_key: str
    source: str
    request_params: dict[str, Any]
    payload: Any
    payload_path: str | None
    retrieved_at: datetime
    observation_time: datetime | None
    ttl_seconds: int
    expires_at: datetime
    validation_status: str
    coverage: str | None = None

    @property
    def data_age_seconds(self) -> float:
        return max(0.0, (_now() - self.retrieved_at).total_seconds())

    @property
    def is_fresh(self) -> bool:
        return _now() <= self.expires_at

    def freshness(
        self,
        *,
        allow_stale: bool = True,
        note: str | None = None,
    ) -> dict[str, Any]:
        if self.is_fresh:
            status: CacheStatus = "fresh"
        elif allow_stale:
            status = "stale"
        else:
            status = "unavailable"
        return {
            "source": self.source,
            "retrieved_at": self.retrieved_at.isoformat(),
            "observation_time": self.observation_time.isoformat() if self.observation_time else None,
            "data_age_seconds": round(self.data_age_seconds, 1),
            "ttl_seconds": self.ttl_seconds,
            "expires_at": self.expires_at.isoformat(),
            "status": status,
            "coverage": self.coverage,
            "validation_status": self.validation_status,
            "note": note,
            "cache_key": self.cache_key,
            "namespace": self.namespace,
        }


class CacheStore:
    """SQLite-backed cache. Default path: data/cache/api_cache.sqlite."""

    def __init__(self, db_path: Path | None = None) -> None:
        cfg = load_config()
        cache_cfg = cfg.get("cache") or {}
        default = resolve_path(cache_cfg.get("sqlite_path", "data/cache/api_cache.sqlite"))
        self.db_path = Path(db_path) if db_path else default
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_db(self) -> None:
        with self._connect() as conn:
            conn.execute(
                """
                CREATE TABLE IF NOT EXISTS cache_entries (
                    namespace TEXT NOT NULL,
                    cache_key TEXT NOT NULL,
                    source TEXT NOT NULL,
                    request_params_json TEXT NOT NULL,
                    payload_json TEXT,
                    payload_path TEXT,
                    retrieved_at TEXT NOT NULL,
                    observation_time TEXT,
                    ttl_seconds INTEGER NOT NULL,
                    expires_at TEXT NOT NULL,
                    validation_status TEXT NOT NULL,
                    coverage TEXT,
                    PRIMARY KEY (namespace, cache_key)
                )
                """
            )
            conn.commit()

    def set(
        self,
        namespace: str,
        cache_key: str,
        *,
        source: str,
        payload: Any = None,
        payload_path: str | Path | None = None,
        request_params: dict[str, Any] | None = None,
        ttl_seconds: int,
        observation_time: datetime | str | None = None,
        validation_status: str = "ok",
        coverage: str | None = None,
        retrieved_at: datetime | None = None,
    ) -> CacheEntry:
        retrieved = retrieved_at or _now()
        expires = retrieved + timedelta(seconds=int(ttl_seconds))
        obs = None
        if observation_time is not None:
            obs = (
                observation_time
                if isinstance(observation_time, datetime)
                else datetime.fromisoformat(str(observation_time))
            )
            if obs.tzinfo is None:
                obs = obs.replace(tzinfo=_ist())
        entry = CacheEntry(
            namespace=namespace,
            cache_key=cache_key,
            source=source,
            request_params=request_params or {},
            payload=payload,
            payload_path=str(payload_path) if payload_path else None,
            retrieved_at=retrieved,
            observation_time=obs,
            ttl_seconds=int(ttl_seconds),
            expires_at=expires,
            validation_status=validation_status,
            coverage=coverage,
        )
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO cache_entries (
                    namespace, cache_key, source, request_params_json, payload_json,
                    payload_path, retrieved_at, observation_time, ttl_seconds,
                    expires_at, validation_status, coverage
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(namespace, cache_key) DO UPDATE SET
                    source=excluded.source,
                    request_params_json=excluded.request_params_json,
                    payload_json=excluded.payload_json,
                    payload_path=excluded.payload_path,
                    retrieved_at=excluded.retrieved_at,
                    observation_time=excluded.observation_time,
                    ttl_seconds=excluded.ttl_seconds,
                    expires_at=excluded.expires_at,
                    validation_status=excluded.validation_status,
                    coverage=excluded.coverage
                """,
                (
                    entry.namespace,
                    entry.cache_key,
                    entry.source,
                    json.dumps(entry.request_params, default=str),
                    json.dumps(entry.payload, default=str) if entry.payload is not None else None,
                    entry.payload_path,
                    entry.retrieved_at.isoformat(),
                    entry.observation_time.isoformat() if entry.observation_time else None,
                    entry.ttl_seconds,
                    entry.expires_at.isoformat(),
                    entry.validation_status,
                    entry.coverage,
                ),
            )
            conn.commit()
        return entry

    def get(self, namespace: str, cache_key: str) -> CacheEntry | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM cache_entries WHERE namespace=? AND cache_key=?",
                (namespace, cache_key),
            ).fetchone()
        if row is None:
            return None
        payload = json.loads(row["payload_json"]) if row["payload_json"] else None
        obs = datetime.fromisoformat(row["observation_time"]) if row["observation_time"] else None
        return CacheEntry(
            namespace=row["namespace"],
            cache_key=row["cache_key"],
            source=row["source"],
            request_params=json.loads(row["request_params_json"] or "{}"),
            payload=payload,
            payload_path=row["payload_path"],
            retrieved_at=datetime.fromisoformat(row["retrieved_at"]),
            observation_time=obs,
            ttl_seconds=int(row["ttl_seconds"]),
            expires_at=datetime.fromisoformat(row["expires_at"]),
            validation_status=row["validation_status"],
            coverage=row["coverage"],
        )

    def get_with_status(
        self,
        namespace: str,
        cache_key: str,
        *,
        allow_stale: bool = True,
    ) -> tuple[CacheEntry | None, CacheStatus]:
        entry = self.get(namespace, cache_key)
        if entry is None:
            return None, "miss"
        if entry.is_fresh:
            return entry, "fresh"
        if allow_stale:
            return entry, "stale"
        return entry, "unavailable"

    def delete(self, namespace: str, cache_key: str) -> None:
        with self._connect() as conn:
            conn.execute(
                "DELETE FROM cache_entries WHERE namespace=? AND cache_key=?",
                (namespace, cache_key),
            )
            conn.commit()

    def purge_expired(self, *, older_than_extra_seconds: int = 0) -> int:
        cutoff = _now() - timedelta(seconds=older_than_extra_seconds)
        with self._connect() as conn:
            cur = conn.execute(
                "DELETE FROM cache_entries WHERE expires_at < ?",
                (cutoff.isoformat(),),
            )
            conn.commit()
            return int(cur.rowcount)


def default_store() -> CacheStore:
    return CacheStore()


def ttl_for(namespace: str) -> int:
    cfg = load_config().get("cache") or {}
    ttls = cfg.get("ttl_seconds") or {}
    return int(ttls.get(namespace, cfg.get("default_ttl_seconds", 1800)))

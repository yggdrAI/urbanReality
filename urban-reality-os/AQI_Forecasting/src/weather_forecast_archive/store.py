"""Idempotent parquet store for forecast-vintage archive."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pandas as pd

from src.weather_forecast_archive import archive_path, dedupe_keys, shards_dir
from src.weather_forecast_archive.schema import (
    assert_frame_valid,
    empty_archive_frame,
    normalize_archive_dtypes,
    validate_frame,
)
from src.utils import setup_logging

LOGGER = setup_logging("forecast_vintage_store")


def load_archive(path: Path | None = None) -> pd.DataFrame:
    p = path or archive_path()
    if not p.exists():
        return empty_archive_frame()
    df = pd.read_parquet(p)
    return normalize_archive_dtypes(df)


def _dedupe(df: pd.DataFrame) -> pd.DataFrame:
    keys = [k for k in dedupe_keys() if k in df.columns]
    if not keys:
        return df.drop_duplicates()
    return df.drop_duplicates(subset=keys, keep="last")


def merge_into_archive(
    new_rows: pd.DataFrame,
    *,
    path: Path | None = None,
    write_shard: bool = True,
) -> dict[str, Any]:
    """Validate, dedupe, and atomically merge new rows into the main archive."""
    path = path or archive_path()
    new_rows = normalize_archive_dtypes(new_rows)
    assert_frame_valid(new_rows)

    path.parent.mkdir(parents=True, exist_ok=True)
    existing = load_archive(path)
    before = len(existing)
    combined = pd.concat([existing, new_rows], ignore_index=True)
    combined = _dedupe(combined)
    after = len(combined)
    added = after - before

    # Write temp then replace
    tmp = path.with_suffix(".parquet.tmp")
    combined.to_parquet(tmp, index=False)
    tmp.replace(path)

    shard_path = None
    if write_shard and len(new_rows):
        sd = shards_dir()
        sd.mkdir(parents=True, exist_ok=True)
        stamp = pd.Timestamp.utcnow().strftime("%Y%m%dT%H%M%SZ")
        shard_path = sd / f"shard_{stamp}_{len(new_rows)}.parquet"
        new_rows.to_parquet(shard_path, index=False)

    rep = validate_frame(combined)
    return {
        "archive_path": str(path),
        "n_before": before,
        "n_after": after,
        "n_new_input": int(len(new_rows)),
        "n_added_net": int(added),
        "n_duplicates_skipped": int(len(new_rows) - max(added, 0)),
        "shard": str(shard_path) if shard_path else None,
        "validation": rep,
    }


def existing_key_set(path: Path | None = None) -> set[tuple]:
    df = load_archive(path)
    keys = [k for k in dedupe_keys() if k in df.columns]
    if df.empty or not keys:
        return set()
    out = set()
    for row in df[keys].itertuples(index=False, name=None):
        out.add(tuple(row))
    return out

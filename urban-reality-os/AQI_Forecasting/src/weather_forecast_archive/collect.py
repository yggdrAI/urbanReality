"""Collect genuine (or clearly labeled approximate) forecast-vintage rows."""

from __future__ import annotations

import json
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import pandas as pd

from src.config import resolve_path, station_index
from src.data_collection import fetch_open_meteo_forecast
from src.utils import setup_logging
from src.weather_forecast_archive import SCHEMA_VERSION, WEATHER_VALUE_COLS, archive_path, load_archive_config
from src.weather_forecast_archive.schema import compute_lead_hours, floor_hour_utc, to_utc
from src.weather_forecast_archive.store import existing_key_set, merge_into_archive
from src.weather_modes import WEATHER_MODE_CURRENT_FORECAST

LOGGER = setup_logging("forecast_vintage_collect")


def _append_request_log(entry: dict[str, Any]) -> None:
    cfg = load_archive_config()
    path = resolve_path(cfg["paths"]["request_log"])
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("a", encoding="utf-8") as fh:
        fh.write(json.dumps(entry, default=str) + "\n")


def _sleep(seconds: float) -> None:
    if seconds > 0:
        time.sleep(seconds)


def _with_retries(fn: Callable[[], Any], *, retries: int, backoff: float, sleep_s: float) -> Any:
    last_exc: Exception | None = None
    for attempt in range(retries + 1):
        try:
            return fn()
        except Exception as exc:  # noqa: BLE001
            last_exc = exc
            wait = sleep_s + (backoff**attempt)
            LOGGER.warning("Request failed attempt=%s: %s; sleep=%.1fs", attempt + 1, exc, wait)
            _append_request_log(
                {
                    "ts": datetime.now(timezone.utc).isoformat(),
                    "event": "retry",
                    "attempt": attempt + 1,
                    "error": str(exc),
                }
            )
            _sleep(wait)
    assert last_exc is not None
    raise last_exc


def resolve_pilot_stations(station_ids: list[str] | None = None) -> list[dict[str, Any]]:
    cfg = load_archive_config()
    ids = station_ids or list((cfg.get("pilot") or {}).get("station_ids") or [])
    idx = station_index()
    out = []
    missing = []
    for sid in ids:
        if sid in idx:
            out.append(idx[sid])
        else:
            missing.append(sid)
    if missing:
        LOGGER.warning("Pilot stations not in station_index (skipped): %s", missing)
    # Fallback: first stations per major location if nothing resolved
    if not out:
        seen_loc = set()
        for sid, meta in idx.items():
            loc = meta.get("location_id")
            if loc in seen_loc:
                continue
            seen_loc.add(loc)
            out.append(meta)
            if len(out) >= 6:
                break
    return out


def plan_going_forward(
    *,
    station_ids: list[str] | None = None,
    forecast_days: int | None = None,
) -> dict[str, Any]:
    """Dry-run plan: ZERO network calls."""
    cfg = load_archive_config()
    rates = cfg.get("rate_limits") or {}
    pilot = cfg.get("pilot") or {}
    stations = resolve_pilot_stations(station_ids)
    days = int(forecast_days or pilot.get("forecast_days") or 4)
    hours_per_station = days * 24
    n_stations = len(stations)
    n_api = n_stations  # one current_forecast call per station
    n_rows = n_stations * hours_per_station
    # rough size: ~20 float cols * 8 bytes * rows + overhead
    est_mb = round((n_rows * 24 * 8) / 1e6, 3)

    return {
        "mode": "going_forward",
        "dry_run": True,
        "network_calls": 0,
        "planned_api_calls": n_api,
        "stations": [s["station_id"] for s in stations],
        "n_stations": n_stations,
        "forecast_days": days,
        "forecast_origins": 1,
        "note_origins": "One forecast_origin per station snapshot (UTC hour floor at collection).",
        "expected_rows_upper_bound": n_rows,
        "expected_lead_hours_range": [0, hours_per_station - 1],
        "h12_rows_expected_per_station": 1 if days >= 1 else 0,
        "output_path": str(archive_path()),
        "shards_dir": str(resolve_path(cfg["paths"]["shards_dir"])),
        "estimated_storage_mb": est_mb,
        "sleep_seconds_between_calls": rates.get("sleep_seconds"),
        "vintage_quality": "genuine_as_of_collection",
        "provider_limitation": (
            "Going-forward only creates genuine vintages from the collection time onward. "
            "It does not backfill historical issuance archives."
        ),
    }


def _frame_from_live_forecast(
    station: dict[str, Any],
    fc: pd.DataFrame,
    *,
    forecast_origin: pd.Timestamp,
    retrieved_at: str,
) -> pd.DataFrame:
    rows = []
    origin = floor_hour_utc(forecast_origin)
    for _, r in fc.iterrows():
        target = to_utc(r["timestamp"])
        lead = compute_lead_hours(origin, target)
        if lead is None or lead < 0:
            continue
        row = {
            "station_id": station["station_id"],
            "location_id": station.get("location_id"),
            "latitude": float(station["latitude"]),
            "longitude": float(station["longitude"]),
            "forecast_origin": origin,
            "target_timestamp": target,
            "lead_hours": int(round(lead)),
            "forecast_provider": "open_meteo",
            "forecast_source": "current_forecast",
            "vintage_quality": "genuine_as_of_collection",
            "weather_input_mode": WEATHER_MODE_CURRENT_FORECAST,
            "schema_version": SCHEMA_VERSION,
            "retrieved_at": retrieved_at,
        }
        for c in WEATHER_VALUE_COLS:
            # map humidity name
            src = c
            if c == "humidity" and "humidity" in r.index:
                src = "humidity"
            elif c == "shortwave_radiation" and "shortwave_radiation" in r.index:
                src = "shortwave_radiation"
            row[c] = r[src] if src in r.index else None
        # common aliases from _hourly_frame
        if "temperature" in r.index:
            row["temperature"] = r["temperature"]
        if "humidity" in r.index:
            row["humidity"] = r["humidity"]
        rows.append(row)
    return pd.DataFrame(rows)


def collect_going_forward(
    *,
    station_ids: list[str] | None = None,
    forecast_days: int | None = None,
    execute: bool = False,
) -> dict[str, Any]:
    plan = plan_going_forward(station_ids=station_ids, forecast_days=forecast_days)
    if not execute:
        plan["status"] = "DRY_RUN_ONLY"
        return plan

    cfg = load_archive_config()
    rates = cfg.get("rate_limits") or {}
    sleep_s = float(rates.get("sleep_seconds") or 1.0)
    retries = int(rates.get("max_retries") or 3)
    backoff = float(rates.get("backoff_base_seconds") or 2.0)
    stations = resolve_pilot_stations(station_ids)
    days = int(forecast_days or (cfg.get("pilot") or {}).get("forecast_days") or 4)
    if len(stations) > int(rates.get("max_stations_per_run") or 8):
        raise ValueError("Too many stations for one run; reduce pilot set.")

    retrieved_at = datetime.now(timezone.utc).isoformat()
    origin = floor_hour_utc(pd.Timestamp.now(tz="UTC"))
    frames: list[pd.DataFrame] = []
    errors: list[dict[str, Any]] = []

    for i, st in enumerate(stations):
        sid = st["station_id"]

        def _fetch(station=st):
            return fetch_open_meteo_forecast(
                location_id=station.get("location_id"),
                station_id=station["station_id"],
                forecast_days=days,
                use_cache=False,  # vintage must reflect this collection
                return_meta=True,
            )

        try:
            fc, meta = _with_retries(_fetch, retries=retries, backoff=backoff, sleep_s=sleep_s)
            _append_request_log(
                {
                    "ts": retrieved_at,
                    "event": "ok",
                    "mode": "going_forward",
                    "station_id": sid,
                    "meta_status": meta.get("status"),
                }
            )
            if fc is None or fc.empty:
                errors.append({"station_id": sid, "error": "empty_forecast"})
            else:
                frames.append(
                    _frame_from_live_forecast(st, fc, forecast_origin=origin, retrieved_at=retrieved_at)
                )
        except Exception as exc:  # noqa: BLE001
            errors.append({"station_id": sid, "error": str(exc)})
            _append_request_log(
                {"ts": retrieved_at, "event": "error", "mode": "going_forward", "station_id": sid, "error": str(exc)}
            )
        if i < len(stations) - 1:
            _sleep(sleep_s)

    if not frames:
        return {"status": "FAILED", "plan": plan, "errors": errors}

    new_rows = pd.concat(frames, ignore_index=True)
    before_filter = len(new_rows)
    existing = existing_key_set()
    if existing and len(new_rows):
        existing_s = {
            (
                str(a),
                str(pd.Timestamp(b)),
                str(pd.Timestamp(c)),
                int(d) if pd.notna(d) else None,
                str(e),
            )
            for a, b, c, d, e in existing
        }
        keep_idx = []
        for idx, row in new_rows.iterrows():
            key_s = (
                str(row["station_id"]),
                str(pd.Timestamp(row["forecast_origin"])),
                str(pd.Timestamp(row["target_timestamp"])),
                int(row["lead_hours"]),
                str(row["forecast_provider"]),
            )
            if key_s not in existing_s:
                keep_idx.append(idx)
        new_rows = new_rows.loc[keep_idx].copy() if keep_idx else new_rows.iloc[0:0].copy()

    merge_info = (
        merge_into_archive(new_rows)
        if len(new_rows)
        else {"n_added_net": 0, "note": "all_duplicates_or_empty"}
    )
    return {
        "status": "OK",
        "mode": "going_forward",
        "forecast_origin_utc": str(origin),
        "n_stations_ok": len(frames),
        "n_rows_built": before_filter,
        "n_rows_after_dedupe_filter": int(len(new_rows)),
        "merge": merge_info,
        "errors": errors,
        "plan": plan,
    }


def provider_capability_report() -> dict[str, Any]:
    """Honest capability statement — no network."""
    return {
        "going_forward_current_forecast": {
            "genuine_forecast_origin": True,
            "exact_lead_hours_12": True,
            "historical_backfill": False,
            "notes": "Only accumulates vintages from each collection time forward.",
        },
        "open_meteo_previous_runs": {
            "genuine_forecast_origin": "approximate (day-level)",
            "exact_lead_hours_12": False,
            "historical_backfill": "partial (~2024+), day leads only",
            "notes": "previous_dayN ≈ 24h*N lead; not certified for h12.",
        },
        "open_meteo_historical_forecast_api": {
            "genuine_forecast_origin": False,
            "exact_lead_hours_12": False,
            "historical_backfill": "valid-time series only; issuance not exposed",
            "notes": "Must NOT be written to main archive as genuine vintage.",
            "write_to_main_archive": False,
        },
        "recommendation": (
            "Use going_forward collection on a schedule to build a genuine as-of archive. "
            "Do not label previous_runs or historical_forecast_api rows as exact h12 vintage."
        ),
    }

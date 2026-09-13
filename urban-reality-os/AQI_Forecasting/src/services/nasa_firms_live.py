"""Live NASA FIRMS active-fire service for map + fire-impact analysis.

Prefer VIIRS 375m NRT products. API key from ``NASA_FIRMS_MAP_KEY`` only —
never expose to the browser. Responses are cached in SQLite (namespace ``firms``).
"""

from __future__ import annotations

import hashlib
import time
from datetime import date, datetime, timedelta, timezone
from io import StringIO
from typing import Any, Iterable, Sequence

import pandas as pd
import requests

from src.cache_store import default_store, make_cache_key, ttl_for
from src.config import env, load_config
from src.factors.fires import FIRE_BBOX, parse_firms_timestamp_utc
from src.utils import setup_logging

LOGGER = setup_logging("services.nasa_firms_live")

# VIIRS 375m preferred; NOAA-20/21 when available.
DEFAULT_SENSORS = ("VIIRS_SNPP_NRT", "VIIRS_NOAA20_NRT")
# FIRMS Area API day_range max is typically 10 for NRT.
DEFAULT_DAY_RANGE = 3
NAMESPACE = "firms"
SOURCE_LABEL = "NASA_FIRMS"


def analysis_bbox(
    west: float | None = None,
    south: float | None = None,
    east: float | None = None,
    north: float | None = None,
) -> tuple[float, float, float, float]:
    """Configurable North-India analysis bbox (NCR + upwind source regions).

    Defaults to ``FIRE_BBOX`` covering Punjab / Haryana / Rajasthan / UP + NCR.
    Override via ``factors.fire_analysis_bbox`` in config.yaml.
    """
    cfg = (load_config().get("factors") or {}).get("fire_analysis_bbox") or {}
    return (
        float(west if west is not None else cfg.get("west", FIRE_BBOX[0])),
        float(south if south is not None else cfg.get("south", FIRE_BBOX[1])),
        float(east if east is not None else cfg.get("east", FIRE_BBOX[2])),
        float(north if north is not None else cfg.get("north", FIRE_BBOX[3])),
    )


def _confidence_to_float(value: Any) -> float | None:
    """Normalize FIRMS confidence (numeric 0–100 or l/n/h) to 0–1."""
    if value is None or (isinstance(value, float) and pd.isna(value)):
        return None
    if isinstance(value, (int, float)):
        v = float(value)
        if v > 1.0:
            return max(0.0, min(1.0, v / 100.0))
        return max(0.0, min(1.0, v))
    s = str(value).strip().lower()
    mapping = {
        "l": 0.3,
        "low": 0.3,
        "n": 0.6,
        "nominal": 0.6,
        "h": 0.9,
        "high": 0.9,
    }
    if s in mapping:
        return mapping[s]
    try:
        return _confidence_to_float(float(s))
    except (TypeError, ValueError):
        return None


def _confidence_band(conf: float | None) -> str:
    if conf is None:
        return "unknown"
    if conf < 0.45:
        return "low"
    if conf < 0.75:
        return "medium"
    return "high"


def _make_detection_id(lat: float, lon: float, acq: str, satellite: str, frp: float) -> str:
    raw = f"{lat:.5f}|{lon:.5f}|{acq}|{satellite}|{frp:.3f}"
    return "firms_" + hashlib.sha1(raw.encode("utf-8")).hexdigest()[:16]


def normalize_firms_row(row: dict[str, Any] | pd.Series, *, sensor: str | None = None) -> dict[str, Any] | None:
    """Normalize a raw FIRMS CSV row into the canonical detection schema."""
    try:
        lat = float(row.get("latitude"))  # type: ignore[arg-type]
        lon = float(row.get("longitude"))  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return None
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        return None

    acq_date = row.get("acq_date")
    acq_time = row.get("acq_time", 0)
    if acq_date is not None and str(acq_date).strip():
        ts = parse_firms_timestamp_utc(pd.Series([acq_date]), pd.Series([acq_time])).iloc[0]
        if pd.isna(ts):
            acquisition_time = None
        else:
            acquisition_time = pd.Timestamp(ts).tz_convert("UTC").isoformat()
    else:
        acquisition_time = None

    frp_raw = row.get("frp", 0)
    try:
        frp = float(frp_raw) if frp_raw is not None and not pd.isna(frp_raw) else 0.0
    except (TypeError, ValueError):
        frp = 0.0

    bright = row.get("bright_ti4", row.get("brightness", row.get("bright_ti5")))
    try:
        brightness = float(bright) if bright is not None and not pd.isna(bright) else None
    except (TypeError, ValueError):
        brightness = None

    conf = _confidence_to_float(row.get("confidence"))
    satellite = str(row.get("satellite") or row.get("instrument") or "VIIRS").strip()
    instrument = str(row.get("instrument") or sensor or "VIIRS").strip()
    daynight = str(row.get("daynight") or "").strip().upper() or None

    return {
        "id": _make_detection_id(lat, lon, acquisition_time or "", satellite, frp),
        "latitude": lat,
        "longitude": lon,
        "acquisitionTime": acquisition_time,
        "satellite": satellite,
        "sensor": instrument,
        "confidence": conf,
        "confidence_band": _confidence_band(conf),
        "frp": frp,
        "brightnessTemperature": brightness,
        "dayNight": daynight,
        "source": SOURCE_LABEL,
    }


def normalize_firms_dataframe(df: pd.DataFrame, *, sensor: str | None = None) -> list[dict[str, Any]]:
    if df is None or df.empty:
        return []
    out: list[dict[str, Any]] = []
    for _, row in df.iterrows():
        rec = normalize_firms_row(row, sensor=sensor)
        if rec is not None:
            out.append(rec)
    return out


def _firms_area_url(
    map_key: str,
    source: str,
    bbox: tuple[float, float, float, float],
    day_range: int,
    start: date | None = None,
) -> str:
    west, south, east, north = bbox
    area = f"{west},{south},{east},{north}"
    base = f"https://firms.modaps.eosdis.nasa.gov/api/area/csv/{map_key}/{source}/{area}/{day_range}"
    if start is not None:
        base = f"{base}/{start.isoformat()}"
    return base


def _fetch_firms_csv(url: str, *, timeout: int = 90) -> pd.DataFrame:
    response = requests.get(url, timeout=timeout)
    response.raise_for_status()
    text = response.text.strip()
    if not text:
        return pd.DataFrame()
    lower = text.lower()
    if lower.startswith("invalid") or "no data" in lower or lower.startswith("<!doctype"):
        LOGGER.warning("FIRMS empty/invalid response (redacted url)")
        return pd.DataFrame()
    return pd.read_csv(StringIO(text))


def getFireDetections(
    *,
    bbox: Sequence[float] | None = None,
    startTime: datetime | str | None = None,
    endTime: datetime | str | None = None,
    sensors: Iterable[str] | None = None,
    day_range: int | None = None,
    allow_stale: bool = True,
    force_refresh: bool = False,
) -> dict[str, Any]:
    """Fetch normalized NASA FIRMS detections for the analysis region.

    Parameters mirror the product contract. Time filtering is applied after
    download (FIRMS Area API is day-oriented). Results are SQLite-cached.
    """
    map_key = env("NASA_FIRMS_MAP_KEY")
    west, south, east, north = analysis_bbox(
        *(bbox if bbox and len(bbox) == 4 else (None, None, None, None))
    )
    sensor_list = tuple(sensors) if sensors else DEFAULT_SENSORS
    days = int(day_range or (load_config().get("factors") or {}).get("firms_live_day_range", DEFAULT_DAY_RANGE))
    days = max(1, min(days, 10))

    end_dt = _parse_dt(endTime) or datetime.now(tz=timezone.utc)
    start_dt = _parse_dt(startTime) or (end_dt - timedelta(days=days))

    cache_key = make_cache_key(
        "firms_live",
        params={
            "bbox": [west, south, east, north],
            "sensors": list(sensor_list),
            "day_range": days,
            "start": start_dt.date().isoformat(),
            "end": end_dt.date().isoformat(),
        },
    )
    store = default_store()
    if not force_refresh:
        entry, status = store.get_with_status(NAMESPACE, cache_key, allow_stale=allow_stale)
        if entry is not None and status in ("fresh", "stale") and isinstance(entry.payload, dict):
            payload = dict(entry.payload)
            payload["freshness"] = entry.freshness(allow_stale=allow_stale)
            payload["cache_status"] = status
            return payload

    if not map_key:
        empty = _empty_payload(west, south, east, north, sensor_list, start_dt, end_dt)
        empty["error"] = "NASA_FIRMS_MAP_KEY missing"
        empty["freshness"] = {
            "source": SOURCE_LABEL,
            "status": "unavailable",
            "note": "Set NASA_FIRMS_MAP_KEY in the AQI Forecasting environment.",
        }
        return empty

    frames: list[pd.DataFrame] = []
    errors: list[str] = []
    used_sensors: list[str] = []
    for sensor in sensor_list:
        url = _firms_area_url(map_key, sensor, (west, south, east, north), days)
        try:
            chunk = _fetch_firms_csv(url)
            if not chunk.empty:
                chunk = chunk.copy()
                chunk["_firms_sensor"] = sensor
                frames.append(chunk)
                used_sensors.append(sensor)
            time.sleep(0.25)  # polite pacing
        except requests.RequestException as exc:
            msg = f"{sensor}: {exc}"
            LOGGER.error("FIRMS request failed: %s", msg)
            errors.append(msg)

    if not frames:
        # Stale fallback if live failed
        entry, status = store.get_with_status(NAMESPACE, cache_key, allow_stale=True)
        if entry is not None and isinstance(entry.payload, dict):
            payload = dict(entry.payload)
            payload["freshness"] = entry.freshness(allow_stale=True)
            payload["cache_status"] = "stale"
            payload["errors"] = errors
            return payload
        empty = _empty_payload(west, south, east, north, sensor_list, start_dt, end_dt)
        empty["errors"] = errors or ["No FIRMS rows returned"]
        empty["freshness"] = {"source": SOURCE_LABEL, "status": "unavailable"}
        return empty

    raw = pd.concat(frames, ignore_index=True)
    detections: list[dict[str, Any]] = []
    for sensor, part in raw.groupby("_firms_sensor", sort=False):
        detections.extend(normalize_firms_dataframe(part.drop(columns=["_firms_sensor"], errors="ignore"), sensor=str(sensor)))

    # Temporal window filter (leakage-safe callers also filter <= T)
    filtered = []
    for d in detections:
        acq = d.get("acquisitionTime")
        if not acq:
            filtered.append(d)
            continue
        try:
            ts = datetime.fromisoformat(str(acq).replace("Z", "+00:00"))
        except ValueError:
            filtered.append(d)
            continue
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        if start_dt <= ts <= end_dt:
            filtered.append(d)

    # Deduplicate by id
    seen: set[str] = set()
    unique: list[dict[str, Any]] = []
    for d in filtered:
        if d["id"] in seen:
            continue
        seen.add(d["id"])
        unique.append(d)

    payload = {
        "detections": unique,
        "count": len(unique),
        "bbox": {"west": west, "south": south, "east": east, "north": north},
        "sensors_requested": list(sensor_list),
        "sensors_used": used_sensors,
        "startTime": start_dt.isoformat(),
        "endTime": end_dt.isoformat(),
        "resolution": "VIIRS 375m",
        "source": SOURCE_LABEL,
        "errors": errors,
        "disclaimer": (
            "NASA FIRMS active-fire detections are satellite thermal anomalies. "
            "They are not confirmed crop-residue burning events."
        ),
    }
    store.set(
        NAMESPACE,
        cache_key,
        source=SOURCE_LABEL,
        payload=payload,
        request_params={"bbox": [west, south, east, north], "day_range": days},
        ttl_seconds=ttl_for(NAMESPACE),
        observation_time=end_dt,
        validation_status="ok" if unique else "empty",
        coverage=f"count={len(unique)};sensors={','.join(used_sensors)}",
    )
    entry = store.get(NAMESPACE, cache_key)
    payload["freshness"] = entry.freshness() if entry else {"status": "fresh", "source": SOURCE_LABEL}
    payload["cache_status"] = "fresh"
    return payload


# CamelCase alias matching the product contract.
get_fire_detections = getFireDetections


def filter_detections_as_of(
    detections: Sequence[dict[str, Any]],
    as_of: datetime | str,
) -> list[dict[str, Any]]:
    """Leakage guard: keep only detections with acquisitionTime <= as_of."""
    cutoff = _parse_dt(as_of)
    if cutoff is None:
        return list(detections)
    if cutoff.tzinfo is None:
        cutoff = cutoff.replace(tzinfo=timezone.utc)
    kept: list[dict[str, Any]] = []
    for d in detections:
        acq = d.get("acquisitionTime")
        if not acq:
            continue
        try:
            ts = datetime.fromisoformat(str(acq).replace("Z", "+00:00"))
        except ValueError:
            continue
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        if ts <= cutoff:
            kept.append(d)
    return kept


def _parse_dt(value: datetime | str | None) -> datetime | None:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value if value.tzinfo else value.replace(tzinfo=timezone.utc)
    try:
        dt = datetime.fromisoformat(str(value).replace("Z", "+00:00"))
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _empty_payload(
    west: float,
    south: float,
    east: float,
    north: float,
    sensors: Sequence[str],
    start_dt: datetime,
    end_dt: datetime,
) -> dict[str, Any]:
    return {
        "detections": [],
        "count": 0,
        "bbox": {"west": west, "south": south, "east": east, "north": north},
        "sensors_requested": list(sensors),
        "sensors_used": [],
        "startTime": start_dt.isoformat(),
        "endTime": end_dt.isoformat(),
        "resolution": "VIIRS 375m",
        "source": SOURCE_LABEL,
        "errors": [],
        "disclaimer": (
            "NASA FIRMS active-fire detections are satellite thermal anomalies. "
            "They are not confirmed crop-residue burning events."
        ),
    }

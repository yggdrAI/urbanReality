"""Ingest historical files and live public APIs. Never invent missing values."""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any

import pandas as pd
import requests

from src.config import (
    env,
    load_config,
    load_locations,
    location_centroids,
    project_path,
    resolve_path,
    station_index,
)
from src.utils import ensure_ist, save_json, setup_logging, write_parquet

LOGGER = setup_logging("data_collection")

OPEN_METEO_HOURLY = ",".join(
    [
        "temperature_2m",
        "relative_humidity_2m",
        "dew_point_2m",
        "precipitation",
        "rain",
        "pressure_msl",
        "surface_pressure",
        "cloud_cover",
        "visibility",
        "wind_speed_10m",
        "wind_direction_10m",
        "wind_gusts_10m",
        "shortwave_radiation",
    ]
)

CPCB_RESOURCE = "3b01bcb8-0b14-4abf-b6f2-c1bfd384ba69"
CPCB_API = f"https://api.data.gov.in/resource/{CPCB_RESOURCE}"
OPENAQ_LOCATIONS = "https://api.openaq.org/v3/locations"


REQUIRED_POLLUTION_COLUMNS = {
    "timestamp",
    "station_id",
    "pm25",
    "pm10",
}


def discover_pollution_files(directory: Path | None = None) -> list[Path]:
    """List candidate pollution archives under data/raw/pollution/ (csv/parquet).

    Drop a longer genuine Delhi-NCR hourly archive into this directory and point
    ``paths.raw_pollution`` (or ``paths.raw_pollution_override``) at it — no code rewrite.
    """
    cfg = load_config()
    root = Path(directory) if directory else resolve_path(cfg["paths"].get("raw_pollution_dir", "data/raw/pollution"))
    if not root.exists():
        return []
    files = sorted(list(root.glob("*.csv")) + list(root.glob("*.parquet")), key=lambda p: p.stat().st_mtime, reverse=True)
    return files


def resolve_pollution_path(path: Path | None = None) -> Path:
    """Resolve which pollution file to load.

    Priority:
    1. Explicit ``path`` argument
    2. ``paths.raw_pollution_override`` if the file exists
    3. ``paths.raw_pollution`` (config default / INTERIM extract)
    """
    cfg = load_config()
    if path is not None:
        return Path(path)
    override = cfg["paths"].get("raw_pollution_override")
    if override:
        candidate = resolve_path(override)
        if candidate.exists():
            LOGGER.info("Using pollution override archive %s", candidate)
            return candidate
        LOGGER.warning("raw_pollution_override set but missing: %s", candidate)
    return resolve_path(cfg["paths"]["raw_pollution"])


def load_historical_pollution_meta(path: Path | None = None) -> dict[str, Any]:
    """Coverage metadata without loading the full frame when possible."""
    cfg = load_config()
    csv_path = resolve_pollution_path(path)
    role = (cfg.get("data") or {}).get("role", "DEVELOPMENT_INTERIM")
    meta: dict[str, Any] = {
        "path": str(csv_path),
        "exists": csv_path.exists(),
        "role": role,
        "role_note": (cfg.get("data") or {}).get(
            "role_note",
            "INTERIM extract — do not claim final operational 72h skill.",
        ),
    }
    if not csv_path.exists():
        return meta
    try:
        if csv_path.suffix.lower() == ".parquet":
            df = pd.read_parquet(csv_path, columns=["timestamp", "station_id"])
        else:
            df = pd.read_csv(csv_path, usecols=lambda c: c in {"timestamp", "station_id"})
        df["timestamp"] = ensure_ist(df["timestamp"])
        meta.update(
            {
                "start": str(df["timestamp"].min()),
                "end": str(df["timestamp"].max()),
                "n_rows": int(len(df)),
                "n_stations": int(df["station_id"].nunique()) if "station_id" in df.columns else None,
            }
        )
    except Exception as exc:  # noqa: BLE001
        meta["validation_status"] = f"meta_read_error: {exc}"
    return meta


def load_historical_pollution(path: Path | None = None) -> pd.DataFrame:
    cfg = load_config()
    csv_path = resolve_pollution_path(path)
    if not csv_path.exists():
        raise FileNotFoundError(
            f"Historical pollution file not found at {csv_path}. "
            "Place a Delhi NCR hourly CSV/Parquet under data/raw/pollution/ and set "
            "paths.raw_pollution or paths.raw_pollution_override in config/config.yaml."
        )
    role = (cfg.get("data") or {}).get("role", "DEVELOPMENT_INTERIM")
    LOGGER.info("Reading historical pollution file %s (data role=%s)", csv_path, role)
    if csv_path.suffix.lower() == ".parquet":
        df = pd.read_parquet(csv_path)
    else:
        df = pd.read_csv(csv_path)
    missing = REQUIRED_POLLUTION_COLUMNS - set(df.columns)
    if missing:
        raise ValueError(f"Pollution archive missing required columns: {sorted(missing)}")
    df["timestamp"] = ensure_ist(df["timestamp"])
    meta = station_index()
    df["location_id"] = df["station_id"].map(lambda s: meta.get(s, {}).get("location_id"))
    df["location_name"] = df["station_id"].map(lambda s: meta.get(s, {}).get("location_name"))
    LOGGER.info(
        "Loaded %s rows, %s stations, %s to %s [%s]",
        f"{len(df):,}",
        df["station_id"].nunique(),
        df["timestamp"].min(),
        df["timestamp"].max(),
        role,
    )
    return df


def _open_meteo_get(url: str, params: dict[str, Any], timeout: int = 120) -> dict[str, Any]:
    api_key = env("OPEN_METEO_API_KEY")
    if api_key:
        params = {**params, "apikey": api_key}
    response = requests.get(url, params=params, timeout=timeout)
    response.raise_for_status()
    payload = response.json()
    if "error" in payload and payload["error"]:
        raise RuntimeError(payload.get("reason", "Open-Meteo error"))
    return payload


def _hourly_frame(payload: dict[str, Any], location_id: str) -> pd.DataFrame:
    hourly = payload.get("hourly") or {}
    if "time" not in hourly:
        return pd.DataFrame()
    frame = pd.DataFrame(hourly)
    frame["timestamp"] = ensure_ist(frame["time"])
    frame["location_id"] = location_id
    frame["latitude"] = payload.get("latitude")
    frame["longitude"] = payload.get("longitude")
    rename = {
        "temperature_2m": "temperature",
        "relative_humidity_2m": "humidity",
        "dew_point_2m": "dew_point",
        "precipitation": "precipitation",
        "rain": "rain",
        "pressure_msl": "pressure",
        "surface_pressure": "surface_pressure",
        "cloud_cover": "cloud_cover",
        "visibility": "visibility",
        "wind_speed_10m": "wind_speed",
        "wind_direction_10m": "wind_direction",
        "wind_gusts_10m": "wind_gusts",
        "shortwave_radiation": "shortwave_radiation",
    }
    frame = frame.rename(columns=rename)
    keep = ["timestamp", "location_id", "latitude", "longitude", *rename.values()]
    return frame[[c for c in keep if c in frame.columns]]


def fetch_open_meteo_archive(
    start: str,
    end: str,
    location_ids: list[str] | None = None,
) -> pd.DataFrame:
    """Historical ERA5-based weather from Open-Meteo (no key for non-commercial)."""
    cfg = load_config()
    centroids = location_centroids()
    ids = location_ids or list(centroids.keys())
    frames: list[pd.DataFrame] = []
    for loc_id in ids:
        meta = centroids[loc_id]
        LOGGER.info("Fetching Open-Meteo archive weather for %s", loc_id)
        payload = _open_meteo_get(
            cfg["weather"]["open_meteo_archive"],
            {
                "latitude": meta["latitude"],
                "longitude": meta["longitude"],
                "start_date": start,
                "end_date": end,
                "hourly": OPEN_METEO_HOURLY,
                "timezone": cfg["project"]["timezone"],
                "wind_speed_unit": "ms",
            },
        )
        frames.append(_hourly_frame(payload, loc_id))
        time.sleep(0.3)
    if not frames:
        return pd.DataFrame()
    return pd.concat(frames, ignore_index=True)


def fetch_open_meteo_forecast(
    location_id: str,
    forecast_days: int = 4,
    *,
    return_meta: bool = False,
    use_cache: bool = True,
):
    """Fetch current Open-Meteo forecast; cache in SQLite with stale fallback."""
    from src.cache_store import CacheStore, make_cache_key, ttl_for
    from src.weather_modes import WEATHER_MODE_CURRENT_FORECAST

    cfg = load_config()
    centroids = location_centroids()
    if location_id not in centroids:
        raise KeyError(f"Unknown location '{location_id}'.")
    meta = centroids[location_id]
    params = {
        "latitude": meta["latitude"],
        "longitude": meta["longitude"],
        "hourly": OPEN_METEO_HOURLY,
        "forecast_days": forecast_days,
        "timezone": cfg["project"]["timezone"],
        "wind_speed_unit": "ms",
    }
    namespace = "open_meteo_forecast"
    cache_key = make_cache_key(namespace, location_id, forecast_days, params=params)
    store = CacheStore()
    ttl = ttl_for(namespace)

    def _frame_from_payload(payload: dict[str, Any]) -> pd.DataFrame:
        return _hourly_frame(payload, location_id)

    def _meta(status: str, retrieved_at: str | None, note: str | None = None) -> dict[str, Any]:
        return {
            "source": "Open-Meteo forecast API",
            "retrieved_at": retrieved_at,
            "observation_time": None,
            "ttl_seconds": ttl,
            "status": status,
            "validation_status": "ok" if status in {"fresh", "stale"} else status,
            "note": note,
            "weather_input_mode": WEATHER_MODE_CURRENT_FORECAST,
            "cache_key": cache_key,
            "namespace": namespace,
        }

    if use_cache:
        entry, status = store.get_with_status(namespace, cache_key, allow_stale=True)
        if entry is not None and status == "fresh" and entry.payload is not None:
            frame = _frame_from_payload(entry.payload)
            info = entry.freshness(note="Served from SQLite cache (fresh).")
            info["weather_input_mode"] = WEATHER_MODE_CURRENT_FORECAST
            return (frame, info) if return_meta else frame

    try:
        payload = _open_meteo_get(cfg["weather"]["open_meteo_forecast"], params)
        frame = _frame_from_payload(payload)
        if use_cache and not frame.empty:
            store.set(
                namespace,
                cache_key,
                source="Open-Meteo forecast API",
                payload=payload,
                request_params={"location_id": location_id, **params},
                ttl_seconds=ttl,
                validation_status="ok",
                coverage=f"hours={len(frame)}",
            )
        info = _meta("fresh", None, note="Fetched live from Open-Meteo.")
        from src.utils import now_ist

        info["retrieved_at"] = now_ist().isoformat()
        return (frame, info) if return_meta else frame
    except Exception as exc:  # noqa: BLE001
        LOGGER.error("Open-Meteo forecast failed for %s: %s", location_id, exc)
        if use_cache:
            entry, status = store.get_with_status(namespace, cache_key, allow_stale=True)
            if entry is not None and entry.payload is not None:
                frame = _frame_from_payload(entry.payload)
                info = entry.freshness(
                    note=f"API failed ({exc}); served stale cache. Not fabricated."
                )
                info["weather_input_mode"] = WEATHER_MODE_CURRENT_FORECAST
                LOGGER.warning("Using stale weather cache for %s (status=%s)", location_id, status)
                return (frame, info) if return_meta else frame
        if return_meta:
            return pd.DataFrame(), _meta("unavailable", None, note=str(exc))
        raise


def fetch_cpcb_realtime(
    cities: list[str] | None = None,
    *,
    return_meta: bool = False,
    use_cache: bool = True,
):
    """Current CPCB station pollutant averages via data.gov.in.

    This resource is a snapshot, not a historical archive. Missing key → empty frame.
    Uses SQLite cache with stale fallback; never fabricates concentrations.
    """
    from src.cache_store import CacheStore, make_cache_key, ttl_for
    from src.utils import now_ist

    api_key = env("DATA_GOV_API_KEY")
    loc_cfg = load_locations()
    filters = loc_cfg.get("live_city_filters", {})
    city_names = cities or list(filters.values())
    namespace = "cpcb_realtime"
    cache_key = make_cache_key(namespace, *sorted(str(c) for c in city_names))
    store = CacheStore()
    ttl = ttl_for(namespace)

    empty_meta = {
        "source": "data.gov.in CPCB realtime",
        "retrieved_at": None,
        "observation_time": None,
        "ttl_seconds": ttl,
        "status": "unavailable",
        "validation_status": "missing_key_or_empty",
        "note": "No live CPCB data; callers may fall back to historical file explicitly.",
        "cache_key": cache_key,
        "namespace": namespace,
    }

    if not api_key:
        LOGGER.warning("DATA_GOV_API_KEY is not set; skipping CPCB live fetch.")
        if use_cache:
            entry, status = store.get_with_status(namespace, cache_key, allow_stale=True)
            if entry is not None and entry.payload:
                frame = pd.DataFrame(entry.payload)
                info = entry.freshness(note="No API key; served stale CPCB cache if present.")
                return (frame, info) if return_meta else frame
        return (pd.DataFrame(), empty_meta) if return_meta else pd.DataFrame()

    if use_cache:
        entry, status = store.get_with_status(namespace, cache_key, allow_stale=False)
        if entry is not None and status == "fresh" and entry.payload:
            frame = pd.DataFrame(entry.payload)
            info = entry.freshness(note="Served from SQLite cache (fresh).")
            return (frame, info) if return_meta else frame

    records: list[dict[str, Any]] = []
    try:
        for city in city_names:
            LOGGER.info("Fetching CPCB live AQI for city=%s", city)
            try:
                response = requests.get(
                    CPCB_API,
                    params={
                        "api-key": api_key,
                        "format": "json",
                        "limit": 1000,
                        "filters[city]": city,
                    },
                    timeout=60,
                )
                response.raise_for_status()
                payload = response.json()
            except requests.RequestException as exc:
                LOGGER.error("CPCB request failed for %s: %s", city, exc)
                continue
            for row in payload.get("records", []):
                records.append(row)
            time.sleep(0.2)
    except Exception as exc:  # noqa: BLE001
        LOGGER.error("CPCB fetch aborted: %s", exc)
        records = []

    if not records:
        LOGGER.warning("CPCB live fetch returned no records.")
        if use_cache:
            entry, status = store.get_with_status(namespace, cache_key, allow_stale=True)
            if entry is not None and entry.payload:
                frame = pd.DataFrame(entry.payload)
                info = entry.freshness(note="Live CPCB empty/failed; served stale cache.")
                return (frame, info) if return_meta else frame
        return (pd.DataFrame(), empty_meta) if return_meta else pd.DataFrame()

    frame = pd.DataFrame(records)
    raw_path = project_path("data", "raw", "aqi_live", "cpcb_realtime.json")
    save_json(records, raw_path)
    retrieved = now_ist().isoformat()
    if use_cache:
        store.set(
            namespace,
            cache_key,
            source="data.gov.in CPCB realtime",
            payload=records,
            payload_path=str(raw_path),
            request_params={"cities": city_names},
            ttl_seconds=ttl,
            validation_status="ok",
            coverage=f"rows={len(records)}",
        )
    info = {
        "source": "data.gov.in CPCB realtime",
        "retrieved_at": retrieved,
        "observation_time": None,
        "ttl_seconds": ttl,
        "status": "fresh",
        "validation_status": "ok",
        "note": "Live CPCB snapshot.",
        "cache_key": cache_key,
        "namespace": namespace,
    }
    return (frame, info) if return_meta else frame


def fetch_openaq_ncr() -> pd.DataFrame:
    """OpenAQ v3 locations near Delhi NCR. Requires OPENAQ_API_KEY."""
    api_key = env("OPENAQ_API_KEY")
    if not api_key:
        LOGGER.warning("OPENAQ_API_KEY is not set; skipping OpenAQ fetch.")
        return pd.DataFrame()
    try:
        response = requests.get(
            OPENAQ_LOCATIONS,
            params={
                "coordinates": "28.6139,77.2090",
                "radius": 60000,
                "limit": 100,
                "monitor": "true",
            },
            headers={"X-API-Key": api_key},
            timeout=60,
        )
        response.raise_for_status()
        payload = response.json()
    except requests.RequestException as exc:
        LOGGER.error("OpenAQ request failed: %s", exc)
        return pd.DataFrame()
    results = payload.get("results", [])
    save_json(results, project_path("data", "raw", "aqi_live", "openaq_locations.json"))
    return pd.json_normalize(results)


def collect_weather_for_training(pollution: pd.DataFrame | None = None) -> pd.DataFrame:
    cfg = load_config()
    if pollution is None:
        pollution = load_historical_pollution()
    start = pollution["timestamp"].min().tz_convert("Asia/Kolkata").strftime("%Y-%m-%d")
    end = pollution["timestamp"].max().tz_convert("Asia/Kolkata").strftime("%Y-%m-%d")
    weather = fetch_open_meteo_archive(start, end)
    out = resolve_path(cfg["paths"]["raw_weather_dir"]) / "open_meteo_ncr.parquet"
    write_parquet(weather, out)
    LOGGER.info("Wrote Open-Meteo archive weather to %s (%s rows)", out, len(weather))
    return weather


def run_collection() -> None:
    pollution = load_historical_pollution()
    collect_weather_for_training(pollution)
    cpcb = fetch_cpcb_realtime()
    if not cpcb.empty:
        LOGGER.info("CPCB live rows: %s", len(cpcb))
    openaq = fetch_openaq_ncr()
    if not openaq.empty:
        LOGGER.info("OpenAQ locations: %s", len(openaq))


if __name__ == "__main__":
    run_collection()

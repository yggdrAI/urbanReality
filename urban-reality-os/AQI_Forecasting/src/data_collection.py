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


def _redact_secrets(text: str) -> str:
    import re

    out = re.sub(r"(api[_-]?key=)[^&\s]+", r"\1***", text, flags=re.I)
    out = re.sub(r"(appid=)[^&\s]+", r"\1***", out, flags=re.I)
    return out


def _open_meteo_get(url: str, params: dict[str, Any], timeout: int = 120) -> dict[str, Any]:
    api_key = env("OPEN_METEO_API_KEY")
    if api_key:
        params = {**params, "apikey": api_key}
    response = requests.get(url, params=params, timeout=timeout)
    try:
        response.raise_for_status()
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError(_redact_secrets(str(exc))) from None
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


def _to_ist_timestamp(value: Any, *, assume_utc: bool = False) -> pd.Timestamp:
    """Parse a scalar timestamp into Asia/Kolkata (``ensure_ist`` is Series-only)."""
    tz = load_config()["project"]["timezone"]
    if assume_utc:
        ts = pd.Timestamp(pd.to_datetime(value, utc=True, errors="coerce"))
        if pd.isna(ts):
            raise ValueError(f"Invalid timestamp: {value!r}")
        return ts.tz_convert(tz)
    ts = pd.Timestamp(pd.to_datetime(value, errors="coerce"))
    if pd.isna(ts):
        raise ValueError(f"Invalid timestamp: {value!r}")
    if ts.tzinfo is None:
        return ts.tz_localize(tz, ambiguous="NaT", nonexistent="NaT")
    return ts.tz_convert(tz)


def fetch_open_meteo_forecast(
    location_id: str | None = None,
    forecast_days: int = 4,
    *,
    latitude: float | None = None,
    longitude: float | None = None,
    station_id: str | None = None,
    return_meta: bool = False,
    use_cache: bool = True,
):
    """Fetch current Open-Meteo forecast; cache in SQLite with stale fallback.

    Prefer station coordinates when ``station_id`` is provided; otherwise use
    location centroid for ``location_id``.
    """
    from src.cache_store import CacheStore, make_cache_key, ttl_for
    from src.weather_modes import WEATHER_MODE_CURRENT_FORECAST

    cfg = load_config()
    centroids = location_centroids()
    cache_loc = location_id
    lat = latitude
    lon = longitude

    if station_id:
        meta = station_index().get(station_id)
        if meta is None:
            raise KeyError(f"Unknown station '{station_id}'.")
        lat = float(meta["latitude"])
        lon = float(meta["longitude"])
        cache_loc = str(meta.get("location_id") or location_id or station_id)
        location_id = cache_loc
    elif lat is None or lon is None:
        if not location_id or location_id not in centroids:
            raise KeyError(f"Unknown location '{location_id}'.")
        meta = centroids[location_id]
        lat = float(meta["latitude"])
        lon = float(meta["longitude"])
    elif not location_id:
        location_id = "custom"
        cache_loc = "custom"

    params = {
        "latitude": lat,
        "longitude": lon,
        "hourly": OPEN_METEO_HOURLY,
        "forecast_days": forecast_days,
        "timezone": cfg["project"]["timezone"],
        "wind_speed_unit": "ms",
    }
    namespace = "open_meteo_forecast"
    cache_key = make_cache_key(
        namespace,
        cache_loc or location_id,
        station_id or "",
        forecast_days,
        round(float(lat), 4),
        round(float(lon), 4),
        params=params,
    )
    store = CacheStore()
    ttl = ttl_for(namespace)

    def _frame_from_payload(payload: dict[str, Any]) -> pd.DataFrame:
        return _hourly_frame(payload, str(location_id or cache_loc or "unknown"))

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
            "latitude": lat,
            "longitude": lon,
            "station_id": station_id,
        }

    if use_cache:
        entry, status = store.get_with_status(namespace, cache_key, allow_stale=True)
        if entry is not None and status == "fresh" and entry.payload is not None:
            frame = _frame_from_payload(entry.payload)
            info = entry.freshness(note="Served from SQLite cache (fresh).")
            info["weather_input_mode"] = WEATHER_MODE_CURRENT_FORECAST
            info["latitude"] = lat
            info["longitude"] = lon
            info["station_id"] = station_id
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
                request_params={"location_id": location_id, "station_id": station_id, **params},
                ttl_seconds=ttl,
                validation_status="ok",
                coverage=f"hours={len(frame)}",
            )
        info = _meta("fresh", None, note="Fetched live from Open-Meteo.")
        from src.utils import now_ist

        info["retrieved_at"] = now_ist().isoformat()
        return (frame, info) if return_meta else frame
    except Exception as exc:  # noqa: BLE001
        LOGGER.error("Open-Meteo forecast failed for %s: %s", station_id or location_id, exc)
        if use_cache:
            entry, status = store.get_with_status(namespace, cache_key, allow_stale=True)
            if entry is not None and entry.payload is not None:
                frame = _frame_from_payload(entry.payload)
                info = entry.freshness(
                    note=f"API failed ({exc}); served stale cache. Not fabricated."
                )
                info["weather_input_mode"] = WEATHER_MODE_CURRENT_FORECAST
                info["latitude"] = lat
                info["longitude"] = lon
                info["station_id"] = station_id
                LOGGER.warning(
                    "Using stale weather cache for %s (status=%s)",
                    station_id or location_id,
                    status,
                )
                return (frame, info) if return_meta else frame
            # Fall back to city-centroid cache when station-specific cache is cold.
            if station_id and location_id and location_id in centroids:
                try:
                    return fetch_open_meteo_forecast(
                        location_id,
                        forecast_days=forecast_days,
                        return_meta=return_meta,
                        use_cache=True,
                    )
                except Exception:  # noqa: BLE001
                    pass
        if return_meta:
            return pd.DataFrame(), _meta("unavailable", None, note=str(exc))
        raise


def _openweather_api_key() -> str | None:
    return env("OPENWEATHER_API_KEY") or env("VITE_OPENWEATHER_API_KEY")


def _pollutants_to_india_aqi(concentrations: dict[str, float]) -> dict[str, Any]:
    """Map µg/m³ (and CO mg/m³) concentrations to India NAQI via project calculator."""
    from src.aqi_calculator import calculate_aqi

    conc = dict(concentrations)
    result = calculate_aqi(conc)
    return {
        "aqi": result.aqi,
        "aqi_category": result.category,
        "dominant_pollutant": result.dominant_pollutant,
        "pollutants": {k: conc.get(k) for k in ("pm25", "pm10", "no2", "so2", "co", "o3", "nh3") if k in conc},
        "notes": result.notes,
        "sufficient": result.sufficient,
    }


def fetch_open_meteo_air_quality_for_station(
    station_id: str,
    *,
    return_meta: bool = False,
    use_cache: bool = True,
):
    """Open-Meteo CAMS air-quality pollutants at station coords → India NAQI.

    Not CPCB. Uses configured ``weather.open_meteo_air_quality`` endpoint.
    Returns a single latest hourly tip dict (or empty).
    """
    from src.cache_store import CacheStore, make_cache_key, ttl_for
    from src.utils import now_ist

    cfg = load_config()
    meta = station_index().get(station_id)
    if meta is None:
        raise KeyError(f"Unknown station '{station_id}'.")
    lat = float(meta["latitude"])
    lon = float(meta["longitude"])
    params = {
        "latitude": lat,
        "longitude": lon,
        "hourly": "pm10,pm2_5,carbon_monoxide,nitrogen_dioxide,sulphur_dioxide,ozone",
        "forecast_days": 1,
        "timezone": cfg["project"]["timezone"],
    }
    namespace = "open_meteo_air_quality"
    cache_key = make_cache_key(namespace, station_id, round(lat, 4), round(lon, 4), params=params)
    store = CacheStore()
    ttl = ttl_for(namespace)

    def _tip_from_payload(payload: dict[str, Any]) -> dict[str, Any] | None:
        hourly = payload.get("hourly") or {}
        times = hourly.get("time") or []
        if not times:
            return None
        pm25 = hourly.get("pm2_5") or []
        pm10 = hourly.get("pm10") or []
        no2 = hourly.get("nitrogen_dioxide") or []
        so2 = hourly.get("sulphur_dioxide") or []
        o3 = hourly.get("ozone") or []
        co_ug = hourly.get("carbon_monoxide") or []
        # Prefer the newest hour at or before now with PM2.5 or PM10 present.
        now = pd.Timestamp(now_ist())
        pick = None
        for i in range(len(times) - 1, -1, -1):
            try:
                ts_i = _to_ist_timestamp(times[i])
            except Exception:  # noqa: BLE001
                continue
            if ts_i > now:
                continue
            if (i < len(pm25) and pm25[i] is not None) or (i < len(pm10) and pm10[i] is not None):
                pick = i
                break
        if pick is None:
            # If all hours are in the future (timezone edge), take earliest available.
            for i in range(len(times)):
                if (i < len(pm25) and pm25[i] is not None) or (i < len(pm10) and pm10[i] is not None):
                    pick = i
                    break
        if pick is None:
            return None
        conc: dict[str, float] = {}
        if pick < len(pm25) and pm25[pick] is not None:
            conc["pm25"] = float(pm25[pick])
        if pick < len(pm10) and pm10[pick] is not None:
            conc["pm10"] = float(pm10[pick])
        if pick < len(no2) and no2[pick] is not None:
            conc["no2"] = float(no2[pick])
        if pick < len(so2) and so2[pick] is not None:
            conc["so2"] = float(so2[pick])
        if pick < len(o3) and o3[pick] is not None:
            conc["o3"] = float(o3[pick])
        if pick < len(co_ug) and co_ug[pick] is not None:
            # Open-Meteo CO is µg/m³; India NAQI CO breakpoints are mg/m³.
            conc["co"] = float(co_ug[pick]) / 1000.0
        aqi_info = _pollutants_to_india_aqi(conc)
        if aqi_info.get("aqi") is None:
            return None
        ts = _to_ist_timestamp(times[pick])
        return {
            "station_id": station_id,
            "station_name": meta.get("station_name"),
            "location_id": meta.get("location_id"),
            "timestamp": ts.isoformat(),
            "latitude": lat,
            "longitude": lon,
            "source": "Open-Meteo air-quality (CAMS pollutants → India NAQI; not CPCB)",
            **aqi_info,
        }

    empty_meta = {
        "source": "Open-Meteo air-quality API",
        "retrieved_at": None,
        "observation_time": None,
        "ttl_seconds": ttl,
        "status": "unavailable",
        "validation_status": "unavailable",
        "note": None,
        "cache_key": cache_key,
        "namespace": namespace,
    }

    if use_cache:
        entry, status = store.get_with_status(namespace, cache_key, allow_stale=True)
        if entry is not None and status == "fresh" and entry.payload is not None:
            tip = _tip_from_payload(entry.payload)
            info = entry.freshness(note="Served from SQLite cache (fresh).")
            return (tip, info) if return_meta else tip

    try:
        payload = _open_meteo_get(cfg["weather"]["open_meteo_air_quality"], params)
        tip = _tip_from_payload(payload)
        if use_cache and tip is not None:
            store.set(
                namespace,
                cache_key,
                source="Open-Meteo air-quality API",
                payload=payload,
                request_params={"station_id": station_id, **params},
                ttl_seconds=ttl,
                validation_status="ok",
                coverage="hourly_tip",
            )
        info = {
            **empty_meta,
            "status": "fresh" if tip else "unavailable",
            "validation_status": "ok" if tip else "empty",
            "retrieved_at": now_ist().isoformat(),
            "observation_time": tip.get("timestamp") if tip else None,
            "note": "Live Open-Meteo air-quality tip (India NAQI from pollutants)." if tip else "Empty AQ payload.",
        }
        return (tip, info) if return_meta else tip
    except Exception as exc:  # noqa: BLE001
        LOGGER.error("Open-Meteo air-quality failed for %s: %s", station_id, exc)
        if use_cache:
            entry, status = store.get_with_status(namespace, cache_key, allow_stale=True)
            if entry is not None and entry.payload is not None:
                tip = _tip_from_payload(entry.payload)
                info = entry.freshness(note=f"API failed ({exc}); served stale cache. Not fabricated.")
                return (tip, info) if return_meta else tip
        if return_meta:
            return None, {**empty_meta, "note": str(exc)}
        return None


def fetch_openweather_air_pollution_for_station(
    station_id: str,
    *,
    return_meta: bool = False,
    use_cache: bool = True,
):
    """OpenWeather Air Pollution components at station coords → India NAQI.

    Does NOT use OpenWeather's 1–5 index or US EPA AQI. Components are converted
    with the project's CPCB NAQI calculator.
    """
    from src.cache_store import CacheStore, make_cache_key, ttl_for
    from src.utils import now_ist

    api_key = _openweather_api_key()
    meta = station_index().get(station_id)
    if meta is None:
        raise KeyError(f"Unknown station '{station_id}'.")
    lat = float(meta["latitude"])
    lon = float(meta["longitude"])
    namespace = "openweather_air_pollution"
    params = {"lat": lat, "lon": lon}
    cache_key = make_cache_key(namespace, station_id, round(lat, 4), round(lon, 4))
    store = CacheStore()
    ttl = ttl_for(namespace)

    empty_meta = {
        "source": "OpenWeather Air Pollution API",
        "retrieved_at": None,
        "observation_time": None,
        "ttl_seconds": ttl,
        "status": "unavailable",
        "validation_status": "unavailable",
        "note": None,
        "cache_key": cache_key,
        "namespace": namespace,
    }

    def _tip_from_payload(payload: dict[str, Any]) -> dict[str, Any] | None:
        rows = payload.get("list") or []
        if not rows:
            return None
        row = rows[0]
        comp = row.get("components") or {}
        conc: dict[str, float] = {}
        if comp.get("pm2_5") is not None:
            conc["pm25"] = float(comp["pm2_5"])
        if comp.get("pm10") is not None:
            conc["pm10"] = float(comp["pm10"])
        if comp.get("no2") is not None:
            conc["no2"] = float(comp["no2"])
        if comp.get("so2") is not None:
            conc["so2"] = float(comp["so2"])
        if comp.get("o3") is not None:
            conc["o3"] = float(comp["o3"])
        if comp.get("co") is not None:
            # OpenWeather CO is µg/m³; India NAQI uses mg/m³.
            conc["co"] = float(comp["co"]) / 1000.0
        aqi_info = _pollutants_to_india_aqi(conc)
        if aqi_info.get("aqi") is None:
            return None
        dt = row.get("dt")
        ts = (
            _to_ist_timestamp(pd.to_datetime(int(dt), unit="s", utc=True), assume_utc=True)
            if dt is not None
            else pd.Timestamp(now_ist())
        )
        return {
            "station_id": station_id,
            "station_name": meta.get("station_name"),
            "location_id": meta.get("location_id"),
            "timestamp": ts.isoformat(),
            "latitude": lat,
            "longitude": lon,
            "source": "OpenWeather Air Pollution (components → India NAQI; not CPCB)",
            **aqi_info,
        }

    if not api_key:
        info = {**empty_meta, "note": "OPENWEATHER_API_KEY not set."}
        return (None, info) if return_meta else None

    if use_cache:
        entry, status = store.get_with_status(namespace, cache_key, allow_stale=True)
        if entry is not None and status == "fresh" and entry.payload is not None:
            tip = _tip_from_payload(entry.payload)
            info = entry.freshness(note="Served from SQLite cache (fresh).")
            return (tip, info) if return_meta else tip

    try:
        response = requests.get(
            "https://api.openweathermap.org/data/2.5/air_pollution",
            params={**params, "appid": api_key},
            timeout=30,
        )
        response.raise_for_status()
        payload = response.json()
        tip = _tip_from_payload(payload)
        if use_cache and tip is not None:
            store.set(
                namespace,
                cache_key,
                source="OpenWeather Air Pollution API",
                payload=payload,
                request_params={"station_id": station_id, **params},
                ttl_seconds=ttl,
                validation_status="ok",
                coverage="current_tip",
            )
        info = {
            **empty_meta,
            "status": "fresh" if tip else "unavailable",
            "validation_status": "ok" if tip else "empty",
            "retrieved_at": now_ist().isoformat(),
            "observation_time": tip.get("timestamp") if tip else None,
            "note": "Live OpenWeather components converted to India NAQI." if tip else "Empty payload.",
        }
        return (tip, info) if return_meta else tip
    except Exception as exc:  # noqa: BLE001
        LOGGER.error("OpenWeather air pollution failed for %s: %s", station_id, _redact_secrets(str(exc)))
        if use_cache:
            entry, status = store.get_with_status(namespace, cache_key, allow_stale=True)
            if entry is not None and entry.payload is not None:
                tip = _tip_from_payload(entry.payload)
                info = entry.freshness(note=f"API failed ({_redact_secrets(str(exc))}); served stale cache. Not fabricated.")
                return (tip, info) if return_meta else tip
        if return_meta:
            return None, {**empty_meta, "note": _redact_secrets(str(exc))}
        return None


def fetch_live_weather_for_station(
    station_id: str,
    *,
    forecast_days: int = 4,
    return_meta: bool = False,
):
    """Prefer Open-Meteo hourly forecast at station coords; OpenWeather current as last resort."""
    from src.config import location_for_station
    from src.utils import now_ist

    loc = location_for_station(station_id)
    # 1) Station coordinates
    try:
        frame, meta = fetch_open_meteo_forecast(
            loc,
            forecast_days=forecast_days,
            station_id=station_id,
            return_meta=True,
        )
        if frame is not None and not frame.empty:
            return (frame, meta) if return_meta else frame
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("Station Open-Meteo weather failed for %s: %s", station_id, _redact_secrets(str(exc)))

    # 2) Location-centroid Open-Meteo (often has a warm SQLite cache)
    if loc:
        try:
            frame, meta = fetch_open_meteo_forecast(loc, forecast_days=forecast_days, return_meta=True)
            if frame is not None and not frame.empty:
                meta = dict(meta or {})
                meta["note"] = (
                    str(meta.get("note") or "")
                    + f" (location-centroid fallback for {station_id})"
                ).strip()
                return (frame, meta) if return_meta else frame
        except Exception as exc:  # noqa: BLE001
            LOGGER.warning("Location Open-Meteo weather failed for %s: %s", loc, _redact_secrets(str(exc)))

    # 3) OpenWeather current weather → single-hour frame (degraded; not a 72h matrix).
    api_key = _openweather_api_key()
    meta_st = station_index().get(station_id) or {}
    if not api_key or not meta_st:
        empty = {
            "source": "unavailable",
            "status": "unavailable",
            "note": "Open-Meteo failed and OpenWeather key/station missing.",
        }
        return (pd.DataFrame(), empty) if return_meta else pd.DataFrame()
    try:
        from src.cache_store import CacheStore, make_cache_key, ttl_for

        lat = float(meta_st["latitude"])
        lon = float(meta_st["longitude"])
        namespace = "openweather_current"
        cache_key = make_cache_key(namespace, station_id, round(lat, 4), round(lon, 4))
        store = CacheStore()
        ttl = ttl_for(namespace)
        entry, status = store.get_with_status(namespace, cache_key, allow_stale=True)
        payload = None
        if entry is not None and entry.payload is not None:
            payload = entry.payload
            served_status = status
        else:
            response = requests.get(
                "https://api.openweathermap.org/data/2.5/weather",
                params={"lat": lat, "lon": lon, "appid": api_key, "units": "metric"},
                timeout=30,
            )
            try:
                response.raise_for_status()
            except Exception as exc:  # noqa: BLE001
                raise RuntimeError(_redact_secrets(str(exc))) from None
            payload = response.json()
            store.set(
                namespace,
                cache_key,
                source="OpenWeather current weather",
                payload=payload,
                request_params={"station_id": station_id, "lat": lat, "lon": lon},
                ttl_seconds=ttl,
                validation_status="ok",
                coverage="current",
            )
            served_status = "fresh"
        main = payload.get("main") or {}
        wind = payload.get("wind") or {}
        rain = payload.get("rain") or {}
        clouds = payload.get("clouds") or {}
        ts = (
            _to_ist_timestamp(pd.to_datetime(int(payload["dt"]), unit="s", utc=True), assume_utc=True)
            if payload.get("dt")
            else pd.Timestamp(now_ist())
        )
        row = {
            "timestamp": ts,
            "location_id": meta_st.get("location_id"),
            "latitude": lat,
            "longitude": lon,
            "temperature": main.get("temp"),
            "humidity": main.get("humidity"),
            "pressure": main.get("pressure"),
            "surface_pressure": main.get("pressure"),
            "wind_speed": wind.get("speed"),
            "wind_direction": wind.get("deg"),
            "wind_gusts": wind.get("gust"),
            "precipitation": rain.get("1h") or rain.get("3h") or 0.0,
            "rain": rain.get("1h") or rain.get("3h") or 0.0,
            "cloud_cover": clouds.get("all"),
            "visibility": (payload.get("visibility") if payload.get("visibility") is not None else None),
        }
        frame = pd.DataFrame([row])
        info = {
            "source": "OpenWeather current weather (degraded single-hour fallback)",
            "retrieved_at": now_ist().isoformat(),
            "observation_time": ts.isoformat(),
            "status": served_status or "fresh",
            "note": "Open-Meteo unavailable; using OpenWeather current only (not a full 72h weather matrix).",
            "weather_input_mode": "current_forecast",
            "station_id": station_id,
        }
        return (frame, info) if return_meta else frame
    except Exception as exc:  # noqa: BLE001
        LOGGER.error("OpenWeather weather fallback failed for %s: %s", station_id, _redact_secrets(str(exc)))
        info = {"source": "unavailable", "status": "unavailable", "note": _redact_secrets(str(exc))}
        return (pd.DataFrame(), info) if return_meta else pd.DataFrame()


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
        "validation_status": "missing_key" if not api_key else "empty",
        "note": (
            "DATA_GOV_API_KEY is not set in AQI_Forecasting/.env."
            if not api_key
            else "No live CPCB data; callers may fall back to historical file explicitly."
        ),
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
        if entry is not None and status == "fresh":
            if entry.payload:
                frame = pd.DataFrame(entry.payload)
                info = entry.freshness(note="Served from SQLite cache (fresh).")
                return (frame, info) if return_meta else frame
            # Fresh negative cache: skip hammering data.gov.in after recent failure.
            if str(entry.validation_status or "").startswith("upstream"):
                info = entry.freshness(
                    note="Recent CPCB upstream failure cached briefly; using Open-Meteo/secondary fallback."
                )
                info["status"] = "unavailable"
                return (pd.DataFrame(), info) if return_meta else pd.DataFrame()

    records: list[dict[str, Any]] = []
    last_error: str | None = None
    try:
        for city in city_names:
            LOGGER.info("Fetching CPCB live AQI for city=%s", city)
            ok = False
            # Single attempt: data.gov.in is often slow/502; don't block Open-Meteo fallback.
            try:
                response = requests.get(
                    CPCB_API,
                    params={
                        "api-key": api_key,
                        "format": "json",
                        "limit": 1000,
                        "filters[city]": city,
                    },
                    timeout=(8, 25),
                )
                if response.status_code >= 400:
                    last_error = f"HTTP {response.status_code}"
                    LOGGER.error(
                        "CPCB HTTP %s for %s (body_len=%s)",
                        response.status_code,
                        city,
                        len(response.text or ""),
                    )
                    # Fail fast across remaining cities — upstream is unhealthy.
                    if response.status_code in (401, 403, 429, 500, 502, 503, 504):
                        break
                    continue
                try:
                    payload = response.json()
                except ValueError as exc:
                    last_error = f"non-JSON: {exc}"
                    LOGGER.error("CPCB non-JSON for %s: %s", city, exc)
                    break
                for row in payload.get("records", []):
                    records.append(row)
                ok = True
            except requests.Timeout:
                last_error = "timeout"
                LOGGER.error("CPCB timeout for %s — aborting remaining cities", city)
                break
            except requests.RequestException as exc:
                last_error = f"request: {_redact_secrets(str(exc))}"
                LOGGER.error(
                    "CPCB request failed for %s: %s",
                    city,
                    _redact_secrets(str(exc)),
                )
                break
            if ok:
                time.sleep(0.2)
    except Exception as exc:  # noqa: BLE001
        last_error = _redact_secrets(str(exc))
        LOGGER.error("CPCB fetch aborted: %s", last_error)
        records = []

    if not records:
        LOGGER.warning("CPCB live fetch returned no records.")
        empty_meta["validation_status"] = "upstream_unreachable_or_empty"
        empty_meta["note"] = (
            f"Live CPCB fetch failed or empty ({last_error or 'no records'}). "
            "Check DATA_GOV_API_KEY and api.data.gov.in reachability."
        )
        if use_cache:
            entry, status = store.get_with_status(namespace, cache_key, allow_stale=True)
            if entry is not None and entry.payload:
                frame = pd.DataFrame(entry.payload)
                info = entry.freshness(note="Live CPCB empty/failed; served stale cache.")
                return (frame, info) if return_meta else frame
            # Brief negative cache so station switching doesn't re-timeout on every click.
            store.set(
                namespace,
                cache_key,
                source="data.gov.in CPCB realtime",
                payload=[],
                request_params={"cities": city_names, "last_error": last_error},
                ttl_seconds=min(180, int(ttl or 900)),
                validation_status="upstream_unreachable_or_empty",
                coverage="rows=0",
            )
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

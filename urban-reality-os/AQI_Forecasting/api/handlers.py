"""Shared FastAPI handlers (used by /api/v1 and legacy aliases)."""

from __future__ import annotations

import threading
from time import monotonic
from concurrent.futures import ThreadPoolExecutor, as_completed
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

import pandas as pd
from fastapi import HTTPException, Query

from api.schemas import (
    CurrentAQI,
    DataFreshness,
    ForecastResponse,
    ForecastRow,
    HealthResponse,
    LocationOut,
    ModelInfo,
    PredictRequest,
    StationOut,
)
from src.aqi_calculator import calculate_aqi, category_from_aqi
from src.cache_store import default_store, ttl_for
from src.config import load_config, load_locations, resolve_path, station_index, timezone_name
from src.data_collection import (
    fetch_cpcb_realtime,
    fetch_live_weather_for_station,
    fetch_open_meteo_air_quality_for_station,
    fetch_open_meteo_forecast,
    fetch_openweather_air_pollution_for_station,
    load_historical_pollution_meta,
)
from src.utils import load_json, now_ist, setup_logging

cfg = load_config()
LOGGER = setup_logging("api.handlers")
DEPRECATION_NOTE = (
    "Legacy unversioned routes are deprecated. Prefer /api/v1/* "
    "(see docs/API.md). Aliases remain for dashboard compatibility."
)


def _registry() -> dict:
    path = resolve_path(cfg["paths"]["models_dir"]) / "registry" / "registry.json"
    if not path.exists():
        return {}
    return load_json(path)


def _forecast_frame() -> pd.DataFrame:
    path = resolve_path(cfg["paths"]["processed_dir"]) / "forecasts.csv"
    if not path.exists():
        return pd.DataFrame()
    return pd.read_csv(path)


def station_history(station: str) -> dict[str, Any]:
    """Last 24 hours of processed station AQI, with gaps left intact."""
    if station not in station_index():
        raise HTTPException(status_code=404, detail="Unknown station")
    path = resolve_path(cfg["paths"]["processed_dir"]) / "hourly_station.parquet"
    if not path.exists():
        raise HTTPException(status_code=503, detail="Station archive unavailable")
    frame = pd.read_parquet(path, columns=["timestamp", "aqi"], filters=[("station_id", "=", station)])
    frame["timestamp"] = pd.to_datetime(frame["timestamp"], errors="coerce")
    if frame["timestamp"].dt.tz is None:
        frame["timestamp"] = frame["timestamp"].dt.tz_localize(timezone_name())
    frame = frame.dropna().sort_values("timestamp").drop_duplicates("timestamp", keep="last")
    frame = frame[frame["aqi"].between(0, 500)]
    last = frame["timestamp"].max()
    samples = frame[frame["timestamp"] > last - pd.Timedelta(hours=24)].tail(24)
    return {"station": station, "status": "historical", "source": "hourly_station.parquet",
            "samples": [{"timestamp": r.timestamp.isoformat(), "aqi": float(r.aqi)}
                        for r in samples.itertuples()]}


def _hourly(station: str | None = None) -> pd.DataFrame:
    path = resolve_path(cfg["paths"]["processed_dir"]) / "hourly_station.parquet"
    if not path.exists():
        return pd.DataFrame()
    return pd.read_parquet(path, filters=[("station_id", "=", station)] if station else None)


def _parse_observation_time(ts: datetime | pd.Timestamp | str | None) -> datetime | None:
    """Parse API timestamps including data.gov.in CPCB ``DD-MM-YYYY HH:MM:SS``."""
    if ts is None:
        return None
    if isinstance(ts, pd.Timestamp):
        return ts.to_pydatetime()
    if isinstance(ts, datetime):
        return ts
    raw = str(ts).strip()
    if not raw:
        return None
    # ISO-8601 first (Open-Meteo / injected tips).
    try:
        return datetime.fromisoformat(raw.replace("Z", "+00:00"))
    except ValueError:
        pass
    for fmt in ("%d-%m-%Y %H:%M:%S", "%d/%m/%Y %H:%M:%S", "%Y-%m-%d %H:%M:%S"):
        try:
            return datetime.strptime(raw, fmt)
        except ValueError:
            continue
    try:
        parsed = pd.to_datetime(raw, dayfirst=True, utc=False)
        if isinstance(parsed, pd.Timestamp):
            return parsed.to_pydatetime()
    except Exception:  # noqa: BLE001
        return None
    return None


def _age_seconds(ts: datetime | pd.Timestamp | str | None) -> float | None:
    parsed = _parse_observation_time(ts)
    if parsed is None:
        return None
    if parsed.tzinfo is None:
        parsed = parsed.replace(tzinfo=ZoneInfo(timezone_name()))
    return max(0.0, (now_ist() - parsed).total_seconds())


def _freshness(
    *,
    source: str,
    retrieved_at: str | None = None,
    observation_time: str | None = None,
    ttl_seconds: int | None = None,
    status: str,
    coverage: str | None = None,
    validation_status: str | None = None,
    note: str | None = None,
) -> DataFreshness:
    age = _age_seconds(retrieved_at or observation_time)
    return DataFreshness(
        source=source,
        retrieved_at=retrieved_at,
        observation_time=observation_time,
        data_age_seconds=round(age, 1) if age is not None else None,
        ttl_seconds=ttl_seconds,
        status=status,
        coverage=coverage,
        validation_status=validation_status,
        note=note,
    )


def health() -> HealthResponse:
    reg = _registry()
    store = default_store()
    return HealthResponse(
        status="ok",
        timezone=timezone_name(),
        production_model=reg.get("production_model"),
        api_namespace="/api/v1",
        cache_backend="sqlite",
        cache_path=str(store.db_path),
        data_role=(load_config().get("data") or {}).get("role", "DEVELOPMENT_INTERIM"),
    )


def locations() -> list[LocationOut]:
    payload = load_locations()["locations"]
    out = []
    for loc_id, loc in payload.items():
        out.append(
            LocationOut(
                id=loc_id,
                name=loc["name"],
                state=loc.get("state"),
                latitude=loc["latitude"],
                longitude=loc["longitude"],
                stations=[StationOut(**s) for s in loc.get("stations", [])],
            )
        )
    return out


def stations(location: str | None = None) -> list[StationOut]:
    locs = locations()
    if location:
        locs = [x for x in locs if x.id == location]
        if not locs:
            raise HTTPException(status_code=404, detail=f"Unknown location '{location}'.")
    rows: list[StationOut] = []
    for loc in locs:
        rows.extend(loc.stations)
    return rows


def _current_max_age_seconds() -> float:
    minutes = float((load_config().get("api") or {}).get("current_aqi_max_age_minutes", 180))
    return max(60.0, minutes * 60.0)


def _status_from_age(age_seconds: float | None, *, historical: bool = False) -> str:
    if age_seconds is None:
        return "unavailable"
    if historical or age_seconds > _current_max_age_seconds():
        return "stale"
    return "fresh"


def _cpcb_to_current(
    records: pd.DataFrame,
    city: str | None,
    freshness: DataFreshness,
) -> list[CurrentAQI]:
    if records.empty:
        return []
    from src.ingest.cpcb_aqi_wide import build_station_name_crosswalk, match_station_name

    crosswalk = build_station_name_crosswalk()
    work = records.copy()
    if city:
        work = work[work["city"].str.lower() == city.lower()]
    grouped = []
    for station_name, grp in work.groupby("station"):
        conc = {}
        for _, row in grp.iterrows():
            pid = str(row.get("pollutant_id", "")).lower().replace(".", "").replace("ozone", "o3")
            pid = {"pm2.5": "pm25", "pm25": "pm25", "pm10": "pm10"}.get(pid, pid)
            try:
                conc[pid] = float(row.get("pollutant_avg"))
            except (TypeError, ValueError):
                continue
        # Prefer CPCB-published AQI when present; else India NAQI from CPCB pollutant avgs.
        published_aqi = None
        for aqi_col in ("aqi", "AQI", "indian_aqi", "india_aqi"):
            if aqi_col in grp.columns:
                raw_aqi = grp[aqi_col].iloc[0]
                try:
                    published_aqi = float(raw_aqi)
                    if published_aqi != published_aqi:  # NaN
                        published_aqi = None
                except (TypeError, ValueError):
                    published_aqi = None
                if published_aqi is not None:
                    break
        result = calculate_aqi(conc)
        if published_aqi is not None:
            aqi_val = published_aqi
            aqi_cat, _ = category_from_aqi(published_aqi)
            dominant = result.dominant_pollutant
            note = "CPCB published AQI field used."
            if result.notes:
                note = f"{note} {result.notes}"
        else:
            aqi_val = result.aqi
            aqi_cat = result.category
            dominant = result.dominant_pollutant
            note = "India NAQI from CPCB pollutant averages (authoritative station obs)."
            if result.notes:
                note = f"{note} {result.notes}"
        if aqi_val is None:
            continue
        obs = str(grp["last_update"].iloc[0]) if "last_update" in grp.columns else None
        age = _age_seconds(obs) if obs else freshness.data_age_seconds
        status = _status_from_age(age, historical=False)
        matched = match_station_name(str(station_name), crosswalk)
        # Refuse unmatched names so a wrong station cannot satisfy DEL_* queries.
        station_id = matched.get("station_id")
        if not station_id:
            continue
        item_fresh = freshness.model_copy(
            update={
                "source": "CPCB",
                "observation_time": obs or freshness.observation_time,
                "data_age_seconds": round(age, 1) if age is not None else freshness.data_age_seconds,
                "status": status,
                "note": (
                    f"{freshness.note or ''} Matched {station_name} → {station_id} "
                    f"({matched.get('match_status')})."
                ).strip(),
            }
        )
        grouped.append(
            CurrentAQI(
                location=str(grp["city"].iloc[0]) if "city" in grp.columns else city,
                station=str(station_id),
                station_name=str(station_name),
                timestamp=obs,
                aqi=aqi_val,
                aqi_category=aqi_cat,
                dominant_pollutant=dominant,
                pollutants=conc,
                weather={},
                source="CPCB",
                note=note,
                freshness=item_fresh,
                current_status=status,  # type: ignore[arg-type]
                current_age_minutes=round(age / 60.0, 1) if age is not None else None,
            )
        )
    return grouped


def _secondary_live_aqi(station: str) -> CurrentAQI | None:
    """Non-CPCB live tip: Open-Meteo AQ first, then OpenWeather components → India NAQI."""
    tip = None
    tip_meta: dict[str, Any] = {}
    try:
        tip, tip_meta = fetch_open_meteo_air_quality_for_station(station, return_meta=True)
    except Exception as exc:  # noqa: BLE001
        tip_meta = {"note": str(exc), "status": "unavailable"}
    if tip is None:
        try:
            tip, tip_meta = fetch_openweather_air_pollution_for_station(station, return_meta=True)
        except Exception as exc:  # noqa: BLE001
            tip_meta = {"note": str(exc), "status": "unavailable"}
    if tip is None or tip.get("aqi") is None:
        return None
    obs = tip.get("timestamp")
    age = _age_seconds(obs)
    status = _status_from_age(age, historical=False)
    # Secondary sources are never labeled as CPCB.
    raw_source = str(tip.get("source") or "")
    if "open-meteo" in raw_source.lower() or "cams" in raw_source.lower():
        source = "Open-Meteo CAMS → India NAQI"
    elif "openweather" in raw_source.lower():
        source = "OpenWeather → India NAQI"
    else:
        source = raw_source or "secondary live pollutants → India NAQI"
    freshness = _freshness(
        source=source,
        retrieved_at=tip_meta.get("retrieved_at"),
        observation_time=obs,
        ttl_seconds=tip_meta.get("ttl_seconds"),
        status=status if status != "unavailable" else "stale",
        validation_status=tip_meta.get("validation_status"),
        note=tip_meta.get("note")
        or "Secondary live pollutants converted to India NAQI. Not CPCB station AQI.",
    )
    return CurrentAQI(
        location=tip.get("location_id"),
        station=str(tip.get("station_id") or station),
        station_name=tip.get("station_name"),
        timestamp=obs,
        aqi=tip.get("aqi"),
        aqi_category=tip.get("aqi_category"),
        dominant_pollutant=tip.get("dominant_pollutant"),
        pollutants=tip.get("pollutants") or {},
        weather={},
        source=source,
        note=tip.get("notes")
        or "Not CPCB. Pollutant components mapped to India NAQI via project calculator.",
        freshness=freshness,
        current_status=status,  # type: ignore[arg-type]
        current_age_minutes=round(age / 60.0, 1) if age is not None else None,
    )


_city_lock = threading.Lock()
_city_locks = {}
_city_cache = {}


def _city_snapshot(city_names):
    """Share one provider response across workers for a configured city."""
    key = tuple(city_names or [])
    if key and not set(key).issubset(set(load_locations().get("live_city_filters", {}).values())):
        return fetch_cpcb_realtime(city_names, return_meta=True)
    with _city_lock:
        lock = _city_locks.setdefault(key, threading.Lock())
    with lock:
        cached = _city_cache.get(key)
        if not cached or cached[0] <= monotonic():
            frame, metadata = fetch_cpcb_realtime(city_names, return_meta=True)
            ttl = 60 if frame is None or frame.empty else 180
            cached = (monotonic() + ttl, frame, metadata)
            _city_cache[key] = cached
        return cached[1].copy() if cached[1] is not None else None, dict(cached[2] or {})


def current(
    location: str | None = None,
    station: str | None = None,
) -> list[CurrentAQI]:
    """Current AQI priority: CPCB fresh → Open-Meteo/OpenWeather → CPCB stale → archive.

    Never fabricates values. Stale CPCB never blocks a fresh Open-Meteo tip.
    """
    filters = load_locations().get("live_city_filters", {})
    # Scope CPCB city filter tightly — never fan out to all NCR cities per station card.
    city_names: list[str] | None
    if station:
        meta = station_index().get(str(station)) or {}
        loc_id = meta.get("location_id")
        city = filters.get(loc_id) if loc_id else None
        city_names = [str(city)] if city else (list(filters.values())[:1] or None)
    elif location:
        city_names = [filters.get(location, location)]
    else:
        city_names = None
    cpcb_items: list[CurrentAQI] = []
    try:
        live, live_meta = _city_snapshot(city_names)
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("CPCB realtime fetch raised; falling back. %s", exc)
        live, live_meta = pd.DataFrame(), {"status": "unavailable", "note": str(exc)}
    if live is not None and not getattr(live, "empty", True):
        city = None
        if station:
            meta = station_index().get(str(station)) or {}
            city = filters.get(meta.get("location_id"))
        elif location:
            city = filters.get(location, location)
        freshness = _freshness(
            source="CPCB",
            retrieved_at=live_meta.get("retrieved_at"),
            observation_time=live_meta.get("observation_time"),
            ttl_seconds=live_meta.get("ttl_seconds"),
            status=live_meta.get("status", "fresh"),
            validation_status=live_meta.get("validation_status"),
            note=live_meta.get("note"),
        )
        cpcb_items = _cpcb_to_current(live, city, freshness)
        if station:
            sid = str(station)
            cpcb_items = [i for i in cpcb_items if i.station == sid]
        fresh_cpcb = [i for i in cpcb_items if i.current_status == "fresh" and i.aqi is not None]
        if fresh_cpcb:
            return fresh_cpcb

    # Secondary live pollutants (Open-Meteo AQ / OpenWeather) when CPCB missing/stale/invalid.
    if station:
        secondary = _secondary_live_aqi(str(station))
        if secondary is not None and secondary.aqi is not None:
            return [secondary]

    # Stale CPCB still beats January archive when secondary is unavailable.
    if cpcb_items:
        return cpcb_items

    # Historical fallback — NEVER presented as live/fresh wall-clock current.
    hourly = _hourly(station)
    if hourly.empty:
        raise HTTPException(
            status_code=503,
            detail=(
                "No live CPCB/secondary AQI data and no processed historical file. "
                "Set DATA_GOV_API_KEY or ensure Open-Meteo air-quality is reachable; run the pipeline first."
            ),
        )
    if location:
        hourly = hourly[hourly["location_id"] == location]
    if station:
        hourly = hourly[hourly["station_id"] == station]
    if hourly.empty:
        raise HTTPException(status_code=404, detail="No matching station/location.")
    latest_ts = hourly["timestamp"].max()
    latest = hourly[hourly["timestamp"] == latest_ts]
    age = _age_seconds(latest_ts)
    status = _status_from_age(age, historical=True)
    items = []
    for rec in latest.to_dict(orient="records"):
        items.append(
            CurrentAQI(
                location=rec.get("location_id"),
                station=rec.get("station_id"),
                station_name=rec.get("station_name"),
                timestamp=str(rec.get("timestamp")),
                aqi=rec.get("aqi"),
                aqi_category=rec.get("aqi_category"),
                dominant_pollutant=rec.get("dominant_pollutant"),
                pollutants={k: rec.get(k) for k in ["pm25", "pm10", "no2", "so2", "co", "o3", "nh3"] if k in rec},
                weather={
                    k: rec.get(k)
                    for k in ["temperature", "humidity", "wind_speed", "pressure", "precipitation"]
                    if k in rec
                },
                source="processed historical file (not live)",
                note=(
                    "Live CPCB unavailable and secondary Open-Meteo/OpenWeather tip unavailable. "
                    "Returned the newest timestamp in hourly_station.parquet. "
                    "This is NOT a real-time observation."
                ),
                freshness=_freshness(
                    source="processed historical file (not live)",
                    observation_time=str(rec.get("timestamp")),
                    status="historical",
                    coverage=(load_config().get("data") or {}).get("role", "DEVELOPMENT_INTERIM"),
                    note="Archive last row — not real-time.",
                ),
                current_status=status,  # type: ignore[arg-type]
                current_age_minutes=round(age / 60.0, 1) if age is not None else None,
            )
        )
    return items


def _is_live_tip_source(source: str | None) -> bool:
    s = str(source or "").lower()
    if not s or "not live" in s or "historical" in s or "processed historical" in s:
        return False
    return (
        s == "cpcb"
        or "cpcb" in s
        or "data.gov" in s
        or "open-meteo" in s
        or "cams" in s
        or "openweather" in s
    )


def _frame_to_forecast_response(
    frame: pd.DataFrame,
    *,
    freshness: DataFreshness,
    forecast_status: str | None = None,
    diagnostics: dict[str, Any] | None = None,
) -> ForecastResponse:
    grp = frame.sort_values("forecast_hour")
    records = grp.where(pd.notnull(grp), None).to_dict(orient="records")
    for rec in records:
        for k, v in list(rec.items()):
            if isinstance(v, float) and pd.isna(v):
                rec[k] = None
    resp = ForecastResponse(
        location=str(grp["location"].iloc[0]) if "location" in grp.columns else None,
        station=str(grp["station"].iloc[0]) if "station" in grp.columns else None,
        forecast_generated_at=str(grp["forecast_generated_at"].iloc[0])
        if "forecast_generated_at" in grp.columns
        else None,
        horizon_hours=int(grp["forecast_hour"].max()),
        forecasts=[ForecastRow(**row) for row in records],
        freshness=freshness,
    )
    # Attach non-schema diagnostics for station_card consumers via attribute.
    resp._forecast_status = forecast_status  # type: ignore[attr-defined]
    resp._diagnostics = diagnostics or {}  # type: ignore[attr-defined]
    return resp


def _live_forecast_for_station(station: str) -> ForecastResponse | None:
    """Run LightGBM from a live tip (CPCB or secondary) + live Open-Meteo/OpenWeather meteorology."""
    try:
        cur_list = current(station=station)
    except HTTPException:
        return None
    if not cur_list:
        return None
    cur = next((i for i in cur_list if str(i.station) == str(station)), None)
    if cur is None:
        return None
    if str(cur.current_status or "").lower() != "fresh":
        return None
    if cur.aqi is None or not cur.timestamp:
        return None
    if not _is_live_tip_source(cur.source):
        return None

    try:
        from src.live_forecast import generate_live_forecast_for_station, ingest_fresh_current_items

        ingest_fresh_current_items([cur])
        frame, diagnostics = generate_live_forecast_for_station(
            station,
            live_aqi=float(cur.aqi),
            live_timestamp=str(cur.timestamp),
            pollutants=dict(cur.pollutants or {}),
            dominant_pollutant=cur.dominant_pollutant,
            persist_live=True,
            tip_source=str(cur.source),
        )
    except Exception as exc:  # noqa: BLE001
        # Do not invent a forecast; caller may fall back to precomputed CSV.
        import logging

        logging.getLogger("handlers").warning("Live LightGBM forecast failed for %s: %s", station, exc)
        return None

    if frame is None or frame.empty:
        return None

    # Guarantee identity: live frames must be labeled with the requested station.
    work = frame.copy()
    work["station"] = str(station)

    freshness = _freshness(
        source="lightgbm_live_inference",
        retrieved_at=now_ist().isoformat(),
        observation_time=str(cur.timestamp),
        status="fresh",
        note=(
            "72h LightGBM forecast from live tip + Open-Meteo/OpenWeather meteorology. "
            f"Tip source: {cur.source}."
        ),
    )
    return _frame_to_forecast_response(
        work,
        freshness=freshness,
        forecast_status="lightgbm",
        diagnostics=diagnostics,
    )


def forecast_all(location: str | None = None, station: str | None = None) -> list[ForecastResponse]:
    # Prefer live LightGBM inference when a single station is requested and a live tip is fresh.
    if station and not location:
        live = _live_forecast_for_station(str(station))
        if live is not None:
            return [live]

    fc = _forecast_frame()
    if fc.empty:
        raise HTTPException(status_code=503, detail="No forecast file. Train and run src/forecast.py.")
    if location:
        fc = fc[fc["location"] == location]
    if station:
        fc = fc[fc["station"] == station]
    if fc.empty:
        raise HTTPException(status_code=404, detail="No forecast for that filter.")
    path = resolve_path(cfg["paths"]["processed_dir"]) / "forecasts.csv"
    file_mtime = datetime.fromtimestamp(path.stat().st_mtime, tz=ZoneInfo(timezone_name()))
    freshness = _freshness(
        source="local forecasts.csv artifact",
        retrieved_at=file_mtime.isoformat(),
        observation_time=str(fc["forecast_generated_at"].iloc[0])
        if "forecast_generated_at" in fc.columns
        else None,
        status="fresh" if _age_seconds(file_mtime) is not None and _age_seconds(file_mtime) < 86400 else "stale",
        note=(
            "Pre-computed LightGBM forecast artifact from last model-ready archive origin. "
            "Not wall-clock current unless live CPCB inference succeeded."
        ),
    )
    responses = []
    for sid, grp in fc.groupby("station"):
        resp = _frame_to_forecast_response(
            grp,
            freshness=freshness,
            forecast_status="lightgbm_precomputed",
        )
        responses.append(resp)
    return responses


def forecast_location(location: str) -> list[ForecastResponse]:
    return forecast_all(location=location)


def predict(req: PredictRequest) -> ForecastResponse:
    items = forecast_all(location=req.location, station=req.station_id)
    if not items:
        raise HTTPException(status_code=404, detail="No forecast for that station.")
    return items[0]



# ---------------------------------------------------------------------------
# NCR map surface (bulk current + progressive LightGBM horizons)
# ---------------------------------------------------------------------------

_MAP_SURFACE_LOCK = threading.Lock()
_MAP_SURFACE_STATE: dict[str, dict[str, Any]] = {}
_MAP_HORIZONS = (1, 3, 6, 12, 24, 48, 72)


def _aqi_cat(aqi: float | None) -> str | None:
    cat, _ = category_from_aqi(aqi)
    return cat


def _forecast_key_hours(frame: pd.DataFrame | None) -> dict[str, Any]:
    out: dict[str, Any] = {f"h{h}": None for h in _MAP_HORIZONS}
    if frame is None or getattr(frame, "empty", True):
        return out
    work = frame.copy()
    if "forecast_hour" not in work.columns:
        return out
    by_h = {int(r.forecast_hour): r for r in work.itertuples() if pd.notna(r.forecast_hour)}
    for h in _MAP_HORIZONS:
        row = by_h.get(h)
        if row is None:
            continue
        aqi = getattr(row, "predicted_aqi", None)
        try:
            aqi_f = float(aqi) if aqi is not None and pd.notna(aqi) else None
        except (TypeError, ValueError):
            aqi_f = None
        out[f"h{h}"] = {
            "predicted_aqi": aqi_f,
            "aqi_category": _aqi_cat(aqi_f),
            "timestamp": str(getattr(row, "timestamp", None) or "") or None,
            "lower_bound": (
                float(getattr(row, "lower_bound"))
                if getattr(row, "lower_bound", None) is not None and pd.notna(getattr(row, "lower_bound"))
                else None
            ),
            "upper_bound": (
                float(getattr(row, "upper_bound"))
                if getattr(row, "upper_bound", None) is not None and pd.notna(getattr(row, "upper_bound"))
                else None
            ),
        }
    return out


def _station_current_row(sid: str, meta: dict[str, Any]) -> dict[str, Any]:
    base = {
        "station_id": sid,
        "name": meta.get("station_name") or sid,
        "latitude": meta.get("latitude"),
        "longitude": meta.get("longitude"),
        "location_id": meta.get("location_id"),
        "current_aqi": None,
        "aqi_category": None,
        "current_source": None,
        "current_status": "unavailable",
        "timestamp": None,
        "forecasts": {f"h{h}": None for h in _MAP_HORIZONS},
        "forecast_status": None,
        "forecast_origin": None,
    }
    try:
        items = current(station=sid)
        cur = items[0] if items else None
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("map-surface current failed for %s: %s", sid, exc)
        cur = None
    if cur is None or cur.aqi is None:
        return base
    base.update(
        {
            "current_aqi": float(cur.aqi) if cur.aqi is not None else None,
            "aqi_category": cur.aqi_category or _aqi_cat(float(cur.aqi) if cur.aqi is not None else None),
            "current_source": cur.source,
            "current_status": cur.current_status or "fresh",
            "timestamp": cur.timestamp,
            "_tip_pollutants": dict(cur.pollutants or {}),
            "_tip_dominant": cur.dominant_pollutant,
            "_tip_source": cur.source,
        }
    )
    return base


def _station_forecast_patch(row: dict[str, Any]) -> dict[str, Any]:
    sid = row["station_id"]
    patch = {
        "forecasts": row.get("forecasts") or {f"h{h}": None for h in _MAP_HORIZONS},
        "forecast_status": row.get("forecast_status"),
        "forecast_origin": row.get("forecast_origin"),
    }
    if row.get("current_aqi") is None or not row.get("timestamp"):
        return patch
    if not _is_live_tip_source(row.get("current_source") or row.get("_tip_source")):
        return patch
    if str(row.get("current_status") or "").lower() != "fresh":
        return patch
    try:
        from src.live_forecast import generate_live_forecast_for_station, ingest_fresh_current_items

        tip_items = current(station=sid)
        if tip_items:
            ingest_fresh_current_items(tip_items)
        frame, diagnostics = generate_live_forecast_for_station(
            sid,
            live_aqi=float(row["current_aqi"]),
            live_timestamp=str(row["timestamp"]),
            pollutants=dict(row.get("_tip_pollutants") or {}),
            dominant_pollutant=row.get("_tip_dominant"),
            persist_live=True,
            tip_source=str(row.get("current_source") or ""),
        )
        if frame is not None and not frame.empty:
            patch["forecasts"] = _forecast_key_hours(frame)
            patch["forecast_status"] = "lightgbm"
            patch["forecast_origin"] = (diagnostics or {}).get("model_origin_timestamp")
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("map-surface forecast failed for %s: %s", sid, exc)
    return patch


def _strip_internal(row: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in row.items() if not str(k).startswith("_")}


def ncr_map_surface(
    location: str | None = "delhi",
    include_forecasts: bool = True,
    warm_batch: int = 4,
) -> dict[str, Any]:
    """Bulk NCR AQI for map heatmap / forecast slider."""
    warm_batch = max(0, min(int(warm_batch), 20))
    loc_id = location or "delhi"
    idx = station_index()
    station_ids = [
        sid for sid, meta in idx.items() if not loc_id or meta.get("location_id") == loc_id
    ]
    if not station_ids:
        station_ids = list(idx.keys())
    cache_key = f"{loc_id}|surface"
    with _MAP_SURFACE_LOCK:
        state = _MAP_SURFACE_STATE.setdefault(cache_key, {"stations": {}, "updated_at": None})
        if monotonic() - state.get("refreshed", -float("inf")) >= 300:
            state["stations"] = {}
            state["refreshed"] = monotonic()
        cached_stations: dict[str, dict[str, Any]] = state["stations"]

    need_current = [
        sid for sid in station_ids
        if sid not in cached_stations or cached_stations[sid].get("current_aqi") is None
    ]
    if not cached_stations:
        need_current = list(station_ids)

    if need_current:
        with ThreadPoolExecutor(max_workers=min(3, max(1, len(need_current)))) as pool:
            futs = {pool.submit(_station_current_row, sid, idx.get(sid) or {}): sid for sid in need_current}
            for fut in as_completed(futs):
                sid = futs[fut]
                try:
                    row = fut.result()
                except Exception as exc:  # noqa: BLE001
                    LOGGER.warning("map-surface worker error %s: %s", sid, exc)
                    row = _station_current_row(sid, idx.get(sid) or {})
                with _MAP_SURFACE_LOCK:
                    prev = cached_stations.get(sid) or {}
                    if prev.get("forecasts") and any(prev["forecasts"].values()):
                        row["forecasts"] = prev["forecasts"]
                        row["forecast_status"] = prev.get("forecast_status")
                        row["forecast_origin"] = prev.get("forecast_origin")
                    cached_stations[sid] = row

    warmed_this_call = 0
    if include_forecasts and warm_batch > 0:
        pending = [
            sid for sid in station_ids
            if not any((cached_stations.get(sid) or {}).get("forecasts", {}).values())
            and (cached_stations.get(sid) or {}).get("current_aqi") is not None
        ]
        # Failed or ineligible stations must not starve later stations.
        pending = [sid for sid in pending if
                   cached_stations[sid].get("current_status") == "fresh"
                   and _is_live_tip_source(cached_stations[sid].get("current_source") or "")]
        with _MAP_SURFACE_LOCK:
            attempts = state.setdefault("attempts", {})
            batch = sorted(pending, key=lambda sid: attempts.get(sid, 0))[:warm_batch]
            for sid in batch:
                attempts[sid] = monotonic()
        if batch:
            with ThreadPoolExecutor(max_workers=2) as pool:
                futs = {pool.submit(_station_forecast_patch, dict(cached_stations[sid])): sid for sid in batch}
                for fut in as_completed(futs):
                    sid = futs[fut]
                    try:
                        patch = fut.result()
                    except Exception as exc:  # noqa: BLE001
                        LOGGER.warning("map-surface forecast worker %s: %s", sid, exc)
                        continue
                    with _MAP_SURFACE_LOCK:
                        row = cached_stations.get(sid) or {}
                        row.update(patch)
                        cached_stations[sid] = row
                    if any((patch.get("forecasts") or {}).values()):
                        warmed_this_call += 1

    with _MAP_SURFACE_LOCK:
        state["updated_at"] = now_ist().isoformat()
        stations_out = [_strip_internal(cached_stations[sid]) for sid in station_ids if sid in cached_stations]

    with_current = sum(1 for s in stations_out if s.get("current_aqi") is not None)
    with_forecast = sum(1 for s in stations_out if any((s.get("forecasts") or {}).values()))
    sources = {str(s.get("current_source") or "") for s in stations_out if s.get("current_aqi") is not None}
    cams = any("open-meteo" in x.lower() or "cams" in x.lower() for x in sources)
    cpcb = any(x.lower() == "cpcb" or ("cpcb" in x.lower() and "not live" not in x.lower()) for x in sources)

    return {
        "location": loc_id,
        "generated_at": now_ist().isoformat(),
        "stations_total": len(station_ids),
        "stations_with_current": with_current,
        "stations_with_forecast": with_forecast,
        "warmed_this_call": warmed_this_call,
        "forecast_complete": with_forecast >= with_current and with_current > 0,
        "cpcb_status": "connected" if cpcb else "unavailable",
        "secondary_status": "connected" if cams else ("idle" if cpcb else "unknown"),
        "note": (
            "Predicted AQI surface — interpolated from station forecasts/current tips. "
            "Not dense spatial measurements. Under CPCB outage, current tips use Open-Meteo CAMS → India NAQI."
        ),
        "horizons": list(_MAP_HORIZONS),
        "stations": stations_out,
    }


def _atmospheric_dispersion_for_station(
    station: str,
    origin_ts: str | None,
    *,
    weather: dict[str, Any] | None = None,
    diagnostics: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Value-gated ERA5/weather dispersion note for the forecast panel."""
    from src.era5.dispersion_explain import atmospheric_dispersion_explanation
    from src.era5.join import era5_station_hourly_path
    from src.utils import ensure_ist

    row: dict[str, Any] = {}
    if weather:
        row.update(weather)
    if diagnostics and isinstance(diagnostics, dict):
        for k, v in (diagnostics.get("feature_weather_values") or {}).items():
            row.setdefault(k, v)
        for k, v in (diagnostics.get("origin_era5_values") or {}).items():
            row[k] = v

    # Prefer archive ERA5 at forecast origin when available (origin-time only).
    try:
        path = era5_station_hourly_path()
        if path.exists() and origin_ts:
            ts = ensure_ist(pd.to_datetime(origin_ts)).floor("h")
            era = pd.read_parquet(path)
            era["timestamp"] = ensure_ist(era["timestamp"]).dt.floor("h")
            hit = era[(era["station_id"].astype(str) == str(station)) & (era["timestamp"] == ts)]
            if hit.empty:
                # nearest prior hour within 6h
                sub = era[era["station_id"].astype(str) == str(station)]
                sub = sub[sub["timestamp"] <= ts].sort_values("timestamp")
                if len(sub) and (ts - sub["timestamp"].iloc[-1]) <= pd.Timedelta(hours=6):
                    hit = sub.iloc[[-1]]
            if len(hit):
                for c in hit.columns:
                    if str(c).startswith("era5_"):
                        val = hit.iloc[0][c]
                        if pd.notna(val):
                            row[c] = float(val) if hasattr(val, "item") else val
                row["era5_archive_coverage_flag"] = 1.0
    except Exception as exc:  # noqa: BLE001
        LOGGER.debug("atmospheric ERA5 lookup skipped: %s", exc)

    return atmospheric_dispersion_explanation(row)


def station_card(station: str) -> dict[str, Any]:
    """Compact payload for Urban Reality UI: current + 1/6/12/24h (+ optional bounds)."""
    key_hours = (1, 6, 12, 24)
    requested = str(station)
    try:
        cur_list = current(station=requested)
        # Prefer an exact station match — never silently take another station's tip.
        cur = next((i for i in (cur_list or []) if str(i.station) == requested), None)
        if cur_list and cur is None:
            raise HTTPException(
                status_code=500,
                detail=(
                    f"Current station mismatch: requested {requested}, "
                    f"got {[getattr(i, 'station', None) for i in cur_list]}"
                ),
            )
    except HTTPException as exc:
        if exc.status_code == 500:
            raise
        cur = None
    try:
        fc_list = forecast_all(station=requested)
        fc = next((i for i in (fc_list or []) if str(getattr(i, "station", None)) == requested), None)
        if fc_list and fc is None:
            raise HTTPException(
                status_code=500,
                detail=(
                    f"Forecast station mismatch: requested {requested}, "
                    f"got {[getattr(i, 'station', None) for i in fc_list]}"
                ),
            )
    except HTTPException as exc:
        if exc.status_code == 500:
            raise
        fc = None
    if cur is None and fc is None:
        raise HTTPException(status_code=404, detail=f"No current/forecast data for {requested}")
    if cur is not None and str(cur.station) != requested:
        raise HTTPException(
            status_code=500,
            detail=f"Current station mismatch: requested {requested}, got {cur.station}",
        )
    if fc is not None and getattr(fc, "station", None) is not None and str(fc.station) != requested:
        raise HTTPException(
            status_code=500,
            detail=f"Forecast station mismatch: requested {requested}, got {fc.station}",
        )

    forecasts: dict[str, Any] = {}
    forecast_origin_timestamp = None
    if fc is not None:
        by_h = {int(row.forecast_hour): row for row in fc.forecasts}
        for h in key_hours:
            row = by_h.get(h)
            if row is None:
                continue
            forecasts[f"h{h}"] = {
                "predicted_aqi": row.predicted_aqi,
                "lower_bound": row.lower_bound,
                "upper_bound": row.upper_bound,
                "aqi_category": row.aqi_category,
                "timestamp": row.timestamp,
                "forecast_hour": h,
            }
        # Prefer diagnostics from live inference; else origin = h1 - 1h.
        diag = getattr(fc, "_diagnostics", None) or {}
        if diag.get("model_origin_timestamp"):
            forecast_origin_timestamp = diag["model_origin_timestamp"]
        else:
            h1 = by_h.get(1)
            if h1 is not None and h1.timestamp:
                try:
                    ts = datetime.fromisoformat(str(h1.timestamp))
                    forecast_origin_timestamp = (ts - pd.Timedelta(hours=1)).isoformat()
                except Exception:  # noqa: BLE001
                    forecast_origin_timestamp = None

    freshness = None
    if cur is not None and getattr(cur, "freshness", None) is not None:
        fr = cur.freshness
        freshness = fr.model_dump() if hasattr(fr, "model_dump") else dict(fr) if isinstance(fr, dict) else None

    current_status = (cur.current_status if cur else None) or ("unavailable" if cur is None else None)
    if cur is not None and current_status not in ("fresh", "stale", "unavailable"):
        current_status = "stale"

    forecast_status = getattr(fc, "_forecast_status", None) if fc is not None else None
    forecast_note = None
    diagnostics = getattr(fc, "_diagnostics", None) if fc is not None else None
    if fc is not None:
        if forecast_status == "lightgbm":
            forecast_note = (
                "72h values are production LightGBM outputs from a live tip "
                "(CPCB or secondary pollutants→India NAQI) plus Open-Meteo/OpenWeather meteorology. "
                "They are NOT copies of current_aqi."
            )
        else:
            forecast_status = forecast_status or "lightgbm_precomputed"
            forecast_note = (
                "72h values are production LightGBM outputs from forecasts.csv, "
                "generated from the last model-ready feature row (forecast origin). "
                "They are NOT copies of current_aqi. Origin may differ from wall-clock now "
                "when current features for today are unavailable."
            )
            if current_status in ("stale", "unavailable") or (
                cur is not None and "not live" in str(cur.source or "").lower()
            ):
                forecast_status = "lightgbm_precomputed_origin_not_wallclock"
                forecast_note = (
                    "LightGBM 72h forecast retained from last model-ready archive origin. "
                    "Live CPCB unavailable or not fresh — do not treat forecast timestamps as T_now+h."
                )

    weather = {}
    if cur is not None and getattr(cur, "weather", None):
        weather = dict(cur.weather or {})
    # Live inference often carries weather in diagnostics when current() weather is empty.
    if diagnostics and isinstance(diagnostics, dict):
        feat_wx = diagnostics.get("feature_weather_values") or {}
        for k, v in feat_wx.items():
            if weather.get(k) is None and v is not None:
                weather[k] = v

    atmospheric_dispersion = _atmospheric_dispersion_for_station(
        requested, forecast_origin_timestamp, weather=weather, diagnostics=diagnostics
    )

    # Identity fields are the validated requested station — never echo a foreign payload id.
    return {
        "station": requested,
        "station_id": requested,
        "station_name": (cur.station_name if cur else None),
        "location": (cur.location if cur else None) or (fc.location if fc else None),
        "current_aqi": cur.aqi if cur else None,
        "aqi_category": cur.aqi_category if cur else None,
        "current_timestamp": cur.timestamp if cur else None,
        "current_source": (cur.source if cur else "unavailable"),
        "current_note": (cur.note if cur else "No current observation available."),
        "current_status": current_status or "unavailable",
        "current_age_minutes": (cur.current_age_minutes if cur else None),
        "pollutants": (dict(cur.pollutants) if cur and getattr(cur, "pollutants", None) else {}),
        "weather": weather,
        "atmospheric_dispersion": atmospheric_dispersion,
        "dominant_pollutant": (cur.dominant_pollutant if cur else None),
        "freshness": freshness,
        "forecasts": forecasts,
        "horizon_hours": fc.horizon_hours if fc else None,
        "forecast_generated_at": fc.forecast_generated_at if fc else None,
        "forecast_origin": forecast_origin_timestamp,
        "forecast_origin_timestamp": forecast_origin_timestamp,
        "forecast_status": forecast_status,
        "forecast_note": forecast_note,
        "forecast_diagnostics": diagnostics,
        "production_model": (_registry() or {}).get("production_model"),
        "note": "Key horizons only; full series via GET /api/v1/forecast?station=...",
    }


def model_info() -> ModelInfo:
    reg = _registry()
    pollution_meta = load_historical_pollution_meta()
    if not reg:
        return ModelInfo(
            production_model=None,
            note="No registry.json yet. Run python -m src.train",
            data_role=pollution_meta.get("role"),
            pollution_coverage=pollution_meta,
        )
    return ModelInfo(
        production_model=reg.get("production_model"),
        training_date=reg.get("training_date"),
        dataset_range=reg.get("dataset_range"),
        n_features=len(reg.get("features") or []),
        split=reg.get("split"),
        note=(
            "Metrics in reports/model_comparison.csv are from a chronological test split on the "
            "DEVELOPMENT/INTERIM pollution extract. Do not treat as final operational 72h skill."
        ),
        data_role=pollution_meta.get("role"),
        pollution_coverage=pollution_meta,
    )


def metrics():
    path = resolve_path(cfg["paths"]["reports_dir"]) / "model_comparison.csv"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Run evaluation first (python -m src.evaluate).")
    return pd.read_csv(path).to_dict(orient="records")


def features():
    path = resolve_path(cfg["paths"]["processed_dir"]) / "feature_catalog.json"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Feature catalog not built yet.")
    return load_json(path)


def factor_availability():
    from src.factors.availability import availability_table

    return {
        "factors": availability_table(),
        "note": "PROXY means scientifically labelled stand-ins, not observed measurements.",
    }


def experimental_horizon_forecast(
    station: str = Query(..., description="Station id"),
    horizon: int = Query(..., description="12, 48, or 72"),
    enable_experimental: bool = Query(
        False,
        description="Must be true to load staged horizon candidates (never production default).",
    ),
):
    """Staging endpoint for horizon-specific candidates. Production traffic stays on lightgbm."""
    from src.aqi_calculator import category_from_aqi
    from src.horizon_models.selector import load_horizon_candidate, staging_forecast_payload

    if horizon not in (12, 48, 72):
        raise HTTPException(status_code=400, detail="horizon must be 12, 48, or 72")
    if not enable_experimental:
        raise HTTPException(
            status_code=403,
            detail=(
                "Experimental horizon candidates are disabled by default. "
                "Pass enable_experimental=true. Production forecasts remain on /api/v1/forecast."
            ),
        )
    loaded = load_horizon_candidate(horizon, enabled=True)
    if loaded is None:
        raise HTTPException(
            status_code=404,
            detail=f"No staged candidate for h{horizon}. Train via scripts/train_horizon_candidates.py",
        )
    meta = loaded["metadata"]
    bundle = loaded["bundle"]
    # Use last model_table row for station as origin tip (same pattern as offline tips)
    path = resolve_path(cfg["paths"]["processed_dir"]) / "model_table.parquet"
    if not path.exists():
        raise HTTPException(status_code=503, detail="model_table missing")
    tip = pd.read_parquet(path)
    tip = tip[tip["station_id"].astype(str) == str(station)].sort_values("timestamp")
    if tip.empty:
        raise HTTPException(status_code=404, detail=f"No rows for station {station}")
    row = tip.iloc[[-1]].copy()
    feats = list(bundle.get("features") or [])
    for c in feats:
        if c not in row.columns:
            row[c] = pd.NA
    try:
        from src.era5.modes import assert_era5_origin_ready_for_inference

        assert_era5_origin_ready_for_inference(row, feats)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    X = row[feats].apply(pd.to_numeric, errors="coerce")
    pred = float(bundle["model"].predict(X)[0])
    cat, _ = category_from_aqi(pred)
    payload = staging_forecast_payload(
        horizon=horizon,
        predicted_aqi=round(pred, 2),
        category=cat,
        model_version=f"{meta.get('family')}:{meta.get('version')}",
        dominant_factors=[
            {"feature": k, "importance": v}
            for k, v in list(
                ((meta.get("feature_importance") or {}).get("top_30") or {}).items()
            )[:8]
        ],
    )
    payload["station"] = station
    payload["origin_timestamp"] = str(row["timestamp"].iloc[0])
    payload["note"] = "EXPERIMENTAL candidate — not production traffic."
    return payload


def explainability_groups():
    path = resolve_path(cfg["paths"]["reports_dir"]) / "explainability" / "group_importance.json"
    if not path.exists():
        raise HTTPException(
            status_code=404,
            detail="Run python -m src.explainability after training. Percentages are never fabricated.",
        )
    return load_json(path)


def explainability_local(
    station: str = Query(..., description="Station id, e.g. DEL_AV"),
    horizon: int = Query(1, ge=1, le=72),
):
    """Local drivers for the predicted AQI at a station/horizon (associations only)."""
    from src.data_collection import fetch_open_meteo_forecast
    from src.explainability import explain_local
    from src.config import location_for_station

    weather_fc = pd.DataFrame()
    loc = location_for_station(station)
    if loc:
        try:
            weather_fc, _meta = fetch_open_meteo_forecast(loc, forecast_days=4, return_meta=True)
        except Exception:  # noqa: BLE001
            weather_fc = pd.DataFrame()
    try:
        return explain_local(station, horizon=horizon, weather_fc=weather_fc)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


def ablation_metrics():
    path = resolve_path(cfg["paths"]["reports_dir"]) / "ablation_comparison.csv"
    if not path.exists():
        raise HTTPException(status_code=404, detail="Run python -m src.ablation first.")
    selection = resolve_path(cfg["paths"]["reports_dir"]) / "ablation_selection.json"
    return {
        "rows": pd.read_csv(path).to_dict(orient="records"),
        "selection": load_json(selection) if selection.exists() else None,
    }


def scenarios(payload: dict):
    from src.scenarios import run_scenarios

    station_id = payload.get("station_id") or "DEL_AV"
    perturbations = payload.get("perturbations")
    try:
        return run_scenarios(station_id=station_id, perturbations=perturbations)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=f"Unknown station {exc}") from exc


def pollutants(location: str | None = None, station: str | None = None) -> dict[str, Any]:
    """Latest pollutant concentrations from processed hourly file (not fabricated)."""
    hourly = _hourly(station)
    if hourly.empty:
        raise HTTPException(status_code=503, detail="No processed hourly pollution file.")
    if location:
        hourly = hourly[hourly["location_id"] == location]
    if station:
        hourly = hourly[hourly["station_id"] == station]
    if hourly.empty:
        raise HTTPException(status_code=404, detail="No matching rows.")
    latest_ts = hourly["timestamp"].max()
    latest = hourly[hourly["timestamp"] == latest_ts]
    cols = [c for c in ["pm25", "pm10", "no2", "so2", "co", "o3", "nh3", "aqi"] if c in latest.columns]
    records = []
    for rec in latest.to_dict(orient="records"):
        records.append(
            {
                "location": rec.get("location_id"),
                "station": rec.get("station_id"),
                "timestamp": str(rec.get("timestamp")),
                "pollutants": {c: rec.get(c) for c in cols},
            }
        )
    return {
        "records": records,
        "freshness": _freshness(
            source="processed historical hourly_station.parquet",
            observation_time=str(latest_ts),
            status="historical",
            coverage=(load_config().get("data") or {}).get("role"),
            note="INTERIM historical extract unless replaced with a longer archive.",
        ).model_dump(),
    }


def weather(location: str = Query(..., description="Location id, e.g. delhi")) -> dict[str, Any]:
    try:
        frame, meta = fetch_open_meteo_forecast(location, forecast_days=4, return_meta=True)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except Exception as exc:  # noqa: BLE001
        # Graceful stale fallback already inside fetch; if still empty, 503
        raise HTTPException(status_code=503, detail=f"Weather forecast unavailable: {exc}") from exc
    if frame.empty:
        raise HTTPException(
            status_code=503,
            detail="Weather forecast unavailable and no valid cache entry.",
        )
    hours = frame.copy()
    if "timestamp" in hours.columns:
        hours["timestamp"] = hours["timestamp"].astype(str)
    return {
        "location": location,
        "hours": hours.to_dict(orient="records"),
        "freshness": meta,
        "weather_input_mode": meta.get("weather_input_mode", "current_forecast"),
    }


def fire_activity(location: str | None = None, station: str | None = None) -> dict[str, Any]:
    table_path = resolve_path(cfg["paths"]["processed_dir"]) / "model_table.parquet"
    if not table_path.exists():
        raise HTTPException(
            status_code=503,
            detail="No model_table.parquet with FIRMS columns. Run the feature pipeline.",
        )
    df = pd.read_parquet(table_path)
    fire_cols = [
        c
        for c in df.columns
        if c.startswith("fire_")
        or c
        in {
            "firms_coverage_flag",
            "fire_influence_index",
            "hours_since_nearest_fire",
            "stubble_season_proxy",
        }
    ]
    if not fire_cols:
        raise HTTPException(status_code=503, detail="FIRMS feature columns missing from model_table.")
    if location and "location_id" in df.columns:
        df = df[df["location_id"] == location]
    if station and "station_id" in df.columns:
        df = df[df["station_id"] == station]
    if df.empty:
        raise HTTPException(status_code=404, detail="No matching rows.")
    latest_ts = df["timestamp"].max()
    latest = df[df["timestamp"] == latest_ts]
    records = []
    for rec in latest.to_dict(orient="records"):
        records.append(
            {
                "location": rec.get("location_id"),
                "station": rec.get("station_id"),
                "timestamp": str(rec.get("timestamp")),
                "features": {c: rec.get(c) for c in fire_cols},
            }
        )
    cov = (
        float(pd.to_numeric(latest["firms_coverage_flag"], errors="coerce").fillna(0).mean())
        if "firms_coverage_flag" in latest.columns
        else 0.0
    )
    return {
        "records": records,
        "freshness": _freshness(
            source="model_table.parquet",
            observation_time=str(latest_ts),
            status="historical",
            coverage=f"firms_coverage_flag_mean={cov:.3f}",
            note="Zero fire counts with firms_coverage_flag=0 mean unknown, not observed-zero.",
        ).model_dump(),
    }


def regional_transport(location: str | None = None, station: str | None = None) -> dict[str, Any]:
    table_path = resolve_path(cfg["paths"]["processed_dir"]) / "model_table.parquet"
    if not table_path.exists():
        raise HTTPException(status_code=503, detail="No model_table.parquet. Run feature pipeline.")
    df = pd.read_parquet(table_path)
    cols = [
        c
        for c in [
            "upwind_aqi",
            "upwind_pm25",
            "upwind_pm10",
            "neighbor_aqi_idw",
            "pollution_gradient_neighbor",
            "regional_transport_status",
        ]
        if c in df.columns
    ]
    if not cols:
        raise HTTPException(status_code=503, detail="Regional transport columns missing.")
    if location and "location_id" in df.columns:
        df = df[df["location_id"] == location]
    if station and "station_id" in df.columns:
        df = df[df["station_id"] == station]
    if df.empty:
        raise HTTPException(status_code=404, detail="No matching rows.")
    latest_ts = df["timestamp"].max()
    latest = df[df["timestamp"] == latest_ts]
    records = [
        {
            "location": rec.get("location_id"),
            "station": rec.get("station_id"),
            "timestamp": str(rec.get("timestamp")),
            "features": {c: rec.get(c) for c in cols},
        }
        for rec in latest.to_dict(orient="records")
    ]
    return {
        "records": records,
        "freshness": _freshness(
            source="model_table.parquet",
            observation_time=str(latest_ts),
            status="historical",
            note="Contemporaneous neighbour features from the processed feature table.",
        ).model_dump(),
    }


def data_freshness_summary() -> dict[str, Any]:
    """Aggregate freshness for dashboard /ops."""
    store = default_store()
    summary: dict[str, Any] = {
        "generated_at": now_ist().isoformat(),
        "cache_path": str(store.db_path),
        "sources": {},
    }
    pollution_meta = load_historical_pollution_meta()
    summary["sources"]["pollution_historical"] = {
        "status": "historical",
        "role": pollution_meta.get("role"),
        "path": pollution_meta.get("path"),
        "start": pollution_meta.get("start"),
        "end": pollution_meta.get("end"),
        "n_rows": pollution_meta.get("n_rows"),
        "note": "DEVELOPMENT/INTERIM until a longer validated archive is supplied.",
    }
    for ns in ("cpcb_realtime", "open_meteo_forecast", "firms"):
        # Best-effort: report TTL config even without keys
        summary["sources"][ns] = {
            "configured_ttl_seconds": ttl_for(ns),
            "note": "Per-request cache entries live in SQLite; see individual endpoints.",
        }
    fc_path = resolve_path(cfg["paths"]["processed_dir"]) / "forecasts.csv"
    if fc_path.exists():
        mtime = datetime.fromtimestamp(fc_path.stat().st_mtime, tz=ZoneInfo(timezone_name()))
        summary["sources"]["forecast_artifact"] = _freshness(
            source="forecasts.csv",
            retrieved_at=mtime.isoformat(),
            status="fresh" if (_age_seconds(mtime) or 0) < 86400 else "stale",
        ).model_dump()
    return summary


# ---------------------------------------------------------------------------
# NASA FIRMS live fire-impact map / intelligence endpoints
# ---------------------------------------------------------------------------

_VALIDATION_STATIONS = ("DEL_DWK", "DEL_LOD", "DEL_BAW", "DEL_AV", "DEL_PB", "DEL_ALI")


def _weather_tip_for_station(station_id: str) -> dict[str, Any]:
    """Best-effort live wind tip for a station (Open-Meteo / OpenWeather)."""
    try:
        weather, meta = fetch_live_weather_for_station(station_id, forecast_days=1, return_meta=True)
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("Weather tip failed for %s: %s", station_id, exc)
        return {}
    if weather is None:
        return {}
    if isinstance(weather, pd.DataFrame) and not weather.empty:
        row = weather.iloc[0].to_dict()
        return {
            "wind_direction": row.get("wind_direction"),
            "wind_speed": row.get("wind_speed"),
            "temperature": row.get("temperature"),
            "meta": meta,
        }
    if isinstance(weather, dict):
        return {
            "wind_direction": weather.get("wind_direction"),
            "wind_speed": weather.get("wind_speed"),
            "temperature": weather.get("temperature"),
            "meta": meta,
        }
    return {}


def nasa_fire_detections(
    day_range: int = 3,
    west: float | None = None,
    south: float | None = None,
    east: float | None = None,
    north: float | None = None,
) -> dict[str, Any]:
    """Live NASA FIRMS detections (normalized) for the map layer."""
    from src.factors.fire_impact_live import detections_to_geojson, enrich_detections_with_classification
    from src.services.nasa_firms_live import getFireDetections

    bbox = None
    if None not in (west, south, east, north):
        bbox = [float(west), float(south), float(east), float(north)]  # type: ignore[list-item]
    raw = getFireDetections(bbox=bbox, day_range=day_range)
    detections = enrich_detections_with_classification(raw.get("detections") or [])
    return {
        **{k: v for k, v in raw.items() if k != "detections"},
        "detections": detections,
        "geojson": detections_to_geojson(detections),
        "count": len(detections),
    }


def nasa_fire_impact(
    station: str | None = None,
    day_range: int = 3,
    include_aerosol: bool = True,
) -> dict[str, Any]:
    """Station-specific fire influence + GeoJSON for FIRE INFLUENCE / WIND layers."""
    from src.factors.fire_impact_live import (
        build_fire_impact_bundle,
        influence_transport_geojson,
        why_aqi_high_panel,
    )

    ids = [station] if station else list(station_index().keys())

    def _wx(sid: str) -> tuple[str, dict[str, Any]]:
        return sid, _weather_tip_for_station(sid)

    weather_by_station: dict[str, dict[str, Any]] = {}
    # Parallel weather tips (cached Open-Meteo) — keep map responsive.
    with ThreadPoolExecutor(max_workers=min(8, max(1, len(ids)))) as pool:
        for sid, wx in pool.map(lambda s: _wx(s), ids):
            weather_by_station[sid] = wx

    # Aerosol only for single-station requests by default to avoid stampeding Open-Meteo.
    want_aerosol = include_aerosol and (station is not None or len(ids) <= 8)
    bundle = build_fire_impact_bundle(
        station_ids=ids,
        day_range=day_range,
        weather_by_station=weather_by_station,
        include_aerosol=want_aerosol,
    )

    for inf in bundle.get("stations") or []:
        aqi = None
        if station is not None:
            try:
                cur = current(station=inf["station_id"])
                if cur:
                    aqi = getattr(cur[0], "aqi", None)
            except Exception:  # noqa: BLE001
                aqi = None
        inf["why_aqi_high"] = why_aqi_high_panel(inf, current_aqi=aqi)
        inf["current_aqi"] = aqi
        inf["transport_geojson"] = influence_transport_geojson(inf)

    bundle["production_ml_uses_live_fire_features"] = bool(
        (cfg.get("factors") or {}).get("use_live_nasa_fire_features_in_production", False)
    )
    return bundle


def nasa_aerosol(
    station: str | None = None,
    latitude: float | None = None,
    longitude: float | None = None,
) -> dict[str, Any]:
    """NASA OMPS AI (or supporting AOD proxy) — never converted to AQI."""
    from src.services.nasa_omps import get_aerosol_for_station, get_aerosol_index_for_point

    if station:
        return get_aerosol_for_station(station)
    if latitude is not None and longitude is not None:
        return get_aerosol_index_for_point(float(latitude), float(longitude))
    raise HTTPException(status_code=400, detail="Provide station= or latitude=&longitude=")


def fire_influence_validation(stations: str | None = None) -> dict[str, Any]:
    """Validate station-specific fire influence for the required NCR stations."""
    ids = [s.strip() for s in stations.split(",")] if stations else list(_VALIDATION_STATIONS)
    payload = nasa_fire_impact(station=None, day_range=3, include_aerosol=True)
    by_id = {s["station_id"]: s for s in payload.get("stations") or []}
    rows = []
    for sid in ids:
        inf = by_id.get(sid)
        if not inf:
            rows.append({"station_id": sid, "error": "missing"})
            continue
        rows.append(
            {
                "station_id": sid,
                "current_AQI": inf.get("current_aqi"),
                "upwind_fire_count": inf.get("fire_count_upwind"),
                "weighted_FRP": inf.get("weighted_frp_upwind"),
                "nearest_upwind_fire": inf.get("nearest_upwind_fire_km"),
                "wind_direction": inf.get("wind_direction"),
                "wind_speed": inf.get("wind_speed"),
                "fire_influence_score": inf.get("fire_influence_score"),
                "aerosol_index": inf.get("aerosol_index"),
            }
        )
    # Station isolation check: scores must not all be identical when winds/positions differ
    scores = [r.get("fire_influence_score") for r in rows if r.get("fire_influence_score") is not None]
    isolated = len(set(round(float(s), 4) for s in scores)) > 1 if len(scores) > 1 else True
    return {
        "stations": rows,
        "station_values_are_station_specific": isolated,
        "firms": payload.get("firms"),
        "disclaimer": (
            "Validation of station isolation and pipeline wiring — not scientific "
            "proof of fire→AQI causation."
        ),
    }

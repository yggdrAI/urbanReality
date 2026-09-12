"""Shared FastAPI handlers (used by /api/v1 and legacy aliases)."""

from __future__ import annotations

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
from src.aqi_calculator import calculate_aqi
from src.cache_store import default_store, ttl_for
from src.config import load_config, load_locations, resolve_path, timezone_name
from src.data_collection import fetch_cpcb_realtime, fetch_open_meteo_forecast, load_historical_pollution_meta
from src.utils import load_json, now_ist

cfg = load_config()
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


def _hourly() -> pd.DataFrame:
    path = resolve_path(cfg["paths"]["processed_dir"]) / "hourly_station.parquet"
    if not path.exists():
        return pd.DataFrame()
    return pd.read_parquet(path)


def _age_seconds(ts: datetime | pd.Timestamp | str | None) -> float | None:
    if ts is None:
        return None
    if isinstance(ts, str):
        ts = datetime.fromisoformat(ts)
    if isinstance(ts, pd.Timestamp):
        ts = ts.to_pydatetime()
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=ZoneInfo(timezone_name()))
    return max(0.0, (now_ist() - ts).total_seconds())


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


def _cpcb_to_current(
    records: pd.DataFrame,
    city: str | None,
    freshness: DataFreshness,
) -> list[CurrentAQI]:
    if records.empty:
        return []
    work = records.copy()
    if city:
        work = work[work["city"].str.lower() == city.lower()]
    grouped = []
    for station, grp in work.groupby("station"):
        conc = {}
        for _, row in grp.iterrows():
            pid = str(row.get("pollutant_id", "")).lower().replace(".", "").replace("ozone", "o3")
            pid = {"pm2.5": "pm25", "pm25": "pm25", "pm10": "pm10"}.get(pid, pid)
            try:
                conc[pid] = float(row.get("pollutant_avg"))
            except (TypeError, ValueError):
                continue
        result = calculate_aqi(conc)
        obs = str(grp["last_update"].iloc[0]) if "last_update" in grp.columns else None
        item_fresh = freshness.model_copy(
            update={
                "observation_time": obs or freshness.observation_time,
                "data_age_seconds": _age_seconds(obs) if obs else freshness.data_age_seconds,
            }
        )
        grouped.append(
            CurrentAQI(
                location=str(grp["city"].iloc[0]) if "city" in grp.columns else city,
                station=str(station),
                station_name=str(station),
                timestamp=obs,
                aqi=result.aqi,
                aqi_category=result.category,
                dominant_pollutant=result.dominant_pollutant,
                pollutants=conc,
                weather={},
                source="data.gov.in CPCB realtime",
                note=result.notes,
                freshness=item_fresh,
            )
        )
    return grouped


def current(
    location: str | None = None,
    station: str | None = None,
) -> list[CurrentAQI]:
    filters = load_locations().get("live_city_filters", {})
    city_names = [filters.get(location, location)] if location else None
    live, live_meta = fetch_cpcb_realtime(city_names, return_meta=True)
    if not live.empty:
        city = filters.get(location, location) if location else None
        freshness = _freshness(
            source=live_meta.get("source", "data.gov.in CPCB realtime"),
            retrieved_at=live_meta.get("retrieved_at"),
            observation_time=live_meta.get("observation_time"),
            ttl_seconds=live_meta.get("ttl_seconds"),
            status=live_meta.get("status", "fresh"),
            validation_status=live_meta.get("validation_status"),
            note=live_meta.get("note"),
        )
        items = _cpcb_to_current(live, city, freshness)
        if station:
            items = [i for i in items if i.station == station]
        if items:
            return items

    hourly = _hourly()
    if hourly.empty:
        raise HTTPException(
            status_code=503,
            detail=(
                "No live CPCB data (set DATA_GOV_API_KEY) and no processed historical file. "
                "Run the pipeline first."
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
                    "Returned the latest timestamp in the local DEVELOPMENT/INTERIM training file "
                    "because live CPCB data was unavailable. This is not a current observation."
                ),
                freshness=_freshness(
                    source="processed historical file (not live)",
                    observation_time=str(rec.get("timestamp")),
                    status="historical",
                    coverage=(load_config().get("data") or {}).get("role", "DEVELOPMENT_INTERIM"),
                    note="INTERIM extract — not real-time.",
                ),
            )
        )
    return items


def forecast_all(location: str | None = None, station: str | None = None) -> list[ForecastResponse]:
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
        note="Pre-computed forecast artifact; regenerate with the pipeline for newer origins.",
    )
    responses = []
    for sid, grp in fc.groupby("station"):
        grp = grp.sort_values("forecast_hour")
        records = grp.where(pd.notnull(grp), None).to_dict(orient="records")
        for rec in records:
            for k, v in list(rec.items()):
                if isinstance(v, float) and pd.isna(v):
                    rec[k] = None
        responses.append(
            ForecastResponse(
                location=str(grp["location"].iloc[0]) if "location" in grp.columns else None,
                station=str(sid),
                forecast_generated_at=str(grp["forecast_generated_at"].iloc[0])
                if "forecast_generated_at" in grp.columns
                else None,
                horizon_hours=int(grp["forecast_hour"].max()),
                forecasts=[ForecastRow(**row) for row in records],
                freshness=freshness,
            )
        )
    return responses


def forecast_location(location: str) -> list[ForecastResponse]:
    return forecast_all(location=location)


def predict(req: PredictRequest) -> ForecastResponse:
    items = forecast_all(location=req.location, station=req.station_id)
    if not items:
        raise HTTPException(status_code=404, detail="No forecast for that station.")
    return items[0]


def station_card(station: str) -> dict[str, Any]:
    """Compact payload for Urban Reality UI: current + 1/6/12/24h (+ optional bounds)."""
    key_hours = (1, 6, 12, 24)
    try:
        cur_list = current(station=station)
        cur = cur_list[0] if cur_list else None
    except HTTPException:
        cur = None
    try:
        fc_list = forecast_all(station=station)
        fc = fc_list[0] if fc_list else None
    except HTTPException:
        fc = None
    if cur is None and fc is None:
        raise HTTPException(status_code=404, detail=f"No current/forecast data for {station}")

    forecasts: dict[str, Any] = {}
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
            }

    freshness = None
    if cur is not None and getattr(cur, "freshness", None) is not None:
        fr = cur.freshness
        freshness = fr.model_dump() if hasattr(fr, "model_dump") else dict(fr) if isinstance(fr, dict) else None

    return {
        "station": station,
        "station_name": (cur.station_name if cur else None),
        "location": (cur.location if cur else None) or (fc.location if fc else None),
        # Explicit observation fields — NOT forecast[0] / h1.
        "current_aqi": cur.aqi if cur else None,
        "aqi_category": cur.aqi_category if cur else None,
        "current_timestamp": cur.timestamp if cur else None,
        "current_source": (cur.source if cur else None),
        "current_note": (cur.note if cur else None),
        "freshness": freshness,
        "forecasts": forecasts,
        "horizon_hours": fc.horizon_hours if fc else None,
        "forecast_generated_at": fc.forecast_generated_at if fc else None,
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
    hourly = _hourly()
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

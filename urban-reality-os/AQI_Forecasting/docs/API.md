# API

Canonical base: `http://127.0.0.1:8000/api/v1`

Legacy unversioned routes (`/health`, `/locations`, …) remain as **deprecated aliases** for the existing dashboard. Prefer `/api/v1/*`. Aliases send `Deprecation: true` and `Link: </api/v1>; rel="successor-version"`.

Start:

```bash
python -m api.app
```

or

```bash
uvicorn api.app:app --host 0.0.0.0 --port 8000
```

Interactive docs: `/docs`

## Architecture

```
External APIs → ingestion (src/data_collection) → SQLite cache (src/cache_store)
  → handlers → FastAPI /api/v1 → dashboard (legacy aliases OK)
```

Cache entries store: namespace, cache key, source, request params, payload, `retrieved_at`, optional `observation_time`, TTL / `expires_at`, validation status. On upstream failure the API serves **stale cache** when present and marks `status=stale`. It never fabricates concentrations or weather.

## Endpoints (`/api/v1`)

| Method | Path | Description |
| --- | --- | --- |
| GET | `/api/v1/health` | Process up; timezone; production model; cache path; data role |
| GET | `/api/v1/locations` | NCR regions and stations |
| GET | `/api/v1/stations` | Flat station list (`?location=`) |
| GET | `/api/v1/current` | Live CPCB if keyed; else latest **historical** INTERIM row with freshness |
| GET | `/api/v1/forecast` | 72-hour forecasts (`?location=&station=`) |
| GET | `/api/v1/forecast/{location}` | Filter by region id |
| GET | `/api/v1/pollutants` | Latest pollutant concentrations from processed hourly file |
| GET | `/api/v1/weather` | Open-Meteo forecast (`?location=delhi`) with cache/freshness |
| GET | `/api/v1/fire-activity` | FIRMS-derived features from `model_table.parquet` |
| GET | `/api/v1/regional-transport` | Upwind / neighbour features |
| GET | `/api/v1/model-info` | Registry + pollution coverage metadata |
| GET | `/api/v1/metrics` | Chronological test comparison rows |
| GET | `/api/v1/features` | Feature catalog |
| GET | `/api/v1/factors/availability` | AVAILABLE / PARTIALLY_AVAILABLE / PROXY / UNAVAILABLE |
| GET | `/api/v1/explainability/groups` | Group importance from trained model |
| GET | `/api/v1/explainability/local` | Local drivers for `?station=&horizon=` (associations only) |
| GET | `/api/v1/ablation` | Models A–D + validation winner |
| GET | `/api/v1/data-freshness` | Aggregate source freshness summary |
| POST | `/api/v1/predict` | Body `{"station_id": "DEL_AV"}` |
| POST | `/api/v1/scenarios` | MODEL SCENARIO what-if |

## Freshness object

Many responses include:

```json
{
  "source": "…",
  "retrieved_at": "…",
  "observation_time": "…",
  "data_age_seconds": 1080,
  "ttl_seconds": 900,
  "status": "fresh|stale|historical|unavailable",
  "coverage": "…",
  "validation_status": "ok",
  "note": "…"
}
```

Example ages: “Pollution data: 18 minutes old” ≈ `data_age_seconds / 60`.

## Current-conditions honesty

If the CPCB key is missing or the request fails, `/api/v1/current` does **not** fabricate a live AQI. It either errors (no processed file) or returns the last timestamp in the **DEVELOPMENT/INTERIM** training extract and sets `source` / `freshness.status` accordingly.

## Forecast schema

```json
{
  "timestamp": "2019-02-23T19:00:00+05:30",
  "forecast_hour": 1,
  "predicted_aqi": 312.4,
  "lower_bound": 260.1,
  "upper_bound": 364.7,
  "aqi_category": "Very Poor",
  "dominant_pollutant": "pm25",
  "weather_input_mode": "current_forecast",
  "weather_forecast_applied": true
}
```

Hour 0 is the origin (already observed). The API lists hours **1 through 72**.

## TTLs (config)

See `cache.ttl_seconds` in `config/config.yaml` (CPCB ~15 min, weather forecast ~30 min, FIRMS ~2 h).

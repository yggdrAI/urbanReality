# Architecture

```
RAW DATA          data/raw/   (never overwritten)
   ↓
VALIDATION        src/data_validation.py  → reports/data_quality_report.html
   ↓
CLEANING          src/preprocessing.py    (flags + limited interpolation)
   ↓
TIME ALIGNMENT    hourly, Asia/Kolkata, per station
   ↓
WEATHER MERGE     Open-Meteo archive by location centroid
   ↓
AQI               src/aqi_calculator.py   (CPCB NAQI)
   ↓
FEATURES          src/feature_engineering.py + src/factors/*
   ↓
SPLIT             chronological 70 / 15 / 15  (src/splits.py)
   ↓
TRAIN / TUNE      src/train.py, src/tune.py   (tune on train+valid only)
   ↓
EVALUATE          src/evaluate.py → reports/model_comparison.csv
   ↓
FORECAST          src/forecast.py → data/processed/forecasts.json
                  (injects current Open-Meteo forecast into weather schema)
   ↓
EXPLAIN           src/explainability.py
   ↓
EXTERNAL LIVE     CPCB / Open-Meteo / FIRMS → src/cache_store.py (SQLite TTL)
   ↓
API               api/app.py  →  /api/v1/*  (legacy aliases deprecated)
   ↓
DASHBOARD         dashboard/app.py (Streamlit; legacy routes still work)
```

## Data role

Pollution extracts are labelled `DEVELOPMENT_INTERIM` until a longer validated
archive is pointed at via `paths.raw_pollution_override` (or `raw_pollution`).
Do not claim final operational 72-hour skill from the interim file.

## Modules

| Path | Role |
| --- | --- |
| `config/config.yaml` | Horizons, models, paths, cache TTLs, data role |
| `config/locations.yaml` | NCR regions and the 38 stations present in the training file |
| `src/data_collection.py` | CSV/Parquet load, Open-Meteo, CPCB, OpenAQ (+ cache) |
| `src/cache_store.py` | stdlib SQLite durable cache |
| `src/weather_modes.py` | Observation vs forecast weather modes |
| `src/download/` | Optional ERA5 / FIRMS fetchers |
| `api/handlers.py` | Shared handlers for v1 + aliases |
| `api/v1/router.py` | Canonical `/api/v1` routes |
| `models/registry/registry.json` | Versions, metrics, production family |
| `src/walk_forward.py` | Chronological walk-forward report (does not overwrite production) |
| `src/error_analysis.py` | Regime error breakdown on chronological test |
| `run_pipeline.py` | Root multi-stage CLI |
| `docs/DATA_LEAKAGE_AUDIT.md` | Temporal leakage certification |
| `python -m src.pipeline --retrain` | Retrain without blindly overwriting the production family if MAE gets worse |

## Why not one script?

Ingestion, AQI physics, features, and serving change at different speeds. The API never trains. The dashboard never writes raw data. Tests pin the AQI formula so a dashboard colour cannot silently drift from CPCB breakpoints.

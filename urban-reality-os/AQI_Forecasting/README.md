# Delhi NCR 72-Hour AQI Forecasting

End-to-end system for **hourly 72-hour Air Quality Index forecasts** across Delhi NCR monitoring stations, using the **Indian CPCB National AQI** (not US EPA AQI).

Software + ML stack: ingestion, validation, multifactor features, models, conformal intervals, FastAPI (`/api/v1`), Streamlit dashboard, tests, and documentation.

**Data role: `DEVELOPMENT_INTERIM`.** Do not present current metrics as final operational 72-hour skill until a longer validated archive is supplied and models are retrained.

---

## What the system answers

1. Current air-quality situation (live CPCB if keyed; otherwise latest INTERIM timestamp, labelled historical).
2. Forecast AQI for the next 1–72 hours (hourly).
3. Dominant pollutant (worst CPCB sub-index).
4. Weather context + forecast-weather injection at inference.
5. Prediction intervals (conformal residuals — not Bayesian confidence).
6. Fire / regional / traffic-**proxy** indicators.
7. Global + **local** SHAP-style drivers (“what is pushing this prediction?”).
8. Ablation A–D, walk-forward, pathway and ensemble decisions (honest, including negative results).

---

## Honest data limits (read this)

The file `data/raw/pollution/delhi_ncr_all_stations_2016_2026.csv` is **not** a 2016–2026 CPCB archive:

- **1,048,575** rows (Excel max); ends **2019-02-23**.
- Zero missingness, implausible bundled meteorology, uncapped source AQI.
- Details: [`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md).

To attach a longer genuine archive later: place it under `data/raw/pollution/` and set `paths.raw_pollution_override` in `config/config.yaml`.

---

## Quick start

```bash
python -m venv .venv
.venv\Scripts\activate          # Windows
pip install -r requirements.txt
copy .env.example .env          # add keys you have; never commit .env
```

```bash
# Preferred entrypoint (stages are selectable)
python run_pipeline.py --fast --skip-weather
python run_pipeline.py --stage walk_forward --stage error_analysis
python run_pipeline.py --stage pathway --stage ensemble
python run_pipeline.py --stage forecast_aware_probe
python scripts/phase36_smoke.py

## ERA5 Option 3 (complete missing archive)

```bash
python scripts/audit_era5_canonical_format.py
python scripts/report_era5_missing_months.py
python scripts/download_missing_era5.py              # dry-run
# python scripts/download_missing_era5.py --execute  # only when ready
python scripts/validate_era5_archive_coverage.py
# python scripts/rebuild_era5_after_validation.py --also-training-table  # only if validation exit 0
```

Docs: [`docs/ERA5_OPTION3_ACQUISITION.md`](docs/ERA5_OPTION3_ACQUISITION.md)

pytest -q
uvicorn api.app:app --host 0.0.0.0 --port 8000
streamlit run dashboard/app.py
```

Canonical API: **`/api/v1/*`** (legacy unversioned routes are deprecated aliases). Docs: [`docs/API.md`](docs/API.md).

---

## Key results (INTERIM — measured, not invented)

| Topic | Outcome |
| --- | --- |
| Ablation | **C (regional) beat D (full external)** on validation |
| Ensemble | **Not promoted** (no h=1 test improvement) |
| Pollutant→AQI pathway | Better than direct AQI on INTERIM HGB — **not auto-promoted** |
| Forecast-aware training weather | APIs work for recent years; **no overlap** with 2016–2019 extract |
| Traffic | **PROXY** only — [`docs/TRAFFIC_DATA_STATUS.md`](docs/TRAFFIC_DATA_STATUS.md) |

Full write-up: [`reports/FINAL_MODEL_REPORT.md`](reports/FINAL_MODEL_REPORT.md).

---

## Documentation

| Doc | Contents |
| --- | --- |
| [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) | Module flow + cache/API |
| [`docs/DATA_SOURCES.md`](docs/DATA_SOURCES.md) | Sources and gaps |
| [`docs/FEATURES.md`](docs/FEATURES.md) | Feature timestamps |
| [`docs/MODELING.md`](docs/MODELING.md) | Splits, pathway, ensemble, Optuna |
| [`docs/WEATHER_MODES.md`](docs/WEATHER_MODES.md) | Observation vs forecast |
| [`docs/DATA_LEAKAGE_AUDIT.md`](docs/DATA_LEAKAGE_AUDIT.md) | Leakage certification |
| [`docs/MULTI_FACTOR.md`](docs/MULTI_FACTOR.md) | Fires, proxies, ablation |
| [`docs/PHASE36_VALIDATION_CHECKLIST.md`](docs/PHASE36_VALIDATION_CHECKLIST.md) | Final validation checklist |
| [`docs/UPGRADE_PLAN.md`](docs/UPGRADE_PLAN.md) | Upgrade status |

---

## License

MIT for the code. Upstream data remain under CPCB / data.gov.in / Open-Meteo / Copernicus / OpenAQ / NASA FIRMS terms. See `docs/DATA_SOURCES.md`.

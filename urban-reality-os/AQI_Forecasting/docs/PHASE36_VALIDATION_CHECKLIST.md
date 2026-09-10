# Phase 36 — Validation checklist

Use this after major upgrades. Check boxes only with evidence (commands / artifacts).  
**Do not claim final operational skill on DEVELOPMENT_INTERIM data.**

## Automated / already covered

| # | Check | How | Status |
| ---: | --- | --- | --- |
| 1 | Run all tests | `pytest -q` | □ |
| 2 | Data-quality report | `python -m src.data_validation` / `reports/data_quality_report.html` | □ |
| 3 | Historical coverage | 2016-01-01 → 2019-02-23; `data.role=DEVELOPMENT_INTERIM` | □ |
| 4 | Weather alignment | Open-Meteo archive merge; `docs/WEATHER_MODES.md` | □ |
| 5 | FIRMS alignment | `firms_coverage.json` + coverage flag tests | □ |
| 6 | Traffic labeling | PROXY — `docs/TRAFFIC_DATA_STATUS.md` | □ |
| 7 | Regional transport | Features + leakage spike test | □ |
| 8 | Leakage tests | `pytest tests/test_leakage.py` + `docs/DATA_LEAKAGE_AUDIT.md` | □ |
| 9 | Train models | Deferred for final prod; INTERIM models exist | □ INTERIM only |
| 10 | Walk-forward | `reports/walk_forward.csv` | □ |
| 11 | Ablation | Winner C > D preserved | □ |
| 12 | SHAP / groups | `reports/explainability/` | □ |
| 13 | Uncertainty | Conformal intervals on forecasts | □ |
| 14 | 72-hour forecasts | `data/processed/forecasts.csv` | □ |
| 15 | FastAPI | `uvicorn api.app:app` — `/api/v1/health` | □ |
| 16 | API endpoints | See `docs/API.md` | □ |
| 17 | Dashboard | `streamlit run dashboard/app.py` | □ |
| 18 | Dashboard verify | Freshness / fire / regional / PROXY visible | □ |
| 19 | API failure fallback | Cache stale path tests | □ |
| 20 | Data freshness | `/api/v1/data-freshness` | □ |
| 21 | No fake metrics | Reports labelled INTERIM | □ |
| 22 | No secrets committed | `.env` gitignored; `tests/test_security.py` | □ |

## Forecast-aware weather (special)

| Check | Result |
| --- | --- |
| Previous Runs / Historical Forecast overlap INTERIM pollution? | **No** (APIs ~2021/2024+; pollution ends 2019-02-23) |
| Probe recent API | `python -m src.weather_historical_forecast` → `reports/forecast_aware_weather_status.json` |
| Training implication | Stay on `historical_observation` until a modern archive arrives |

## Final production retrain gate

Only when:

1. Longer genuine hourly archive dropped in / configured via `raw_pollution_override`
2. Validation + leakage tests green
3. Forecast-aware weather aligned where available
4. `python run_pipeline.py --retrain` promotion decision improves validation MAE
5. Update `reports/FINAL_MODEL_REPORT.md` with measured numbers only

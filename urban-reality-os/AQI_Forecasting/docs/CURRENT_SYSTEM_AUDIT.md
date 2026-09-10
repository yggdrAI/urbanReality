# Current System Audit — Delhi NCR 72-Hour AQI Forecasting

**Audit date:** 2026-09-11  
**Scope:** Full repository inspection only. **No code was modified for this audit.**  
**Workspace:** `AQI_Forecasting/`

This document states what exists, what works, what is incomplete, what is incorrect, and what needs improvement. Claims about data coverage and metrics refer to artifacts present on disk at audit time.

---

## 1. Executive summary

The project is a modular end-to-end system (ingestion → features → train/evaluate → forecast → FastAPI → Streamlit) with multi-factor modules (FIRMS, regional transport, traffic/industry/construction/dust proxies), ablation A–D, SHAP group importance, and conformal-style intervals.

It is **not** yet a production-grade operational forecasting platform. The largest scientific gaps are:

1. **Training pollution file is truncated** (ends 2019-02-23; Excel row limit; zero missingness / implausible bundled meteorology documented).
2. **Training uses reanalysis/archive weather at time t**, not weather *forecasts* that would have been available at t (optimistic bias for 72 h operational skill).
3. **Inference fetches Open-Meteo forecasts but does not inject them into model features** (dead path).
4. **`firms_coverage_flag`** — **FIXED (2026-09-11):** flag is 1 only inside temporal coverage windows (`data/raw/fires/firms_coverage.json`), not merely because any FIRMS row exists for a station.
5. **No durable cache/DB**, no `/api/v1` freshness layer, walk-forward unused in selection, Optuna not run by default, no ensemble, no pollutant-first pipeline, no formal leakage audit doc/test suite beyond basic lag/roll checks.

Ablation already shows **Model C (regional) beat Model D (full external)** on validation — the system can report negative results honestly when implemented correctly.

---

## 2. Repository map (what exists)

| Area | Paths |
| --- | --- |
| Config | `config/config.yaml`, `locations.yaml`, `factor_availability.yaml` |
| Ingestion | `src/data_collection.py`, `src/download/*` |
| Validation / preprocess | `src/data_validation.py`, `src/preprocessing.py` |
| AQI | `src/aqi_calculator.py` |
| Factors | `src/factors/*` |
| Features | `src/feature_engineering.py` |
| Train / tune / eval | `src/train.py`, `src/tune.py`, `src/evaluate.py`, `src/ablation.py`, `src/baselines.py`, `src/splits.py` |
| Forecast / XAI / scenarios | `src/forecast.py`, `src/explainability.py`, `src/scenarios.py` |
| Pipeline | `src/pipeline.py` (`python -m src.pipeline`) — **no** root `run_pipeline.py` |
| API | `api/app.py`, `api/schemas.py` |
| Dashboard | `dashboard/app.py`, `dashboard/components/map.py` |
| Tests | `tests/test_*.py` (6 files) |
| Docs | `docs/*.md`, `reports/final_report.md` |
| Data | `data/raw/`, `data/processed/`, `data/external/` |
| Models | `models/trained/*.joblib`, `models/registry/registry.json` |

Legacy / parallel scripts (older ERA5 path): `src/processing/process_*.py`, `src/download/download_era5*.py` — not the default pipeline.

---

## 3. Component-by-component audit

### 3.1 Data ingestion

| | |
| --- | --- |
| **Exists** | `load_historical_pollution()` CSV loader; Open-Meteo archive/forecast; CPCB `data.gov.in` realtime; OpenAQ locations; FIRMS download; optional ERA5/FIRMS scripts |
| **Works** | CSV + Open-Meteo archive merge used in processed hourly table (`weather_source=open_meteo` for all rows). FIRMS Oct–Nov 2018 download succeeded (~81k raw / ~78k after confidence filter) |
| **Incomplete** | No automated multi-year CAAQMS archive ingest; CPCB API is snapshot-only; OpenAQ not used for training history; no ingestion job scheduler |
| **Incorrect** | Filename `delhi_ncr_all_stations_2016_2026.csv` implies 2026; actual max timestamp **2019-02-23** |
| **Improve** | Prefer longer real hourly archives; separate live vs historical ingest contracts; rate-limit + persist raw pulls with `retrieved_at` |

**Verified raw coverage (audit measurement):**

- Rows: **1,048,575** (Excel max — truncation risk)
- Stations: **38**
- Range: **2016-01-01 → 2019-02-23** (Asia/Kolkata after localization)
- Regions in `locations.yaml`: Delhi, Noida, Greater Noida, Ghaziabad, Gurugram, Faridabad

---

### 3.2 Pollution datasets

| | |
| --- | --- |
| **Exists** | Bundled hourly concentrations + `cpcb_aqi`; processed `hourly_station.parquet` |
| **Works** | Pipeline loads, validates, interpolates limited gaps, computes capped CPCB AQI |
| **Incomplete** | Pb absent; no official multi-year CPCB bulk; live station IDs ≠ training IDs |
| **Incorrect / risky** | Zero missingness; uncapped source AQI often >500; bundled weather columns implausible (documented in DQ report) |
| **Improve** | Build on real coverage only; never claim 2016–2026; treat file as short historical extract |

---

### 3.3 Weather integration

| | |
| --- | --- |
| **Exists** | Open-Meteo archive (training merge); Open-Meteo forecast fetch at inference; ERA5 download scripts; PBL from bundled column / ERA5 scripts |
| **Works** | 100% Open-Meteo coverage on processed hourly table at audit time |
| **Incomplete** | **No forecast-aware training/validation**; no Historical Forecast API archive; PBL not systematically from ERA5 in default path |
| **Incorrect for ops** | Models trained as if future meteorology at horizon were known (reanalysis at t used as features; horizon weather not modeled with as-of forecasts) |
| **Critical bug/gap** | ~~`src/forecast.py` fetches `weather_fc` but never applies matched forecast rows~~ **FIXED (2026-09-11):** `apply_forecast_weather_to_features` injects forecast into the training weather schema before `predict` (`docs/WEATHER_MODES.md`). |
| **Improve** | Distinguish HISTORICAL OBSERVATION / HISTORICAL WEATHER FORECAST / CURRENT WEATHER FORECAST; train or evaluate with forecast-available covariates |

---

### 3.4 FIRMS / stubble burning

| | |
| --- | --- |
| **Exists** | `src/factors/fires.py`, download module, radius counts, lookbacks, upwind FRP weights, `fire_influence_index` |
| **Works** | 2018 stubble season on disk; ~5.7% of model-table rows have nonzero `fire_influence_index` (plausible for Oct–Nov-only fires) |
| **Incomplete** | Only 2018 Oct–Nov (PARTIALLY_AVAILABLE); not aligned to full 2016–early-2019 pollution span |
| **Incorrect** | **`firms_coverage_flag` mean = 1.0** on model table: flag set to 1 for **all** hours of a station if FIRMS rows exist anywhere for that station (`feats["firms_coverage_flag"] = 1.0`), contradicting docs that missing coverage must be 0. Zero fire counts outside Oct–Nov are therefore confusable with “observed no fires” |
| **Improve** | Coverage = 1 only inside downloaded FIRMS date windows; extend FIRMS years; keep seasonal proxies labelled PROXY |

---

### 3.5 Traffic

| | |
| --- | --- |
| **Exists** | `src/factors/traffic.py`; `*_proxy` naming; road density YAML |
| **Works** | Proxies build; labelled PROXY in availability registry |
| **Incomplete** | No investigation artifact proving absence of historical traffic APIs beyond docs claim; no actual volume/speed ingest |
| **Incorrect** | None if always labelled proxy — **do not present as measured traffic** |
| **Improve** | Formal “traffic data search” note; keep ACTUAL vs PROXY metadata in feature catalog / model registry |

---

### 3.6 Industry / construction / dust

| | |
| --- | --- |
| **Exists** | YAML site/corridor lists; distance/density/upwind; dust dry-spell + risk proxy |
| **Works** | Features present in multifactor assembly |
| **Incomplete** | Static proxies; no emission inventories; no satellite AOD; no live construction |
| **Incorrect** | Using legacy Badarpur site with reduced weight is OK if documented; must not be described as current emissions |
| **Improve** | Optional OSM/industrial land layers; AOD only if temporally appropriate |

---

### 3.7 Regional transport

| | |
| --- | --- |
| **Exists** | `regional_transport.py`: neighbour IDW AQI, upwind PM/AQI, gradient; wind + bearing |
| **Works** | Runs in pipeline; ablation C won with these features |
| **Incomplete** | Only stations in training file; no external upwind cities beyond NCR set; contemporaneous neighbour assumption |
| **Incorrect** | None major if timestamps are co-temporal and leakage-safe |
| **Improve** | Document max distance/tolerance; stress-test when wind missing |

---

### 3.8 Dispersion / PBL

| | |
| --- | --- |
| **Exists** | Stagnation / strong dispersion / night inversion proxies; optional `pbl_height` |
| **Works** | Derived indicators attached |
| **Incomplete** | Default path relies on bundled PBL (suspect quality) more than fresh ERA5 BLH |
| **Improve** | Prefer Open-Meteo/ERA5 BLH with availability flag |

---

### 3.9 Feature engineering

| | |
| --- | --- |
| **Exists** | Lags 1–72 primary; rolling mean/std/min/max/median; calendar + cyclical; multifactor assemble; interactions; feature catalog JSON |
| **Works** | Fast 6-station model table at audit: **165,565 × 383**; production registry lists **365** features |
| **Incomplete** | Feature explosion risk; limited selection/regularization beyond tree defaults |
| **Improve** | Group-aware selection; cap interactions; persist group labels in catalog |

---

### 3.10 AQI calculation

| | |
| --- | --- |
| **Exists** | CPCB breakpoints, sub-index, max rule, categories, tests |
| **Works** | Unit tests pass; Indian NAQI (not US EPA) |
| **Incomplete** | Hourly nowcast vs official 24h/8h averaging documented but not dual-tracked in API |
| **Improve** | Optional official rolling-average AQI path for reporting vs hourly model target |

---

### 3.11 Training / validation / HPO

| | |
| --- | --- |
| **Exists** | Chronological 70/15/15; baselines; HGB/RF/XGB/LGBM; LSTM optional off; Optuna in `tune.py`; registry JSON; retrain gate in pipeline |
| **Works** | Models train; production family selected on valid h=1 MAE (xgboost at last run) |
| **Incomplete** | `walk_forward_splits` **helper unused** in train/eval; Optuna **not run** (`models/best_params.json` says not_run); RF subsampled; CatBoost optional not installed |
| **Incorrect** | Presenting demo MAE as operational CPCB skill would be wrong (smooth/truncated series) |
| **Improve** | Walk-forward + regime slices; run Optuna on train/valid only; enrich registry |

---

### 3.12 Forecasting

| | |
| --- | --- |
| **Exists** | Direct horizons {1,6,12,24,48,72} + recursive fill; 72 hourly outputs; conformal residual widths |
| **Works** | `forecasts.csv/json` generated (432 rows for 6 stations × 72 at last run) |
| **Incomplete** | No multi-output comparison; no pollutant-first→AQI path; recursive only updates `aqi` feature weakly |
| **Incorrect / gap** | Weather forecast unused in predict; intervals are residual quantiles — OK if not called “confidence” |
| **Improve** | Forecast-aware features; compare architectures on validation |

---

### 3.13 SHAP / explainability

| | |
| --- | --- |
| **Exists** | Global SHAP + native importance; **group_importance_pct** from trained model; anti-causation language |
| **Works** | `reports/explainability/*` populated |
| **Incomplete** | No local/per-forecast SHAP API for each of 72 hours; group map sample truncated |
| **Improve** | Local explanation endpoint for origin + selected horizon |

---

### 3.14 Uncertainty

| | |
| --- | --- |
| **Exists** | Split conformal absolute residual quantile (~90%); lower/upper in forecasts |
| **Works** | Dashboard fills interval |
| **Incomplete** | Quantile regression configured but not implemented; no horizon-calibrated conformal beyond nearest-horizon interpolation |
| **Improve** | Document coverage claim; optional quantile models |

---

### 3.15 Ablation

| | |
| --- | --- |
| **Exists** | A/B/C/D via `src/ablation.py`; CSV/HTML/selection JSON |
| **Works** | Last winner: **`C_plus_regional`** (mean valid MAE slightly better than D) |
| **Incomplete** | Ablation uses HGB only (not production XGB family); not regime-sliced |
| **Improve** | Align ablation learner with production; keep honest “D not better” reporting |

---

### 3.16 API

| | |
| --- | --- |
| **Exists** | FastAPI: `/health`, `/locations`, `/current`, `/forecast`, `/forecast/{location}`, `/predict`, `/model-info`, `/metrics`, `/features`, `/factors/availability`, `/explainability/groups`, `/ablation`, `/scenarios` |
| **Works** | Smoke-tested previously; Pydantic schemas for core types |
| **Incomplete** | **No `/api/v1` prefix**; missing `/stations`, `/pollutants`, `/weather`, `/fire-activity`, `/regional-transport`; no freshness/age fields; CPCB called without durable cache |
| **Incorrect** | `/current` may return historical last row if live CPCB fails — labelled, but easy to misread as live |
| **Improve** | Versioned API + ingestion→cache→serve; expose staleness |

---

### 3.17 Dashboard

| | |
| --- | --- |
| **Exists** | Streamlit: AQI, 72h chart, pollutants, weather, map, SHAP, **group importance**, availability, ablation, scenarios |
| **Works** | Reads processed artifacts |
| **Incomplete** | No dedicated fire/regional panels from live features; Streamlit `@st.cache_data` only (not shared API cache); limited freshness UI |
| **Improve** | Consume API only (Phase 24 architecture); show source status badges |

---

### 3.18 Database / cache

| | |
| --- | --- |
| **Exists** | Parquet/CSV/JSON on disk; in-memory forecast weather_cache; Streamlit cache |
| **Works** | Artifact persistence |
| **Incomplete** | **No SQLite/Redis/DB**; no TTL policy for CPCB/Open-Meteo/FIRMS; no `retrieved_at` store |
| **Improve** | Lightweight SQLite or parquet cache tables with TTL + stale flags |

---

### 3.19 Tests

| | |
| --- | --- |
| **Exists** | AQI, features leakage toys, preprocessing TZ, forecast schema, API smoke, multifactor geometry/groups/ablation columns |
| **Works** | 28 tests passed at last full run |
| **Incomplete** | No automated **future-leakage** matrix test; no FIRMS coverage-flag test; no API failure/cache tests; no timezone edge cases for FIRMS |
| **Improve** | Expand per Phase 33 |

---

### 3.20 Security

| | |
| --- | --- |
| **Exists** | `.env` gitignored; `.env.example`; keys via env |
| **Works** | Keys not in source modules |
| **Risk** | Local `.env` present on developer machine (expected); ensure never committed; avoid logging secrets |
| **Improve** | Secret scan in CI; redact logs |

---

### 3.21 Pipeline / retraining

| | |
| --- | --- |
| **Exists** | `python -m src.pipeline` stages; `--retrain` keeps production if valid MAE worse |
| **Works** | End-to-end fast path |
| **Incomplete** | No root `run_pipeline.py`; stages not all independently CLI-clean; candidate vs production promotion thin |
| **Improve** | Explicit stage CLI + promotion report |

---

## 4. Data quality findings (must drive design)

| Check | Result |
| --- | --- |
| Start | 2016-01-01 |
| End | **2019-02-23 18:00** (not 2026) |
| Rows | 1,048,575 |
| Stations | 38 across 6 NCR locations |
| Missingness | 0% in raw file (suspicious) |
| FIRMS overlap | Mostly Oct–Nov 2018 |
| Fast training subset | 6 stations (disk/runtime) |
| Preferred future dataset | Multi-year hourly real CAAQMS-like archive — **not currently in repo** |

---

## 5. Scientific honesty flags (already partially documented)

- Demo MAE barely growing with horizon → series likely oversmooth / pre-filled.
- Ablation: **C > D** on validation → external proxies/fires (partial) did not clearly help.
- Group importance: pollution-dominated; stubble ~0% on split where FIRMS rarely active.
- Traffic/industry/construction are **PROXY**.
- Do not call conformal intervals “confidence” without definition.

---

## 6. Priority defect list (for upgrade plan)

| Priority | Issue |
| ---: | --- |
| P0 | Forecast weather not injected into model features at predict time |
| P0 | `firms_coverage_flag` semantics wrong |
| P0 | Do not expand claims beyond real date coverage |
| P1 | Forecast-aware validation / historical forecast weather |
| P1 | API cache + freshness + `/api/v1` surface |
| P1 | Formal leakage audit + automated test |
| P2 | Walk-forward + error analysis by regime |
| P2 | Optuna actually run; registry enrichment |
| P2 | Pollutant-first experiment; ensemble if validated |
| P3 | Dashboard consume API; root `run_pipeline.py` |

---

## 7. What should be reused (do not rewrite)

- `src/aqi_calculator.py` + tests  
- Chronological split + baselines  
- Multifactor package structure (`src/factors/`)  
- Ablation framework and honest winner selection  
- SHAP group importance + anti-causation copy  
- Scenario module labelling  
- Locations/config YAML pattern  
- Direct+recursive forecast skeleton (fix weather path)  
- Data quality HTML approach  

---

## 8. Audit conclusion

The codebase is a **strong student/SIH foundation** with real multi-factor plumbing and honest documentation of proxies and data limits. It is **not** yet a rigorously forecast-aware, cache-backed, leakage-certified production forecasting service.

Next deliverable (no code until reviewed): `docs/UPGRADE_PLAN.md`.

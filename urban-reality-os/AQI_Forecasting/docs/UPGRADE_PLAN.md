# Upgrade Plan — Delhi NCR 72-Hour AQI Forecasting

**Status:** P0 complete (FIRMS coverage + forecast weather injection). Next phases await sequential implementation per this plan.  
**Based on:** `docs/CURRENT_SYSTEM_AUDIT.md`  
**Principle:** Reuse working components; fix P0 defects; add missing rigor; never fabricate data or metrics.

### P0–P1 completion notes

| Item | Status |
| --- | --- |
| `firms_coverage_flag` + forecast weather injection | Done |
| Leakage audit + spike tests | Done |
| SQLite cache + `/api/v1` | Done |
| Walk-forward + `reports/walk_forward.csv` | Done |
| Error analysis + `reports/error_analysis.csv` | Done |
| Optuna on train/valid → `models/best_params.json` | Done (4-trial demo run; re-run with `--trials 12` for fuller search) |
| `run_pipeline.py` stage CLI | Done |
| Pollutant pathway experiment | Done — winner `pollutant_then_aqi` on INTERIM HGB (not auto-promoted) |
| Ensemble | Done — **not promoted** (no test improvement) |
| Dashboard freshness / fire / regional / PROXY traffic | Done |
| `reports/FINAL_MODEL_REPORT.md` | Done (explicitly INTERIM) |
| Local SHAP / forecast drivers | Done — `explain_local` + `/api/v1/explainability/local` |
| Phase 36 smoke script | Done — `scripts/phase36_smoke.py` |
| README refresh | Done |
| Final production retrain | **Deferred** until longer pollution archive is supplied and validated |
| Forecast-aware weather APIs | Client + probe done; **UNAVAILABLE** for INTERIM 2016–2019 span (APIs ~2021/2024+) |
| Promotion gates | `src/promotion.py` + `reports/promotion_decision.json` |
| Phase 36 checklist | `docs/PHASE36_VALIDATION_CHECKLIST.md` |
| Traffic status doc | `docs/TRAFFIC_DATA_STATUS.md` |

---

## 1. Goals

Upgrade the **existing** system into a scientifically defensible, production-shaped SIH/final-year platform:

- Real coverage honesty  
- Forecast-aware weather where practical  
- Correct FIRMS coverage semantics  
- Durable cache + API freshness  
- Leakage audit + automated tests  
- Walk-forward / error analysis / stronger selection  
- Preserve ablation honesty (C may still beat D)

**Non-goals:** Full rewrite; inventing traffic/fire/AQI accuracy; deep learning for show.

---

## 2. Current implementation (short)

Working spine: CSV + Open-Meteo → preprocess/AQI → multifactor features → chrono train → direct/recursive 72h forecast → FastAPI + Streamlit → ablation/SHAP/scenarios.

See audit for per-component detail.

---

## 3. Problems (ordered)

| ID | Problem | Impact |
| --- | --- | --- |
| P0-1 | Weather forecast fetched but not used in `predict` | Ops forecasts ignore meteorology path |
| P0-2 | `firms_coverage_flag` always 1 if any fires | Zeros misread as “no fire observed” |
| P0-3 | Pollution file ≠ 2016–2026 | False historical claims |
| P1-1 | Train/eval use archive weather as if known | Optimistic 72h skill |
| P1-2 | No API cache / freshness / v1 surface | Not production API architecture |
| P1-3 | No formal leakage doc + strong tests | SIH viva risk |
| P2-1 | Walk-forward unused; no error_analysis | Weak robustness story |
| P2-2 | Optuna unused; thin registry | Incomplete HPO story |
| P2-3 | No pollutant-first / ensemble experiments | Incomplete methodology comparison |
| P3-1 | Dashboard not API-only; no `run_pipeline.py` | UX/ops polish |

---

## 4. Proposed target architecture

```
External APIs (CPCB, Open-Meteo, FIRMS, OpenAQ)
        ↓
Ingestion jobs (src/data_collection + downloaders)
        ↓
Validation (data_validation)
        ↓
Cache / store (NEW: data/cache or sqlite — TTL + retrieved_at)
        ↓
Feature engine (feature_engineering + factors)
        ↓
Models (train / tune / ablation / promote)
        ↓
FastAPI /api/v1/*  (read cache + model artifacts)
        ↓
Dashboard (prefer API client)
```

Weather modes (explicit in config + metadata):

| Mode | Use |
| --- | --- |
| `historical_observation` | Reanalysis/archive for EDA / optional research models |
| `historical_forecast` | As-of forecasts for train/validation when obtainable |
| `current_forecast` | Live Open-Meteo forecast at inference |

Production evaluation path must prefer forecast-available inputs.

---

## 5. Phase-by-phase plan (maps to user phases)

### Phase A — Data quality & coverage (user Phases 2)

**Changes**

- Enforce coverage metadata in config/reports from measured min/max.  
- Optional: document how to attach a longer real archive when available (no fake extension).  
- Keep DQ report; fix any claim that contradicts measured dates.

**Files**

- Modify: `src/data_validation.py`, `docs/DATA_SOURCES.md`, `reports/final_report.md` (later)  
- Create: `data/processed/coverage_manifest.json` (generated)

**Data required:** Existing CSV; optionally user-supplied longer CAAQMS extract  
**Risk:** Disk limits on F: for larger archives  

---

### Phase B — Weather forecast-aware path (Phases 3, 14)

**Changes**

1. Fix inference: merge Open-Meteo **forecast** variables into origin/horizon feature row before predict.  
2. Add optional Open-Meteo **Historical Forecast** (or Previous Runs) download for a validation window.  
3. Train dual comparison if data allows:  
   - Model_obs: archive weather (current)  
   - Model_fc: forecast-available weather  
4. Document which is production.

**Files**

- Modify: `src/forecast.py`, `src/data_collection.py`, `src/train.py`, `config/config.yaml`, `docs/MODELING.md`  
- Create: `src/weather_modes.py`, `docs/WEATHER_MODES.md`

**Dependencies:** `requests` (existing); Open-Meteo Historical Forecast API  
**Risk:** Historical forecast availability/date limits; more disk  

---

### Phase C — FIRMS coverage fix + alignment (Phase 4)

**Changes**

- Set `firms_coverage_flag=1` only for timestamps inside downloaded FIRMS windows; else 0 (counts NaN or 0 with flag).  
- Extend downloads for all stubble seasons overlapping pollution span (2016–2018).  
- Unit tests for coverage semantics + upwind geometry.

**Files**

- Modify: `src/factors/fires.py`, `src/download/download_firms.py`, `tests/test_multifactor.py`  
- Create: `tests/test_firms_coverage.py`

**Data:** `NASA_FIRMS_MAP_KEY`; more FIRMS parquet chunks  
**Risk:** API throttling; large fire tables  

---

### Phase D — Regional / spatial / factors polish (Phases 5–12)

**Changes**

- Keep regional transport; add tests for wind gating.  
- Traffic: add `feature_kind: PROXY|ACTUAL` in catalog; short research note in docs (no fabrication).  
- Industry/construction/dust: keep proxies; optional interactions already present — apply selection cap.  
- Interaction allowlist in config to avoid explosion.

**Files**

- Modify: `src/factors/*`, `src/feature_engineering.py`, `src/factors/assemble.py`, `docs/MULTI_FACTOR.md`  
- Create: `docs/TRAFFIC_DATA_STATUS.md`

---

### Phase E — Leakage audit (Phase 13)

**Changes**

- Write `docs/DATA_LEAKAGE_AUDIT.md` after code review of lags/rolls/regional/FIRMS/weather/scaling/tuning.  
- Automated test: construct toy series with unique future spike; assert feature at t ignores t+k.

**Files**

- Create: `docs/DATA_LEAKAGE_AUDIT.md`, `tests/test_leakage.py`  
- Modify: none unless leaks found  

---

### Phase F — Forecasting architecture & pollutant-first (Phases 14–15)

**Changes**

- Compare on validation: direct-only vs recursive vs hybrid (existing hybrid).  
- Optional experiment: predict PM2.5/PM10 (and others if dense) → CPCB AQI; compare to direct AQI.  
- Select via validation metrics; document in MODELING.

**Files**

- Modify: `src/train.py`, `src/forecast.py`, `src/evaluate.py`  
- Create: `src/pollutant_pathway.py`, `reports/pathway_comparison.csv` (generated)

**Risk:** Extra training time; missing pollutants  

---

### Phase G — Models, ensemble, HPO, walk-forward (Phases 16–19)

**Changes**

- Keep baselines + trees; LSTM remains opt-in.  
- Ensemble (XGB+LGBM[+CatBoost]) with **validation-learned weights**; promote only if test/walk-forward improves.  
- Run Optuna on train/valid; write real `models/best_params.json`.  
- Implement walk-forward evaluation report (use existing `walk_forward_splits`).  
- Regime slices: winter, stubble window, high wind, rain, severe AQI.

**Files**

- Modify: `src/tune.py`, `src/train.py`, `src/evaluate.py`, `src/splits.py`, `src/pipeline.py`  
- Create: `src/ensemble.py`, `reports/walk_forward.csv`, `reports/error_analysis.csv`

---

### Phase H — Ablation, error analysis, XAI, uncertainty (Phases 20–23)

**Changes**

- Keep ablation; optionally run with production family.  
- Error analysis CSV + plots by horizon/season/category/fire flag.  
- Local SHAP for latest forecast origin.  
- Keep conformal; clarify naming (`prediction_interval_90`); optional quantile model later.

**Files**

- Modify: `src/ablation.py`, `src/explainability.py`, `src/forecast.py`, `src/visualize.py`, `api/app.py`, `dashboard/app.py`  
- Create: `src/error_analysis.py`

---

### Phase I — API v1, cache, freshness, failures (Phases 24–28)

**Changes**

- Introduce `/api/v1/...` routes (keep old routes as deprecated aliases temporarily).  
- Add endpoints: stations, pollutants, weather, fire-activity, regional-transport.  
- Cache layer with TTL (e.g. pollution 15–30 min, weather forecast 30–60 min, FIRMS 1–3 h).  
- Every payload: `source`, `retrieved_at`, `observation_time`, `data_age_seconds`, `status` (`fresh|stale|unavailable|proxy`).  
- On API failure: serve cache if valid; else explicit error/stale — never fabricate.

**Files**

- Modify: `api/app.py`, `api/schemas.py`, `docs/API.md`  
- Create: `src/cache_store.py`, `api/v1/router.py` (or package), `tests/test_api_cache.py`

**Dependencies:** possibly `diskcache` or stdlib `sqlite3` only (prefer stdlib)  

---

### Phase J — Dashboard (Phase 29–30)

**Changes**

- Prefer FastAPI for live panels; keep scenarios labelled MODEL SCENARIOS.  
- Show fire activity, regional transport, freshness badges, uncertainty.

**Files**

- Modify: `dashboard/app.py`, `dashboard/components/*`

---

### Phase K — Pipeline CLI, retrain, tests, security, final report (Phases 31–37)

**Changes**

- Add root `run_pipeline.py` wrapping `src.pipeline` with stage flags.  
- Strengthen promotion: compare candidate vs production on validation + selected walk-forward fold.  
- Expand tests; secret hygiene check.  
- Write `reports/FINAL_MODEL_REPORT.md` **only with measured numbers** after runs.

**Files**

- Create: `run_pipeline.py`, `reports/FINAL_MODEL_REPORT.md` (after execution)  
- Modify: `src/pipeline.py`, `tests/*`, `.gitignore` if needed  

---

## 6. Files to modify (summary)

| File | Why |
| --- | --- |
| `src/forecast.py` | Inject forecast weather; interval naming |
| `src/factors/fires.py` | Coverage flag semantics |
| `src/data_collection.py` | Historical forecast weather; cache-friendly fetches |
| `src/feature_engineering.py` | Feature kind metadata; interaction allowlist |
| `src/train.py` / `evaluate.py` / `tune.py` | Walk-forward, ensemble hooks, HPO artifacts |
| `src/pipeline.py` | Stages, promotion, weather mode |
| `api/app.py` / `schemas.py` | v1 + freshness |
| `dashboard/app.py` | API-first panels |
| `config/config.yaml` | Weather modes, TTLs, interaction allowlist |
| Docs listed above | Honesty + methodology |

## 7. Files to create (summary)

| File | Purpose |
| --- | --- |
| `docs/DATA_LEAKAGE_AUDIT.md` | Leakage certification |
| `docs/WEATHER_MODES.md` | Obs vs forecast distinction |
| `docs/TRAFFIC_DATA_STATUS.md` | Actual vs proxy |
| `src/cache_store.py` | TTL cache |
| `src/weather_modes.py` | Mode helpers |
| `src/ensemble.py` | Optional ensemble |
| `src/error_analysis.py` | Regime errors |
| `src/pollutant_pathway.py` | Optional pollutant→AQI |
| `tests/test_leakage.py` | Future-spike proof |
| `tests/test_firms_coverage.py` | Coverage flag |
| `tests/test_api_cache.py` | Stale/fallback |
| `run_pipeline.py` | Root entrypoint |
| `reports/FINAL_MODEL_REPORT.md` | Post-run only |

**Do not recreate:** AQI calculator, factor package layout, ablation framework, scenario labelling, locations YAML.

---

## 8. Dependencies

**Already present:** pandas, sklearn, xgboost, lightgbm, optuna, shap, fastapi, streamlit, requests, pyyaml, …

**Maybe add:** none required if using stdlib `sqlite3`; optional `diskcache` for simplicity.

**External keys:** `DATA_GOV_API_KEY`, `NASA_FIRMS_MAP_KEY`, `OPENAQ_API_KEY` (optional), Open-Meteo (usually keyless).

---

## 9. Data required

| Dataset | Need |
| --- | --- |
| Existing pollution CSV | Continue with measured 2016–2019-02-23 coverage |
| Longer real hourly archive | Preferred if user can supply — not invented |
| Open-Meteo archive | Already used |
| Open-Meteo forecasts / historical forecasts | For P0/P1 weather fix |
| FIRMS 2016–2018 stubble seasons | Align fires to training span |
| Proxy YAMLs | Keep |

---

## 10. Expected outputs (after implementation runs)

| Output | Content |
| --- | --- |
| `reports/data_quality_report.html` | Updated coverage truth |
| `reports/ablation_comparison.csv` | A–D horizons |
| `reports/walk_forward.csv` | Fold metrics |
| `reports/error_analysis.csv` | Regime errors |
| `reports/pathway_comparison.csv` | Direct AQI vs pollutant→AQI (if run) |
| `reports/explainability/*` | Global + group + local |
| `models/registry/*` | Versioned promotion |
| `reports/FINAL_MODEL_REPORT.md` | Measured results only |
| API `/api/v1/*` | Freshness-aware JSON |
| `pytest` green | Including leakage + coverage |

---

## 11. Risks

| Risk | Mitigation |
| --- | --- |
| Disk full on F: | Fast subset; zstd parquet; incremental FIRMS years |
| Historical forecast API limits | Document PARTIALLY_AVAILABLE; fall back with flag |
| Longer pollution data unavailable | Stay on real short span; no fake years |
| Ensemble/HPO time | Optuna trial caps; ensemble optional |
| Breaking dashboard | Keep backward-compatible API aliases |

---

## 12. Implementation order (after approval)

1. **P0 fixes:** FIRMS coverage + forecast feature injection (no new claims)  
2. Leakage audit doc + `test_leakage.py`  
3. Cache + `/api/v1` freshness  
4. Weather modes / historical forecast experiment  
5. Walk-forward + error analysis + Optuna  
6. Pollutant pathway + ensemble (only if validated)  
7. Dashboard API consumption  
8. `run_pipeline.py` + FINAL_MODEL_REPORT from real runs  
9. Full Phase 36 validation checklist  

Test after each major step (`pytest` + targeted smoke).

---

## 13. Review gate (STOP)

Per instructions: **no further code modification until this plan and `docs/CURRENT_SYSTEM_AUDIT.md` are reviewed.**

Please confirm:

1. Approve P0 order (FIRMS coverage + forecast injection first)?  
2. Accept stdlib SQLite cache vs in-memory/diskcache?  
3. Is a longer pollution archive available, or stay on 2016–2019-02-23 extract?  
4. Should `/api/v1` replace or alias existing routes?

After approval, implement phase-by-phase as above.

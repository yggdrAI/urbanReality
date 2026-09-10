# FINAL MODEL REPORT (INTERIM)

**Status:** `DEVELOPMENT_INTERIM`  
**Date:** 2026-09-11  
**Important:** This is **not** a claim of final operational 72-hour forecasting skill.  
The pollution extract covers **2016-01-01 → 2019-02-23** (filename implies 2026; that is incorrect).  
Production models must be retrained only after a longer **validated** Delhi-NCR archive is supplied.

---

## 1. Dataset

| Field | Value |
| --- | --- |
| Period | 2016-01-01 – 2019-02-23 (Asia/Kolkata) |
| Stations used (fast / current model table) | 6 (one per NCR city): DEL_AV, NOIDA_62, GR_NOIDA_KP3, GZB_VAS, GUR_51, FAR_30 |
| Stations in raw file | 38 across Delhi, Noida, Greater Noida, Ghaziabad, Gurugram, Faridabad |
| Pollutants | pm25, pm10, no2, so2, co, o3, nh3 (+ CPCB AQI recalculated 0–500) |
| Rows (model table) | 165,565 |
| Data role | DEVELOPMENT_INTERIM |

Known limitations: Excel truncation; zero missingness (pre-filled); implausible bundled meteorology replaced by Open-Meteo archive for training.

---

## 2. Weather

| Mode | Use |
| --- | --- |
| Historical observation (Open-Meteo archive) | Training / walk-forward / ablation (current) |
| Current forecast (Open-Meteo) | Inference feature injection (`docs/WEATHER_MODES.md`) |
| Historical forecast as-of t | Not yet used for training |

---

## 3. FIRMS / stubble

| Field | Value |
| --- | --- |
| Coverage | Primarily Oct–Nov 2018 (`data/raw/fires/firms_coverage.json`) |
| `firms_coverage_flag` | 1 only inside coverage windows; 0 = unknown, not observed-zero |
| Status | PARTIALLY_AVAILABLE |

---

## 4. Traffic / industry / construction / dust

| Factor | Status |
| --- | --- |
| Traffic | **PROXY** (`*_proxy`, rush-hour / road density) — not measured volumes |
| Industry | **PROXY** (static sites YAML) |
| Construction | **PROXY** (corridor YAML) |
| Dust | PARTIALLY_AVAILABLE (weather-derived dry/wind risk) |

---

## 5. Regional transport

Wind-gated inverse-distance weighting of neighbouring stations in the same hourly table (contemporaneous). Features: `upwind_aqi`, `upwind_pm25`, `upwind_pm10`, `neighbor_aqi_idw`, gradient.

---

## 6. Model architecture (production registry)

| Field | Value |
| --- | --- |
| Production family | XGBoost (from chronological validation h=1 MAE at last train) |
| Horizons | Direct {1,6,12,24,48,72} + recursive fill |
| Split | Chronological 70 / 15 / 15 |
| Uncertainty | Split conformal absolute residual quantile (~90% target on validation-like data) |
| Ensemble | **Not promoted** — validation weights collapsed to XGBoost; h=1 test MAE did not improve |

---

## 7. Metrics (INTERIM — do not cite as operational)

### Chronological test (production family, `error_analysis.csv`)

| Horizon | MAE | RMSE | R² | n |
| ---: | ---: | ---: | ---: | ---: |
| 1 | ~5.65 | ~10.77 | ~0.969 | ~24.8k |
| 6 | ~5.70 | ~10.78 | ~0.969 | ~24.8k |
| 12 | ~5.80 | ~11.12 | ~0.967 | ~24.8k |
| 24 | ~5.83 | ~11.27 | ~0.966 | ~24.7k |
| 48 | ~5.81 | ~11.17 | ~0.967 | ~24.5k |
| 72 | ~5.89 | ~11.38 | ~0.965 | ~24.4k |

Error barely grows with horizon on this extract — consistent with an oversmooth / pre-filled series. **Treat with caution.**

### Walk-forward (fold-mean HGB, `walk_forward_summary.csv`)

HGB MAE ~6.8 (h=1) → ~7.3 (h=72) across 3 folds; still beats short-horizon persistence on average.

### Ablation (validation winner preserved)

**Winner: `C_plus_regional`** (mean valid MAE slightly better than `D_full_external`).  
Full external proxies/fires did **not** clearly win. Not manipulated.

### Pathway comparison (`pathway_comparison.csv`)

Under compact HGB on this extract, **pollutant-then-AQI (pm25+pm10)** beat **direct AQI** on validation (and test) MAE.  
Example h=1: pollutant valid MAE ~7.08 vs direct ~8.13; test ~5.33 vs ~5.64.  
**Not auto-promoted to production** (pending longer archive + forecast-aware retrain). Unpredicted pollutants fall back to origin-time concentrations (known at t).

### Optuna (train/valid only, 4 trials)

LightGBM best valid MAE ~8.33; XGBoost ~8.35. Params in `models/best_params.json`. Not auto-applied to production.

---

## 8. Uncertainty

Lower/upper bounds = prediction ± conformal residual quantile from validation.  
These are **prediction intervals**, not calibrated “confidence %” unless coverage is re-verified.

---

## 9. Limitations

1. Short / truncated pollution history.  
2. Training weather = archive observation, not historical forecast as-of t.  
   Open-Meteo Previous Runs / Historical Forecast APIs are reachable for **recent** years  
   but do **not** overlap this extract (`reports/forecast_aware_weather_status.json`).  
3. FIRMS only partially overlapping.  
4. Traffic/industry/construction are proxies (`docs/TRAFFIC_DATA_STATUS.md`).  
5. Suspiciously flat horizon error curve.  
6. Live CPCB requires `DATA_GOV_API_KEY`; otherwise `/current` returns historical last row, labelled.

---

## 10. How to reproduce

```bash
python run_pipeline.py --stage walk_forward --stage error_analysis
python run_pipeline.py --stage pathway --stage ensemble
python run_pipeline.py --stage tune --trials 12
pytest -q
uvicorn api.app:app --port 8000
streamlit run dashboard/app.py
```

Canonical API: `/api/v1/*`.

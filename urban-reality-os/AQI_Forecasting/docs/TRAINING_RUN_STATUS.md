# Training Run Status

**Generated:** 2026-09-12 (SIH deadline run)  
**Constraint:** Trained on **NEW** `model_table.parquet` (2019–2026 / 38 stations). Old 2016–2019 / 6-station artifacts were not used for reported metrics.

---

## 1. Final training dataset

| Field | Value |
| --- | --- |
| Path | `data/processed/model_table.parquet` |
| Source pollution | `data/processed/pollution/cpcb_pollutant_ncr_hourly.parquet` |
| Intermediate | `data/processed/hourly_station.parquet` |

## 2. Rows

**2,272,284** station-hours (full feature table).

## 3. Stations

**38** `locations.yaml` stations (includes DEL_JLN, DEL_PUS, DEL_RKP, DEL_ROH after alias fix).

## 4. Date range

**2019-01-01 05:00 → 2026-01-01 05:00** Asia/Kolkata

## 5. Features

**387** numeric feature columns (`data/processed/feature_columns.json`).

Includes pollution lags/rolls, weather, regional, roads, traffic/industry/construction proxies, holiday flags, FIRMS fire features, optional ERA5 PBL.

## 6. ERA5 features included

| Item | Status |
| --- | --- |
| `era5_pbl_height` / `pbl_height` when covered | **Yes** (Nov 2024 only) |
| `era5_coverage_flag` | **Yes** (~27,360 / 2.27M rows covered) |
| ERA5 precip / surface met | **Skipped** (redundant with primary yearly weather) |
| Fabricated coverage outside Nov 2024 | **No** |

## 7. FIRMS features included

**Yes** — `add_fire_features` on interim FIRMS 2016–2024 (~1.35M detections).  
**35** fire-related columns; `firms_coverage_flag` set; no future detections at origin t.

## 8. Train / validation / test dates

Chronological unique-timestamp 70/15/15:

| Split | Calendar span | Rows used for fit/score |
| --- | --- | --- |
| Cutoff train | ≤ **2023-11-26 02:00** IST | Train fit: last **450,000** chronological train rows (RAM) |
| Cutoff valid | ≤ **2024-12-13 15:00** IST | Valid select: last **120,000** valid rows |
| Test | **2024-12-13 16:00 → 2026-01-01** | Eval: last **150,000** test rows |

Full table retains all rows; subsample is chronological tail only (no shuffle, no test leakage into fit).

## 9. Models trained

| Model | Horizons | Artifact |
| --- | --- | --- |
| Persistence / seasonal_naive / moving_average | 1,6,12,24,48,72 | metrics only |
| `hist_gradient_boosting` | 1,6,12,24,48,72 | `models/trained/hist_gradient_boosting_h*.joblib` |
| `lightgbm` | 1,6,12,24,48,72 | `models/trained/lightgbm_h*.joblib` |

RF/XGBoost deferred for SIH runtime (optional in config).  
**Production family (valid h=1 MAE):** **lightgbm**

## 10. Baseline metrics (NEW test set)

Chronological test tail (`reports/model_comparison.csv`):

| Horizon | persistence MAE | seasonal_naive MAE | moving_average MAE |
| ---: | ---: | ---: | ---: |
| 1 | 18.20 | 48.81 | 43.31 |
| 6 | 56.94 | 48.95 | 47.35 |
| 12 | 64.54 | 48.97 | 50.12 |
| 24 | 48.85 | 48.85 | 54.47 |
| 48 | 56.48 | 56.48 | 57.59 |
| 72 | 59.55 | 59.55 | 60.59 |

## 11. ML metrics (NEW test set)

| Horizon | lightgbm MAE | lightgbm RMSE | lightgbm R² | HGB MAE |
| ---: | ---: | ---: | ---: | ---: |
| 1 | **15.41** | 25.64 | 0.967 | 15.63 |
| 6 | **43.08** | 61.34 | 0.812 | 43.10 |
| 12 | **47.11** | 65.60 | 0.785 | 47.98 |
| 24 | 46.32 | 63.92 | 0.796 | **44.96** |
| 48 | **49.63** | 68.37 | 0.767 | 51.87 |
| 72 | **53.31** | 72.24 | 0.739 | 54.39 |

ML beats persistence at all reported horizons on this test tail.

## 12. Best model

**lightgbm** (registry `production_model`), with HGB competitive at h=24.

## 13. Forecast horizons

Direct: **1, 6, 12, 24, 48, 72** hours. Recursive fills other 1…72 via h=1.

## 14. Uncertainty status

Conformal residual intervals implemented (`forecast.conformal_width`, train-only refit + valid quantile).  
Widths applied as ±bound clipped to [0, 500].  
**Do not claim guaranteed coverage** without a dedicated test-coverage measurement on this run.

## 15. Urban Reality integration status

| Piece | Status |
| --- | --- |
| FastAPI `/api/v1/forecast`, `/current`, `/predict` | **Working** |
| `/api/v1/station-card?station=DEL_AV` | **Smoke-tested OK** |
| UI adapter | `server/src/adapters/aqiForecastAdapter.js` |
| Forecasts artifact | `data/processed/forecasts.csv` — **38 stations × 72h** |
| API process | `python -m uvicorn api.app:app --host 127.0.0.1 --port 8000` |

## 16. Remaining limitations

- Train/valid/test **chronological tail subsample** for laptop RAM (full archive on disk).
- Rolling `median` stats removed from primary FE (SIH RAM); mean/std/min/max retained.
- ERA5 only Nov 2024; primary weather is yearly interim.
- 18 unmatched CPCB stations still excluded (no yaml coords).
- RF/XGB not retrained this run.
- Conformal coverage not empirically certified on test.
- Official CPCB AQI is 24h-based; model uses hourly nowcast NAQI.

---

## Station alias mappings (Phase 1)

| Configured ID | CPCB source name | Lat | Lon | Reason |
| --- | --- | ---: | ---: | --- |
| DEL_JLN | Jawaharlal Nehru Stadium, Delhi - DPCC | 28.5828 | 77.2342 | JLN = Jawaharlal Nehru Stadium CAAQMS |
| DEL_PUS | Pusa, Delhi - IMD | 28.6391 | 77.1462 | Same Pusa campus IMD monitor |
| DEL_RKP | R K Puram, Delhi - DPCC | 28.5632 | 77.1869 | Spacing variant of RK Puram |
| DEL_ROH | Rohini, Delhi - DPCC | 28.7325 | 77.1199 | Same Rohini Sector 16 DPCC site |

Yaml-matched count after rematch: **38 / 38**.

## Leakage fixes (Phase 4)

Replaced full-series `fillna(median)` in `dispersion.py`, `dust.py`, `traffic.py`, `interactions.py` with **fixed physical defaults** (e.g. wind 2.0, PBL 500, dry_spell 3). Train-time medians in `train.py` remain train-only. `pressure_anomaly` uses expanding mean shifted by 1.

## Commands used

```bash
python -c "from src.ingest.finalize_pollution import finalize_primary_pollution; finalize_primary_pollution()"
python -c "from src.preprocessing import build_processed_dataset; build_processed_dataset()"
python -c "from src.feature_engineering import build_feature_table; build_feature_table()"
python -c "from src.train import train_models; train_models()"
python -c "from src.evaluate import evaluate_test; evaluate_test()"
# forecasts: see logs/forecast_fast.log / src.forecast.generate_forecasts
uvicorn api.app:app --host 0.0.0.0 --port 8000
```

---

## DATA → MODEL → API → UI

| Component | Status |
| --- | --- |
| **DATA** | **READY** (new model_table 2019–2026 / 38 stations) |
| **MODEL** | **READY** (lightgbm + HGB trained & test-evaluated on NEW data) |
| **API** | **READY** (`/api/v1/station-card?station=DEL_AV` smoke-tested; forecasts for 38 stations) |
| **UI** | **READY** (NCR AQI Forecast panel; browser E2E verified vs live API) |
| **END-TO-END** | **READY** |

### Highest-priority next action

Keep both servers running for the SIH demo: AQI API `:8000` + Urban Reality `:5173`, then select stations in the left **NCR AQI Forecast** panel.

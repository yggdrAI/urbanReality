# SIH ERA5 readiness — final report

**Date:** 2026-09-14  
**Production retrain:** **NOT SAFE YET / DO NOT RETRAIN** without explicit approval  
**2019–2020 ERA5:** **NOT downloaded, NOT required**

---

## 1. Actual ERA5 folders found

| Folder | NC files |
|--------|----------|
| `era5_ncr_2017/` | 12 |
| `era5_ncr_2020/` | 12 (on disk; **excluded** from experiment) |
| `era5_ncr_2021/` | 12 |
| `era5_ncr_2022/` | 12 |
| `era5_ncr_2023/` | 12 |
| `era5_ncr_2024/` | 12 |
| `era5_ncr_2025/` | 6 |

Total: **78** NetCDF files. No 2019 folder. Raw files untouched.

## 2–4. Months / 2021–2025 coverage / gaps

Inspected via NetCDF `valid_time` (≥80% of month hours):

| Year | Months | Role |
|------|--------|------|
| 2017 | 01–12 | Older archive |
| 2019 | — | Intentionally excluded |
| 2020 | 01–12 on disk | Intentionally excluded |
| 2021–2024 | 01–12 | **Required core — complete** |
| 2025 | 07–12 | Trailing partial |

**Missing in experiment window:** `2025-01` … `2025-06` (optional; recommended only if full-2025 coverage desired).

Variables: `t2m, u10, v10, sp, tcc, blh, tp, ssrd`. **`d2m` unavailable.**  
Grid: 27–31°N × 74–80°E @ 0.25°.

## 5. Confirmation: 2019/2020 not downloaded

`download_missing_era5.py` dry-run plans **only** 2025-01…06.  
`never_download_years: [2019, 2020]`. Scripts refuse those years.

## 6–9. Stations / rows / features

| Metric | Value |
|--------|-------|
| Stations mapped | **38 / 38** |
| Processed ERA5 station-hours | **2,166,912** |
| ERA5 feature columns (prefixed) | **32** (+ coverage/meta in training join → 34) |
| Training table rows | **2,272,284** (full pollution left-join) |
| Common ERA5-covered rows (2021–2025) | **1,500,209** |

Canonical schema: `config/era5_feature_schema.yaml`  
(`era5_temperature`, `era5_wind_u/v`, `era5_blh_lag_*`, `era5_*_roll_*`, …)

## 10. Chronological split (common rows)

| Split | Cutoff |
|-------|--------|
| Train end | **2024-02-26 11:00 IST** |
| Valid end | **2024-10-30 05:00 IST** |
| Test | after valid cutoff |
| n_train / n_test (h1) | ~1,021,171 / ~208,096 |

Identical for A/B/C.

## 11. Leakage audit

`reports/era5_readiness/leakage_audit.json` → **`all_passed: true`**

## 12. Feature schema compatibility

- Schema frozen: **yes**
- Archive has canonical core: **yes**
- Production still lists legacy `era5_pbl_height` / `era5_coverage_flag`
- **`compatible_for_production_retrain_with_required_era5: false`**

## 13. Full A/B/C ablation (HistGB, common 2021–2025 rows)

Source: `reports/era5_ablation_comparison.csv`  
C matched B (lightweight table has no extra spatial beyond baseline pool).

| Model | h | Test MAE | Test RMSE | Test R² |
|-------|---|----------|-----------|---------|
| A pollution-only | 1 | 16.44 | 27.39 | 0.963 |
| A | 6 | 42.67 | 59.79 | 0.826 |
| A | 24 | 50.72 | 70.18 | 0.760 |
| B +ERA5 | 1 | 16.54 | 27.36 | 0.964 |
| B | 6 | 41.13 | 57.79 | 0.838 |
| B | 24 | 48.04 | 66.84 | 0.782 |
| C +ERA5+spatial | = B on this table | | | |

**Mean test MAE improvement baseline → ERA5: ~3.75%** (directional HistGB experiment; **not** a production LightGBM claim).

## 14. ERA5 feature importance (group permutation, h=24)

`reports/era5_readiness/era5_feature_importance.json`

Rank by ΔMAE (higher = more important when permuted):

1. precipitation  
2. temperature  
3. surface_pressure  
4. wind_speed  
5. boundary_layer_height  
6. cloud_cover  
7. wind_u/v  
8. wind_direction  
9. solar_radiation  

## 15. Tests

`python -m pytest tests/test_era5_archive.py` → **12 passed**

## 16. Production retraining safe?

### **NO — do not retrain production automatically.**

Blockers:

1. Production schema still legacy optional PBL names  
2. Ablation is HistGB experiment, not production LightGBM  
3. Trailing 2025-H1 ERA5 optional gap  
4. Explicit human approval required  

### Production retrain command (ONLY after you approve)

```bash
# After approving schema freeze + reviewing ablation:
# (example — use the project's existing production train entrypoint; do not run until approved)
python scripts/train_production_models.py   # IF/WHEN that script is the approved path
```

No production retrain command is executed in this workstream.

## Commands used

```bash
python scripts/report_era5_missing_months.py
python scripts/validate_era5_archive_coverage.py
python scripts/download_missing_era5.py          # dry-run only
python scripts/rebuild_era5_after_validation.py --also-training-table
python scripts/audit_era5_leakage.py
python scripts/check_era5_feature_compatibility.py
python scripts/prepare_era5_ablation.py
python scripts/evaluate_era5_ablation.py --horizons 1 6 24 --max-rows 0 --common-era5-rows --by-station
```

## UI note

Pipeline verified. Existing AQI UI already surfaces Open-Meteo conditions and fire layers.  
ERA5-specific “poor atmospheric dispersion” explainability should be wired only after production schema freeze — avoid redesigning the dashboard in this data phase.

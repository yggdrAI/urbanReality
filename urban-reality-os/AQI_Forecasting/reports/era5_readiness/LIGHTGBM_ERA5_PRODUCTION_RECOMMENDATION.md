# LightGBM ERA5 Production Candidate — Results & Recommendation

**STOP: Not promoted.** Production `lightgbm_h*.joblib` and `registry.production_model=lightgbm` are unchanged.  
Await explicit approval before cutover.

---

## 1. Current production model (unchanged)

| Item | Value |
|------|--------|
| Family | `lightgbm` |
| Features | 387 (includes legacy `era5_pbl_height`, `era5_coverage_flag`) |
| Artifacts | `models/trained/lightgbm_h{1,6,12,24,48,72}.joblib` |
| h1 valid MAE (registry, full archive protocol) | **16.72** |
| Dataset | 2019→2026 `model_table.parquet` |

These numbers are **not** comparable 1:1 to the fair A/B below (different rows / years / ERA5 filter).

---

## 2. New ERA5 LightGBM experiment (fair A/B)

| Item | Value |
|------|--------|
| Common ERA5-covered rows | **1,500,209** |
| Stations | 38 |
| Experiment window | 2021–2025 (config); required core 2021–2024 |
| Split (chronological on common rows) | train_end `2024-02-26 11:00 IST`, valid_end `2024-10-30 05:00 IST` |
| Fit protocol | train-only fit; valid select; **test holdout reported** |
| Model A | `models/trained/lightgbm_era5_baseline/` — 385 features (prod minus all `era5_*`) |
| Model B | `models/trained/lightgbm_era5/` — 418 features (+ 33 canonical ERA5) |
| Horizons trained | **1, 6, 24** (not 12/48/72 yet) |
| Schema SSOT | `config/era5_feature_schema.yaml` v1.0.0 |
| Candidate registry | `models/registry/era5_candidate_registry.json` |

---

## 3. Test-set comparison (production LightGBM quality)

Identical stations, timestamps, targets, split, evaluation rows.

| | h1 | h6 | h24 |
|--|-----|-----|------|
| **Baseline MAE** | 15.88 | 45.02 | 53.78 |
| **ERA5 MAE** | 15.97 | 43.20 | 48.54 |
| **MAE improvement %** | **−0.56%** | **+4.03%** | **+9.73%** |
| Baseline RMSE | 26.21 | 62.51 | 73.71 |
| ERA5 RMSE | 26.22 | 60.17 | 67.47 |
| Baseline R² | 0.967 | 0.810 | 0.735 |
| ERA5 R² | 0.967 | 0.824 | 0.778 |

`improvement_percent = (baseline_error − era5_error) / baseline_error × 100`

**Honest read:** ERA5 slightly **worsens** 1h; clearly **helps** 6h and especially 24h.

Do **not** confuse with earlier HistGradientBoosting directional ablation numbers.

---

## 4. Per-station (test, 38 stations)

| Horizon | Mean MAE improvement % | Median |
|---------|------------------------|--------|
| h1 | −0.68% | −0.59% |
| h6 | +4.03% | +3.92% |
| h24 | +9.34% | +10.89% |

Worst h24 stations and full tables: `reports/era5_readiness/lightgbm_era5_per_station_summary.json`.  
AQI-range breakdowns stored in candidate registry `families.*.by_aqi_range`.

---

## 5. ERA5 feature importance (native LightGBM gain)

Top ERA5 groups (h24 group sums from candidate):

- boundary_layer_height / `era5_blh_*`
- wind_speed (+ u/v)
- temperature
- precipitation
- cloud_cover
- solar / pressure (smaller)

Full: `reports/era5_readiness/lightgbm_era5_feature_importance.json`.

---

## 6. Operational inference

| Check | Result |
|-------|--------|
| Load `lightgbm_era5` h24 | PASS |
| Predict with covered origin | PASS |
| Missing ERA5 → `Era5OperationalUnavailable` | PASS |
| Future met policy | Open-Meteo primary columns at t+h; ERA5 origin-only |
| No zero/mean/ffill of ERA5 | Enforced in `_predict_frame` |

Artifact: `reports/era5_readiness/lightgbm_era5_inference_smoke.json`.

UI: value-gated `atmospheric_dispersion` on station card → forecast panel (no redesign).

---

## 7. Schema compatibility

| Check | Result |
|-------|--------|
| Canonical names in candidate | 33 / 33 present |
| Legacy `era5_pbl_height` in candidate | Absent (correct) |
| Production still legacy 387 | Untouched |
| Training = saved metadata = inference feature list | Same `feature_columns.json` per family |

---

## 8. Leakage

`reports/era5_readiness/leakage_audit.json` → **`all_passed: true`**  
(ERA5 not horizon-shifted; causal lags/rolls; chronological split; future met ≠ ERA5)

---

## 9. Validation gate

`reports/era5_readiness/lightgbm_era5_validation_gate.json` → **18/18 passed**  
`ready_to_promote` remains **false** until human approval.

`scripts/promote_era5_model.py` refused without `--i-approve-promote`.

---

## 10. Tests

| Suite | Result |
|-------|--------|
| ERA5 archive + dispersion | 15 passed |
| Full `pytest` | **145 passed**, 1 skipped, **2 failed** |

### ERA5-related failures
None.

### Known/pre-existing API `data_role` failures
- `tests/test_api.py::test_v1_health_is_canonical`
- `tests/test_api.py::test_data_freshness_endpoint`  

Expect `DEVELOPMENT_INTERIM` / INTERIM; live config reports `CPCB_NCR_HOURLY_PRIMARY`. Unrelated to this ERA5 migration.

---

## Recommendation (do not auto-apply)

**Do not replace production yet.**

1. **Evidence favors ERA5 for h6/h24** (~4% / ~10% test MAE) on the fair common-row LightGBM experiment.
2. **h1 is flat-to-slightly worse** (−0.6%) — report honestly; do not force a single-model story.
3. Candidate only covers **1/6/24**; production still needs **12/48/72** before a full family swap.
4. Operational path must keep **ERA5 at origin t** + **Open-Meteo at t+h**, with hard fail if ERA5 missing for the ERA5 model.
5. Suggested post-approval strategies:
   - **Preferred after more work:** train ERA5 family for all direct horizons, then promote with gate + backup.
   - **Hybrid (justified by results):** baseline (or current prod) for h1; ERA5 candidate for h6/h24 — only if serving code is extended and approved.
   - **Conservative:** keep current production as default; use ERA5 candidate for offline SIH demos / shadow scoring only.

**Next step for you:** review this report. If you approve promotion, say so explicitly; then we can run the gated promote path (still will not blind-overwrite without `--i-approve-promote --execute`).

---

## Key paths

```
reports/era5_readiness/PRODUCTION_MIGRATION_AUDIT.md
reports/era5_readiness/lightgbm_era5_comparison.csv
reports/era5_readiness/LIGHTGBM_ERA5_PRODUCTION_RECOMMENDATION.md  (this file)
models/trained/lightgbm_era5/
models/trained/lightgbm_era5_baseline/
models/registry/era5_candidate_registry.json
scripts/train_era5_production_lightgbm.py
scripts/validate_era5_model_gate.py
scripts/promote_era5_model.py
```

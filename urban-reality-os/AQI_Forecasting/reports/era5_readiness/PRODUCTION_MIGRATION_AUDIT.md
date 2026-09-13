# Production → ERA5 Model Migration Audit

**Status:** read-only audit (no production overwrite)  
**Date:** 2026-09-14  
**Scope:** `AQI_Forecasting` production LightGBM vs canonical SIH ERA5 schema

---

## Current production model

| Item | Value |
|------|--------|
| Family | `lightgbm` |
| Registry | `models/registry/registry.json` → `production_model: lightgbm` |
| Trained | 2026-09-11 |
| Dataset range (registry) | 2019-01-01 → 2026-01-01 IST |
| Split cutoffs | train_end `2023-11-26 02:00 IST`, valid_end `2024-12-13 15:00 IST` |
| h1 valid MAE (registry) | ~16.72 |

### Artifact paths (must remain untouched until explicit promotion)

```
models/trained/lightgbm_h1.joblib
models/trained/lightgbm_h6.joblib
models/trained/lightgbm_h12.joblib
models/trained/lightgbm_h24.joblib
models/trained/lightgbm_h48.joblib
models/trained/lightgbm_h72.joblib
```

Bundle keys: `model`, `features`, `horizon`, `medians`, `fillna=False`, `fit_on=train`.

---

## Current feature schema

| Item | Value |
|------|--------|
| Count | **387** |
| Source of truth (prod) | `data/processed/feature_columns.json` (mirrored in registry `features`) |
| Training matrix | `data/processed/model_table.parquet` |
| Upstream FE | `hourly_station.parquet` → `src/feature_engineering.py::build_feature_table` |

### Legacy ERA5-related names in production (only)

- `era5_pbl_height` — optional Nov-2024 PBL sample (`src/factors/era5_optional.py`)
- `era5_coverage_flag`

**None** of the canonical SIH names from `config/era5_feature_schema.yaml` appear in the production 387-feature list.

---

## Canonical ERA5 schema (SSOT for new model)

File: `config/era5_feature_schema.yaml` (`schema_version: 1.0.0`)

Canonical base: `era5_temperature`, `era5_wind_u/v`, `era5_wind_speed`, `era5_wind_direction`, `era5_surface_pressure`, `era5_cloud_cover`, `era5_boundary_layer_height`, `era5_precipitation`, `era5_solar_radiation`

Plus causal lags/rolls, `era5_stagnation_proxy`, `era5_archive_coverage_flag`, `era5_lat/lon`.

Aliases (compat only — do not dual-train both):

- `era5_pbl_height` → `era5_boundary_layer_height`
- `era5_coverage_flag` → `era5_archive_coverage_flag`

`d2m` unavailable — no fabricated humidity/dewpoint.

---

## Training vs inference data sources

| Role | Source |
|------|--------|
| Prod training | `model_table.parquet` (Open-Meteo historical weather in primary columns + multifactor) |
| ERA5 experiment features | `data/processed/era5/station_hourly.parquet` (2,166,912 station-hours) |
| Live inference | `src/live_forecast.py` → tip of `model_table` + live CPCB + **Open-Meteo forecast** for t+h weather |
| ERA5 at serve time | Origin-time only (`assert_era5_origin_ready_for_inference`); never shifted to t+h |

---

## Target / horizon logic (verified)

- `src/feature_engineering.py::add_targets`: `target_aqi_h{h} = aqi.groupby(station).shift(-h)` → **true t+h**
- Direct horizons in config: 1, 6, 12, 24, 48, 72
- Weather alignment (`weather.training_alignment: target_horizon`): shifts **primary** weather/calendar to t+h for train/serve match
- **Hard guard:** `era5_*` must **not** be horizon-aligned (`src/weather_horizon.py`)

---

## Exact compatibility issues

1. **Name mismatch:** production ERA5 ∩ canonical ERA5 = ∅  
2. **Scope mismatch:** prod optional Nov-2024 PBL vs multi-year archive (2021–2024 core)  
3. **Retrain gate:** `compatible_for_production_retrain_with_required_era5: false` until a versioned ERA5 model is trained with canonical names  
4. **Operational guard nuance:** legacy `era5_coverage_flag` (including 0.0) can satisfy a soft coverage check; a true canonical ERA5 model must use `Era5OperationalUnavailable` when origin lacks reanalysis  
5. **Must not overwrite** `models/trained/lightgbm_h*.joblib` or flip `registry.production_model` without explicit approval  

---

## Migration architecture (target)

| Slot | Path | Role |
|------|------|------|
| Current production | `models/trained/lightgbm_h*.joblib` | Unchanged default |
| Baseline fair twin | `models/trained/lightgbm_era5_baseline/` | Same common rows, no canonical ERA5 |
| ERA5 candidate | `models/trained/lightgbm_era5/` | Baseline + canonical ERA5 |
| Candidate registry | `models/registry/era5_candidate_registry.json` | Does **not** replace production registry |

Promotion requires explicit human approval after gate suite passes.

---

## Frontend / API expectations

- API serves `production_model` / lightgbm 72h series; frontend does not hardcode the 387 names
- Explainability: `/api/v1/explainability/*` → `forecastDrivers` / local SHAP
- New ERA5 atmospheric copy must be value-gated (BLH/wind/precip), not always-on claims

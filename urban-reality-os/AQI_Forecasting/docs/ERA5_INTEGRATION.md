# ERA5 archive integration

Authoritative raw source: `data/raw/era5_Data/`

```text
data/raw/era5_Data/
  era5_ncr_2017/…   # older archive (retained; not SIH experiment)
  era5_ncr_2020/…   # on disk if present; INTENTIONALLY EXCLUDED from ERA5 experiment
  era5_ncr_2021/…   # SIH experiment window
  era5_ncr_2022/…
  era5_ncr_2023/…
  era5_ncr_2024/…
  era5_ncr_2025/…   # may be partial (e.g. Jul–Dec)
```

**2019–2020 are intentionally excluded** from the ERA5-enhanced experiment because
ERA5 coverage is not required for those years in the current SIH design. The
historical pollution dataset remains available for the baseline and other
non-ERA5 analyses. **Do not download 2019 or 2020 ERA5 for this experiment.**

Do **not** move, rename, delete, or modify raw NetCDF files. CDS downloads may be
ZIP containers with a `.nc` extension; the pipeline unwraps them into
`data/cache/era5_unwrap/` without touching originals.

## Experiment window (single source of truth)

Configured in `config/era5_acquisition.yaml` → `era5_experiment` and loaded via
`src.era5.experiment`:

| Constant | Value |
|----------|-------|
| `ERA5_EXPERIMENT_START` | `2021-01-01` |
| `ERA5_EXPERIMENT_END` | `2025-12-31` |
| Required complete core | `2021-01` … `2024-12` |
| Intentionally excluded | 2019, 2020 |
| Older archive | 2017 |

- Historical ERA5 = **origin-time reanalysis only** (as-of forecast origin `t`)
- Future meteorology for operational forecasting remains **Open-Meteo**
  (`apply_forecast_weather_to_features`)
- Never use historical ERA5 as fake future weather

## Canonical feature schema

Frozen in `config/era5_feature_schema.yaml`:

| NetCDF | Canonical feature |
|--------|-------------------|
| `t2m` | `era5_temperature` |
| `u10` / `v10` | `era5_wind_u` / `era5_wind_v` (+ speed/dir) |
| `blh` | `era5_boundary_layer_height` |
| `sp` | `era5_surface_pressure` |
| `tcc` | `era5_cloud_cover` |
| `tp` | `era5_precipitation` |
| `ssrd` | `era5_solar_radiation` |
| `d2m` | **UNAVAILABLE** — do not fabricate dewpoint / RH |

Causal lags / rolls (past-only):

- `era5_wind_speed_lag_{1,3,6,24}h`, `era5_blh_lag_{1,3,6,24}h`, …
- `era5_wind_speed_roll_{3,6,24}h`, `era5_blh_roll_{3,6,24}h`
- `era5_precipitation_roll_{6,24}h`

Production LightGBM may still list legacy optional names `era5_pbl_height` /
`era5_coverage_flag`. Those are documented aliases only — **do not silently
rewrite** `feature_columns.json` until an explicitly approved production retrain.

## Commands

```bash
cd AQI_Forecasting

# Coverage (experiment window; 2019–2020 never required)
python scripts/report_era5_missing_months.py
python scripts/validate_era5_archive_coverage.py
python scripts/download_missing_era5.py          # dry-run; never plans 2019/2020

# Rebuild after validation (raw NetCDF untouched)
python scripts/rebuild_era5_after_validation.py --also-training-table

# Leakage + schema checks
python scripts/audit_era5_leakage.py
python scripts/check_era5_feature_compatibility.py

# Fair A/B/C ablation on common ERA5-covered rows in 2021–2025
python scripts/prepare_era5_ablation.py
python scripts/evaluate_era5_ablation.py --horizons 1 6 24 --max-rows 0 --common-era5-rows
```

## Fair ablation rule

A (baseline), B (+ERA5), and C (+ERA5+spatial) must use:

- identical stations, timestamps, horizons
- identical train/validation/test chronological cutoffs
- **common ERA5-covered rows inside 2021–2025 only**

Do **not** compare A on 2019–2025 against B on 2021–2025.

## Leakage policy

For forecast origin `t`:

- ERA5 features ≤ `t` only
- Never ERA5(t+1), ERA5(t+6), ERA5(t+24) in the origin feature vector
- Future weather = Open-Meteo primary schema columns at t+h

## Inference

If a model requires ERA5 at origin `t` and it is unavailable:
`Era5OperationalUnavailable` — refuse zero/mean/forward fill.

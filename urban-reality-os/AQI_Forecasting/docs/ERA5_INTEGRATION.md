# ERA5 archive integration

Authoritative raw source: `data/raw/era5_Data/`

Place monthly NetCDF files in year folders, for example:

```text
data/raw/era5_Data/
  ERA5_2017/era5_ncr_2017_01.nc … _12.nc
  era5_ncr_2023/…
  era5_ncr_2024/…
  era5_ncr_2025/…   # partial years OK
```

Do **not** move or rename raw files. CDS downloads may be ZIP containers with a `.nc` extension; the pipeline unwraps them into `data/cache/era5_unwrap/` without touching originals.

## Commands

```bash
cd AQI_Forecasting

# 1) Discover archive, map stations→grid, extract station-hour Parquet + QC
python scripts/build_era5_features.py

# 2) Merge ERA5 onto hourly pollution/weather table (does not retrain)
python scripts/build_training_dataset.py

# Optional expensive full feature rebuild (updates model_table via FE):
python scripts/build_training_dataset.py --rebuild-features

# 3) Lightweight ablation: pollution-only vs +ERA5 vs +ERA5+spatial/temporal
python scripts/evaluate_era5_ablation.py --horizons 1 6 24 --max-rows 250000
```

## Discovery

`src/era5/discovery.py` recursively finds `*.nc` / `*.nc4` under `data/raw/era5_Data`, inspects each file (including ZIP members), and writes:

- `data/processed/era5/inventory.json`
- `data/processed/era5/variable_mapping.json`

Overlapping month files are listed; duplicates are resolved later by sorting on source path and keeping the first `(station_id, timestamp)`.

## Variable mapping

Preferred features are mapped from NetCDF short names / CF metadata:

| Preferred | Typical NetCDF | Output column (after prefix) |
|-----------|----------------|------------------------------|
| 2m temperature | `t2m` (K→°C) | `era5_temperature_c` |
| 2m dewpoint | `d2m` | `era5_dewpoint_temperature_c` |
| 10m U/V wind | `u10` / `v10` | `era5_u10` / `era5_v10` (+ speed/dir) |
| Boundary layer height | `blh` | `era5_boundary_layer_height` |
| Surface pressure | `sp` (Pa) | `era5_surface_pressure` |
| Total precipitation | `tp` (m→mm) | `era5_precipitation_mm` |
| Surface solar radiation | `ssrd` (J m⁻²→W m⁻²) | `era5_solar_radiation` |
| Total cloud cover | `tcc` (0–1→%) | `era5_cloud_cover` |

If a preferred variable is absent (e.g. `d2m` in the current archive), it is reported as `UNAVAILABLE` and left as NaN — never invented. Relative humidity is computed only when both temperature and dewpoint exist.

## Station → grid matching

Uses `config/locations.yaml` stations and the same nearest-index helper as `src/factors/era5_optional.py`. Mapping is cached at:

- `data/processed/era5/station_grid_map.parquet`

## Temporal alignment

- ERA5 `valid_time` is treated as **UTC**
- Converted to `Asia/Kolkata` via `ensure_ist`, then floored to the hour
- Joined to pollution on `(station_id, timestamp)`
- Causal lags/rolling never use future hours relative to origin time `t`

## Derived features

Causal (see `src/era5/features.py`):

- Lags: `era5_wind_speed_{1,3,6,24}h`, `era5_temperature_{3,6,24}h`, `era5_boundary_layer_height_{1,3,6,24}h`
- Rolling sum: `era5_precipitation_{6,24}h`
- `era5_stagnation_proxy` — project-derived from wind + BLH; **not** an official ERA5/Copernicus index

## Merge with pollution pipeline

`assemble_multifactor_features` calls `add_era5_archive_features` when the processed parquet exists. Primary Open-Meteo / yearly weather columns stay intact; ERA5 is additive (`era5_*`).

If archive BLH is present, the Nov-2024 optional PBL NetCDF join is skipped. When archive features are missing, status is `UNAVAILABLE` and the rest of the pipeline continues.

## Training / inference

- Existing production models (no `era5_*` in `feature_columns.json`) keep working.
- If a **future** trained model lists `era5_*` features but processed ERA5 data is missing, inference raises a clear `RuntimeError` (see `src/forecast.py` / `assert_era5_compatible`).
- Do **not** retrain the full production LightGBM stack unless explicitly requested.

## Ablation

`scripts/evaluate_era5_ablation.py` compares:

1. Pollution-only  
2. Pollution + ERA5  
3. Pollution + ERA5 + spatial/temporal extras (when columns exist)

Reports: `reports/era5_ablation_comparison.csv`, `reports/era5_ablation_selection.json`.

Metrics are from that lightweight HistGradientBoosting run only — do not claim production accuracy gains until a full retrain is run and measured.

## Missing data / imputation

- Extract stage does **not** fill multi-hour gaps.
- QC report: `data/processed/era5/qc_report.json`
- Train-time median fill (existing `train.py`) may still apply to residual NaNs during experimental training.

## Tests

```bash
pytest tests/test_era5_archive.py -q
pytest -q
```

See also: [`docs/ERA5_PRODUCTION_READINESS.md`](ERA5_PRODUCTION_READINESS.md) (coverage gaps, inference policy, retrain verdict).

## Reproduce

1. Ensure raw files under `data/raw/era5_Data/`  
2. `python scripts/build_era5_features.py`  
3. `python scripts/build_training_dataset.py`  
4. `python scripts/evaluate_era5_ablation.py`  
5. `python scripts/audit_era5_coverage.py`  
6. (Optional) `python scripts/build_training_dataset.py --rebuild-features` then train only if instructed  

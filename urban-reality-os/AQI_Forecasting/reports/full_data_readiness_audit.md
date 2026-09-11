# Full data readiness audit

## On-disk vs requested names

User listed cpcb-air-quality-YYYY.csv; on disk files are cpcb-aqi-YYYY.csv (pollutant 15-min India-wide). Also 2019 and 2024 exist. GPKG is .zip. OSM PBFs live under data/raw/spatial/osm/. REMAINING_SOURCES.csv still missing.

## Schema families

- `cpcb-aqi-YYYY.csv` (2019–2025): long **15-min pollutants + met**, India-wide, UTC timestamps
- `cpcb-aqi-ncr.csv`: wide **hourly AQI**, NCR only — **NOT concatenable** with yearly files

- Yearly schemas identical across years: **True**

## Integration status

- Yearly NCR interim/canonical: RAN
- Canonical audit: `{'status': 'OK', 'interim_files': ['F:\\urbanReality\\urban-reality-os\\AQI_Forecasting\\data\\interim\\pollution\\cpcb_pollutant_ncr_2019.parquet', 'F:\\urbanReality\\urban-reality-os\\AQI_Forecasting\\data\\interim\\pollution\\cpcb_pollutant_ncr_2020.parquet', 'F:\\urbanReality\\urban-reality-os\\AQI_Forecasting\\data\\interim\\pollution\\cpcb_pollutant_ncr_2021.parquet', 'F:\\urbanReality\\urban-reality-os\\AQI_Forecasting\\data\\interim\\pollution\\cpcb_pollutant_ncr_2022.parquet', 'F:\\urbanReality\\urban-reality-os\\AQI_Forecasting\\data\\interim\\pollution\\cpcb_pollutant_ncr_2023.parquet', 'F:\\urbanReality\\urban-reality-os\\AQI_Forecasting\\data\\interim\\pollution\\cpcb_pollutant_ncr_2024.parquet', 'F:\\urbanReality\\urban-reality-os\\AQI_Forecasting\\data\\interim\\pollution\\cpcb_pollutant_ncr_2025.parquet'], 'rows_full': 13974544, 'rows_after_dedup': 13483600, 'duplicates_removed': 490944, 'rows_with_pm25_or_pm10': 11933118, 'n_stations': 56, 'n_matched': 34, 'timestamp_min': '2019-01-01 05:30:00+05:30', 'timestamp_max': '2026-01-01 05:15:00+05:30', 'hourly_rows': 3056341, 'outputs': {'full_15min': 'F:\\urbanReality\\urban-reality-os\\AQI_Forecasting\\data\\processed\\pollution\\cpcb_pollutant_ncr_15min_full.parquet', 'observed_15min': 'F:\\urbanReality\\urban-reality-os\\AQI_Forecasting\\data\\processed\\pollution\\cpcb_pollutant_ncr_15min.parquet', 'hourly': 'F:\\urbanReality\\urban-reality-os\\AQI_Forecasting\\data\\processed\\pollution\\cpcb_pollutant_ncr_hourly.parquet'}, 'note': 'Hourly means are derived; raw 15-min preserved. No invented values.'}`
- Spatial road crosswalk matched: 38/38
- GPKG inspect: LAYER_INSPECT_FAILED
- OSM tooling: osmium=False
- Holiday PDF: BLOCKED_NO_OCR
- REMAINING_SOURCES.csv: MISSING

## Leakage

- Road features: static — no temporal leakage
- Calendar: gazetted dates; scope-limited Central Gov Delhi — not all NCR
- CPCB 15-min → hourly mean uses only past/current 15-min within hour (no future hours)
- Do not use future pollutant observations as features at forecast origin
- Yearly India files filtered to NCR cities only for project training scope
- cpcb-aqi-ncr AQI values are NOT pollutant concentrations — keep separate
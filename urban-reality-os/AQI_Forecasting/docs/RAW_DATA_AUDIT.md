# Raw Data Audit

## 1. Executive Summary

**Verdict: MOSTLY READY (for unified training-dataset *construction* from existing archives) / NEEDS DATA FIXES (before claiming production 2016–2026 skill).**

Evidence-based findings:
- Config still points PRIMARY pollution load at **truncated** `delhi_ncr_all_stations_2016_2026.csv` (Excel row limit; ends **2019-02-23** despite filename).
- `cpcb-aqi-YYYY.csv` files are **15-min pollutant concentrations (India-wide)**, not AQI-only; NCR extracts already exist under `data/interim|processed/pollution/` from prior ingest.
- `cpcb-aqi-ncr.csv` is a **different schema** (wide hourly **AQI** values) — reference/supplementary, not a pollutant substitute.
- Weather yearly CSVs (2016–2026) + Open-Meteo parquet exist; ERA5 files are **Nov 2024 samples** — redundant for core pipeline if yearly Open-Meteo interim is used.
- FIRMS VIIRS India CSVs present **2016–2024**; **2025/2026 FIRMS not required** until training span includes those years with pollution+weather.
- Spatial: model-ready road features = derived CSV; OSM/GPKG are provenance. One zip bbox filename is **Berlin**, not Delhi.
- `docs/REMAINING_SOURCES.csv` still **missing**. Raw tree is **gitignored** (good).

**Can we proceed to build the unified training dataset?** → **YES, AFTER FIXES** (wire validated CPCB NCR hourly pollutants as primary archive; keep AQI-wide separate; do not feed OSM/ERA5-nov/Berlin zip into joins).

## 2. Project Data Requirements

| Category | Required variable/data | Expected resolution | Expected period | Expected geography | Source/assumption | Evidence |
| --- | --- | --- | --- | --- | --- | --- |
| Target | Hourly CPCB NAQI (aqi) capped 0–500; horizons 1…72h | 1h | Training archive as long as available; config role DEVELOPMENT_INTERIM until longer archive validated | Delhi NCR monitoring stations | Computed from pollutants via src/aqi_calculator.py | config.forecast_horizon_hours=72; config.aqi; docs/FEATURES.md; docs/MODELING.md |
| Pollution | pm25, pm10, no2, so2, co, o3, nh3 (+ pb if present); station_id; timestamp; lat/lon preferred | 1h (preprocess freq) | Prefer multi-year; bundled file truncated ~2016–2019-02-23 | Station-level NCR | paths.raw_pollution; override for genuine archive | config.pollutants; config.paths.raw_pollution; docs/DATA_SOURCES.md |
| Weather | temperature, humidity, wind_speed/direction, pressure, precipitation, cloud_cover, visibility, shortwave_radiation; PBL optional | 1h | Align with pollution; prefer_yearly_interim true | NCR city centroids / grids joined to stations | Open-Meteo primary; yearly CSVs interim; ERA5 optional research | config.weather; docs/WEATHER_MODES.md; src/weather_ingest.py |
| Fires | FIRMS VIIRS detections → ring counts / FRP proxies; coverage flags | Event → hourly aggregates | Overlap training pollution; interim 2016–2024 North India | Up to ~500 km of NCR stations | NASA FIRMS VIIRS-SNPP India CSVs | config/factor_availability.yaml; src/factors/fires.py |
| Spatial | Static road density/proximity (or proxy ranks); station coordinates | Static | n/a | NCR cells / stations | Derived CSV + locations.yaml; OSM is provenance | src/ingest/spatial_roads.py; data/external/road_density_proxy.yaml |
| Calendar | Temporal features; holiday flags scope-limited | Daily → hourly | Training span | Central Gov Delhi ≠ all NCR | Notification CSV + Diwali/Holi proxies | src/ingest/calendar_holidays.py; config/factor_availability.yaml |
| Modeling paradigm | Station-level time series (not grid-level primary) | 1h | Chronological train/valid/test | 38 stations in locations.yaml | No random splits | config/locations.yaml; docs/DATA_LEAKAGE_AUDIT.md; src/train.py |

## 3. Complete Raw Data Inventory

| File | Type | Size | Actual Contents | Coverage | Status | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `data/raw/calendar/ALL_YEARS_NOTIFICATION_REFERENCE_2018_2026.csv` | .csv | 64.8KB | Holiday reference |  | REFERENCE |  |
| `data/raw/calendar/Holidays to be observed in Central Government Offices during the year 2026.pdf` | .pdf | 177.1KB | Holiday reference |  | REFERENCE |  |
| `data/raw/fires/firms_coverage.json` | .json | 746B | FIRMS meta/sample/derived |  | NOT raw detections |  |
| `data/raw/fires/firms_stubble_sample.csv` | .csv | 475.6KB | FIRMS meta/sample/derived |  | NOT raw detections |  |
| `data/raw/fires/firms_stubble_seasons.parquet` | .parquet | 1.6MB | FIRMS meta/sample/derived |  | NOT raw detections |  |
| `data/raw/fires/viirs-snpp_2016_India.csv` | .csv | 50.9MB | FIRMS VIIRS SNPP India detections |  | RAW fire |  |
| `data/raw/fires/viirs-snpp_2017_India.csv` | .csv | 45.1MB | FIRMS VIIRS SNPP India detections |  | RAW fire |  |
| `data/raw/fires/viirs-snpp_2018_India.csv` | .csv | 48.5MB | FIRMS VIIRS SNPP India detections |  | RAW fire |  |
| `data/raw/fires/viirs-snpp_2019_India.csv` | .csv | 40.1MB | FIRMS VIIRS SNPP India detections |  | RAW fire |  |
| `data/raw/fires/viirs-snpp_2020_India.csv` | .csv | 36.5MB | FIRMS VIIRS SNPP India detections |  | RAW fire |  |
| `data/raw/fires/viirs-snpp_2021_India.csv` | .csv | 57.6MB | FIRMS VIIRS SNPP India detections |  | RAW fire |  |
| `data/raw/fires/viirs-snpp_2022_India.csv` | .csv | 44.1MB | FIRMS VIIRS SNPP India detections |  | RAW fire |  |
| `data/raw/fires/viirs-snpp_2023_India.csv` | .csv | 43.3MB | FIRMS VIIRS SNPP India detections |  | RAW fire |  |
| `data/raw/fires/viirs-snpp_2024_India.csv` | .csv | 41.2MB | FIRMS VIIRS SNPP India detections |  | RAW fire |  |
| `data/raw/pollution/cpcb-aqi-2019.csv` | .csv | 1.7GB | 15-min pollutants+met (India) |  | RAW usable→NCR filter |  |
| `data/raw/pollution/cpcb-aqi-2020.csv` | .csv | 1.8GB | 15-min pollutants+met (India) |  | RAW usable→NCR filter |  |
| `data/raw/pollution/cpcb-aqi-2021.csv` | .csv | 2.0GB | 15-min pollutants+met (India) |  | RAW usable→NCR filter |  |
| `data/raw/pollution/cpcb-aqi-2022.csv` | .csv | 2.2GB | 15-min pollutants+met (India) |  | RAW usable→NCR filter |  |
| `data/raw/pollution/cpcb-aqi-2023.csv` | .csv | 2.9GB | 15-min pollutants+met (India) |  | RAW usable→NCR filter |  |
| `data/raw/pollution/cpcb-aqi-2024.csv` | .csv | 3.2GB | 15-min pollutants+met (India) |  | RAW usable→NCR filter |  |
| `data/raw/pollution/cpcb-aqi-2025.csv` | .csv | 3.2GB | 15-min pollutants+met (India) |  | RAW usable→NCR filter |  |
| `data/raw/pollution/cpcb-aqi-ncr.csv` | .csv | 15.2MB | Wide hourly AQI (NCR) |  | RAW reference/supplement |  |
| `data/raw/pollution/delhi_ncr_all_stations_2016_2026.csv` | .csv | 125.9MB | Station-hour pollutants (+bundled met/AQI) | →2019-02-23 | INTERIM PRIMARY (truncated) |  |
| `data/raw/spatial/delhi_ncr_road_density_proximity.csv` | .csv | 567.5KB | Derived road density cells |  | DERIVED model-ready |  |
| `data/raw/spatial/northern-zone-260910-free.gpkg.zip` | .zip | 479.4MB | OSM/GIS archive |  | PROVENANCE not ML |  |
| `data/raw/spatial/osm/central-zone-260910.osm.pbf` | .pbf | 334.9MB | OSM/GIS archive |  | PROVENANCE not ML |  |
| `data/raw/spatial/osm/NewDelhi.osm.pbf` | .pbf | 35.4MB | OSM/GIS archive |  | PROVENANCE not ML |  |
| `data/raw/spatial/osm/northern-zone-260910.osm.pbf` | .pbf | 212.9MB | OSM/GIS archive |  | PROVENANCE not ML |  |
| `data/raw/spatial/osm/planet_12.881,52.302_13.896,52.731.osm.geopackage.zip` | .zip | 299.3MB | see domain audit |  | PRESENT |  |
| `data/raw/weather/era5_2024_nov.nc` | .nc | 5.5MB | ERA5 NetCDF sample |  | OPTIONAL/REDUNDANT |  |
| `data/raw/weather/era5_pbl_2024_nov.nc` | .nc | 1.3MB | ERA5 NetCDF sample |  | OPTIONAL/REDUNDANT |  |
| `data/raw/weather/era5_precip_2024_nov.nc` | .nc | 192.2KB | ERA5 NetCDF sample |  | OPTIONAL/REDUNDANT |  |
| `data/raw/weather/open_meteo_ncr.parquet` | .parquet | 2.2MB | see domain audit |  | PRESENT |  |
| `data/raw/weather/weather_2016.csv` | .csv | 6.8MB | Yearly Open-Meteo-style weather CSV |  | RAW/PRIMARY candidate |  |
| `data/raw/weather/weather_2017.csv` | .csv | 6.5MB | Yearly Open-Meteo-style weather CSV |  | RAW/PRIMARY candidate |  |
| `data/raw/weather/weather_2018.csv` | .csv | 6.5MB | Yearly Open-Meteo-style weather CSV |  | RAW/PRIMARY candidate |  |
| `data/raw/weather/weather_2019.csv` | .csv | 6.5MB | Yearly Open-Meteo-style weather CSV |  | RAW/PRIMARY candidate |  |
| `data/raw/weather/weather_2020.csv` | .csv | 6.6MB | Yearly Open-Meteo-style weather CSV |  | RAW/PRIMARY candidate |  |
| `data/raw/weather/weather_2021.csv` | .csv | 6.5MB | Yearly Open-Meteo-style weather CSV |  | RAW/PRIMARY candidate |  |
| `data/raw/weather/weather_2022.csv` | .csv | 6.5MB | Yearly Open-Meteo-style weather CSV |  | RAW/PRIMARY candidate |  |
| `data/raw/weather/weather_2023.csv` | .csv | 6.5MB | Yearly Open-Meteo-style weather CSV |  | RAW/PRIMARY candidate |  |
| `data/raw/weather/weather_2024.csv` | .csv | 6.5MB | Yearly Open-Meteo-style weather CSV |  | RAW/PRIMARY candidate |  |
| `data/raw/weather/weather_2025.csv` | .csv | 6.5MB | Yearly Open-Meteo-style weather CSV |  | RAW/PRIMARY candidate |  |
| `data/raw/weather/weather_2026.csv` | .csv | 4.6MB | Yearly Open-Meteo-style weather CSV |  | RAW/PRIMARY candidate |  |

## 4. Pollution Audit

### 4.1 `delhi_ncr_all_stations_2016_2026.csv`

- Rows: **1,048,575**
- Columns (17): `['timestamp', 'station_id', 'station_name', 'latitude', 'longitude', 'pm25', 'pm10', 'no2', 'so2', 'co', 'o3', 'nh3', 'temperature_C', 'wind_speed_kmh', 'wind_direction_deg', 'pbl_height_m', 'cpcb_aqi']`
- Stations: **38**
- Timestamp range (parsed): **2016-01-01 00:00:00 → 2019-02-23 18:00:00**
- Config role: **DEVELOPMENT_INTERIM**
- Chunk-internal duplicate station+timestamp: **0**
- Coords outside NCR bbox (76.5, 78.0)/(27.5, 29.2): **0**
- Missing %: **0% on all columns audited** (suspicious for real CAAQMS).
- Notable ranges: pm25 [55.47, 1247.92]; cpcb_aqi [92, **3030**] uncapped; wind_direction_deg only [270, 330]; temperature_C max **32.2** (implausible for multi-year Delhi summers); wind_speed_kmh max 5.6.
- Full numeric min/max dicts: see `reports/data_audit/raw_audit_context.json`.

Suitability as PRIMARY: **usable for development only**. Filename overstates period. Pipeline replaces bundled weather with Open-Meteo/yearly weather when configured.

### 4.2 CPCB files

| File | Family | Has PM2.5 | Has AQI hour cols | Size | Notes |
| --- | --- | --- | --- | --- | --- |
| cpcb-aqi-2019.csv … 2025.csv | pollutant_15min_long | True | False | 1.7–3.2GB each | India-wide; file head is non-NCR (e.g. AP). NCR present — see streaming inventory below |
| cpcb-aqi-ncr.csv | aqi_wide_hourly | False | True | 15.2MB | Dates **2017-01-01 → 2023-12-31**; AQI hour columns only |

Prior streaming NCR inventory (evidence from `reports/cpcb_pollutant_yearly_inventory.json`):

- cpcb-aqi-2019.csv: India=12,473,466 NCR=1,994,234 stations=57 UTC 2019-01-01 00:00:00+00:00 → 2019-12-31 23:45:00+00:00
- cpcb-aqi-2020.csv: India=12,698,916 NCR=1,999,754 stations=57 UTC 2020-01-01 00:00:00+00:00 → 2020-12-31 23:45:00+00:00
- cpcb-aqi-2021.csv: India=13,060,990 NCR=1,994,054 stations=57 UTC 2021-01-01 00:00:00+00:00 → 2021-12-31 23:45:00+00:00
- cpcb-aqi-2022.csv: India=14,058,023 NCR=1,994,936 stations=57 UTC 2022-01-01 00:00:00+00:00 → 2022-12-31 23:45:00+00:00
- cpcb-aqi-2023.csv: India=18,120,878 NCR=1,993,183 stations=57 UTC 2023-01-01 00:00:00+00:00 → 2023-12-31 23:45:00+00:00
- cpcb-aqi-2024.csv: India=18,710,455 NCR=2,001,054 stations=57 UTC 2024-01-01 00:00:00+00:00 → 2024-12-31 23:45:00+00:00
- cpcb-aqi-2025.csv: India=18,838,322 NCR=1,997,329 stations=58 UTC 2025-01-01 00:00:00+00:00 → 2025-12-31 23:45:00+00:00

**Roles:**
- `cpcb-aqi-YYYY.csv` → **training inputs** after NCR filter + hourly aggregate (already processed).
- `cpcb-aqi-ncr.csv` → **validation/reference** for AQI levels; not pollutant concentrations.
- Do **not** concatenate yearly pollutant files with AQI-wide NCR file.

## 5. Weather Audit

- Yearly schemas identical: **True** (21 columns). UTC timestamps; convert to Asia/Kolkata for joins (see `docs/WEATHER_DATA_VALIDATION_REPORT.md`).
- Cities in yearly files (from prior validation, not first-5k-row sample): **Delhi, Noida, Gurugram, Ghaziabad, Faridabad**.
- `weather_2025.csv`: full year 2025-01-01 → 2025-12-31 (43,800 rows).
- `weather_2026.csv`: **partial** 2026-01-01 → **2026-09-11** (30,480 rows).
- `open_meteo_ncr.parquet`: 165,600 rows; **2016-01-01 → 2019-02-23** IST — overlaps interim pollution span only (redundant with yearly CSVs for longer history).

- `weather_2016.csv`: cols=21 rows=43920 range=2016-01-01 00:00:00+00:00→2016-12-31 23:00:00+00:00 geo={'lat_min': 28.57644844055176, 'lat_max': 28.57644844055176, 'lon_min': 77.18678283691406, 'lon_max': 77.18678283691406, 'locations': ['Delhi']}
- `weather_2017.csv`: cols=21 rows=43800 range=2017-01-01 00:00:00+00:00→2017-12-31 23:00:00+00:00 geo={'lat_min': 28.57644844055176, 'lat_max': 28.57644844055176, 'lon_min': 77.18678283691406, 'lon_max': 77.18678283691406, 'locations': ['Delhi']}
- `weather_2018.csv`: cols=21 rows=43800 range=2018-01-01 00:00:00+00:00→2018-12-31 23:00:00+00:00 geo={'lat_min': 28.57644844055176, 'lat_max': 28.57644844055176, 'lon_min': 77.18678283691406, 'lon_max': 77.18678283691406, 'locations': ['Delhi']}
- `weather_2019.csv`: cols=21 rows=43800 range=2019-01-01 00:00:00+00:00→2019-12-31 23:00:00+00:00 geo={'lat_min': 28.57644844055176, 'lat_max': 28.57644844055176, 'lon_min': 77.18678283691406, 'lon_max': 77.18678283691406, 'locations': ['Delhi']}
- `weather_2020.csv`: cols=21 rows=43920 range=2020-01-01 00:00:00+00:00→2020-12-31 23:00:00+00:00 geo={'lat_min': 28.57644844055176, 'lat_max': 28.57644844055176, 'lon_min': 77.18678283691406, 'lon_max': 77.18678283691406, 'locations': ['Delhi']}
- `weather_2021.csv`: cols=21 rows=43800 range=2021-01-01 00:00:00+00:00→2021-12-31 23:00:00+00:00 geo={'lat_min': 28.57644844055176, 'lat_max': 28.57644844055176, 'lon_min': 77.18678283691406, 'lon_max': 77.18678283691406, 'locations': ['Delhi']}
- `weather_2022.csv`: cols=21 rows=43800 range=2022-01-01 00:00:00+00:00→2022-12-31 23:00:00+00:00 geo={'lat_min': 28.57644844055176, 'lat_max': 28.57644844055176, 'lon_min': 77.18678283691406, 'lon_max': 77.18678283691406, 'locations': ['Delhi']}
- `weather_2023.csv`: cols=21 rows=43800 range=2023-01-01 00:00:00+00:00→2023-12-31 23:00:00+00:00 geo={'lat_min': 28.57644844055176, 'lat_max': 28.57644844055176, 'lon_min': 77.18678283691406, 'lon_max': 77.18678283691406, 'locations': ['Delhi']}
- `weather_2024.csv`: cols=21 rows=43920 range=2024-01-01 00:00:00+00:00→2024-12-31 23:00:00+00:00 geo={'lat_min': 28.57644844055176, 'lat_max': 28.57644844055176, 'lon_min': 77.18678283691406, 'lon_max': 77.18678283691406, 'locations': ['Delhi']}
- `weather_2025.csv`: cols=21 rows=43800 range=2025-01-01 00:00:00+00:00→2025-12-31 23:00:00+00:00 geo={'lat_min': 28.57644844055176, 'lat_max': 28.57644844055176, 'lon_min': 77.18678283691406, 'lon_max': 77.18678283691406, 'locations': ['Delhi']}
- `weather_2026.csv`: cols=21 rows=30480 range=2026-01-01 00:00:00+00:00→2026-09-11 23:00:00+00:00 geo={'lat_min': 28.57644844055176, 'lat_max': 28.57644844055176, 'lon_min': 77.18678283691406, 'lon_max': 77.18678283691406, 'locations': ['Delhi']}

- `open_meteo_ncr.parquet`: {'exists': True, 'rows': 165600, 'columns': ['timestamp', 'location_id', 'latitude', 'longitude', 'temperature', 'humidity', 'dew_point', 'precipitation', 'rain', 'pressure', 'surface_pressure', 'cloud_cover', 'visibility', 'wind_speed', 'wind_direction', 'wind_gusts', 'shortwave_radiation'], 'size_human': '2.2MB', 'date_min': '2016-01-01 00:00:00+05:30', 'date_max': '2019-02-23 23:00:00+05:30'}

### ERA5

- `era5_2024_nov.nc`: readable=True vars=['t2m', 'd2m', 'u10', 'v10', 'sp'] time=2024-11-01 00:00:00→2024-11-30 23:00:00 error=None
- `era5_pbl_2024_nov.nc`: readable=True vars=['blh'] time=2024-11-01 00:00:00→2024-11-30 23:00:00 error=None
- `era5_precip_2024_nov.nc`: readable=True vars=['tp'] time=2024-11-01 00:00:00→2024-11-30 23:00:00 error=None

**PRIMARY weather recommendation:** yearly `weather_YYYY.csv` → interim parquet (config `prefer_yearly_interim: true`), with Open-Meteo API as live/forecast. Treat ERA5 Nov-2024 NetCDFs as **optional research samples**, not core training weather.

## 6. Fire Audit

- `viirs-snpp_2016_India.csv`: rows=681,943 cols=15 looks_firms=True 2016-01-01→2016-12-31 size=50.9MB
- `viirs-snpp_2017_India.csv`: rows=604,151 cols=15 looks_firms=True 2017-01-01→2017-12-31 size=45.1MB
- `viirs-snpp_2018_India.csv`: rows=650,470 cols=15 looks_firms=True 2018-01-01→2018-12-31 size=48.5MB
- `viirs-snpp_2019_India.csv`: rows=537,746 cols=15 looks_firms=True 2019-01-01→2019-12-31 size=40.1MB
- `viirs-snpp_2020_India.csv`: rows=489,632 cols=15 looks_firms=True 2020-01-01→2020-12-31 size=36.5MB
- `viirs-snpp_2021_India.csv`: rows=771,938 cols=15 looks_firms=True 2021-01-01→2021-12-31 size=57.6MB
- `viirs-snpp_2022_India.csv`: rows=591,594 cols=15 looks_firms=True 2022-01-01→2022-12-31 size=44.1MB
- `viirs-snpp_2023_India.csv`: rows=579,733 cols=15 looks_firms=True 2023-01-01→2023-12-31 size=43.3MB
- `viirs-snpp_2024_India.csv`: rows=552,312 cols=15 looks_firms=True 2024-01-01→2024-12-31 size=41.2MB

Ancillary: `{'firms_coverage.json': {'exists': True, 'size_human': '746B', 'role': 'metadata/coverage', 'raw': False, 'keys': ['schema_version', 'bbox', 'radii_km', 'lookback_hours', 'source', 'notes', 'windows', 'written_at']}, 'firms_stubble_sample.csv': {'exists': True, 'size_human': '475.6KB', 'role': 'sample/derived', 'raw': False, 'columns': ['latitude', 'longitude', 'bright_ti4', 'scan', 'track', 'acq_date', 'acq_time', 'satellite', 'instrument', 'confidence', 'version', 'bright_ti5', 'frp', 'daynight', 'type', 'firms_source', 'season_year'], 'rows_full': 5000}, 'firms_stubble_seasons.parquet': {'exists': True, 'size_human': '1.6MB', 'role': 'derived seasons table', 'raw': False, 'columns': ['latitude', 'longitude', 'bright_ti4', 'scan', 'track', 'acq_date', 'acq_time', 'satellite', 'instrument', 'confidence', 'version', 'bright_ti5', 'frp', 'daynight', 'type', 'firms_source', 'season_year'], 'rows': 81278}}`

**2025/2026 FIRMS:** NOT required until the training pollution span includes those years. Current VIIRS raw ends 2024; sufficient for 2016–2024 fire features.

## 7. Spatial/OSM Audit

Road density CSV: `{'rows': 12614, 'columns': ['cell_id', 'center_lon', 'center_lat', 'road_length_km', 'road_density_km_per_km2', 'n_road_segments', 'dist_to_nearest_road_m'], 'lon_min': 76.755149, 'lon_max': 77.848984, 'lat_min': 27.836772, 'lat_max': 28.919101, 'duplicate_cell_id': 0, 'role': 'DERIVED static road features (not raw OSM)', 'model_ready': True, 'stations_near_cell_rough': '38/38'}`

OSM/archives: `[{'file': 'data/raw/spatial/osm/central-zone-260910.osm.pbf', 'size_human': '334.9MB', 'ext': '.pbf', 'ml_input': False, 'role': 'RAW_GIS_PROVENANCE', 'geographic_note': 'Geofabrik-style zone extract name; India-region expected; bbox not re-parsed from PBF', 'relevant_to_delhi_ncr': True, 'bbox_verified': False}, {'file': 'data/raw/spatial/osm/NewDelhi.osm.pbf', 'size_human': '35.4MB', 'ext': '.pbf', 'ml_input': False, 'role': 'RAW_GIS_PROVENANCE', 'geographic_note': 'Named NewDelhi extract; osmium not available to verify bbox in this audit', 'relevant_to_delhi_ncr': True, 'bbox_verified': False}, {'file': 'data/raw/spatial/osm/northern-zone-260910.osm.pbf', 'size_human': '212.9MB', 'ext': '.pbf', 'ml_input': False, 'role': 'RAW_GIS_PROVENANCE', 'geographic_note': 'Geofabrik-style zone extract name; India-region expected; bbox not re-parsed from PBF', 'relevant_to_delhi_ncr': True, 'bbox_verified': False}, {'file': 'data/raw/spatial/osm/planet_12.881,52.302_13.896,52.731.osm.geopackage.zip', 'size_human': '299.3MB', 'ext': '.zip', 'ml_input': False, 'role': 'RAW_GIS_PROVENANCE', 'geographic_note': 'Filename bbox ~Berlin (lon 12.8–13.9, lat 52.3–52.7) — NOT Delhi/NCR', 'relevant_to_delhi_ncr': False}]`

GPKG zip: `{'zip': '479.4MB', 'status': 'INSPECTED', 'primary_road_layer': 'gis_osm_roads_free', 'n_layers': 20, 'crs': 'WGS 84 / CRS84 (lon/lat degrees)', 'roads_features': 1892418, 'roads_bounds': [69.149602, 23.0244425, 79.5407261, 35.5686243], 'ml_input': False, 'role': 'RAW_GIS (Geofabrik northern zone)'}`

Model-ready spatial features = **delhi_ncr_road_density_proximity.csv**. OSM/GPKG = provenance. Berlin geopackage zip = **do not use**.

Calendar: `{'holiday_csv': {'rows': 152, 'columns': ['date', 'holiday_name', 'scope', 'official_source_url', 'observed', 'source_url', 'source_page', 'source_host_status', 'record_status', 'amendment_warning', 'checked_on'], 'date_min': '2018-01-26', 'date_max': '2026-12-25', 'scopes': {'Central government administrative offices in Delhi/New Delhi; not all NCR offices': 135, 'University of Delhi notification adopting DoPT calendar; do not generalise to all NCR offices': 17}, 'role': 'calendar reference (Central Gov Delhi — not all NCR)', 'ml_direct': False}, 'pdf': [{'name': 'Holidays to be observed in Central Government Offices during the year 2026.pdf', 'size': '177.1KB', 'role': 'reference/validation', 'ml_direct': False}]}`

## 8. Cross-Dataset Alignment

| Join | Strategy in repo | Status |
| --- | --- | --- |
| Pollution station + timestamp | `station_id` + Asia/Kolkata hourly | OK if using locations.yaml IDs; CPCB names need crosswalk |
| Weather | City/location centroids → stations; yearly interim | OK when `prefer_yearly_interim` |
| Fires | Haversine rings to stations; UTC→IST | OK for 2016–2024 raw |
| Roads | Static nearest-cell to station lat/lon | OK (38/38 previously matched) |
| AQI-wide CPCB | Separate; not pollutant join key | Keep separate |

Timezone: project standard **Asia/Kolkata**. Yearly CPCB timestamps are **UTC** in file (+0000) — ingest converts. Weather/Open-Meteo typically local or UTC depending on file — verify in yearly headers.

## 9. Data Quality Problems

### CRITICAL
- Bundled master pollution filename claims 2016–2026 but series ends ~2019-02-23; config still defaults to it.
- Berlin OSM geopackage present under spatial/osm — wrong geography.

### HIGH
- CPCB yearly vs AQI-ncr schema confusion risk if concatenated.
- Station name→ID collisions when matching CPCB names to yaml (duplicate timestamps after match).
- Bundled master may be pre-imputed (documented elsewhere); treat magnitudes cautiously.

### MEDIUM
- ERA5 Nov-2024-only files redundant with yearly weather.
- Multiple overlapping OSM extracts (NewDelhi / central / northern / gpkg).
- Holiday PDF OCR blocked; calendar scope limited.

### LOW
- `firms_stubble_*` samples are derived/meta, not raw.
- `docs/REMAINING_SOURCES.csv` missing.

## 10. Redundant Data

| Keep | Redundant / archive | Why |
| --- | --- | --- |
| Yearly weather CSVs (+ interim) | `open_meteo_ncr.parquet` if fully overlapped; ERA5 Nov samples | Prefer one training weather path |
| Road density CSV | Multiple OSM PBFs + northern GPKG for *features* | OSM is provenance only |
| VIIRS yearly CSVs | firms_stubble_sample | Sample not needed for training |
| CPCB yearly pollutants (NCR processed) | AQI-wide as pollutant source | Different semantics |
| — | Berlin geopackage zip | Wrong continent |

## 11. Missing Data

| Data | Required? | Why | Component | Priority | Substitute? |
| --- | --- | --- | --- | --- | --- |
| Pollution 2016–2018 full CPCB 15-min NCR | STRONGLY RECOMMENDED | Gap vs 2019–2025 CPCB yearly | Training span | High | Bundled interim only (truncated/quality concerns) |
| Switch config to CPCB NCR hourly processed | REQUIRED for long-span train | Default still interim CSV | Loader | High | Manual override path exists |
| Observed traffic volumes | OPTIONAL | Proxies exist | Traffic factor | Low | road_density + rush-hour proxy |
| DEM/elevation | NOT NEEDED | Not in config/features as required | — | — | — |
| LULC / population / built-up | OPTIONAL | Not required by current factor set | — | Low | industry/construction proxies |
| FIRMS 2025–2026 | NOT NEEDED yet | No matching requirement until train includes those years | Fires | — | — |
| NCR-wide holiday calendars | OPTIONAL | Scope-limited holidays already | Calendar | Low | Central-gov Delhi flags |
| REMAINING_SOURCES.csv | OPTIONAL (process) | Checklist documentation | Docs | Low | This audit |

## 12. Recommended Canonical Sources

| Category | PRIMARY | SECONDARY / REFERENCE | EXCLUDE FROM MODEL INPUT |
| --- | --- | --- | --- |
| Pollution | `data/processed/pollution/cpcb_pollutant_ncr_hourly.parquet` (from yearly CPCB) once validated in loader | Bundled interim for smoke tests; `cpcb-aqi-ncr.csv` for AQI reference | Raw India-wide yearly CSVs unfiltered; Berlin zip |
| Weather | Yearly `weather_YYYY.csv` / interim parquet | Open-Meteo API forecast; open_meteo_ncr.parquet if non-overlapping gaps | ERA5 Nov-2024-only as sole weather |
| Fire | `viirs-snpp_YYYY_India.csv` → interim North India | coverage json | stubble sample as raw |
| Spatial | `delhi_ncr_road_density_proximity.csv` | locations.yaml coords | OSM PBF/GPKG direct; Berlin archive |
| Calendar | Notification CSV → processed features | Holiday PDF validation | PDF as features |

## 13. Final Data Readiness Matrix

| Category | Current Status | Complete? | Valid? | Model Ready? | Action |
| --- | --- | --- | --- | --- | --- |
| Pollution | Interim + CPCB 2019–2025 NCR processed | Partial (2016–18 gap / config default) | Mostly | After loader switch | Point override to processed hourly; validate schema |
| Weather | Yearly 2016–2026 present | Yes (2026 may be partial YTD) | Yes if schemas identical | Yes | Prefer yearly interim |
| Fire | 2016–2024 VIIRS | Yes for ≤2024 train | Yes | Yes | No 2025/26 until needed |
| Spatial | Derived CSV + OSM provenance | Yes for roads | Yes | Yes (CSV) | Ignore Berlin zip; don't ML-feed PBF |
| Calendar | CSV yes; PDF blocked OCR | Partial | Scope-limited | Partial | Keep scope flags |

## 14. Exact Next Steps

### MUST FIX
1. Do not use Berlin `planet_12.881,...geopackage.zip` for NCR features.
2. Keep `cpcb-aqi-ncr.csv` out of pollutant concatenation.
3. Before production training, set pollution primary to validated CPCB NCR hourly processed (or equivalent), not Excel-truncated interim alone.

### SHOULD FIX
4. Document/resolve station-name collisions in CPCB→yaml matching.
5. Confirm weather_2026 completeness (partial year expected).
6. Archive or clearly label ERA5 Nov-2024 and overlapping OSM extracts as provenance.

### OPTIONAL
7. Add 2016–2018 CPCB 15-min if full-history training desired.
8. OCR-validate 2026 holiday PDF.
9. Observed traffic / LULC only if ablation justifies.

## 15. Files That Should NOT Be Used Directly by the Model

- All `*.osm.pbf`, `*.gpkg.zip`, Berlin geopackage
- Raw India-wide `cpcb-aqi-YYYY.csv` without NCR filter
- `cpcb-aqi-ncr.csv` as pollutant concentrations
- Holiday PDF
- `firms_stubble_sample.csv` / seasons parquet as if raw FIRMS
- ERA5 Nov-2024 NetCDFs as complete weather history
- `docs/REMAINING_SOURCES.csv` (missing; checklist only when present)

---

*Generated by `scripts/raw_data_layer_audit.py`. Timezone standard: Asia/Kolkata. No raw files modified.*

# Post-Fix Status

**Updated:** after `scripts/build_unified_training_dataset.py` (data fixes only; **no model retrain**).

| Item | Status |
| --- | --- |
| Pollution primary source | `data/processed/pollution/cpcb_pollutant_ncr_hourly.parquet` (config `paths.raw_pollution`) |
| Actual pollution coverage | ~2019-01-01 → 2026-01-01 Asia/Kolkata; yaml-matched stations in unified |
| Weather primary source | `data/processed/weather/weather_ncr_hourly.parquet` (from yearly CSVs) |
| FIRMS coverage | Interim North-India 2016–2024; sample week fire join OK; full unified defers fire columns to feature_engineering |
| Spatial source | `delhi_ncr_road_density_proximity.csv` → station crosswalk (38/38) |
| Berlin dataset | **Excluded** from all NCR processing (`is_excluded_spatial_path`) — file retained on disk |
| AQI dataset role | `cpcb_aqi_ncr_reference.parquet` — reference/validation only |
| Truncated master CSV | Smoke-test path only (`raw_pollution_smoke_test`) |
| Unified dataset path | `data/processed/unified/unified_station_hourly.parquet` |
| Unified coverage | 2019-01-01 05:00 → 2026-01-01 05:00 IST; **34** yaml-matched stations; **~1,887,913** rows |
| Weather join | **100%** match on unified + sample |
| Road join | **100%** on matched stations |
| Remaining missingness | Pollutants: pm25~1.3%, pm10~4%, nh3~15%, so2~12% (NaN retained); weather/roads 0% on matched |
| Unresolved | No CPCB yearly 2016–2018; on-disk models not retrained; fire features not materialized in full unified parquet |
| Ready for model training? | **READY FOR MODEL TRAINING** on the unified/primary archive (expect retrain before operational claims). Chronological split + leakage tests still apply. |

See also: `docs/DATA_PIPELINE_STATUS.md`, `docs/UNIFIED_DATA_SCHEMA.md`.

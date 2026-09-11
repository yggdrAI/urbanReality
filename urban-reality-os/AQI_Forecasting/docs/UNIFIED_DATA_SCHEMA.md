# Unified data schema

Canonical contract for station-level hourly forecasting (Delhi NCR).

## Modeling design (from repository)

- **Spatial:** station-level (`station_id`), not primary grid modeling
- **Temporal:** hourly (`Asia/Kolkata`)
- **Target:** CPCB NAQI `aqi` at horizons 1…72h (computed from pollutants; not raw AQI-wide CSV)
- **Split:** chronological only

## Join keys

| Table | Key |
| --- | --- |
| Pollution | `station_id` + `timestamp` |
| Weather | `weather_location_id` (= mapped `location_id`) + `timestamp` |
| Spatial roads | `station_id` → static crosswalk |
| Fires | station lat/lon + `timestamp` via `add_fire_features` (feature stage) |

## Required / used columns

### Identity

| Column | Type | Notes |
| --- | --- | --- |
| `timestamp` | datetime tz-aware | Asia/Kolkata, floored to hour |
| `station_id` | string | Prefer `locations.yaml` IDs |
| `location_id` | string | City/region key for weather |
| `latitude`, `longitude` | float | From yaml for matched stations |

### Pollution (concentrations — NOT AQI)

| Column | Units (CPCB headers) | Availability |
| --- | --- | --- |
| `pm25`, `pm10` | µg/m³ | required |
| `no2`, `so2`, `o3`, `nh3` | µg/m³ | used when present |
| `co` | mg/m³ | used when present |
| `no`, `nox` | optional extras | retained |

**Do not** put `cpcb-aqi-ncr.csv` hour values in these columns.

### Weather (historical_observation)

| Column | Notes |
| --- | --- |
| `temperature`, `humidity`, `wind_speed`, `wind_direction` | primary |
| `precipitation`, `pressure` / `surface_pressure`, `cloud_cover` | primary |
| `visibility`, `pbl_height`, `shortwave_radiation` / radiation fields | optional; often missing |
| `weather_input_mode` | `historical_observation` |
| `weather_grid_fallback` | e.g. greater_noida → noida |

### Spatial (static)

| Column | Source |
| --- | --- |
| `road_density_km_per_km2`, `road_length_km`, `n_road_segments`, `dist_to_nearest_road_m` | road-density CSV via crosswalk |

### Fires (at feature_engineering)

As defined in `src/factors/fires.py` (ring counts, FRP proxies, `firms_coverage_flag`). Not required inside the base unified parquet; verified on sample join.

### Calendar (optional at assemble)

Central-gov Delhi holiday flags — scope-limited; not all-NCR.

## Explicitly excluded

- Berlin OSM: `planet_12.881,52.302_13.896,52.731.osm.geopackage.zip`
- Merging AQI-wide with pollutant concentrations
- ERA5 Nov-2024-only as sole weather history
- Feeding OSM PBF/GPKG directly to the model

## Feature timing (leakage)

| Feature class | Available at forecast origin t? |
| --- | --- |
| Pollutants / AQI at t | Yes (nowcast) |
| Lags / rolling ending at t | Yes |
| Targets t+h | Labels only — never features |
| Static roads | Yes |
| Holidays (gazetted) | Yes with scope caveats |
| Weather at t | historical_observation — for direct models config may align weather to t+h as forecast *proxy* (`training_alignment`) |
| Fires at t | Detections with acquisition ≤ t; coverage flagged |

## Output paths

- Primary pollution: `data/processed/pollution/cpcb_pollutant_ncr_hourly.parquet`
- AQI reference: `data/processed/pollution/cpcb_aqi_ncr_reference.parquet`
- Weather: `data/processed/weather/weather_ncr_hourly.parquet`
- Unified: `data/processed/unified/unified_station_hourly.parquet`

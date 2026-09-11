# Data pipeline status

## 1. Raw sources (immutable)

| Role | Path |
| --- | --- |
| Pollution pollutants | `data/raw/pollution/cpcb-aqi-2019.csv` … `cpcb-aqi-2025.csv` |
| Pollution AQI reference | `data/raw/pollution/cpcb-aqi-ncr.csv` |
| Truncated smoke CSV | `data/raw/pollution/delhi_ncr_all_stations_2016_2026.csv` |
| Weather | `data/raw/weather/weather_YYYY.csv` (2016–2026) |
| Fires | `data/raw/fires/viirs-snpp_YYYY_India.csv` (2016–2024) |
| Spatial model-ready | `data/raw/spatial/delhi_ncr_road_density_proximity.csv` |
| OSM provenance | `data/raw/spatial/osm/*.osm.pbf` (excl. Berlin zip) |

## 2. Processed sources

| Role | Path |
| --- | --- |
| **Primary pollution** | `data/processed/pollution/cpcb_pollutant_ncr_hourly.parquet` |
| AQI reference | `data/processed/pollution/cpcb_aqi_ncr_reference.parquet` |
| **Primary weather** | `data/processed/weather/weather_ncr_hourly.parquet` |
| Road crosswalk | `data/processed/spatial/station_road_density_crosswalk.parquet` |
| **Unified** | `data/processed/unified/unified_station_hourly.parquet` |
| Unified sample | `data/processed/unified/unified_sample_week.parquet` |

## 3. Transformations

1. India CPCB 15-min → NCR city filter → interim yearly parquet  
2. Station-name match to `locations.yaml` → hourly mean of 15-min → collapse colliding names to `station_id`+hour  
3. Weather yearly CSV → interim → concatenated hourly canonical  
4. Road CSV → nearest-cell station crosswalk (WGS84 haversine)  
5. Unified left-join: pollution ⋈ weather(`weather_location_id`,`timestamp`) ⋈ road(`station_id`)  
6. Sample week also runs `add_fire_features` (full unified defers fires to feature_engineering)

## 4. Join keys

- Pollution: `station_id` + `timestamp` (Asia/Kolkata hour)  
- Weather: `weather_location_id` + `timestamp`  
- Spatial: `station_id`  
- Fires: station coordinates + timestamp (existing factor module)

## 5. Temporal resolution

Hourly. CPCB aggregation: mean of available 15-min samples in the clock hour (no invented values).

## 6. Spatial strategy

Station-level. Weather at city centroids; Greater Noida → Noida fallback. Roads static nearest cell.

## 7. Leakage protections

- No AQI-wide values used as pollutant features  
- Chronological splits remain required in training code  
- Weather labelled `historical_observation`; horizon alignment handled in train (`training_alignment`)  
- Fire features use detections at/before t with coverage flags  
- Out-of-range pollutants flagged, not silently dropped  

## 8. Known limitations

- Unified includes **yaml-matched stations only** (34) — unmatched CPCB names excluded from unified (retained in primary parquet)  
- Pollution primary starts **2019** (no CPCB yearly 2016–2018 in raw)  
- Full unified does **not** materialize fire columns (cost); sample proves join  
- Models on disk not retrained on this archive  

## 9. Reproduce preprocessing

```bash
# If interim CPCB/weather missing, rebuild from raw first:
# python scripts/audit_new_raw_sources.py
# python scripts/prepare_weather_yearly.py
# python scripts/prepare_firms_north_india.py

python scripts/build_unified_training_dataset.py
python -m pytest tests/test_unified_data_pipeline.py tests/test_leakage.py -q
```

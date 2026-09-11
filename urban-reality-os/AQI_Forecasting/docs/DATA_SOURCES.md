# Data sources

This project uses only documented public sources. Nothing below is a fake endpoint.
If a source cannot be obtained (missing key, truncated file, implausible fields),
the pipeline **flags the limitation** instead of inventing values.

Timezone for all Delhi NCR series: **Asia/Kolkata**.

---

## 1. Historical training pollution file (local)

| Field | Value |
| --- | --- |
| Source name | Bundled Delhi NCR station-hour file in this repository |
| Path | `data/raw/pollution/delhi_ncr_all_stations_2016_2026.csv` |
| Role | **DEVELOPMENT_INTERIM** (`config.data.role`) — runnable pipeline only |
| Official URL | None — this is a local file, **not** a CPCB bulk-download API |
| Variables | `timestamp`, `station_id`, `station_name`, `latitude`, `longitude`, `pm25`, `pm10`, `no2`, `so2`, `co`, `o3`, `nh3`, `temperature_C`, `wind_speed_kmh`, `wind_direction_deg`, `pbl_height_m`, `cpcb_aqi` |
| Temporal resolution | Hourly |
| Geographic resolution | 38 named stations across Delhi, Noida, Greater Noida, Ghaziabad, Gurugram, Faridabad |
| Observed time range | **2016-01-01 00:00 to 2019-02-23 18:00 Asia/Kolkata** |
| Row count | **1,048,575** |
| License | Unknown for the bundled file. Treat as project-local training data. Do not redistribute as official CPCB data. |

To attach a longer genuine archive without code rewrites: place the file under
`data/raw/pollution/` and set `paths.raw_pollution_override` (or update
`paths.raw_pollution`) in `config/config.yaml`. Required columns include
`timestamp`, `station_id`, `pm25`, `pm10`. Do **not** retrain final production
models until that archive is validated.

### Confirmed limitations (do not ignore)

1. **Excel truncation.** `1,048,575` data rows is Excel's maximum. The filename says `2016_2026` but the series stops on **2019-02-23**. There is **no 2019–2026 history** in this repository.
2. **Zero missingness.** Every pollutant and weather column is complete. Real CAAQMS archives have downtime. The file is almost certainly pre-imputed, modelled, or otherwise filled.
3. **Implausible bundled meteorology.** Wind direction only spans ~270–330°. Maximum temperature in a multi-year file that includes summers is ~32 °C. Wind speed is capped near 5.6 km/h. These are not usable as meteorology. The pipeline replaces them with Open-Meteo when the download succeeds.
4. **Uncapped `cpcb_aqi`.** About 60% of rows exceed 500. Official CPCB AQI is published on a **0–500** scale. The project recalculates AQI with the CPCB breakpoint table and caps at 500.
5. **PM2.5 floor.** The minimum PM2.5 in the file is ~55 µg/m³. Delhi monsoon hours are often much lower. Treat pollutant magnitudes as **internally consistent for modelling**, not as an official climatology.
6. **Lead (Pb)** is not in the file. The AQI calculator accepts Pb when present and skips it otherwise.

The data-quality HTML report (`reports/data_quality_report.html`) records these findings. Suspicious rows are **flagged, not deleted**.

---

## 2. CPCB real-time AQI (data.gov.in)

| Field | Value |
| --- | --- |
| Source name | Real time Air Quality Index — Central Pollution Control Board |
| Official URL | https://www.data.gov.in/catalog/real-time-air-quality-index |
| API | `GET https://api.data.gov.in/resource/3b01bcb8-0b14-4abf-b6f2-c1bfd384ba69` |
| Variables | `country, state, city, station, last_update, pollutant_id, pollutant_min, pollutant_max, pollutant_avg, pollutant_unit` plus lat/lon when provided |
| Pollutant IDs observed in the public schema | PM2.5, PM10, NO2, NH3, SO2, CO, OZONE |
| Temporal resolution | Snapshot, typically hourly |
| Geographic resolution | Monitoring station |
| Historical availability | **Not a historical archive.** This resource is current conditions only. |
| API requirements | Free API key from data.gov.in. Set `DATA_GOV_API_KEY` in `.env`. |
| Rate limits | Not numerically published. Cache hourly. Shared demo keys are heavily throttled — use your own key. |
| Update frequency | Approximately hourly |
| License | Government Open Data Licence — India / NDSAP. Attribution required. https://data.gov.in/sites/default/files/NDSAP_OpenDataLicense.pdf |
| Known limitations | Station names will **not** exactly match the 38 IDs in the training file. Coverage changes as CPCB adds or retires CAAQMS sites. `pollutant_avg` is a station average for the current bulletin, not a raw 15-minute series. |

Interactive official dashboard (no bulk API): https://airquality.cpcb.gov.in/AQI_India/

How AQI is calculated (CPCB): https://airquality.cpcb.gov.in/ccr_docs/How_AQI_Calculated.pdf

CAAQMS historical download UI (manual, not automated here): https://app.cpcbccr.com/ccr/#/caaqm-dashboard-all/caaqm-landing

---

## 3. OpenAQ v3

| Field | Value |
| --- | --- |
| Source name | OpenAQ |
| Official URL | https://docs.openaq.org |
| API | `https://api.openaq.org/v3/locations` and `https://api.openaq.org/v3/sensors/{id}/measurements` |
| Variables | Provider-dependent; typically PM2.5, PM10, NO2, SO2, CO, O3 |
| Temporal resolution | Native sensor interval; hourly aggregates available |
| Geographic resolution | Location / sensor |
| Historical availability | Recent measurements via API; full archive policy is documented by OpenAQ (not mirrored in this repo) |
| API requirements | Register at https://explore.openaq.org/register. Header `X-API-Key`. Set `OPENAQ_API_KEY`. |
| Rate limits | Enforced per key; see OpenAQ account limits |
| License | Upstream licenses vary by provider. CPCB-origin data must still be attributed to CPCB. |
| Known limitations | Location IDs are OpenAQ IDs, not `DEL_AV`-style training IDs. Used as a live-data fallback, not as the training archive. |

---

## 4. Open-Meteo (weather — default)

| Field | Value |
| --- | --- |
| Source name | Open-Meteo Historical Weather API and Forecast API |
| Official URLs | https://open-meteo.com/en/docs/historical-weather-api · https://open-meteo.com/en/docs |
| Archive API | `https://archive-api.open-meteo.com/v1/archive` |
| Forecast API | `https://api.open-meteo.com/v1/forecast` |
| Variables used | temperature_2m, relative_humidity_2m, dew_point_2m, precipitation, rain, pressure_msl, surface_pressure, cloud_cover, visibility, wind_speed_10m, wind_direction_10m, wind_gusts_10m, shortwave_radiation |
| Temporal resolution | Hourly |
| Geographic resolution | Grid cell (~9–25 km depending on model / ERA5 blend), requested at NCR city centroids |
| Historical availability | ERA5 / ERA5-Land based archive from 1940 |
| API requirements | No key for non-commercial use. Optional `OPEN_METEO_API_KEY` for commercial plans. |
| Rate limits | Fair-use on the public instance; back off if you receive HTTP 429 |
| License | See https://open-meteo.com/en/license — attribution required |
| Update frequency | Forecast: several times per day. Archive: after ERA5 availability (typically a few days lag). |
| Known limitations | City-centroid weather is **not** station micrometeorology. Visibility / radiation can be missing at the edge of the archive. Future weather used at forecast time is itself a forecast, not truth. |

---

## 5. ERA5 / Copernicus CDS (optional research weather)

| Field | Value |
| --- | --- |
| Source name | ERA5 hourly reanalysis (single levels) |
| Official URL | https://cds.climate.copernicus.eu/datasets/reanalysis-era5-single-levels |
| Scripts | `src/download/download_era5.py`, `src/download/download_era5_pbl.py` |
| Variables | 2m temperature, 2m dewpoint, 10m wind u/v, surface pressure, total precipitation, surface solar radiation, boundary-layer height |
| Temporal resolution | Hourly |
| Geographic resolution | 0.25° (ERA5) |
| API requirements | CDS account. `CDS_URL` + `CDS_KEY` in `.env` (or `~/.cdsapirc`) |
| License | Copernicus licence; attribution required |
| Known limitations | Download quotas. Not required for the default pipeline because Open-Meteo already serves ERA5-based archive weather. |

---

## 5b. Yearly historical weather CSVs (2016–2026)

| Field | Value |
| --- | --- |
| Path | `data/raw/weather/weather_YYYY.csv` (immutable) |
| Interim | `data/interim/weather/weather_ncr_YYYY.parquet` |
| Cities / grids | Delhi, Noida, Gurugram, Ghaziabad, Faridabad |
| Greater Noida | **No dedicated grid** — proposed nearest-grid fallback to **Noida** (documented) |
| Timestamp | Raw `date` is **UTC**; interim adds `timestamp_utc` + `timestamp` (Asia/Kolkata) |
| Mode | `historical_observation` (reanalysis/archive assumed — not archived forecasts) |
| Missing | visibility and 850/925 hPa winds are 100% missing — **not imputed** |
| Validation | `docs/WEATHER_DATA_VALIDATION_REPORT.md` |
| Schema proposal | `docs/WEATHER_SCHEMA_PROPOSAL.md` |
| Rebuild | `python scripts/prepare_weather_yearly.py` |

---

## 6. NASA FIRMS (active-fire detections)

| Field | Value |
| --- | --- |
| Source name | NASA FIRMS VIIRS-SNPP (India annual extracts) |
| Official URL | https://firms.modaps.eosdis.nasa.gov/ |
| Raw (do not overwrite) | `data/raw/fires/viirs-snpp_YYYY_India.csv` (2016–2024) |
| Interim (derived) | `data/interim/fires/firms_north_india_YYYY.parquet` |
| Coverage manifest | `data/interim/fires/firms_coverage_manifest.csv` |
| Variables | latitude, longitude, acq_date, acq_time, timestamp_utc, frp, bright_ti4/5, confidence, type, satellite, instrument, version |
| Temporal resolution | Overpass / detection time (UTC); aggregated hourly in features |
| Geographic filter (interim) | lon 72–82, lat 24.5–34 (North India source region for NCR) |
| Confidence policy | **None** at interim ingest — all detections retained |
| Naming | FIRMS active-fire detections (not confirmed crop-residue burning) |
| License | NASA FIRMS terms; attribution required |
| Status in project | PARTIALLY_AVAILABLE — full-year India raw → North-India interim for 2016–2024 |
| Rebuild interim | `python scripts/prepare_firms_north_india.py` |

Inventory / validation: `reports/firms_raw_inventory.csv`, `reports/firms_north_india_validation.md`.

See also `docs/MULTI_FACTOR.md` for traffic / industry / construction **PROXY** assets under `data/external/` (not emission measurements).


---

## What this project does **not** have

- An official CPCB 2016–2026 hourly bulk API. CPCB’s public machine-readable API is a **realtime snapshot**.
- Lead (Pb) observations in the training file.
- Archived Open-Meteo *forecasts* (as opposed to reanalysis) for 2016–2019. Training therefore uses **actual** archive weather as a proxy for “weather known at the horizon.” That is optimistic relative to operational use; it is documented in `docs/MODELING.md`.
- Guaranteed live dashboard numbers without `DATA_GOV_API_KEY`.

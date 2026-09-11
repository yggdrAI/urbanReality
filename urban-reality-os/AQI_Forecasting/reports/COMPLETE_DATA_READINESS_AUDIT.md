# Complete data ingestion & readiness audit

Generated: 2026-09-12. Raw files were **not** modified. **No model retrain.**

---

## A. Discovered datasets and roles

| Dataset (on disk) | Role |
| --- | --- |
| `data/raw/pollution/cpcb-aqi-2019.csv` … `cpcb-aqi-2025.csv` | RAW India-wide **15-min pollutant + on-site met** (despite “aqi” in filename) |
| `data/raw/pollution/cpcb-aqi-ncr.csv` | RAW NCR **wide hourly AQI** (not pollutant µg/m³) |
| `data/raw/pollution/delhi_ncr_all_stations_2016_2026.csv` | Existing DEVELOPMENT_INTERIM training extract (truncated ~2019) |
| `data/raw/spatial/delhi_ncr_road_density_proximity.csv` | DERIVED static road-density grid (usable ML spatial features) |
| `data/raw/spatial/osm/NewDelhi.osm.pbf` | RAW OSM city extract (provenance; not ML input) |
| `data/raw/spatial/osm/central-zone-260910.osm.pbf` | RAW OSM central-zone extract (not ML input) |
| `data/raw/spatial/osm/northern-zone-260910.osm.pbf` | RAW OSM northern-zone extract (not ML input) |
| `data/raw/spatial/northern-zone-260910-free.gpkg.zip` | RAW Geofabrik multi-layer GPKG archive (not ML input) |
| `data/raw/calendar/ALL_YEARS_NOTIFICATION_REFERENCE_2018_2026.csv` | Calendar reference → scope-limited holiday features |
| `data/raw/calendar/Holidays to be observed in Central Government Offices during the year 2026.pdf` | Official PDF validation source (not ML input) |
| `docs/REMAINING_SOURCES.csv` | **MISSING** — checklist not present |

**Name mismatch vs your list:** there are no `cpcb-air-quality-*.csv` files. Yearly files are named `cpcb-aqi-YYYY.csv` and also include **2019** and **2024**. OSM/GPKG paths differ (under `osm/`; GPKG is `.zip`). Holiday PDF uses the long official title. `REMAINING_SOURCES.csv` is still absent.

---

## B–F. CPCB yearly pollutant files (compatible family)

**Schema (identical 2019–2025):** 29 columns  
`Station ID, State, City, Station Name, Timestamp, PM2.5, PM10, NO, NO2, NOx, NH3, SO2, CO, Ozone, Benzene, Toluene, Xylene, O Xylene, Eth-Benzene, MP-Xylene, AT, RH, WS, WD, RF, TOT-RF, SR, BP, VWS`  
Units are in headers (µg/m³, mg/m³, ppb, °C, %, m/s, deg, mm, W/mt2, mmHg).  
**Temporal resolution:** 15 minutes. **Timestamps:** UTC (`+0000`).

| File | India rows | NCR rows | NCR stations | NCR PM2.5 non-null | NCR PM2.5 missing | Dupes (name+ts) | UTC range |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |
| 2019 | 12,473,466 | 1,994,234 | 57 | 1,564,967 | 429,267 | 0 | 2019-01-01 → 2019-12-31 23:45 |
| 2020 | 12,698,916 | 1,999,754 | 57 | 1,657,103 | 342,651 | 0 | 2020 full year |
| 2021 | 13,060,990 | 1,994,054 | 57 | 1,711,546 | 282,508 | 0 | 2021 full year |
| 2022 | 14,058,023 | 1,994,936 | 57 | 1,763,257 | 231,679 | 0 | 2022 full year |
| 2023 | 18,120,878 | 1,993,183 | 57 | 1,750,753 | 242,430 | 0 | 2023 full year |
| 2024 | 18,710,455 | 2,001,054 | 57 | 1,774,226 | 226,828 | 0 | 2024 full year |
| 2025 | 18,838,322 | 1,997,329 | 58 | 1,697,714 | 299,615 | 0 | 2025 full year |

**NCR filter:** cities ∈ {Delhi, Faridabad, Ghaziabad, Gurugram/Gurgaon, Noida, Greater Noida} or State=Delhi.  
**Station ID** in yearly files is a true site id (e.g. `site_1406`), unlike `cpcb-aqi-ncr.csv` where Station ID is a city/site group.

### Canonical merge (NCR only)

| Metric | Value |
| --- | --- |
| Rows before cross-year dedup | 13,974,544 |
| Rows after dedup (`station_id`+`timestamp`) | **13,483,600** |
| Duplicates removed | **490,944** (year-boundary / overlapping keys; keep=last by `source_year`) |
| Rows with pm25 or pm10 | 11,933,118 |
| Stations (after name match ids) | 56 (34 matched to `locations.yaml`) |
| Timestamp range (Asia/Kolkata) | 2019-01-01 05:30 → 2026-01-01 05:15 |
| Hourly means (derived) | 3,056,341 rows |

**Provenance retained:** `source_file`, `source_year` on every record.

Outputs:
- `data/interim/pollution/cpcb_pollutant_ncr_YYYY.parquet`
- `data/processed/pollution/cpcb_pollutant_ncr_15min_full.parquet`
- `data/processed/pollution/cpcb_pollutant_ncr_15min.parquet`
- `data/processed/pollution/cpcb_pollutant_ncr_hourly.parquet`

---

## G. Schema differences: yearly vs `cpcb-aqi-ncr.csv`

| | `cpcb-aqi-YYYY.csv` | `cpcb-aqi-ncr.csv` |
| --- | --- | --- |
| Layout | Long (one row per timestamp) | Wide (one row per station-day) |
| Time field | `Timestamp` (15-min UTC) | `Date` + hour columns `00:00:00`…`23:00:00` |
| Values | Pollutant concentrations + met | **AQI numbers only** |
| Geography | All India | Delhi/Faridabad/Ghaziabad/Gurugram/Noida |
| Station ID meaning | Unique site | City/site **group** (5 IDs for many stations) |
| Concatenate? | **NO** | **NO** |

Yearly files **are** schema-compatible with each other (`schemas_identical_across_years: true`) and were normalized into one NCR canonical table. They are **not** compatible with `cpcb-aqi-ncr.csv`.

`cpcb-aqi-ncr.csv` separately processed → `data/processed/pollution/cpcb_aqi_ncr_hourly*.parquet` (AQI-only).

---

## H–I. Spatial CRS, coverage, usability

| File | CRS | Coverage / contents | Usable for ML now? |
| --- | --- | --- | --- |
| `delhi_ncr_road_density_proximity.csv` | Assumed WGS84 lon/lat (undeclared) | 12,614 cells; lon 76.76–77.85, lat 27.84–28.92 | **YES** — crosswalk 38/38 stations |
| `NewDelhi.osm.pbf` | OSM WGS84 | City extract ~37 MB | Provenance only (osmium missing) |
| `central-zone-260910.osm.pbf` | OSM WGS84 | ~351 MB zone extract | Provenance only |
| `northern-zone-260910.osm.pbf` | OSM WGS84 | ~223 MB zone extract | Provenance only |
| `northern-zone-260910-free.gpkg.zip` | WGS 84 / CRS84 | Geofabrik layers; roads `gis_osm_roads_free` ≈ **1,892,418** LineStrings; bbox ~lon 69.6–79.5, lat 23.1–35.5 (northern India) | **Inspected**; do **not** feed whole GPKG to ML. Can regenerate road density later. Extracted copy: `data/interim/spatial/northern-zone.gpkg` |

**Not interchangeable.** Do not double-count OSM PBF + GPKG + road-density CSV as independent traffic signals. Current integrated spatial features come from the **road-density CSV** only.

---

## J. Successfully integrated

- Yearly CPCB pollutants → NCR interim + canonical 15-min/hourly processed (provenance kept)
- `cpcb-aqi-ncr` wide AQI → processed long AQI series (separate)
- Road-density station crosswalk → feature pipeline (`add_road_spatial_features`)
- Central-gov Delhi holiday features → feature pipeline (scope-limited)
- GPKG extracted + layer inventory; OSM provenance documented

## K. Not yet / blocked

| Item | Why |
| --- | --- |
| OSM density regeneration | `osmium`/`pyosmium` not installed |
| Holiday PDF ↔ CSV validation | Image-based PDF; `BLOCKED_NO_OCR` |
| `docs/REMAINING_SOURCES.csv` row audit | File **missing** |
| Default training switch to new hourly CPCB | Not flipped automatically (no retrain); set `paths.raw_pollution_override` when ready |
| Full NCR holiday calendars / observed traffic / AOD | Still absent |

**Optional training hook (no retrain performed):** point config at  
`data/processed/pollution/cpcb_pollutant_ncr_hourly.parquet` via `paths.raw_pollution_override` after validating column mapping (`timestamp`,`station_id`,`pm25`,`pm10`,…).

---

## L. REMAINING_SOURCES checklist

**Status: MISSING** (`docs/REMAINING_SOURCES.csv` not in repo).

Architecture-derived gaps (not a substitute for that file):

| Source | Classification |
| --- | --- |
| Official multi-year pollutant archive | **PARTIALLY AVAILABLE** (now have 2019–2025 NCR 15-min; training default still INTERIM extract) |
| Observed traffic volumes | **MISSING** |
| Satellite AOD/dust | **MISSING** |
| OSM regen tooling | **UNVERIFIED/BLOCKED** |
| 2026 PDF OCR validation | **UNVERIFIED/BLOCKED** |
| Full NCR (state) holiday calendars | **MISSING** |
| REMAINING_SOURCES.csv itself | **MISSING** |

---

## M. Directory structure (relevant)

```
data/raw/pollution/cpcb-aqi-{2019..2025}.csv          # immutable India 15-min
data/raw/pollution/cpcb-aqi-ncr.csv                   # immutable NCR AQI wide
data/raw/spatial/delhi_ncr_road_density_proximity.csv
data/raw/spatial/northern-zone-260910-free.gpkg.zip
data/raw/spatial/osm/{NewDelhi,central-zone,northern-zone}*.osm.pbf
data/raw/calendar/...

data/interim/pollution/cpcb_pollutant_ncr_YYYY.parquet
data/interim/spatial/northern-zone.gpkg
data/interim/calendar/holidays_2026_pdf_extracted.txt

data/processed/pollution/cpcb_pollutant_ncr_{15min,15min_full,hourly}.parquet
data/processed/pollution/cpcb_aqi_ncr_hourly*.parquet
data/processed/spatial/station_road_density_crosswalk.*
data/processed/calendar/central_gov_delhi_holidays.*
```

---

## N. Files created/modified (this audit)

**Created:**  
`src/ingest/cpcb_pollutant_yearly.py`, `src/ingest/spatial_gis_inventory.py`, `scripts/audit_new_raw_sources.py`, interim/processed pollution + spatial extracts, reports under `reports/cpcb_*`, `reports/spatial_gis_inventory.json`, `reports/full_data_readiness_audit.*`

**Modified:** GPKG inventory robustness in `spatial_gis_inventory.py`; prior wiring of road/holiday features in `assemble.py` remains.

**Not modified:** any raw CPCB/spatial/calendar files; no expensive retrain.

---

## O. Leakage risks

| Risk | Status |
| --- | --- |
| Using future pollutants as features | Must not — lags/rolls already constrained; new data same rules |
| Random train/test split | Project uses chronological split — keep it |
| Fit scalers on full series | Prior protocol fix: train-only |
| Road density | Static — OK |
| Holiday proximity (`days_to_*`) | Uses gazetted future dates — acceptable if published; **not** all-NCR closures |
| Hourly mean of 15-min | Within-hour only — OK |
| Mixing AQI-wide with pollutants as same target | **HIGH risk if confused** — keep schemas separate |
| Year-boundary duplicate handling | Documented; keep=last — do not invent |

---

## P. Validation / tests

```text
python scripts/audit_new_raw_sources.py   # exit 0 (~12 min streaming)
python -m pytest -q
```

(See following pytest run in session.)

---

## Bottom line

1. Yearly `cpcb-aqi-YYYY.csv` files are the real multi-year **pollutant** archive (NCR filtered + canonicalized).  
2. `cpcb-aqi-ncr.csv` is a **different** AQI-only product — do not merge.  
3. Spatial ML features today = road-density CSV; OSM/GPKG = provenance / future regen.  
4. Default training path unchanged; no retrain until you explicitly switch override + run experiments.

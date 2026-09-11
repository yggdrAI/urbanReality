# Full data ingestion & readiness audit
# Generated after streaming all on-disk CPCB yearly files + spatial/calendar sources.
# Raw files were not modified. No model retrain was performed.

## A. Datasets and roles

| Dataset | Path | Role |
| --- | --- | --- |
| CPCB yearly pollutants | `data/raw/pollution/cpcb-aqi-2019.csv` … `2025.csv` | **RAW** India-wide 15-min pollutant+met (despite filename) |
| CPCB AQI NCR wide | `data/raw/pollution/cpcb-aqi-ncr.csv` | **RAW** NCR hourly **AQI** (not pollutants) |
| Bundled interim archive | `data/raw/pollution/delhi_ncr_all_stations_2016_2026.csv` | Existing **DEVELOPMENT_INTERIM** training extract (truncated) |
| Road density cells | `data/raw/spatial/delhi_ncr_road_density_proximity.csv` | **SPATIAL features** (static derived grid) |
| NewDelhi OSM PBF | `data/raw/spatial/osm/NewDelhi.osm.pbf` | **RAW GIS provenance** (not ML) |
| Central zone OSM PBF | `data/raw/spatial/osm/central-zone-260910.osm.pbf` | **RAW GIS** larger zone (not ML) |
| Northern zone OSM PBF | `data/raw/spatial/osm/northern-zone-260910.osm.pbf` | **RAW GIS** (not ML) |
| Northern zone GPKG zip | `data/raw/spatial/northern-zone-260910-free.gpkg.zip` | **RAW GIS** Geofabrik free extract (not ML) |
| Holiday notifications CSV | `data/raw/calendar/ALL_YEARS_NOTIFICATION_REFERENCE_2018_2026.csv` | **CALENDAR** reference → processed features |
| Holiday PDF 2026 | `data/raw/calendar/Holidays to be observed in … 2026.pdf` | **REFERENCE** validation (not ML) |
| REMAINING_SOURCES.csv | `docs/REMAINING_SOURCES.csv` | **MISSING** checklist |

**Name mismatch:** User listed `cpcb-air-quality-YYYY.csv`; on disk the files are `cpcb-aqi-YYYY.csv` (also **2019** and **2024**). GPKG is `.gpkg.zip`. OSM files are under `data/raw/spatial/osm/`. PDF has the long official title.

---

## B–F. CPCB yearly pollution (NCR filter)

Yearly schemas are **identical** (29 columns). Value semantics: PM2.5/PM10/NO/NO2/NOx/NH3/SO2/CO/Ozone/VOCs + AT/RH/WS/WD/RF/SR/BP/VWS. Units in headers. Temporal resolution: **15 minutes**. Timestamps: **UTC** (`+0000`).

NCR filter: City ∈ {Delhi, New Delhi, Faridabad, Ghaziabad, Gurugram, Gurgaon, Noida, Greater Noida} OR State=Delhi.

| Year file | India rows | NCR rows | NCR stations | NCR PM2.5 non-null | NCR PM2.5 missing | Dup name+ts | UTC range |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2019 | 12,473,466 | 1,994,234 | 57 | 1,564,967 | 429,267 | 0 | 2019-01-01 → 2019-12-31 23:45 |
| 2020 | 12,698,916 | 1,999,754 | 57 | 1,657,103 | 342,651 | 0 | 2020-01-01 → 2020-12-31 23:45 |
| 2021 | 13,060,990 | 1,994,054 | 57 | 1,711,546 | 282,508 | 0 | 2021-01-01 → 2021-12-31 23:45 |
| 2022 | 14,058,023 | 1,994,936 | 57 | 1,763,257 | 231,679 | 0 | 2022-01-01 → 2022-12-31 23:45 |
| 2023 | 18,120,878 | 1,993,183 | 57 | 1,750,753 | 242,430 | 0 | 2023-01-01 → 2023-12-31 23:45 |
| 2024 | 18,710,455 | 2,001,054 | 57 | 1,774,226 | 226,828 | 0 | 2024-01-01 → 2024-12-31 23:45 |
| 2025 | 18,838,322 | 1,997,329 | 58 | 1,697,714 | 299,615 | 0 | 2025-01-01 → 2025-12-31 23:45 |

**Canonical merge (processed):**
- Full 15-min rows before dedup: 13,974,544
- After `station_id+timestamp` dedup: **13,483,600** (**490,944** removed)
  - **Cause:** not year-boundary overlap (2019∩2020 name+timestamp overlap = 0).
  - Removals come from **multiple raw station names mapping to the same project `station_id`**
    (e.g. Lodhi Road IITM vs IMD → both `DEL_LOD`), then colliding on timestamp.
  - Dedup keeps last by `source_year` sort; raw names remain in `station_name_raw` on interim files.
- Rows with pm25 or pm10: 11,933,118
- Stations (after name→yaml match): **56** (34 matched to `locations.yaml`)
- Hourly mean aggregate: **3,056,341** rows
- IST range: **2019-01-01 05:30** → **2026-01-01 05:15** Asia/Kolkata

Provenance columns retained: `source_file`, `source_year`.

Outputs:
- `data/interim/pollution/cpcb_pollutant_ncr_YYYY.parquet`
- `data/processed/pollution/cpcb_pollutant_ncr_15min(_full).parquet`
- `data/processed/pollution/cpcb_pollutant_ncr_hourly.parquet`

---

## G. Schema differences: yearly vs `cpcb-aqi-ncr.csv`

| Aspect | `cpcb-aqi-YYYY.csv` | `cpcb-aqi-ncr.csv` |
| --- | --- | --- |
| Shape | Long (one row per timestamp) | Wide (one row per station-day) |
| Time field | `Timestamp` (15-min UTC) | `Date` + hour columns `00:00:00`…`23:00:00` |
| Values | Pollutant concentrations + on-site met | **AQI numbers only** |
| Geography | India-wide (NCR filtered in ingest) | NCR cities only |
| Station ID | Unique CAAQMS `site_*` per station | **City/site group** (5 IDs; identity = Station Name) |
| Compatible concat? | **NO** | **NO** |

Year-to-year among 2019–2025: **schemas identical**. Differences are coverage/size/missingness, not columns. 2025 starts with Andaman station in file head (India sort order), not a schema change.

`cpcb-aqi-ncr.csv` (separate ingest): 111,014 rows × 29 cols; dates ~2017–2023; ~56 station names; AQI hour missingness ~8.4%; **not** merged into pollutant canonical.

---

## H–I. Spatial CRS, coverage, usability

| File | CRS | Coverage / contents | Usable for ML now? |
| --- | --- | --- | --- |
| `delhi_ncr_road_density_proximity.csv` | Assumed WGS84 lon/lat | 12,614 cells; lon 76.76–77.85, lat 27.84–28.92 | **YES** — static features; **38/38** stations crosswalked |
| `NewDelhi.osm.pbf` | OSM WGS84 | Delhi city extract (~37 MB) | Provenance only; regen **BLOCKED** (no osmium) |
| `central-zone-260910.osm.pbf` | OSM WGS84 | Central zone (~351 MB) | Provenance; not interchangeable with NewDelhi |
| `northern-zone-260910.osm.pbf` | OSM WGS84 | Northern zone (~223 MB) | Provenance |
| `northern-zone-260910-free.gpkg.zip` → interim `northern-zone.gpkg` | **WGS 84 / CRS84** | Geofabrik free layers; roads bbox ~lon 69.6–79.5, lat 23.1–35.5 (northern India) | **Inspected**; primary roads layer `gis_osm_roads_free` (~1.89M lines). Do **not** feed whole GPKG to ML. Prefer existing road-density CSV unless regenerating density |

**Do not double-count** OSM PBF + GPKG + road-density CSV as independent traffic features.

---

## J. Successfully integrated

- Yearly CPCB pollutants → NCR interim + canonical 15-min/hourly processed (provenance kept)
- `cpcb-aqi-ncr.csv` → processed long AQI series (separate)
- Road-density CSV → station crosswalk + feature join in `assemble_multifactor_features`
- Holiday CSV → scope-limited calendar features
- GPKG extracted to interim + layer inventory
- OSM PBFs catalogued (immutable)

## K. Not yet / blocked

| Item | Why |
| --- | --- |
| OSM→road-density regeneration | `osmium`/`pyosmium` not installed |
| Holiday PDF vs CSV dates | Image-based PDF; **BLOCKED_NO_OCR** |
| `docs/REMAINING_SOURCES.csv` | File **absent** |
| Default training switch to new hourly pollutants | Not enabled — would change experiments; set `paths.raw_pollution_override` to processed hourly **after** column mapping validation |
| `cpcb-air-quality-*.csv` | Not present under that name |
| Unmatched stations (~22 names) | No coords invented; kept as `UNMATCHED_*` |

---

## L. REMAINING_SOURCES checklist

**Status: MISSING** (`docs/REMAINING_SOURCES.csv` not in repo).

Architecture-derived gaps (not a substitute for that checklist):

| Source | Classification |
| --- | --- |
| Official multi-year CPCB pollutants for NCR | **PARTIALLY AVAILABLE** (2019–2025 NCR extract now processed; 2016–2018 gap vs bundled interim) |
| REMAINING_SOURCES.csv itself | **MISSING** |
| Observed traffic volumes | **MISSING** (still PROXY + static roads) |
| Satellite AOD | **MISSING** |
| OSM regen tooling | **UNVERIFIED/BLOCKED** |
| 2026 PDF OCR validation | **UNVERIFIED/BLOCKED** |
| Full NCR state holiday calendars | **MISSING** (Central Gov Delhi only) |

---

## M. Directory structure (relevant)

```
data/raw/pollution/cpcb-aqi-{2019..2025}.csv     # immutable India 15-min
data/raw/pollution/cpcb-aqi-ncr.csv              # immutable NCR AQI wide
data/raw/spatial/delhi_ncr_road_density_proximity.csv
data/raw/spatial/northern-zone-260910-free.gpkg.zip
data/raw/spatial/osm/{NewDelhi,central-zone,northern-zone}*.osm.pbf
data/raw/calendar/...

data/interim/pollution/cpcb_pollutant_ncr_YYYY.parquet
data/interim/spatial/northern-zone.gpkg
data/interim/calendar/holidays_2026_pdf_extracted.txt

data/processed/pollution/cpcb_pollutant_ncr_15min*.parquet
data/processed/pollution/cpcb_pollutant_ncr_hourly.parquet
data/processed/pollution/cpcb_aqi_ncr_hourly*.parquet
data/processed/spatial/station_road_density_crosswalk.*
data/processed/calendar/central_gov_delhi_holidays.*
```

---

## N. Files created/modified (this audit)

**Created:** `src/ingest/cpcb_pollutant_yearly.py`, `src/ingest/spatial_gis_inventory.py`, `scripts/audit_new_raw_sources.py`, `tests/test_cpcb_pollutant_yearly.py`, interim/processed pollution+spatial extracts, reports under `reports/cpcb_*`, `reports/spatial_gis_inventory.json`, `reports/full_data_readiness_audit.*`, this file.

**Modified:** `src/ingest/spatial_gis_inventory.py` (GPKG JSON-safe layer inspect).

**Raw:** unchanged.

---

## O. Leakage risks

| Risk | Status |
| --- | --- |
| Concatenating AQI-wide with pollutant yearly as same target/features | **Prevented** — separate pipelines |
| Using future 15-min samples inside an hour for that hour's mean | **OK** (same civil hour aggregation; document as within-hour mean) |
| Using future hours / future days as features | Must remain forbidden in lag/roll (existing leakage tests) |
| Static road features | **No temporal leakage** |
| Central-gov holidays as all-NCR closures | **Scope leakage of meaning** — flags `applies_all_ncr=0` |
| Fitting scalers on full timeline | Existing train-only protocol must be kept |
| Random train/test split | Must not be used (chronological only) |
| Switching training to new archive without validation | Deferred — override path only |

---

## P. Validation commands and results

```bash
python scripts/audit_new_raw_sources.py
python -m pytest tests/test_cpcb_pollutant_yearly.py tests/test_new_sources_ingest.py tests/test_leakage.py -q
python -m pytest -q
```

Audit script: **exit 0** (~12 min streaming).  
Pytest results: focused suite **24 passed**; full suite **103 passed**.

**No expensive model retrain performed.**

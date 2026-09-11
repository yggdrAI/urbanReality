# Remaining sources reconciliation

- Checklist path: `docs/REMAINING_SOURCES.csv`
- Exists: **False**
- Status: **MISSING**
- ML input: **no**

docs/REMAINING_SOURCES.csv was listed as added but is not in the repository. Cannot mark checklist rows AVAILABLE/MISSING from that file. See project_doc_gaps for architecture-derived gaps only.

## Project doc gaps (not a substitute for REMAINING_SOURCES.csv)

| source | status | evidence | needed_for_production |
| --- | --- | --- | --- |
| Official CPCB multi-year pollutant archive (pm25/pm10/...) 2016–2026 | PARTIALLY_AVAILABLE | delhi_ncr_all_stations_2016_2026.csv truncated to 2019-02-23; cpcb-aqi-ncr.csv is AQI-only 2017–2023 | True |
| docs/REMAINING_SOURCES.csv checklist | MISSING | File not present under docs/ | False |
| Observed historical traffic volumes (Delhi NCR) | MISSING | Only PROXY rush-hour + road_density_proxy / OSM-derived static road features | True |
| Satellite AOD / dust products | MISSING | factor_availability.satellite_aerosol = UNAVAILABLE | False |
| OSM regeneration tooling (osmium) to reproduce road-density CSV | UNVERIFIED/BLOCKED | NewDelhi.osm.pbf present; pyosmium not installed; comparison not run | False |
| 2026 holiday PDF OCR validation | UNVERIFIED/BLOCKED | PDF image-based; CSV present but PDF↔CSV not machine-validated | False |
| Full NCR state/UT holiday calendars (not only Central Gov Delhi) | MISSING | ALL_YEARS_NOTIFICATION_REFERENCE is Central Gov Delhi/New Delhi (+ DU) scope | True |
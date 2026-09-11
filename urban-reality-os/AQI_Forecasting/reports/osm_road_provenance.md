# OSM road provenance

- PBF: `data/raw/spatial/osm/NewDelhi.osm.pbf` (immutable, not ML input)
- Exists: True (37.113 MB)
- Regeneration: **BLOCKED**
- Blocker: osmium/pyosmium not installed; do not fabricate regenerated grids

## Intended method

- 1. Read NewDelhi.osm.pbf with pyosmium/osmium (ways with highway=*)
- 2. Filter highway types: motorway,trunk,primary,secondary,tertiary,residential,unclassified,service (exclude footway/path/steps unless project decides otherwise)
- 3. Project to a metric CRS (e.g. EPSG:32643 UTM 43N) for length
- 4. Build regular lon/lat grid covering NCR bbox matching existing cell centers
- 5. road_length_km = sum of clipped segment lengths per cell / 1000
- 6. road_density_km_per_km2 = road_length_km / cell_area_km2
- 7. n_road_segments = count of segments intersecting cell
- 8. dist_to_nearest_road_m = distance from cell center to nearest road geometry

## Assumptions

- Existing CSV CRS is WGS84 lon/lat (not declared in file)
- Grid definition must be reverse-engineered from unique center_lon/center_lat spacing
- OSM extract coverage (NewDelhi.osm.pbf) may be smaller than full NCR cell extent — compare bboxes before claiming equivalence

## Comparison

NOT_RUN — no regenerated grid without OSM tooling

Do **not** overwrite `delhi_ncr_road_density_proximity.csv`.

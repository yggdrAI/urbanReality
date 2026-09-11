"""OSM PBF provenance / reproducibility for road-density features.

Raw ``data/raw/spatial/osm/NewDelhi.osm.pbf`` is immutable and must NOT be fed
to the ML model. Regeneration of ``delhi_ncr_road_density_proximity.csv`` requires
``osmium`` / ``pyosmium`` (not currently installed). This module documents the
intended pipeline and compares metadata against the existing derived CSV.
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from src.config import resolve_path
from src.ingest.spatial_roads import inventory_road_cells
from src.utils import setup_logging

LOGGER = setup_logging("ingest.osm_roads")

OSM_REL = "data/raw/spatial/osm/NewDelhi.osm.pbf"


def osm_pbf_path() -> Path:
    return resolve_path(OSM_REL)


def inventory_osm_pbf() -> dict[str, Any]:
    path = osm_pbf_path()
    return {
        "path": str(path),
        "exists": path.exists(),
        "size_mb": round(path.stat().st_size / 1e6, 3) if path.exists() else 0,
        "role": "RAW_GIS_PROVENANCE",
        "not_ml_input": True,
        "raw_immutable": True,
    }


def osmium_available() -> bool:
    try:
        import osmium  # noqa: F401

        return True
    except ImportError:
        return False


def document_road_density_method() -> dict[str, Any]:
    """Document intended regeneration method (not executed without osmium)."""
    cells = inventory_road_cells()
    return {
        "existing_derived_csv": "data/raw/spatial/delhi_ncr_road_density_proximity.csv",
        "existing_inventory": cells,
        "osm_source": OSM_REL,
        "intended_pipeline": [
            "1. Read NewDelhi.osm.pbf with pyosmium/osmium (ways with highway=*)",
            "2. Filter highway types: motorway,trunk,primary,secondary,tertiary,residential,unclassified,service (exclude footway/path/steps unless project decides otherwise)",
            "3. Project to a metric CRS (e.g. EPSG:32643 UTM 43N) for length",
            "4. Build regular lon/lat grid covering NCR bbox matching existing cell centers",
            "5. road_length_km = sum of clipped segment lengths per cell / 1000",
            "6. road_density_km_per_km2 = road_length_km / cell_area_km2",
            "7. n_road_segments = count of segments intersecting cell",
            "8. dist_to_nearest_road_m = distance from cell center to nearest road geometry",
        ],
        "assumptions": [
            "Existing CSV CRS is WGS84 lon/lat (not declared in file)",
            "Grid definition must be reverse-engineered from unique center_lon/center_lat spacing",
            "OSM extract coverage (NewDelhi.osm.pbf) may be smaller than full NCR cell extent — compare bboxes before claiming equivalence",
        ],
        "regeneration_status": "BLOCKED" if not osmium_available() else "READY_TO_RUN",
        "blocker": None if osmium_available() else "osmium/pyosmium not installed; do not fabricate regenerated grids",
        "comparison_to_existing_csv": "NOT_RUN — no regenerated grid without OSM tooling",
        "do_not_overwrite_existing_csv": True,
    }


def write_osm_provenance_report() -> dict[str, Any]:
    report = {
        "osm": inventory_osm_pbf(),
        "method": document_road_density_method(),
    }
    reports = resolve_path("reports")
    reports.mkdir(parents=True, exist_ok=True)
    (reports / "osm_road_provenance.json").write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    md = [
        "# OSM road provenance",
        "",
        f"- PBF: `{OSM_REL}` (immutable, not ML input)",
        f"- Exists: {report['osm']['exists']} ({report['osm']['size_mb']} MB)",
        f"- Regeneration: **{report['method']['regeneration_status']}**",
        f"- Blocker: {report['method']['blocker']}",
        "",
        "## Intended method",
        "",
    ]
    md.extend(f"- {step}" for step in report["method"]["intended_pipeline"])
    md += ["", "## Assumptions", ""]
    md.extend(f"- {a}" for a in report["method"]["assumptions"])
    md += [
        "",
        "## Comparison",
        "",
        report["method"]["comparison_to_existing_csv"],
        "",
        "Do **not** overwrite `delhi_ncr_road_density_proximity.csv`.",
        "",
    ]
    (reports / "osm_road_provenance.md").write_text("\n".join(md), encoding="utf-8")
    LOGGER.info("Wrote OSM provenance report (regeneration=%s)", report["method"]["regeneration_status"])
    return report


if __name__ == "__main__":
    write_osm_provenance_report()

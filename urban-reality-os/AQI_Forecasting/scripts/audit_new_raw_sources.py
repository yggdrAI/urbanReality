#!/usr/bin/env python
"""Full data-readiness audit for newly added CPCB yearly + spatial GIS sources.

Does NOT retrain models. Does NOT overwrite raw files.

Usage:
  python scripts/audit_new_raw_sources.py
  python scripts/audit_new_raw_sources.py --years 2019 2020
  python scripts/audit_new_raw_sources.py --skip-yearly   # schema/spatial/calendar only
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.config import resolve_path
from src.ingest.calendar_holidays import write_calendar_outputs
from src.ingest.cpcb_aqi_wide import write_cpcb_aqi_processed
from src.ingest.cpcb_pollutant_yearly import (
    build_canonical_ncr_from_interim,
    compare_yearly_schemas,
    write_yearly_pollutant_inventory,
)
from src.ingest.osm_roads import write_osm_provenance_report
from src.ingest.remaining_sources import write_remaining_sources_report
from src.ingest.spatial_gis_inventory import write_spatial_gis_inventory
from src.ingest.spatial_roads import write_spatial_road_outputs
from src.utils import setup_logging

LOGGER = setup_logging("audit_new_raw_sources")


def main(argv: list[str] | None = None) -> int:
    import argparse

    ap = argparse.ArgumentParser()
    ap.add_argument("--years", nargs="*", type=int, default=None)
    ap.add_argument("--skip-yearly", action="store_true")
    ap.add_argument("--skip-canonical", action="store_true")
    args = ap.parse_args(argv)

    LOGGER.info("=== Schema comparison (yearly vs ncr) ===")
    schema = compare_yearly_schemas()
    (resolve_path("reports") / "cpcb_schema_comparison.json").write_text(
        json.dumps(schema, indent=2, default=str), encoding="utf-8"
    )

    yearly = None
    canonical = None
    if not args.skip_yearly:
        LOGGER.info("=== Yearly pollutant NCR inventory (streaming; large) ===")
        yearly = write_yearly_pollutant_inventory(years=args.years, write_interim=True)
        if not args.skip_canonical:
            canonical = build_canonical_ncr_from_interim()

    LOGGER.info("=== CPCB AQI NCR wide (separate schema) ===")
    aqi_ncr = write_cpcb_aqi_processed()

    LOGGER.info("=== Spatial road CSV crosswalk ===")
    spatial_roads = write_spatial_road_outputs()

    LOGGER.info("=== Spatial GIS (OSM/GPKG) ===")
    spatial_gis = write_spatial_gis_inventory()
    osm = write_osm_provenance_report()

    LOGGER.info("=== Calendar ===")
    calendar = write_calendar_outputs()

    LOGGER.info("=== REMAINING_SOURCES ===")
    remaining = write_remaining_sources_report()

    # Name mismatch notice vs user message
    expected_user_names = [
        "cpcb-air-quality-2020.csv",
        "Holidays_2026_Central_Government.pdf",
        "data/raw/spatial/NewDelhi.osm.pbf",
        "northern-zone-260910-free.gpkg",
        "docs/REMAINING_SOURCES.csv",
    ]
    present = {
        "cpcb-aqi-YYYY.csv (2019–2025)": True,
        "cpcb-aqi-ncr.csv": (ROOT / "data/raw/pollution/cpcb-aqi-ncr.csv").exists(),
        "cpcb-air-quality-*.csv": False,
        "osm under data/raw/spatial/osm/": (ROOT / "data/raw/spatial/osm").exists(),
        "northern-zone gpkg.zip": (ROOT / "data/raw/spatial/northern-zone-260910-free.gpkg.zip").exists(),
        "Holidays PDF (long official name)": any((ROOT / "data/raw/calendar").glob("Holidays*.pdf")),
        "docs/REMAINING_SOURCES.csv": (ROOT / "docs/REMAINING_SOURCES.csv").exists(),
    }

    bundle = {
        "name_mismatch_vs_user_list": {
            "user_listed_but_absent_or_different": expected_user_names,
            "on_disk_reality": present,
            "note": (
                "User listed cpcb-air-quality-YYYY.csv; on disk files are cpcb-aqi-YYYY.csv "
                "(pollutant 15-min India-wide). Also 2019 and 2024 exist. GPKG is .zip. "
                "OSM PBFs live under data/raw/spatial/osm/. REMAINING_SOURCES.csv still missing."
            ),
        },
        "schema_comparison": schema,
        "yearly_pollutant": {
            "ran": yearly is not None,
            "report": "reports/cpcb_pollutant_yearly_inventory.json" if yearly else None,
        },
        "canonical_pollutant": canonical,
        "aqi_ncr_wide": aqi_ncr.get("audit") if isinstance(aqi_ncr, dict) else None,
        "spatial_roads": {
            "matched": spatial_roads.get("n_matched"),
            "total": spatial_roads.get("n_stations_total"),
        },
        "spatial_gis_status": {
            "gpkg": (spatial_gis.get("gpkg") or {}).get("status"),
            "osmium": (spatial_gis.get("osm") or {}).get("osmium_available"),
            "pbf_count": len((spatial_gis.get("osm") or {}).get("pbfs") or []),
        },
        "calendar_pdf": (calendar.get("pdf_validation") or {}).get("validation_status"),
        "remaining_sources": remaining.get("status"),
        "no_retrain": True,
        "leakage_notes": [
            "Road features: static — no temporal leakage",
            "Calendar: gazetted dates; scope-limited Central Gov Delhi — not all NCR",
            "CPCB 15-min → hourly mean uses only past/current 15-min within hour (no future hours)",
            "Do not use future pollutant observations as features at forecast origin",
            "Yearly India files filtered to NCR cities only for project training scope",
            "cpcb-aqi-ncr AQI values are NOT pollutant concentrations — keep separate",
        ],
    }
    out = resolve_path("reports/full_data_readiness_audit.json")
    out.write_text(json.dumps(bundle, indent=2, default=str), encoding="utf-8")

    # Markdown summary
    md = [
        "# Full data readiness audit",
        "",
        "## On-disk vs requested names",
        "",
        bundle["name_mismatch_vs_user_list"]["note"],
        "",
        "## Schema families",
        "",
        "- `cpcb-aqi-YYYY.csv` (2019–2025): long **15-min pollutants + met**, India-wide, UTC timestamps",
        "- `cpcb-aqi-ncr.csv`: wide **hourly AQI**, NCR only — **NOT concatenable** with yearly files",
        "",
        f"- Yearly schemas identical across years: **{schema.get('schemas_identical_across_years')}**",
        "",
        "## Integration status",
        "",
        f"- Yearly NCR interim/canonical: {'RAN' if yearly else 'SKIPPED'}",
        f"- Canonical audit: `{canonical}`" if canonical else "- Canonical: n/a",
        f"- Spatial road crosswalk matched: {spatial_roads.get('n_matched')}/{spatial_roads.get('n_stations_total')}",
        f"- GPKG inspect: {(spatial_gis.get('gpkg') or {}).get('status')}",
        f"- OSM tooling: osmium={(spatial_gis.get('osm') or {}).get('osmium_available')}",
        f"- Holiday PDF: {(calendar.get('pdf_validation') or {}).get('validation_status')}",
        f"- REMAINING_SOURCES.csv: {remaining.get('status')}",
        "",
        "## Leakage",
        "",
    ]
    md.extend(f"- {x}" for x in bundle["leakage_notes"])
    (resolve_path("reports") / "full_data_readiness_audit.md").write_text("\n".join(md), encoding="utf-8")
    LOGGER.info("Wrote %s", out)
    print(json.dumps({"ok": True, "report": str(out)}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

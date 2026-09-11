#!/usr/bin/env python
"""Ingest/audit newly added raw sources (immutable). No model retraining.

Usage (from AQI_Forecasting/):
  python scripts/prepare_new_sources.py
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
from src.ingest.osm_roads import write_osm_provenance_report
from src.ingest.readiness_report import write_data_readiness_report
from src.ingest.remaining_sources import write_remaining_sources_report
from src.ingest.spatial_roads import write_spatial_road_outputs
from src.utils import setup_logging

LOGGER = setup_logging("prepare_new_sources")


def main() -> int:
    LOGGER.info("Starting new-source ingest (raw files immutable; no retrain)")
    cpcb = write_cpcb_aqi_processed()
    spatial = write_spatial_road_outputs()
    calendar = write_calendar_outputs()
    osm = write_osm_provenance_report()
    remaining = write_remaining_sources_report()

    inv = cpcb.get("inventory") or {}
    audit = cpcb.get("audit") or {}
    datasets = [
        {
            "dataset": "CPCB AQI NCR (wide hourly)",
            "file_path": "data/raw/pollution/cpcb-aqi-ncr.csv",
            "rows": inv.get("rows"),
            "columns": inv.get("n_columns"),
            "date_range": f"{inv.get('date_min')} → {inv.get('date_max')}",
            "n_stations": inv.get("n_station_names"),
            "missingness": f"hour_missing_rate_mean={inv.get('hour_missing_rate_mean')}",
            "duplicate_count": f"name+date={inv.get('duplicate_station_name_date')}; city_site_id+date={inv.get('duplicate_city_site_id_date')}",
            "geographic_coverage": f"cities={inv.get('cities')}",
            "processing_status": "PROCESSED → data/processed/pollution/",
            "role": "RAW pollution (AQI values only) → processed long series",
            "known_limitations": "Not pollutant concentrations; Station ID is city/site group; cannot replace delhi_ncr_all_stations archive",
        },
        {
            "dataset": "Road density / proximity cells",
            "file_path": "data/raw/spatial/delhi_ncr_road_density_proximity.csv",
            "rows": (spatial.get("inventory") or {}).get("rows"),
            "columns": len((spatial.get("inventory") or {}).get("columns") or []),
            "date_range": "static (no time dimension)",
            "n_stations": f"matched={spatial.get('n_matched')}/{spatial.get('n_stations_total')}",
            "missingness": "n/a (cell attributes)",
            "duplicate_count": (spatial.get("inventory") or {}).get("duplicate_cell_id"),
            "geographic_coverage": (
                f"lon[{(spatial.get('inventory') or {}).get('lon_min')},{(spatial.get('inventory') or {}).get('lon_max')}] "
                f"lat[{(spatial.get('inventory') or {}).get('lat_min')},{(spatial.get('inventory') or {}).get('lat_max')}]"
            ),
            "processing_status": "PROCESSED → data/processed/spatial/",
            "role": "SPATIAL feature source (static)",
            "known_limitations": "CRS assumed WGS84; unmatched stations kept with null road features",
        },
        {
            "dataset": "OpenStreetMap New Delhi extract",
            "file_path": "data/raw/spatial/osm/NewDelhi.osm.pbf",
            "rows": "n/a (binary PBF)",
            "columns": "n/a",
            "date_range": "n/a",
            "n_stations": "n/a",
            "missingness": "n/a",
            "duplicate_count": "n/a",
            "geographic_coverage": "OSM extract name NewDelhi — may not cover full NCR cell grid",
            "processing_status": (osm.get("method") or {}).get("regeneration_status"),
            "role": "RAW GIS provenance (not ML input)",
            "known_limitations": (osm.get("method") or {}).get("blocker"),
        },
        {
            "dataset": "Central Gov holiday notifications 2018–2026",
            "file_path": "data/raw/calendar/ALL_YEARS_NOTIFICATION_REFERENCE_2018_2026.csv",
            "rows": (calendar.get("inventory") or {}).get("rows"),
            "columns": len((calendar.get("inventory") or {}).get("columns") or []),
            "date_range": f"{(calendar.get('inventory') or {}).get('date_min')} → {(calendar.get('inventory') or {}).get('date_max')}",
            "n_stations": "n/a (calendar)",
            "missingness": "see record_status / source_host_status counts in report JSON",
            "duplicate_count": (calendar.get("inventory") or {}).get("duplicate_date_name"),
            "geographic_coverage": "Central Government offices Delhi/New Delhi (NOT all NCR)",
            "processing_status": "PROCESSED → data/processed/calendar/",
            "role": "CALENDAR feature source (scope-limited)",
            "known_limitations": (calendar.get("inventory") or {}).get("scope_warning"),
        },
        {
            "dataset": "Holidays 2026 Central Government PDF",
            "file_path": (calendar.get("pdf_validation") or {}).get("pdf_path"),
            "rows": (calendar.get("pdf_validation") or {}).get("pdf_pages"),
            "columns": "n/a",
            "date_range": "2026 notification",
            "n_stations": "n/a",
            "missingness": "n/a",
            "duplicate_count": "n/a",
            "geographic_coverage": "Central Government offices (Delhi)",
            "processing_status": (calendar.get("pdf_validation") or {}).get("validation_status"),
            "role": "REFERENCE / validation (not ML input)",
            "known_limitations": (calendar.get("pdf_validation") or {}).get("note"),
        },
        {
            "dataset": "REMAINING_SOURCES checklist",
            "file_path": "docs/REMAINING_SOURCES.csv",
            "rows": remaining.get("n_rows"),
            "columns": remaining.get("columns"),
            "date_range": "n/a",
            "n_stations": "n/a",
            "missingness": "n/a",
            "duplicate_count": "n/a",
            "geographic_coverage": "n/a",
            "processing_status": remaining.get("status"),
            "role": "DATA readiness specification (not ML input)",
            "known_limitations": remaining.get("note"),
        },
    ]

    unresolved = [
        "Primary pollutant training archive still truncated (Excel row limit) — AQI-wide CSV does not supply pm25/pm10/etc.",
        "CPCB AQI wide Station ID is not unique per station; identity is Station Name.",
        "CPCB AQI timestamps assumed Asia/Kolkata local civil time (not proven UTC).",
        f"OSM road-density regeneration: {(osm.get('method') or {}).get('regeneration_status')} — {(osm.get('method') or {}).get('blocker')}",
        f"Holiday PDF validation: {(calendar.get('pdf_validation') or {}).get('validation_status')}",
        "Central-gov Delhi holidays must not be treated as all-NCR closures.",
        "docs/REMAINING_SOURCES.csv missing from repository — checklist cannot be row-audited.",
        "No expensive model retrain performed; ablation skill claims deferred until data audits + intentional experiment.",
    ]
    still_missing = []
    if not remaining.get("exists"):
        still_missing.append("docs/REMAINING_SOURCES.csv (file absent)")
    for g in remaining.get("project_doc_gaps") or []:
        if g.get("status") in {"MISSING", "UNVERIFIED/BLOCKED", "PARTIALLY_AVAILABLE"}:
            still_missing.append(f"{g['source']} [{g['status']}]")

    bundle = {
        "datasets": datasets,
        "unresolved_problems": unresolved,
        "still_missing": still_missing,
        "ingest_outputs": {
            "cpcb": cpcb.get("outputs"),
            "spatial": spatial.get("outputs"),
            "calendar": calendar.get("outputs"),
            "matched_stations_road": spatial.get("n_matched"),
            "unmatched_stations_road": (spatial.get("n_unmatched_far") or 0)
            + (spatial.get("n_unmatched_no_coords") or 0),
            "cpcb_matched_stations": audit.get("n_matched_stations"),
            "cpcb_unmatched_stations": audit.get("n_unmatched_stations"),
        },
        "no_retrain": True,
    }
    write_data_readiness_report(bundle)
    summary_path = resolve_path("reports/prepare_new_sources_summary.json")
    summary_path.write_text(json.dumps(bundle, indent=2, default=str), encoding="utf-8")
    LOGGER.info("Done. Summary → %s", summary_path)
    print(json.dumps({"ok": True, "summary": str(summary_path)}, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

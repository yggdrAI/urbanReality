"""Write data-readiness + feature-provenance reports after new-source ingest."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from src.config import resolve_path
from src.utils import setup_logging

LOGGER = setup_logging("ingest.readiness")


FEATURE_PROVENANCE: list[dict[str, str]] = [
    {
        "feature": "cpcb_aqi (processed long series)",
        "source_file": "data/raw/pollution/cpcb-aqi-ncr.csv",
        "transformation": "wide hour cols → long hourly; Station Name → station_id match; IST assumption",
        "spatial_temporal_availability": "historical AQI only 2017–2023; not pollutant concentrations",
        "leakage_risk": "none if used as target/nowcast at t; HIGH if used as future AQI feature",
        "model_input": "optional / supplementary — cannot replace pollutant archive",
    },
    {
        "feature": "road_density_km_per_km2",
        "source_file": "data/raw/spatial/delhi_ncr_road_density_proximity.csv",
        "transformation": "nearest cell to station lat/lon (haversine); static join on station_id",
        "spatial_temporal_availability": "static spatial; available for all matched stations at any t",
        "leakage_risk": "none (temporally static)",
        "model_input": "yes (D_full_external)",
    },
    {
        "feature": "road_length_km",
        "source_file": "data/raw/spatial/delhi_ncr_road_density_proximity.csv",
        "transformation": "same crosswalk as road_density",
        "spatial_temporal_availability": "static",
        "leakage_risk": "none",
        "model_input": "yes",
    },
    {
        "feature": "n_road_segments",
        "source_file": "data/raw/spatial/delhi_ncr_road_density_proximity.csv",
        "transformation": "same crosswalk",
        "spatial_temporal_availability": "static",
        "leakage_risk": "none",
        "model_input": "yes",
    },
    {
        "feature": "dist_to_nearest_road_m",
        "source_file": "data/raw/spatial/delhi_ncr_road_density_proximity.csv",
        "transformation": "cell attribute via nearest-cell match",
        "spatial_temporal_availability": "static",
        "leakage_risk": "none",
        "model_input": "yes",
    },
    {
        "feature": "road_density_proxy",
        "source_file": "data/external/road_density_proxy.yaml",
        "transformation": "location/station ordinal ranks (existing PROXY)",
        "spatial_temporal_availability": "static proxy",
        "leakage_risk": "none",
        "model_input": "yes (existing)",
    },
    {
        "feature": "is_central_gov_delhi_holiday",
        "source_file": "data/raw/calendar/ALL_YEARS_NOTIFICATION_REFERENCE_2018_2026.csv",
        "transformation": "effective_date=observed|date; flag on Asia/Kolkata civil date",
        "spatial_temporal_availability": "calendar known annually; scope=Central Gov Delhi/New Delhi NOT all NCR",
        "leakage_risk": "low if gazetted prior year; amendments may lag — see amendment_warning",
        "model_input": "yes (scope-limited)",
    },
    {
        "feature": "days_to_central_gov_delhi_holiday",
        "source_file": "data/raw/calendar/ALL_YEARS_NOTIFICATION_REFERENCE_2018_2026.csv",
        "transformation": "days until next effective_date in notification table",
        "spatial_temporal_availability": "uses future holiday dates on civil calendar (public schedule)",
        "leakage_risk": "acceptable for gazetted lists; do not treat as NCR-wide closure",
        "model_input": "yes (scope-limited)",
    },
    {
        "feature": "days_after_central_gov_delhi_holiday",
        "source_file": "data/raw/calendar/ALL_YEARS_NOTIFICATION_REFERENCE_2018_2026.csv",
        "transformation": "days since previous effective_date",
        "spatial_temporal_availability": "past holidays only",
        "leakage_risk": "none",
        "model_input": "yes",
    },
    {
        "feature": "(none — PDF not features)",
        "source_file": "data/raw/calendar/Holidays*.pdf",
        "transformation": "reference/validation only; OCR blocked",
        "spatial_temporal_availability": "n/a",
        "leakage_risk": "n/a",
        "model_input": "no",
    },
    {
        "feature": "(none — PBF not features)",
        "source_file": "data/raw/spatial/osm/NewDelhi.osm.pbf",
        "transformation": "raw GIS provenance; regeneration blocked without osmium",
        "spatial_temporal_availability": "n/a",
        "leakage_risk": "n/a",
        "model_input": "no",
    },
    {
        "feature": "(none — checklist not features)",
        "source_file": "docs/REMAINING_SOURCES.csv",
        "transformation": "readiness specification",
        "spatial_temporal_availability": "n/a",
        "leakage_risk": "n/a",
        "model_input": "no",
    },
]


def write_data_readiness_report(bundle: dict[str, Any]) -> Path:
    reports = resolve_path("reports")
    reports.mkdir(parents=True, exist_ok=True)
    path = reports / "new_sources_data_readiness.json"
    path.write_text(json.dumps(bundle, indent=2, default=str), encoding="utf-8")

    rows = bundle.get("datasets") or []
    md = [
        "# New sources — data readiness",
        "",
        "Generated by `scripts/prepare_new_sources.py`. Raw files were not modified.",
        "",
        "| Dataset | Path | Rows | Cols | Date range | Stations | Missingness | Dupes | Geo | Status | Role | Limitations |",
        "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    ]
    for r in rows:
        md.append(
            "| {name} | `{path}` | {rows} | {cols} | {dates} | {stations} | {miss} | {dup} | {geo} | {status} | {role} | {lim} |".format(
                name=r.get("dataset", ""),
                path=r.get("file_path", ""),
                rows=r.get("rows", ""),
                cols=r.get("columns", ""),
                dates=r.get("date_range", ""),
                stations=r.get("n_stations", ""),
                miss=r.get("missingness", ""),
                dup=r.get("duplicate_count", ""),
                geo=r.get("geographic_coverage", ""),
                status=r.get("processing_status", ""),
                role=r.get("role", ""),
                lim=(r.get("known_limitations") or "")[:120].replace("|", "/"),
            )
        )
    md += ["", "## Feature provenance", "", "| feature | source | transformation | availability | leakage | model_input |", "| --- | --- | --- | --- | --- | --- |"]
    for f in FEATURE_PROVENANCE:
        md.append(
            f"| {f['feature']} | `{f['source_file']}` | {f['transformation']} | {f['spatial_temporal_availability']} | {f['leakage_risk']} | {f['model_input']} |"
        )
    md += ["", "## Unresolved problems", ""]
    for p in bundle.get("unresolved_problems") or []:
        md.append(f"- {p}")
    md += ["", "## Still missing (checklist / gaps)", ""]
    for p in bundle.get("still_missing") or []:
        md.append(f"- {p}")
    md_path = reports / "new_sources_data_readiness.md"
    md_path.write_text("\n".join(md), encoding="utf-8")

    prov = {"features": FEATURE_PROVENANCE}
    (reports / "feature_provenance_new_sources.json").write_text(json.dumps(prov, indent=2), encoding="utf-8")
    LOGGER.info("Wrote readiness reports under %s", reports)
    return md_path


if __name__ == "__main__":
    write_data_readiness_report({"datasets": [], "unresolved_problems": [], "still_missing": []})

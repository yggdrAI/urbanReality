"""Reconcile docs/REMAINING_SOURCES.csv against files present in the repo.

The checklist CSV is documentation — never ML input.
If the file is missing, report that explicitly (do not invent checklist rows).
"""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pandas as pd

from src.config import resolve_path
from src.utils import setup_logging

LOGGER = setup_logging("ingest.remaining_sources")

CHECKLIST_REL = "docs/REMAINING_SOURCES.csv"

# Known project gaps from architecture docs (used only when checklist file is absent,
# labelled as PROJECT_DOC_GAPS — not as REMAINING_SOURCES.csv content).
PROJECT_DOC_GAPS: list[dict[str, Any]] = [
    {
        "source": "Official CPCB multi-year pollutant archive (pm25/pm10/...) 2016–2026",
        "status": "PARTIALLY_AVAILABLE",
        "evidence": (
            "cpcb-aqi-YYYY.csv (2019–2025) India 15-min pollutants filtered to NCR → "
            "data/processed/pollution/cpcb_pollutant_ncr_hourly.parquet; "
            "2016–2018 still only via truncated delhi_ncr_all_stations extract; "
            "cpcb-aqi-ncr.csv is AQI-only and not a pollutant substitute"
        ),
        "needed_for_production": True,
    },
    {
        "source": "docs/REMAINING_SOURCES.csv checklist",
        "status": "MISSING",
        "evidence": "File not present under docs/",
        "needed_for_production": False,
    },
    {
        "source": "Observed historical traffic volumes (Delhi NCR)",
        "status": "MISSING",
        "evidence": "Only PROXY rush-hour + road_density_proxy / OSM-derived static road features",
        "needed_for_production": True,
    },
    {
        "source": "Satellite AOD / dust products",
        "status": "MISSING",
        "evidence": "factor_availability.satellite_aerosol = UNAVAILABLE",
        "needed_for_production": False,
    },
    {
        "source": "OSM regeneration tooling (osmium) to reproduce road-density CSV",
        "status": "UNVERIFIED/BLOCKED",
        "evidence": "NewDelhi.osm.pbf present; pyosmium not installed; comparison not run",
        "needed_for_production": False,
    },
    {
        "source": "2026 holiday PDF OCR validation",
        "status": "UNVERIFIED/BLOCKED",
        "evidence": "PDF image-based; CSV present but PDF↔CSV not machine-validated",
        "needed_for_production": False,
    },
    {
        "source": "Full NCR state/UT holiday calendars (not only Central Gov Delhi)",
        "status": "MISSING",
        "evidence": "ALL_YEARS_NOTIFICATION_REFERENCE is Central Gov Delhi/New Delhi (+ DU) scope",
        "needed_for_production": True,
    },
]


def checklist_path() -> Path:
    return resolve_path(CHECKLIST_REL)


def inventory_remaining_sources() -> dict[str, Any]:
    path = checklist_path()
    if not path.exists():
        return {
            "path": str(path),
            "exists": False,
            "role": "DATA_READINESS_SPECIFICATION",
            "ml_input": False,
            "status": "MISSING",
            "note": (
                "docs/REMAINING_SOURCES.csv was listed as added but is not in the repository. "
                "Cannot mark checklist rows AVAILABLE/MISSING from that file. "
                "See project_doc_gaps for architecture-derived gaps only."
            ),
            "project_doc_gaps": PROJECT_DOC_GAPS,
            "checklist_rows": [],
        }

    df = pd.read_csv(path)
    rows = []
    for _, r in df.iterrows():
        rows.append({k: (None if pd.isna(v) else v) for k, v in r.items()})
    return {
        "path": str(path),
        "exists": True,
        "role": "DATA_READINESS_SPECIFICATION",
        "ml_input": False,
        "status": "PRESENT",
        "n_rows": int(len(df)),
        "columns": list(df.columns),
        "checklist_rows": rows,
        "project_doc_gaps": PROJECT_DOC_GAPS,
        "note": "Compare each checklist row to on-disk evidence; do not mark complete from related-only files.",
    }


def write_remaining_sources_report() -> dict[str, Any]:
    report = inventory_remaining_sources()
    reports = resolve_path("reports")
    reports.mkdir(parents=True, exist_ok=True)
    (reports / "remaining_sources_reconciliation.json").write_text(
        json.dumps(report, indent=2, default=str), encoding="utf-8"
    )
    lines = [
        "# Remaining sources reconciliation",
        "",
        f"- Checklist path: `{CHECKLIST_REL}`",
        f"- Exists: **{report['exists']}**",
        f"- Status: **{report['status']}**",
        f"- ML input: **no**",
        "",
        report.get("note") or "",
        "",
        "## Project doc gaps (not a substitute for REMAINING_SOURCES.csv)",
        "",
        "| source | status | evidence | needed_for_production |",
        "| --- | --- | --- | --- |",
    ]
    for g in report.get("project_doc_gaps") or []:
        lines.append(
            f"| {g['source']} | {g['status']} | {g['evidence']} | {g['needed_for_production']} |"
        )
    (reports / "remaining_sources_reconciliation.md").write_text("\n".join(lines), encoding="utf-8")
    LOGGER.info("REMAINING_SOURCES checklist exists=%s", report["exists"])
    return report


if __name__ == "__main__":
    write_remaining_sources_report()

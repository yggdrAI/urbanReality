#!/usr/bin/env python
"""Reproduce data fixes + unified training table (no model training).

Usage:
  python scripts/build_unified_training_dataset.py
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.ingest.unified_training import run_pipeline
from src.utils import setup_logging

LOGGER = setup_logging("build_unified")


def main() -> int:
    LOGGER.info("Building unified training data (no retrain)")
    result = run_pipeline()
    summary = {
        "ok": True,
        "primary_pollution": "data/processed/pollution/cpcb_pollutant_ncr_hourly.parquet",
        "aqi_reference": "data/processed/pollution/cpcb_aqi_ncr_reference.parquet",
        "primary_weather": "data/processed/weather/weather_ncr_hourly.parquet",
        "unified": (result.get("unified") or {}).get("path"),
        "unified_rows": (result.get("unified") or {}).get("rows"),
        "sample_weather_match_rate": (result.get("sample") or {}).get("weather_match_rate"),
        "berlin_excluded": True,
    }
    out = ROOT / "reports" / "data_audit" / "build_unified_summary.json"
    out.write_text(json.dumps({"summary": summary, "result": result}, indent=2, default=str), encoding="utf-8")
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

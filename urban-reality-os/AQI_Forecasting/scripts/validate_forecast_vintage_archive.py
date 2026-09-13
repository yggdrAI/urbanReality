"""Validate forecast-vintage archive coverage / integrity."""

from __future__ import annotations

import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.weather_forecast_archive.coverage import coverage_report  # noqa: E402
from src.weather_forecast_archive.compare import compare_forecast_vs_observed  # noqa: E402


def main() -> int:
    cov = coverage_report()
    print(json.dumps({"coverage": cov}, indent=2, default=str))
    cmp_ = compare_forecast_vs_observed(lead_hours=12)
    print(json.dumps({"forecast_vs_observed": cmp_}, indent=2, default=str))
    ok = bool(cov.get("validation", {}).get("ok", True))
    return 0 if ok else 1


if __name__ == "__main__":
    raise SystemExit(main())

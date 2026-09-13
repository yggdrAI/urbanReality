"""Collect forecast-vintage weather archive (going-forward genuine vintages).

Defaults to --dry-run with ZERO network calls.
Does not retrain or promote models. Does not modify production LightGBM.
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.utils import save_json, setup_logging  # noqa: E402
from src.weather_forecast_archive.collect import (  # noqa: E402
    collect_going_forward,
    plan_going_forward,
    provider_capability_report,
)
from src.weather_forecast_archive.coverage import coverage_report  # noqa: E402
from src.config import resolve_path  # noqa: E402

LOGGER = setup_logging("collect_historical_forecasts")


def main() -> int:
    p = argparse.ArgumentParser(description="Forecast-vintage archive collector")
    p.add_argument("--dry-run", action="store_true", default=True, help="Plan only (default)")
    p.add_argument("--execute", action="store_true", help="Perform network collection (opt-in)")
    p.add_argument("--mode", default="going_forward", choices=["going_forward"], help="Collection mode")
    p.add_argument("--pilot", action="store_true", help="Use configured pilot stations")
    p.add_argument("--stations", default=None, help="Comma-separated station_ids override")
    p.add_argument("--forecast-days", type=int, default=None)
    p.add_argument("--coverage", action="store_true", help="Print coverage report and exit")
    p.add_argument("--capabilities", action="store_true", help="Print provider capability report")
    args = p.parse_args()

    if args.capabilities:
        rep = provider_capability_report()
        print(json.dumps(rep, indent=2))
        return 0

    if args.coverage:
        rep = coverage_report()
        print(json.dumps(rep, indent=2, default=str))
        return 0

    station_ids = None
    if args.stations:
        station_ids = [s.strip() for s in args.stations.split(",") if s.strip()]
    elif args.pilot:
        station_ids = None  # resolve_pilot_stations uses config pilot list

    execute = bool(args.execute)
    # Safety: --dry-run wins unless --execute
    if not execute:
        plan = plan_going_forward(station_ids=station_ids, forecast_days=args.forecast_days)
        plan["status"] = "DRY_RUN_ONLY"
        plan["capabilities"] = provider_capability_report()
        save_json(plan, resolve_path("reports/horizon_models/historical_forecast_collection_plan.json"))
        print(json.dumps(plan, indent=2))
        return 0

    LOGGER.info("EXECUTE going_forward collection (network enabled)")
    result = collect_going_forward(
        station_ids=station_ids,
        forecast_days=args.forecast_days,
        execute=True,
    )
    save_json(result, resolve_path("reports/horizon_models/historical_forecast_collection_result.json"))
    print(json.dumps(result, indent=2, default=str))
    return 0 if result.get("status") == "OK" else 1


if __name__ == "__main__":
    raise SystemExit(main())

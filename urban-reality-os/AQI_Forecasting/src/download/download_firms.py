"""Download NASA FIRMS active-fire detections for the NCR agricultural domain.

Official API: https://firms.modaps.eosdis.nasa.gov/api/area/
Requires NASA_FIRMS_MAP_KEY in .env.

Default: stubble-season windows (Oct–Nov) for years overlapping the training
file. Full multi-year hourly archive is not mirrored — status remains
PARTIALLY_AVAILABLE when coverage is incomplete.
"""

from __future__ import annotations

import argparse

from src.factors.fires import download_firms_window, download_stubble_season_fires
from src.utils import setup_logging

LOGGER = setup_logging("download_firms")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--years", nargs="*", type=int, default=[2017, 2018])
    parser.add_argument("--recent-days", type=int, default=0, help="Also fetch last N days NRT (1–5)")
    args = parser.parse_args()
    path = download_stubble_season_fires(years=args.years)
    if path:
        LOGGER.info("Stubble-season archive: %s", path)
    if args.recent_days:
        from datetime import date, timedelta

        end = date.today()
        start = end - timedelta(days=max(1, min(args.recent_days, 5)) - 1)
        recent = download_firms_window(start, end, source="VIIRS_SNPP_NRT", day_range=5)
        if not recent.empty:
            out = path.parent / "firms_recent_nrt.csv" if path else None
            from src.config import resolve_path

            out = resolve_path("data/raw/fires/firms_recent_nrt.csv")
            recent.to_csv(out, index=False)
            LOGGER.info("Wrote recent NRT fires: %s (%s rows)", out, len(recent))


if __name__ == "__main__":
    main()

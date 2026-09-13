"""Determine missing ERA5 months from NetCDF valid_time (not filenames alone).

Writes:
  reports/era5_readiness/missing_months.json
  reports/era5_readiness/missing_months.csv
"""

from __future__ import annotations

import calendar
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd
import yaml

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.era5.discovery import discover_era5_files  # noqa: E402
from src.era5.io import close_all, open_era5_datasets  # noqa: E402
from src.utils import ensure_ist, save_json  # noqa: E402


def _file_month_coverage_utc(path: Path) -> dict:
    datasets = open_era5_datasets(path)
    months: set[str] = set()
    t_min = t_max = None
    n_times = 0
    try:
        for _name, ds in datasets:
            tname = "valid_time" if "valid_time" in ds.coords or "valid_time" in ds.variables else "time"
            times = pd.to_datetime(np.asarray(ds[tname].values), utc=True)
            if len(times) == 0:
                continue
            n_times = max(n_times, len(times))
            months.update(pd.Series(times).dt.strftime("%Y-%m").unique().tolist())
            if t_min is None or times.min() < t_min:
                t_min = times.min()
            if t_max is None or times.max() > t_max:
                t_max = times.max()
    finally:
        close_all(datasets)
    return {
        "path": str(path.as_posix()),
        "n_times": n_times,
        "time_first_utc": str(t_min) if t_min is not None else None,
        "time_last_utc": str(t_max) if t_max is not None else None,
        "calendar_months_utc": sorted(months),
    }


def _pollution_month_span() -> tuple[pd.Timestamp, pd.Timestamp]:
    poll = pd.read_parquet(
        ROOT / "data/processed/hourly_station.parquet",
        columns=["timestamp"],
    )
    ts = ensure_ist(poll["timestamp"])
    return ts.min(), ts.max()


def main() -> None:
    cfg = yaml.safe_load((ROOT / "config/era5_acquisition.yaml").read_text(encoding="utf-8"))
    target_start = pd.Period(cfg["target_year_month_start"], freq="M")
    target_end = pd.Period(cfg["target_year_month_end"], freq="M")

    poll_min, poll_max = _pollution_month_span()
    # Intersect target with pollution span (month precision, IST)
    poll_start = pd.Period(poll_min.to_period("M"))
    poll_end = min(pd.Period(poll_max.to_period("M")), target_end)
    req_start = max(target_start, poll_start)
    req_end = min(target_end, poll_end)
    required = pd.period_range(req_start, req_end, freq="M")

    files = discover_era5_files()
    file_reports = []
    covered_months: set[str] = set()
    for path in files:
        try:
            rep = _file_month_coverage_utc(path)
            file_reports.append(rep)
            # A month counts as present if file contributes >= 80% of expected hours
            # (avoids counting pure timezone spill as a covered month).
            for ym in rep["calendar_months_utc"]:
                y, m = int(ym[:4]), int(ym[5:7])
                expected_hours = calendar.monthrange(y, m)[1] * 24
                # Approximate: if this file's primary coverage is this month
                t0 = pd.Timestamp(rep["time_first_utc"])
                t1 = pd.Timestamp(rep["time_last_utc"])
                month_start = pd.Timestamp(f"{ym}-01", tz="UTC")
                month_end = month_start + pd.offsets.MonthEnd(0) + pd.Timedelta(hours=23)
                overlap_start = max(t0, month_start)
                overlap_end = min(t1, month_end)
                if overlap_end >= overlap_start:
                    hours = int((overlap_end - overlap_start) / pd.Timedelta(hours=1)) + 1
                    if hours >= int(0.8 * expected_hours):
                        covered_months.add(ym)
        except Exception as exc:  # noqa: BLE001
            file_reports.append({"path": str(path), "error": str(exc)})

    required_ym = [str(p) for p in required]
    missing = [ym for ym in required_ym if ym not in covered_months]
    present = [ym for ym in required_ym if ym in covered_months]

    rows = []
    for ym in required_ym:
        y, m = int(ym[:4]), int(ym[5:7])
        rows.append(
            {
                "year_month": ym,
                "status": "present" if ym in covered_months else "missing",
                "expected_hours_utc": calendar.monthrange(y, m)[1] * 24,
                "download_year": y,
                "download_month": f"{m:02d}",
                "output_relpath": f"data/raw/era5_Data/era5_ncr_{y}/era5_ncr_{y}_{m:02d}.nc",
            }
        )

    out_dir = ROOT / "reports" / "era5_readiness"
    out_dir.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(rows).to_csv(out_dir / "missing_months.csv", index=False)

    payload = {
        "pollution_span_ist": {"start": str(poll_min), "end": str(poll_max)},
        "required_window": {"start": str(req_start), "end": str(req_end)},
        "n_required_months": len(required_ym),
        "n_present_months": len(present),
        "n_missing_months": len(missing),
        "present_months": present,
        "missing_months": missing,
        "missing_download_requests": [
            {
                "year": int(ym[:4]),
                "month": ym[5:7],
                "output": f"data/raw/era5_Data/era5_ncr_{ym[:4]}/era5_ncr_{ym[:4]}_{ym[5:7]}.nc",
            }
            for ym in missing
        ],
        "method": (
            "Month marked present only if some archive file's valid_time overlaps "
            ">=80% of that UTC calendar month's hours (spill-only months excluded)."
        ),
        "files_inspected": len(file_reports),
        "file_time_coverage": file_reports,
    }
    save_json(payload, out_dir / "missing_months.json")
    print(json.dumps({k: payload[k] for k in ("n_required_months", "n_present_months", "n_missing_months", "missing_months")}, indent=2))
    print("Wrote", out_dir / "missing_months.json")


if __name__ == "__main__":
    main()

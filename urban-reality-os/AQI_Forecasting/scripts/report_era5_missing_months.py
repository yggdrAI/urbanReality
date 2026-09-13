"""Determine missing ERA5 months inside the SIH experiment window (valid_time based).

Uses ``config/era5_acquisition.yaml`` → ``era5_experiment`` / ``target_year_month_*``.
Does NOT treat 2019–2020 as required (intentionally excluded).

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
from src.era5.experiment import (  # noqa: E402
    era5_experiment_month_range,
    era5_required_complete_months,
    intentionally_excluded_years,
    load_era5_experiment_config,
)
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
    exp = load_era5_experiment_config()
    never = set(int(y) for y in (cfg.get("never_download_years") or intentionally_excluded_years()))

    # Experiment window months only (2021-01 … 2025-12) — NOT 2019–2020
    required = era5_experiment_month_range()
    required_complete = set(str(p) for p in era5_required_complete_months())

    poll_min, poll_max = _pollution_month_span()

    files = discover_era5_files()
    file_reports = []
    covered_months: set[str] = set()
    for path in files:
        try:
            rep = _file_month_coverage_utc(path)
            file_reports.append(rep)
            for ym in rep["calendar_months_utc"]:
                y, m = int(ym[:4]), int(ym[5:7])
                expected_hours = calendar.monthrange(y, m)[1] * 24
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
    # Filter never-download years from any residual list
    required_ym = [ym for ym in required_ym if int(ym[:4]) not in never]
    missing = [ym for ym in required_ym if ym not in covered_months]
    present = [ym for ym in required_ym if ym in covered_months]
    missing_required_core = [ym for ym in missing if ym in required_complete]
    missing_trailing = [ym for ym in missing if ym not in required_complete]

    rows = []
    for ym in required_ym:
        y, m = int(ym[:4]), int(ym[5:7])
        rows.append(
            {
                "year_month": ym,
                "status": "present" if ym in covered_months else "missing",
                "tier": "required_core" if ym in required_complete else "experiment_window",
                "expected_hours_utc": calendar.monthrange(y, m)[1] * 24,
                "download_year": y,
                "download_month": f"{m:02d}",
                "output_relpath": f"data/raw/era5_Data/era5_ncr_{y}/era5_ncr_{y}_{m:02d}.nc",
            }
        )

    out_dir = ROOT / "reports" / "era5_readiness"
    out_dir.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(rows).to_csv(out_dir / "missing_months.csv", index=False)

    complete = len(missing) == 0
    core_complete = len(missing_required_core) == 0

    payload = {
        "era5_experiment": {
            "start": exp["start_date"],
            "end": exp["end_date"],
            "intentionally_excluded_years": list(never),
            "required_complete": {
                "start": str(exp["required_complete_start"]),
                "end": str(exp["required_complete_end"]),
            },
            "allow_partial_trailing_year": exp["allow_partial_trailing_year"],
        },
        "pollution_span_ist": {"start": str(poll_min), "end": str(poll_max)},
        "required_window": {"start": required_ym[0] if required_ym else None, "end": required_ym[-1] if required_ym else None},
        "n_required_months": len(required_ym),
        "n_present_months": len(present),
        "n_missing_months": len(missing),
        "present_months": present,
        "missing_months": missing,
        "missing_required_core_months": missing_required_core,
        "missing_trailing_optional_months": missing_trailing,
        "experiment_archive_complete": complete,
        "required_core_complete": core_complete,
        "intentionally_excluded_note": (
            "2019–2020 are intentionally excluded from the ERA5-enhanced experiment. "
            "They are NOT listed as missing/required. Do not download them for this experiment."
        ),
        "missing_download_requests": [
            {
                "year": int(ym[:4]),
                "month": ym[5:7],
                "output": f"data/raw/era5_Data/era5_ncr_{ym[:4]}/era5_ncr_{ym[:4]}_{ym[5:7]}.nc",
                "tier": "required_core" if ym in required_complete else "trailing_optional",
            }
            for ym in missing
            if int(ym[:4]) not in never
        ],
        "method": (
            "Month marked present only if some archive file's valid_time overlaps "
            ">=80% of that UTC calendar month's hours (spill-only months excluded)."
        ),
        "files_inspected": len(file_reports),
        "file_time_coverage": file_reports,
    }
    save_json(payload, out_dir / "missing_months.json")
    summary = {
        "n_required_months": payload["n_required_months"],
        "n_present_months": payload["n_present_months"],
        "n_missing_months": payload["n_missing_months"],
        "missing_months": payload["missing_months"],
        "missing_required_core_months": missing_required_core,
        "experiment_archive_complete": complete,
        "required_core_complete": core_complete,
    }
    if complete:
        print("ERA5 experiment archive complete.")
    elif core_complete:
        print(
            "ERA5 required core (2021–2024) complete; "
            f"trailing gaps in experiment window: {missing_trailing}"
        )
    print(json.dumps(summary, indent=2))
    print("Wrote", out_dir / "missing_months.json")


if __name__ == "__main__":
    main()

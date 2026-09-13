"""ERA5 production-readiness coverage audit (read-only analysis)."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.utils import ensure_ist, save_json  # noqa: E402


def _ym(s: pd.Series) -> pd.Series:
    ts = ensure_ist(s).dt.floor("h")
    return ts.dt.strftime("%Y-%m")


def main() -> None:
    poll = pd.read_parquet(
        ROOT / "data/processed/hourly_station.parquet",
        columns=["station_id", "timestamp"],
    )
    era = pd.read_parquet(
        ROOT / "data/processed/era5/station_hourly.parquet",
        columns=["station_id", "timestamp"],
    )
    poll["timestamp"] = ensure_ist(poll["timestamp"]).dt.floor("h")
    era["timestamp"] = ensure_ist(era["timestamp"]).dt.floor("h")

    poll["ym"] = _ym(poll["timestamp"])
    era["ym"] = _ym(era["timestamp"])

    # Unique keys for overlap (station, hour)
    poll_keys = poll[["station_id", "timestamp"]].drop_duplicates()
    era_keys = era[["station_id", "timestamp"]].drop_duplicates()
    merged = poll_keys.merge(era_keys, on=["station_id", "timestamp"], how="left", indicator=True)
    merged["ym"] = _ym(merged["timestamp"])
    merged["overlap"] = merged["_merge"] == "both"

    # Month table over pollution span
    poll_m = poll_keys.assign(ym=_ym(poll_keys["timestamp"])).groupby("ym").size().rename("pollution_rows")
    era_m = era_keys.assign(ym=_ym(era_keys["timestamp"])).groupby("ym").size().rename("era5_rows")
    ov_m = merged[merged["overlap"]].groupby("ym").size().rename("overlap_rows")
    month = pd.concat([poll_m, era_m, ov_m], axis=1).fillna(0).astype(int)
    # Include ERA5-only months in range of interest
    month["coverage_pct"] = (100.0 * month["overlap_rows"] / month["pollution_rows"].clip(lower=1)).round(2)
    month = month.reset_index().rename(columns={"ym": "year_month"})

    # Year table
    month["year"] = month["year_month"].str.slice(0, 4)
    year = (
        month.groupby("year", as_index=False)[["pollution_rows", "era5_rows", "overlap_rows"]]
        .sum()
    )
    year["coverage_pct"] = (100.0 * year["overlap_rows"] / year["pollution_rows"].clip(lower=1)).round(2)

    # Missing ERA5 months inside pollution training window through 2025-12
    poll_start = poll_keys["timestamp"].min()
    end = pd.Timestamp("2025-12-31 23:00:00", tz="Asia/Kolkata")
    all_months = pd.period_range(poll_start.to_period("M"), end.to_period("M"), freq="M").astype(str)
    # months where pollution exists but overlap is 0 or era5 missing
    poll_months = set(month.loc[month["pollution_rows"] > 0, "year_month"])
    era_months_with_data = set(month.loc[month["era5_rows"] > 0, "year_month"])
    missing_for_pollution = sorted(
        m for m in all_months if m in poll_months and m not in era_months_with_data
    )
    partial = month[
        (month["pollution_rows"] > 0)
        & (month["era5_rows"] > 0)
        & (month["coverage_pct"] < 99.0)
    ][["year_month", "pollution_rows", "era5_rows", "overlap_rows", "coverage_pct"]]

    # Continuous gap ranges
    gaps = []
    if missing_for_pollution:
        start = prev = missing_for_pollution[0]
        for m in missing_for_pollution[1:]:
            # next month?
            p_prev = pd.Period(prev, freq="M")
            p_m = pd.Period(m, freq="M")
            if p_m == p_prev + 1:
                prev = m
            else:
                gaps.append({"from": start, "to": prev})
                start = prev = m
        gaps.append({"from": start, "to": prev})

    out_dir = ROOT / "reports" / "era5_readiness"
    out_dir.mkdir(parents=True, exist_ok=True)
    month.to_csv(out_dir / "coverage_by_month.csv", index=False)
    year.to_csv(out_dir / "coverage_by_year.csv", index=False)

    summary = {
        "pollution_span_ist": {
            "start": str(poll_keys["timestamp"].min()),
            "end": str(poll_keys["timestamp"].max()),
            "n_rows": int(len(poll_keys)),
            "n_stations": int(poll_keys["station_id"].nunique()),
        },
        "era5_span_ist": {
            "start": str(era_keys["timestamp"].min()),
            "end": str(era_keys["timestamp"].max()),
            "n_rows": int(len(era_keys)),
            "n_stations": int(era_keys["station_id"].nunique()),
        },
        "overlap_rows": int(merged["overlap"].sum()),
        "overlap_pct_of_pollution": round(100.0 * float(merged["overlap"].mean()), 2),
        "missing_era5_months_in_pollution_window_through_2025_12": missing_for_pollution,
        "missing_era5_gap_ranges": gaps,
        "partial_coverage_months": partial.to_dict(orient="records"),
        "year_table": year.to_dict(orient="records"),
        "why_partial_overlap": [
            "Pollution hourly archive is continuous ~2019-01 → 2026-01 (IST).",
            "ERA5 raw archive on disk only includes 2017, 2023, 2024, and 2025-07..12 — not 2018–2022 or 2025-01..06.",
            "2017 ERA5 exists but has no pollution rows (pollution starts 2019).",
            "Overlap is therefore concentrated in 2023, 2024, and 2025-H2.",
        ],
    }
    save_json(summary, out_dir / "coverage_summary.json")
    print(json.dumps(summary, indent=2, default=str))
    print("\nYEAR TABLE")
    print(year.to_string(index=False))
    print("\nMISSING GAP RANGES")
    print(gaps)


if __name__ == "__main__":
    main()

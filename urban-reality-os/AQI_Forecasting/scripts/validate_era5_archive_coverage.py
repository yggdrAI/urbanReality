"""Full ERA5 archive coverage validation → reports/era5_readiness/.

Exit code 0 only if pollution training window has complete monthly ERA5 coverage
(no unexplained missing months). Does not modify raw files.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.config import station_index  # noqa: E402
from src.era5.discovery import build_inventory, discover_era5_files  # noqa: E402
from src.era5.grid import build_station_grid_map  # noqa: E402
from src.utils import ensure_ist, save_json  # noqa: E402


def main() -> int:
    out_dir = ROOT / "reports" / "era5_readiness"
    out_dir.mkdir(parents=True, exist_ok=True)

    # Refresh inventory (read-only on raw)
    inventory = build_inventory(write=True)
    grid = build_station_grid_map(write=True)

    poll = pd.read_parquet(ROOT / "data/processed/hourly_station.parquet", columns=["station_id", "timestamp"])
    era_path = ROOT / "data/processed/era5/station_hourly.parquet"
    if era_path.exists():
        era = pd.read_parquet(era_path, columns=["station_id", "timestamp"])
        era["timestamp"] = ensure_ist(era["timestamp"]).dt.floor("h")
    else:
        era = pd.DataFrame(columns=["station_id", "timestamp"])

    poll["timestamp"] = ensure_ist(poll["timestamp"]).dt.floor("h")
    poll_keys = poll.drop_duplicates(["station_id", "timestamp"])
    era_keys = era.drop_duplicates(["station_id", "timestamp"]) if len(era) else era

    poll_keys = poll_keys.assign(ym=poll_keys["timestamp"].dt.strftime("%Y-%m"))
    if len(era_keys):
        era_keys = era_keys.assign(ym=era_keys["timestamp"].dt.strftime("%Y-%m"))
        merged = poll_keys.merge(era_keys, on=["station_id", "timestamp"], how="left", indicator=True)
        merged["overlap"] = merged["_merge"] == "both"
    else:
        merged = poll_keys.copy()
        merged["overlap"] = False

    month = (
        pd.DataFrame(
            {
                "year_month": sorted(set(poll_keys["ym"]) | (set(era_keys["ym"]) if len(era_keys) else set())),
            }
        )
    )
    poll_m = poll_keys.groupby("ym").size()
    era_m = era_keys.groupby("ym").size() if len(era_keys) else pd.Series(dtype=int)
    ov_m = merged[merged["overlap"]].groupby(merged["timestamp"].dt.strftime("%Y-%m")).size() if merged["overlap"].any() else pd.Series(dtype=int)
    rows = []
    for ym in month["year_month"]:
        pr = int(poll_m.get(ym, 0))
        er = int(era_m.get(ym, 0))
        ov = int(ov_m.get(ym, 0))
        rows.append(
            {
                "year_month": ym,
                "pollution_rows": pr,
                "era5_rows": er,
                "overlap_rows": ov,
                "coverage_pct": round(100.0 * ov / pr, 2) if pr else None,
            }
        )
    month_df = pd.DataFrame(rows)
    month_df.to_csv(out_dir / "coverage_by_month.csv", index=False)
    year_df = month_df.copy()
    year_df["year"] = year_df["year_month"].str[:4]
    year_out = (
        year_df.groupby("year", as_index=False)[["pollution_rows", "era5_rows", "overlap_rows"]]
        .sum()
    )
    year_out["coverage_pct"] = year_out.apply(
        lambda r: round(100.0 * r["overlap_rows"] / r["pollution_rows"], 2) if r["pollution_rows"] else None,
        axis=1,
    )
    year_out.to_csv(out_dir / "coverage_by_year.csv", index=False)

    # Missing months from dedicated reporter
    miss_path = out_dir / "missing_months.json"
    if not miss_path.exists():
        import subprocess

        subprocess.check_call([sys.executable, str(ROOT / "scripts/report_era5_missing_months.py")], cwd=str(ROOT))
    missing = json.loads(miss_path.read_text(encoding="utf-8"))

    # Station coverage
    stations = station_index()
    station_rows = []
    for sid, meta in stations.items():
        p_n = int((poll_keys["station_id"] == sid).sum())
        e_n = int((era_keys["station_id"] == sid).sum()) if len(era_keys) else 0
        o_n = int(((merged["station_id"] == sid) & merged["overlap"]).sum()) if "station_id" in merged.columns else 0
        g = grid[grid["station_id"] == sid].iloc[0].to_dict() if sid in set(grid["station_id"]) else {}
        station_rows.append(
            {
                "station_id": sid,
                "mapped": bool(g.get("mapped", False)),
                "era5_lat": g.get("era5_lat"),
                "era5_lon": g.get("era5_lon"),
                "pollution_rows": p_n,
                "era5_rows": e_n,
                "overlap_rows": o_n,
                "coverage_pct": round(100.0 * o_n / p_n, 2) if p_n else None,
            }
        )
    station_df = pd.DataFrame(station_rows)
    station_df.to_csv(out_dir / "station_coverage.csv", index=False)

    # Duplicate report on processed ERA5 if present
    dup_report = {"processed_era5_duplicates": 0}
    if era_path.exists() and len(era):
        dup_report["processed_era5_duplicates"] = int(era.duplicated(["station_id", "timestamp"]).sum())

    # Missing-hour report within covered months (processed table)
    missing_hours = []
    if era_path.exists() and len(era):
        for sid, g in era.groupby("station_id"):
            ts = g["timestamp"].sort_values()
            if len(ts) < 2:
                continue
            delta = ts.diff().dt.total_seconds().dropna() / 3600.0
            gap = delta[delta > 1.5]
            if len(gap):
                missing_hours.append(
                    {
                        "station_id": sid,
                        "n_gap_events": int(len(gap)),
                        "approx_missing_hours": int((gap - 1).clip(lower=0).sum()),
                    }
                )
    pd.DataFrame(missing_hours).to_csv(out_dir / "missing_hour_report.csv", index=False)

    var_report = {
        "inventory_variables_union": inventory.get("variables_union"),
        "preferred_mapping": inventory.get("preferred_variable_mapping"),
        "n_files": inventory.get("n_files"),
        "coverage_utc": inventory.get("coverage_utc"),
        "spatial_summary": inventory.get("spatial_summary"),
    }
    save_json(var_report, out_dir / "variable_report.json")
    save_json(dup_report, out_dir / "duplicate_report.json")

    complete = len(missing.get("missing_months") or []) == 0
    mapped_ok = int(grid["mapped"].sum()) == len(stations) if len(grid) else False
    summary = {
        "archive_complete_for_pollution_window": complete,
        "missing_months": missing.get("missing_months"),
        "n_missing_months": missing.get("n_missing_months"),
        "stations_mapped": int(grid["mapped"].sum()) if len(grid) else 0,
        "stations_total": len(stations),
        "stations_mapped_ok": mapped_ok,
        "overlap_rows": int(merged["overlap"].sum()) if "overlap" in merged.columns else 0,
        "pollution_rows": int(len(poll_keys)),
        "overlap_pct": round(100.0 * float(merged["overlap"].mean()), 2) if "overlap" in merged.columns else 0.0,
        "n_era5_files": len(discover_era5_files()),
        "ready_to_rebuild_features": bool(complete and mapped_ok),
        "blocker": None
        if complete and mapped_ok
        else (
            f"missing_months={missing.get('missing_months')}"
            if not complete
            else "station_mapping_incomplete"
        ),
    }
    save_json(summary, out_dir / "validation_summary.json")
    print(json.dumps(summary, indent=2))
    return 0 if summary["ready_to_rebuild_features"] else 2


if __name__ == "__main__":
    raise SystemExit(main())

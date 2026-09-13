"""Full ERA5 archive coverage validation → reports/era5_readiness/.

Two coverage concepts:
  1. FULL POLLUTION ARCHIVE COVERAGE (2019–2026 pollution span) — informational
  2. ERA5 EXPERIMENT COVERAGE (2021–2025) — SIH gate

Exit code 0 when the configured **required core** experiment months are present
and all stations are mapped. Missing 2019/2020 ERA5 is NOT a failure.
Trailing gaps in allow_partial_trailing_year are reported but do not block rebuild
when required core is complete.
"""

from __future__ import annotations

import json
import subprocess
import sys
from pathlib import Path

import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from src.config import station_index  # noqa: E402
from src.era5.discovery import build_inventory, discover_era5_files  # noqa: E402
from src.era5.experiment import (  # noqa: E402
    classify_year,
    intentionally_excluded_years,
    load_era5_experiment_config,
)
from src.era5.grid import build_station_grid_map  # noqa: E402
from src.utils import ensure_ist, save_json  # noqa: E402


def main() -> int:
    out_dir = ROOT / "reports" / "era5_readiness"
    out_dir.mkdir(parents=True, exist_ok=True)
    exp = load_era5_experiment_config()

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

    poll_keys = poll_keys.assign(
        ym=poll_keys["timestamp"].dt.strftime("%Y-%m"),
        year=poll_keys["timestamp"].dt.year,
    )
    if len(era_keys):
        era_keys = era_keys.assign(
            ym=era_keys["timestamp"].dt.strftime("%Y-%m"),
            year=era_keys["timestamp"].dt.year,
        )
        merged = poll_keys.merge(era_keys, on=["station_id", "timestamp"], how="left", indicator=True)
        merged["overlap"] = merged["_merge"] == "both"
    else:
        merged = poll_keys.copy()
        merged["overlap"] = False

    month = pd.DataFrame(
        {"year_month": sorted(set(poll_keys["ym"]) | (set(era_keys["ym"]) if len(era_keys) else set()))}
    )
    poll_m = poll_keys.groupby("ym").size()
    era_m = era_keys.groupby("ym").size() if len(era_keys) else pd.Series(dtype=int)
    ov_m = (
        merged[merged["overlap"]].groupby(merged["timestamp"].dt.strftime("%Y-%m")).size()
        if merged["overlap"].any()
        else pd.Series(dtype=int)
    )
    rows = []
    for ym in month["year_month"]:
        pr = int(poll_m.get(ym, 0))
        er = int(era_m.get(ym, 0))
        ov = int(ov_m.get(ym, 0))
        year = int(ym[:4])
        rows.append(
            {
                "year_month": ym,
                "pollution_rows": pr,
                "era5_rows": er,
                "overlap_rows": ov,
                "coverage_pct": round(100.0 * ov / pr, 2) if pr else None,
                "era5_role": classify_year(year),
            }
        )
    month_df = pd.DataFrame(rows)
    month_df.to_csv(out_dir / "coverage_by_month.csv", index=False)
    year_df = month_df.copy()
    year_df["year"] = year_df["year_month"].str[:4]
    year_out = year_df.groupby("year", as_index=False)[["pollution_rows", "era5_rows", "overlap_rows"]].sum()
    year_out["coverage_pct"] = year_out.apply(
        lambda r: round(100.0 * r["overlap_rows"] / r["pollution_rows"], 2) if r["pollution_rows"] else None,
        axis=1,
    )
    year_out["era5_role"] = year_out["year"].astype(int).map(classify_year)
    year_out.to_csv(out_dir / "coverage_by_year.csv", index=False)

    exp_years = year_out[
        year_out["year"].astype(int).between(int(exp["start_date"][:4]), int(exp["end_date"][:4]))
    ].copy()
    exp_years.to_csv(out_dir / "coverage_by_year_experiment.csv", index=False)

    excluded = year_out[year_out["era5_role"] == "intentionally_excluded"].copy()
    if excluded.empty:
        excluded = pd.DataFrame(
            [
                {
                    "year": str(y),
                    "pollution_rows": int(poll_keys.loc[poll_keys["year"] == y].shape[0]),
                    "era5_rows": 0,
                    "overlap_rows": 0,
                    "coverage_pct": 0.0,
                    "era5_role": "intentionally_excluded",
                    "note": "ERA5 intentionally excluded from SIH experiment",
                }
                for y in intentionally_excluded_years()
            ]
        )
    else:
        excluded = excluded.assign(note="ERA5 intentionally excluded from SIH experiment")
    excluded.to_csv(out_dir / "coverage_excluded_2019_2020.csv", index=False)

    miss_path = out_dir / "missing_months.json"
    subprocess.check_call([sys.executable, str(ROOT / "scripts/report_era5_missing_months.py")], cwd=str(ROOT))
    missing = json.loads(miss_path.read_text(encoding="utf-8"))

    stations = station_index()
    station_rows = []
    for sid, _meta in stations.items():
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

    dup_report = {"processed_era5_duplicates": 0}
    if era_path.exists() and len(era):
        dup_report["processed_era5_duplicates"] = int(era.duplicated(["station_id", "timestamp"]).sum())

    missing_hours = []
    if era_path.exists() and len(era):
        for sid, gdf in era.groupby("station_id"):
            ts = gdf["timestamp"].sort_values()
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
        "d2m": "UNAVAILABLE — do not fabricate dewpoint/RH",
    }
    save_json(var_report, out_dir / "variable_report.json")
    save_json(dup_report, out_dir / "duplicate_report.json")

    core_ok = bool(missing.get("required_core_complete"))
    experiment_complete = bool(missing.get("experiment_archive_complete"))
    mapped_ok = int(grid["mapped"].sum()) == len(stations) if len(grid) else False
    ready = bool(core_ok and mapped_ok)

    summary = {
        "concepts": {
            "full_pollution_archive": "2019–2026 pollution span (informational; ERA5 not required for 2019–2020)",
            "era5_experiment_coverage": f"{exp['start_date']} → {exp['end_date']}",
            "required_core": f"{exp['required_complete_start']} → {exp['required_complete_end']}",
            "intentionally_excluded_years": intentionally_excluded_years(),
        },
        "archive_complete_for_pollution_window": False,
        "experiment_archive_complete": experiment_complete,
        "required_core_complete": core_ok,
        "missing_months": missing.get("missing_months"),
        "missing_required_core_months": missing.get("missing_required_core_months"),
        "missing_trailing_optional_months": missing.get("missing_trailing_optional_months"),
        "n_missing_months": missing.get("n_missing_months"),
        "stations_mapped": int(grid["mapped"].sum()) if len(grid) else 0,
        "stations_total": len(stations),
        "stations_mapped_ok": mapped_ok,
        "overlap_rows": int(merged["overlap"].sum()) if "overlap" in merged.columns else 0,
        "pollution_rows": int(len(poll_keys)),
        "overlap_pct": round(100.0 * float(merged["overlap"].mean()), 2) if "overlap" in merged.columns else 0.0,
        "n_era5_files": len(discover_era5_files()),
        "experiment_year_coverage_table": exp_years.to_dict(orient="records"),
        "excluded_years_note": "ERA5 intentionally excluded for 2019–2020 — not an error.",
        "ready_to_rebuild_features": ready,
        "blocker": None
        if ready
        else (
            f"missing_required_core_months={missing.get('missing_required_core_months')}"
            if not core_ok
            else "station_mapping_incomplete"
        ),
        "recommended_optional_downloads": missing.get("missing_trailing_optional_months") or [],
    }
    save_json(summary, out_dir / "validation_summary.json")

    md_lines = [
        "# ERA5 archive coverage validation",
        "",
        "## A. ERA5 experiment coverage (2021–2025)",
        "",
        "| year | pollution rows | ERA5 rows | overlap | coverage % |",
        "|------|----------------|-----------|---------|------------|",
    ]
    for r in exp_years.to_dict(orient="records"):
        md_lines.append(
            f"| {r['year']} | {r['pollution_rows']} | {r['era5_rows']} | {r['overlap_rows']} | {r['coverage_pct']} |"
        )
    md_lines += [
        "",
        "## B. Older ERA5 (2017)",
        "",
        "Retained on disk; not part of the SIH ERA5-enhanced experiment.",
        "",
        "## C. Intentionally excluded (2019–2020)",
        "",
        "ERA5 is **intentionally excluded** from the ERA5-enhanced experiment for these years.",
        "Pollution data remains available for baseline / non-ERA5 analyses.",
        "**Do not download 2019 or 2020 ERA5 for this experiment.**",
        "",
        f"- required_core_complete: **{core_ok}**",
        f"- experiment_archive_complete: **{experiment_complete}**",
        f"- ready_to_rebuild_features: **{ready}**",
        f"- missing (experiment window): `{missing.get('missing_months')}`",
        f"- missing required core: `{missing.get('missing_required_core_months')}`",
        f"- trailing optional gaps: `{missing.get('missing_trailing_optional_months')}`",
        "",
    ]
    (out_dir / "COVERAGE_VALIDATION.md").write_text("\n".join(md_lines), encoding="utf-8")

    print(json.dumps(summary, indent=2, default=str))
    return 0 if summary["ready_to_rebuild_features"] else 2


if __name__ == "__main__":
    raise SystemExit(main())

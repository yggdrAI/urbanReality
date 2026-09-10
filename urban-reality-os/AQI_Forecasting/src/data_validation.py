"""Automated data-quality checks. Suspicious rows are flagged, not deleted."""

from __future__ import annotations

from collections import Counter
from html import escape
from pathlib import Path

import numpy as np
import pandas as pd

from src.config import load_config, resolve_path
from src.utils import setup_logging

LOGGER = setup_logging("data_validation")

EXCEL_MAX_ROWS = 1_048_575


def _flag(df: pd.DataFrame, mask: pd.Series, issue: str) -> pd.Series:
    out = df.get("quality_flags")
    if out is None:
        out = pd.Series([""] * len(df), index=df.index, dtype="object")
    addition = np.where(mask.fillna(False), issue, "")
    combined = []
    for current, extra in zip(out.astype(str).tolist(), addition.tolist()):
        parts = [p for p in current.split(";") if p]
        if extra and extra not in parts:
            parts.append(extra)
        combined.append(";".join(parts))
    return pd.Series(combined, index=df.index)


def validate_pollution(df: pd.DataFrame) -> tuple[pd.DataFrame, dict]:
    cfg = load_config()
    rules = cfg["validation"]
    work = df.copy()
    if "quality_flags" not in work.columns:
        work["quality_flags"] = ""

    report: dict = {"n_rows": int(len(work)), "checks": []}

    if len(work) == EXCEL_MAX_ROWS or len(work) == EXCEL_MAX_ROWS + 1:
        report["checks"].append(
            {
                "name": "excel_row_limit_truncation",
                "severity": "critical",
                "detail": (
                    f"Row count is {len(work):,}, which matches Excel's maximum. "
                    "The file named '*2016_2026*' is truncated; observed max timestamp "
                    f"is {work['timestamp'].max()}."
                ),
            }
        )

    ts_min, ts_max = work["timestamp"].min(), work["timestamp"].max()
    report["time_range"] = {"min": str(ts_min), "max": str(ts_max)}
    if pd.notna(ts_max) and str(ts_max)[:4] < "2020":
        report["checks"].append(
            {
                "name": "filename_date_mismatch",
                "severity": "high",
                "detail": (
                    "Filename implies coverage through 2026 but the observed series "
                    f"ends at {ts_max}. Do not treat this file as a 2016–2026 archive."
                ),
            }
        )

    missing = work.isna().mean().sort_values(ascending=False)
    report["missing_fraction"] = {k: float(v) for k, v in missing.items() if v > 0}
    if (missing == 0).all() and len(work) > 10_000:
        report["checks"].append(
            {
                "name": "zero_missingness_suspicious",
                "severity": "high",
                "detail": (
                    "No missing values in any column. Real CAAQMS archives almost always "
                    "contain sensor downtime. This file is likely pre-imputed or modelled."
                ),
            }
        )

    dup_mask = work.duplicated(["station_id", "timestamp"], keep=False)
    work["quality_flags"] = _flag(work, dup_mask, "duplicate_timestamp")
    report["checks"].append(
        {
            "name": "duplicate_timestamps",
            "severity": "medium" if int(dup_mask.sum()) else "ok",
            "n_flagged": int(dup_mask.sum()),
        }
    )

    expected_hours = []
    missing_hours = 0
    for station_id, grp in work.groupby("station_id"):
        full = pd.date_range(grp["timestamp"].min(), grp["timestamp"].max(), freq="h", tz=grp["timestamp"].dt.tz)
        missing_hours += int(len(full) - grp["timestamp"].nunique())
        expected_hours.append(len(full))
    report["checks"].append(
        {
            "name": "missing_timestamps",
            "severity": "medium" if missing_hours else "ok",
            "n_missing_hours": int(missing_hours),
        }
    )

    clip = rules["pollutant_clip"]
    for col, (lo, hi) in clip.items():
        if col not in work.columns:
            continue
        bad = work[col].notna() & ((work[col] < lo) | (work[col] > hi))
        work["quality_flags"] = _flag(work, bad, f"invalid_{col}")
        report["checks"].append(
            {
                "name": f"invalid_{col}",
                "severity": "medium" if int(bad.sum()) else "ok",
                "n_flagged": int(bad.sum()),
                "bounds": [lo, hi],
            }
        )

    if "cpcb_aqi" in work.columns:
        over = work["cpcb_aqi"] > 500
        work["quality_flags"] = _flag(work, over, "uncapped_aqi_gt_500")
        report["checks"].append(
            {
                "name": "uncapped_aqi_gt_500",
                "severity": "medium",
                "n_flagged": int(over.sum()),
                "fraction": float(over.mean()),
                "detail": (
                    "Official CPCB AQI is published on a 0–500 scale. Values above 500 "
                    "in the source column are uncapped linear extrapolations."
                ),
            }
        )

    weather_checks = {
        "temperature_C": (rules["min_temperature_c"], rules["max_temperature_c"]),
        "temperature": (rules["min_temperature_c"], rules["max_temperature_c"]),
        "wind_speed_kmh": (0, rules["max_wind_speed_ms"] * 3.6),
        "wind_direction_deg": (0, 360),
    }
    for col, (lo, hi) in weather_checks.items():
        if col not in work.columns:
            continue
        bad = work[col].notna() & ((work[col] < lo) | (work[col] > hi))
        work["quality_flags"] = _flag(work, bad, f"impossible_{col}")
        stats = work[col].describe()
        report["checks"].append(
            {
                "name": f"weather_range_{col}",
                "severity": "high" if col.startswith("wind_direction") and stats["min"] > 200 else "ok",
                "min": float(stats["min"]),
                "max": float(stats["max"]),
                "n_out_of_range": int(bad.sum()),
            }
        )

    if "wind_direction_deg" in work.columns:
        span = float(work["wind_direction_deg"].max() - work["wind_direction_deg"].min())
        if span < 90:
            report["checks"].append(
                {
                    "name": "wind_direction_collapsed",
                    "severity": "high",
                    "detail": (
                        f"Wind direction only spans {span:.1f} degrees. A real meteorological "
                        "series over multiple years should cover most of 0–360. "
                        "Replace bundled wind with Open-Meteo."
                    ),
                }
            )

    if "temperature_C" in work.columns:
        tmax = float(work["temperature_C"].max())
        tmin_date = str(work["timestamp"].min())
        tmax_date = str(work["timestamp"].max())
        if tmax < 35 and "2016" in tmin_date and "2019" in tmax_date:
            report["checks"].append(
                {
                    "name": "temperature_max_implausible",
                    "severity": "high",
                    "detail": (
                        f"Maximum temperature is {tmax:.1f} °C over {tmin_date}–{tmax_date}. "
                        "Delhi NCR summer maxima routinely exceed 40 °C. Bundled weather "
                        "should not be used as meteorology."
                    ),
                }
            )

    numeric_cols = [c for c in ["pm25", "pm10", "no2", "so2", "co", "o3", "nh3"] if c in work.columns]
    for col in numeric_cols:
        z = (work[col] - work[col].mean()) / (work[col].std(ddof=0) + 1e-9)
        spike = z.abs() > float(rules["spike_zscore"])
        work["quality_flags"] = _flag(work, spike, f"spike_{col}")
        report["checks"].append(
            {
                "name": f"spike_{col}",
                "severity": "low" if int(spike.sum()) else "ok",
                "n_flagged": int(spike.sum()),
            }
        )

    n_flagged = int((work["quality_flags"].astype(str) != "").sum())
    report["n_flagged_rows"] = n_flagged
    report["flag_counts"] = dict(Counter("|".join(work["quality_flags"]).replace(";", "|").split("|")))
    return work, report


def write_html_report(report: dict, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    rows = []
    for check in report.get("checks", []):
        rows.append(
            "<tr><td>{}</td><td>{}</td><td>{}</td></tr>".format(
                escape(str(check.get("name"))),
                escape(str(check.get("severity"))),
                escape(str({k: v for k, v in check.items() if k not in {"name", "severity"}})),
            )
        )
    html = f"""<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8">
<title>Delhi NCR AQI — data quality report</title>
<style>
body {{ font-family: Segoe UI, sans-serif; margin: 2rem; color: #1b1b1b; }}
h1 {{ color: #7e0023; }}
.badge {{ padding: 0.2rem 0.6rem; border-radius: 4px; background: #eee; }}
table {{ border-collapse: collapse; width: 100%; }}
td, th {{ border: 1px solid #ccc; padding: 0.45rem 0.6rem; text-align: left; vertical-align: top; }}
th {{ background: #f5f5f5; }}
</style></head><body>
<h1>Data quality report</h1>
<p>Rows: {report.get("n_rows"):,} &nbsp; Flagged rows: {report.get("n_flagged_rows"):,}</p>
<p>Time range: {escape(str(report.get("time_range")))}</p>
<p>This report flags issues. It does not delete observations.</p>
<table><thead><tr><th>Check</th><th>Severity</th><th>Details</th></tr></thead>
<tbody>{''.join(rows)}</tbody></table>
</body></html>"""
    path.write_text(html, encoding="utf-8")
    LOGGER.info("Wrote data-quality report to %s", path)


def run_validation(df: pd.DataFrame | None = None) -> tuple[pd.DataFrame, dict]:
    from src.data_collection import load_historical_pollution

    cfg = load_config()
    if df is None:
        df = load_historical_pollution()
    flagged, report = validate_pollution(df)
    out = resolve_path(cfg["paths"]["interim_dir"]) / "pollution_flagged.parquet"
    flagged.to_parquet(out, index=False)
    html_path = resolve_path(cfg["paths"]["reports_dir"]) / "data_quality_report.html"
    write_html_report(report, html_path)
    return flagged, report


if __name__ == "__main__":
    run_validation()

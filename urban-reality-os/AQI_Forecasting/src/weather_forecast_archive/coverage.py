"""Coverage and integrity reports for the forecast-vintage archive."""

from __future__ import annotations

from typing import Any

import pandas as pd

from src.config import resolve_path
from src.utils import save_json
from src.weather_forecast_archive import WEATHER_VALUE_COLS, archive_path, load_archive_config
from src.weather_forecast_archive.schema import to_utc, validate_frame
from src.weather_forecast_archive.store import load_archive


def coverage_report(path=None) -> dict[str, Any]:
    cfg = load_archive_config()
    df = load_archive(path)
    out: dict[str, Any] = {
        "archive_path": str(path or archive_path()),
        "exists": (path or archive_path()).exists(),
        "n_rows": int(len(df)),
        "validation": validate_frame(df),
    }
    if df.empty:
        out["note"] = "Archive empty — run going_forward pilot collection."
        return out

    origin = to_utc(df["forecast_origin"])
    target = to_utc(df["target_timestamp"])
    lead = pd.to_numeric(df["lead_hours"], errors="coerce")

    # duplicates
    keys = ["station_id", "forecast_origin", "target_timestamp", "lead_hours", "forecast_provider"]
    keys = [k for k in keys if k in df.columns]
    dup = int(df.duplicated(subset=keys).sum()) if keys else 0

    expected_lead = (target - origin).dt.total_seconds() / 3600.0
    lead_ok = int(((lead - expected_lead).abs() <= 0.51).sum())

    by_station = (
        df.groupby("station_id")
        .agg(n=("lead_hours", "size"), origins=("forecast_origin", "nunique"), leads=("lead_hours", "nunique"))
        .reset_index()
        .to_dict(orient="records")
    )

    lead12 = df[lead == 12]
    out.update(
        {
            "n_stations": int(df["station_id"].nunique()),
            "n_forecast_origins": int(origin.nunique()),
            "n_target_timestamps": int(target.nunique()),
            "lead_hours_min": float(lead.min()) if lead.notna().any() else None,
            "lead_hours_max": float(lead.max()) if lead.notna().any() else None,
            "n_lead_hours_12": int(len(lead12)),
            "n_duplicate_keys": dup,
            "n_lead_matches_timestamps": lead_ok,
            "n_impossible_origin_after_target": int((origin > target).sum()),
            "vintage_quality_counts": df["vintage_quality"].value_counts(dropna=False).to_dict()
            if "vintage_quality" in df.columns
            else {},
            "missingness_pct": {
                c: float(100.0 * df[c].isna().mean()) for c in WEATHER_VALUE_COLS if c in df.columns
            },
            "by_station": by_station,
            "date_span_utc": {
                "origin_min": str(origin.min()),
                "origin_max": str(origin.max()),
                "target_min": str(target.min()),
                "target_max": str(target.max()),
            },
        }
    )

    # gaps: for each station/origin, missing leads 0..max if going_forward dense
    gaps = []
    for (sid, fo), g in df.groupby(["station_id", "forecast_origin"]):
        leads = set(int(x) for x in g["lead_hours"].dropna().tolist())
        if not leads:
            continue
        expect = set(range(0, max(leads) + 1))
        missing = sorted(expect - leads)
        if missing:
            gaps.append({"station_id": sid, "forecast_origin": str(fo), "missing_leads_sample": missing[:24]})
    out["gap_examples"] = gaps[:20]
    out["n_station_origin_with_gaps"] = len(gaps)

    report_path = resolve_path(cfg["paths"]["coverage_report"])
    save_json(out, report_path)
    out["wrote"] = str(report_path)
    return out

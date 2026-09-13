"""Schema validation and UTC timestamp helpers for forecast-vintage rows."""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from src.weather_forecast_archive import SCHEMA_VERSION, WEATHER_VALUE_COLS, canonical_columns, load_archive_config


def to_utc(series_or_ts) -> pd.DatetimeTZDtype | pd.Timestamp | pd.Series:
    """Normalize to UTC tz-aware timestamps."""
    if isinstance(series_or_ts, pd.Series):
        s = pd.to_datetime(series_or_ts, utc=True, errors="coerce")
        return s
    ts = pd.Timestamp(series_or_ts)
    if pd.isna(ts):
        return ts
    if ts.tzinfo is None:
        return ts.tz_localize("UTC")
    return ts.tz_convert("UTC")


def floor_hour_utc(ts) -> pd.Timestamp:
    t = to_utc(ts)
    return t.floor("h")


def compute_lead_hours(origin, target) -> float | None:
    o = to_utc(origin)
    t = to_utc(target)
    if pd.isna(o) or pd.isna(t):
        return None
    return float((t - o).total_seconds() / 3600.0)


def validate_frame(df: pd.DataFrame) -> dict[str, Any]:
    """Return validation report; does not mutate."""
    report: dict[str, Any] = {"ok": True, "errors": [], "warnings": [], "n_rows": int(len(df))}
    if df.empty:
        report["warnings"].append("empty_frame")
        return report

    required = ["station_id", "forecast_origin", "target_timestamp", "lead_hours", "forecast_provider"]
    missing = [c for c in required if c not in df.columns]
    if missing:
        report["ok"] = False
        report["errors"].append(f"missing_columns:{missing}")
        return report

    origin = to_utc(df["forecast_origin"])
    target = to_utc(df["target_timestamp"])
    lead = pd.to_numeric(df["lead_hours"], errors="coerce")

    bad_order = int((origin > target).sum())
    if bad_order:
        report["ok"] = False
        report["errors"].append(f"forecast_origin_after_target:{bad_order}")

    neg_lead = int((lead < 0).sum())
    if neg_lead:
        report["ok"] = False
        report["errors"].append(f"negative_lead_hours:{neg_lead}")

    expected = (target - origin).dt.total_seconds() / 3600.0
    mismatch = int((lead.notna() & expected.notna() & ((lead - expected).abs() > 0.51)).sum())
    if mismatch:
        report["ok"] = False
        report["errors"].append(f"lead_hours_mismatch_vs_timestamps:{mismatch}")

    null_origin = int(origin.isna().sum())
    if null_origin:
        report["ok"] = False
        report["errors"].append(f"null_forecast_origin:{null_origin}")

    if "vintage_quality" in df.columns:
        unknown = df["vintage_quality"].astype(str).isin(["issuance_unknown", "nan", "None"])
        if int(unknown.sum()):
            report["warnings"].append(f"issuance_unknown_rows:{int(unknown.sum())}")

    if "schema_version" in df.columns and (df["schema_version"].astype(str) != SCHEMA_VERSION).any():
        report["warnings"].append("mixed_or_stale_schema_version")

    return report


def assert_frame_valid(df: pd.DataFrame) -> None:
    rep = validate_frame(df)
    if not rep["ok"]:
        raise ValueError(f"Forecast vintage frame invalid: {rep['errors']}")


def empty_archive_frame() -> pd.DataFrame:
    cols = canonical_columns() or [
        "station_id",
        "location_id",
        "latitude",
        "longitude",
        "forecast_origin",
        "target_timestamp",
        "lead_hours",
        *WEATHER_VALUE_COLS,
        "forecast_provider",
        "forecast_source",
        "vintage_quality",
        "weather_input_mode",
        "schema_version",
        "retrieved_at",
    ]
    return pd.DataFrame(columns=cols)


def normalize_archive_dtypes(df: pd.DataFrame) -> pd.DataFrame:
    out = df.copy()
    if "forecast_origin" in out.columns:
        out["forecast_origin"] = to_utc(out["forecast_origin"])
    if "target_timestamp" in out.columns:
        out["target_timestamp"] = to_utc(out["target_timestamp"])
    if "lead_hours" in out.columns:
        out["lead_hours"] = pd.to_numeric(out["lead_hours"], errors="coerce")
    for c in WEATHER_VALUE_COLS:
        if c in out.columns:
            out[c] = pd.to_numeric(out[c], errors="coerce")
    if "schema_version" not in out.columns:
        out["schema_version"] = SCHEMA_VERSION
    return out

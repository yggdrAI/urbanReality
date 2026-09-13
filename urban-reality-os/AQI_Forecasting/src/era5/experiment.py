"""Canonical ERA5 SIH experiment window — single source of truth.

Loaded from ``config/era5_acquisition.yaml`` (``era5_experiment`` block).
Do not hardcode 2021–2025 elsewhere; import helpers from this module.
"""

from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Any

import pandas as pd
import yaml

ROOT = Path(__file__).resolve().parents[2]
_ACQ_PATH = ROOT / "config" / "era5_acquisition.yaml"


@lru_cache(maxsize=1)
def load_era5_experiment_config() -> dict[str, Any]:
    raw = yaml.safe_load(_ACQ_PATH.read_text(encoding="utf-8")) or {}
    exp = dict(raw.get("era5_experiment") or {})
    # Canonical constants (also mirrored in YAML)
    start = pd.Timestamp(exp.get("start") or "2021-01-01")
    end_day = pd.Timestamp(exp.get("end") or "2025-12-31")
    # Inclusive calendar end: keep all hours on the end date
    end = end_day + pd.Timedelta(days=1) - pd.Timedelta(microseconds=1)
    if start.tzinfo is None:
        start = start.tz_localize("Asia/Kolkata")
    else:
        start = start.tz_convert("Asia/Kolkata")
    if end.tzinfo is None:
        end = end.tz_localize("Asia/Kolkata")
    else:
        end = end.tz_convert("Asia/Kolkata")

    required_start = pd.Period(exp.get("required_complete_start") or "2021-01", freq="M")
    required_end = pd.Period(exp.get("required_complete_end") or "2024-12", freq="M")
    return {
        "start": start,
        "end": end,
        "start_date": str(exp.get("start") or "2021-01-01"),
        "end_date": str(exp.get("end") or "2025-12-31"),
        "intentionally_excluded_years": list(exp.get("intentionally_excluded_years") or [2019, 2020]),
        "older_archive_years": list(exp.get("older_archive_years") or [2017]),
        "required_complete_start": required_start,
        "required_complete_end": required_end,
        "allow_partial_trailing_year": int(exp.get("allow_partial_trailing_year") or 2025),
        "notes": exp.get("notes") or "",
        "acquisition": raw,
    }


def era5_experiment_start() -> pd.Timestamp:
    return load_era5_experiment_config()["start"]


def era5_experiment_end() -> pd.Timestamp:
    return load_era5_experiment_config()["end"]


def era5_experiment_month_range() -> pd.PeriodIndex:
    """All calendar months in the configured experiment window (2021-01 … 2025-12)."""
    cfg = load_era5_experiment_config()
    return pd.period_range(
        pd.Period(cfg["start_date"][:7], freq="M"),
        pd.Period(cfg["end_date"][:7], freq="M"),
        freq="M",
    )


def era5_required_complete_months() -> pd.PeriodIndex:
    """Months that must be present before rebuild is considered SIH-ready."""
    cfg = load_era5_experiment_config()
    return pd.period_range(cfg["required_complete_start"], cfg["required_complete_end"], freq="M")


def intentionally_excluded_years() -> list[int]:
    return list(load_era5_experiment_config()["intentionally_excluded_years"])


def filter_experiment_window(df: pd.DataFrame, ts_col: str = "timestamp") -> pd.DataFrame:
    """Restrict rows to the ERA5 experiment window (IST)."""
    from src.utils import ensure_ist

    cfg = load_era5_experiment_config()
    out = df.copy()
    out[ts_col] = ensure_ist(out[ts_col])
    return out[(out[ts_col] >= cfg["start"]) & (out[ts_col] <= cfg["end"])].copy()


def classify_year(year: int) -> str:
    cfg = load_era5_experiment_config()
    if year in cfg["intentionally_excluded_years"]:
        return "intentionally_excluded"
    if year in cfg["older_archive_years"]:
        return "older_archive"
    start_y = int(cfg["start_date"][:4])
    end_y = int(cfg["end_date"][:4])
    if start_y <= year <= end_y:
        return "experiment_window"
    return "outside_scope"


# Public aliases matching the user-facing constant names
ERA5_EXPERIMENT_START = "2021-01-01"
ERA5_EXPERIMENT_END = "2025-12-31"

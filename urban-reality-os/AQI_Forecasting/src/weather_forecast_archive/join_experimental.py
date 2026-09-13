"""Experimental join of forecast-vintage weather into a feature frame.

Gated by config weather.experimental_use_forecast_vintage (default false).
Does NOT alter production training/serving paths unless the flag is on.
"""

from __future__ import annotations

from typing import Any

import pandas as pd

from src.config import load_config
from src.utils import setup_logging
from src.weather_forecast_archive import WEATHER_VALUE_COLS, archive_path
from src.weather_forecast_archive.schema import to_utc
from src.weather_forecast_archive.store import load_archive
from src.weather_modes import WEATHER_MODE_HISTORICAL_FORECAST

LOGGER = setup_logging("forecast_vintage_join")


def experimental_flag_enabled(cfg: dict[str, Any] | None = None) -> bool:
    cfg = cfg or load_config()
    return bool((cfg.get("weather") or {}).get("experimental_use_forecast_vintage", False))


def apply_forecast_vintage_weather(
    df: pd.DataFrame,
    *,
    lead_hours: int = 12,
    origin_col: str = "timestamp",
    station_col: str = "station_id",
    force: bool = False,
) -> tuple[pd.DataFrame, dict[str, Any]]:
    """Replace contemporaneous weather columns with vintage forecast at lead_hours.

    Requires archive rows where forecast_origin matches origin_col and lead_hours matches.
    """
    meta: dict[str, Any] = {
        "applied": False,
        "enabled": experimental_flag_enabled() or force,
        "lead_hours": lead_hours,
        "archive": str(archive_path()),
    }
    if not (experimental_flag_enabled() or force):
        meta["note"] = "experimental_use_forecast_vintage=false; no changes"
        return df, meta

    archive = load_archive()
    if archive.empty:
        meta["note"] = "archive_empty"
        return df, meta

    out = df.copy()
    out["_origin_utc"] = to_utc(out[origin_col]).dt.floor("h")
    arch = archive.copy()
    arch["forecast_origin"] = to_utc(arch["forecast_origin"]).dt.floor("h")
    arch = arch[pd.to_numeric(arch["lead_hours"], errors="coerce") == int(lead_hours)]
    keep = [station_col if station_col in arch.columns else "station_id", "forecast_origin"]
    # standardize station col name
    if station_col != "station_id" and "station_id" in arch.columns:
        arch = arch.rename(columns={"station_id": station_col})

    cols = [c for c in WEATHER_VALUE_COLS if c in arch.columns]
    arch_small = arch[[station_col, "forecast_origin", *cols]].drop_duplicates(
        [station_col, "forecast_origin"], keep="last"
    )
    merged = out.merge(
        arch_small,
        left_on=[station_col, "_origin_utc"],
        right_on=[station_col, "forecast_origin"],
        how="left",
        suffixes=("", "_vintage"),
    )
    n_hit = 0
    for c in cols:
        vc = f"{c}_vintage" if f"{c}_vintage" in merged.columns else None
        # merge may overwrite if same name — use archive cols with suffix when clash
        src = c if c in arch_small.columns and c not in df.columns else (f"{c}_vintage" if f"{c}_vintage" in merged.columns else c)
        # simpler: re-merge with prefixed names
    # Clean approach: prefix archive weather
    arch_pref = arch_small.rename(columns={c: f"vint_{c}" for c in cols})
    merged = out.merge(
        arch_pref,
        left_on=[station_col, "_origin_utc"],
        right_on=[station_col, "forecast_origin"],
        how="left",
    )
    for c in cols:
        vc = f"vint_{c}"
        if vc in merged.columns and c in merged.columns:
            mask = merged[vc].notna()
            n_hit = max(n_hit, int(mask.sum()))
            merged.loc[mask, c] = merged.loc[mask, vc]
    drop_cols = [c for c in merged.columns if c.startswith("vint_") or c in ("_origin_utc", "forecast_origin")]
    merged = merged.drop(columns=drop_cols, errors="ignore")
    if "weather_input_mode" in merged.columns:
        merged["weather_input_mode"] = WEATHER_MODE_HISTORICAL_FORECAST
    meta.update({"applied": True, "n_rows_with_vintage_weather": n_hit, "n_rows": int(len(merged))})
    LOGGER.info("Experimental vintage weather join: hits=%s / %s", n_hit, len(merged))
    return merged, meta

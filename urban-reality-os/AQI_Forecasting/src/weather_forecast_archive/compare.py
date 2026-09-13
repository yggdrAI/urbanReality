"""Compare forecast-vintage weather vs observed weather when pairs exist."""

from __future__ import annotations

from typing import Any

import numpy as np
import pandas as pd

from src.config import resolve_path
from src.utils import ensure_ist, save_json
from src.weather_forecast_archive import WEATHER_VALUE_COLS, archive_path
from src.weather_forecast_archive.schema import to_utc
from src.weather_forecast_archive.store import load_archive


def _stats(y_obs: np.ndarray, y_fc: np.ndarray) -> dict[str, Any]:
    mask = np.isfinite(y_obs) & np.isfinite(y_fc)
    if mask.sum() < 5:
        return {"n": int(mask.sum()), "insufficient": True}
    o, f = y_obs[mask], y_fc[mask]
    return {
        "n": int(mask.sum()),
        "obs_mean": float(np.mean(o)),
        "fc_mean": float(np.mean(f)),
        "obs_std": float(np.std(o)),
        "fc_std": float(np.std(f)),
        "obs_p05": float(np.quantile(o, 0.05)),
        "obs_p25": float(np.quantile(o, 0.25)),
        "obs_p50": float(np.quantile(o, 0.50)),
        "obs_p75": float(np.quantile(o, 0.75)),
        "obs_p95": float(np.quantile(o, 0.95)),
        "fc_p05": float(np.quantile(f, 0.05)),
        "fc_p25": float(np.quantile(f, 0.25)),
        "fc_p50": float(np.quantile(f, 0.50)),
        "fc_p75": float(np.quantile(f, 0.75)),
        "fc_p95": float(np.quantile(f, 0.95)),
        "mae": float(np.mean(np.abs(f - o))),
        "corr": float(np.corrcoef(o, f)[0, 1]) if np.std(o) > 0 and np.std(f) > 0 else None,
        "missing_obs_pct": float(100.0 * np.mean(~np.isfinite(y_obs))),
        "missing_fc_pct": float(100.0 * np.mean(~np.isfinite(y_fc))),
    }


def compare_forecast_vs_observed(
    *,
    lead_hours: int = 12,
    weather_obs_path: str = "data/processed/weather/weather_ncr_hourly.parquet",
) -> dict[str, Any]:
    """Pair vintage forecasts with observations at the same target_timestamp.

    Requires a non-empty forecast vintage archive. Observations are location-level;
    stations map via location_id when present.
    """
    arch = load_archive()
    out: dict[str, Any] = {
        "archive": str(archive_path()),
        "lead_hours": lead_hours,
        "paired": False,
    }
    if arch.empty:
        out["reason"] = "forecast_vintage_archive_empty"
        return out

    arch = arch[pd.to_numeric(arch["lead_hours"], errors="coerce") == int(lead_hours)].copy()
    if arch.empty:
        out["reason"] = f"no_rows_with_lead_hours={lead_hours}"
        return out

    obs_path = resolve_path(weather_obs_path)
    if not obs_path.exists():
        out["reason"] = "observation_weather_missing"
        return out

    obs = pd.read_parquet(obs_path)
    # location-level obs
    if "timestamp" not in obs.columns:
        out["reason"] = "obs_missing_timestamp"
        return out
    obs["timestamp"] = to_utc(ensure_ist(obs["timestamp"]))
    arch["target_timestamp"] = to_utc(arch["target_timestamp"])

    # Map station → location for join
    if "location_id" in arch.columns and "location_id" in obs.columns:
        merged = arch.merge(
            obs,
            left_on=["location_id", "target_timestamp"],
            right_on=["location_id", "timestamp"],
            how="inner",
            suffixes=("_fc", "_obs"),
        )
    else:
        out["reason"] = "cannot_map_station_to_observation_location"
        return out

    if merged.empty:
        out["reason"] = "no_overlapping_target_timestamps"
        out["hint"] = "Collect going_forward vintages that overlap observation coverage."
        return out

    variables = {}
    for c in WEATHER_VALUE_COLS:
        fc_col = c if c in merged.columns else f"{c}_fc"
        obs_col = f"{c}_obs" if f"{c}_obs" in merged.columns else c
        # after merge with suffixes
        if f"{c}_fc" in merged.columns:
            fc_col = f"{c}_fc"
        if f"{c}_obs" in merged.columns:
            obs_col = f"{c}_obs"
        if fc_col not in merged.columns or obs_col not in merged.columns:
            continue
        variables[c] = _stats(
            pd.to_numeric(merged[obs_col], errors="coerce").to_numpy(dtype=float),
            pd.to_numeric(merged[fc_col], errors="coerce").to_numpy(dtype=float),
        )

    out.update(
        {
            "paired": True,
            "n_pairs": int(len(merged)),
            "variables": variables,
            "note": (
                "Compares forecast issued at origin for target t+h vs observed weather at t+h. "
                "This is NOT the same as training on observed t+h."
            ),
        }
    )
    save_json(out, resolve_path("reports/horizon_models/forecast_vs_observed_distribution.json"))
    return out

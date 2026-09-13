"""Factor availability registry and feature-group membership."""

from __future__ import annotations

from functools import lru_cache
from typing import Any

import yaml

from src.config import resolve_path

FEATURE_GROUPS: dict[str, list[str]] = {
    # Prefix / exact-name rules evaluated by classify_feature()
    "pollution": [
        "aqi",
        "pm25",
        "pm10",
        "no2",
        "so2",
        "co",
        "o3",
        "nh3",
        "pb",
        "dominant_pollutant",
    ],
    "weather": [
        "temperature",
        "humidity",
        "wind_speed",
        "wind_direction",
        "wind_sin",
        "wind_cos",
        "pressure",
        "precipitation",
        "cloud_cover",
        "visibility",
        "shortwave_radiation",
        "dew_point",
        "heat_index",
        "rain",
        "wind_gusts",
        "era5_",
    ],
    "stubble_burning": [
        "fire_",
        "firms_",
        "stubble_",
        "upwind_fire",
        "is_stubble_season",
    ],
    "traffic": [
        "traffic_",
        "rush_",
        "road_density_proxy",
        "road_density_km_per_km2",
        "road_length_km",
        "n_road_segments",
        "dist_to_nearest_road_m",
        "road_spatial_",
    ],
    "industry": [
        "industry_",
        "industrial_",
    ],
    "construction": [
        "construction_",
    ],
    "dust": [
        "dust_",
        "dry_spell",
        "days_since_rain",
    ],
    "regional_transport": [
        "upwind_pm",
        "upwind_aqi",
        "neighbor_",
        "regional_",
        "spatial_aqi",
        "pollution_gradient",
    ],
    "dispersion": [
        "pbl_",
        "dispersion_",
        "stagnation_",
        "inversion_",
        "stability_",
    ],
    "temporal": [
        "hour",
        "dayofweek",
        "month",
        "dayofyear",
        "is_weekend",
        "season",
        "hour_sin",
        "hour_cos",
        "doy_sin",
        "doy_cos",
        "month_sin",
        "month_cos",
        "is_winter",
        "is_summer",
        "is_monsoon",
        "is_pre_monsoon",
        "is_post_monsoon",
        "holiday_",
        "is_diwali",
        "is_holi",
        "is_central_gov_delhi_holiday",
        "central_gov_delhi_holiday",
        "days_to_central_gov_delhi_holiday",
        "days_after_central_gov_delhi_holiday",
        "applies_all_ncr_holiday",
    ],
    "spatial": [
        "latitude",
        "longitude",
        "location_id",
        "cell_id",
    ],
    "interactions": [
        "_x_",
    ],
}


@lru_cache(maxsize=1)
def load_factor_availability() -> dict[str, Any]:
    path = resolve_path("config/factor_availability.yaml")
    with path.open("r", encoding="utf-8") as fh:
        return yaml.safe_load(fh) or {}


def availability_table() -> list[dict[str, Any]]:
    payload = load_factor_availability().get("factors", {})
    rows = []
    for name, meta in payload.items():
        rows.append(
            {
                "factor": name,
                "status": meta.get("status", "UNAVAILABLE"),
                "source": meta.get("source"),
                "notes": meta.get("notes"),
                "url": meta.get("url"),
            }
        )
    return rows


def classify_feature(name: str) -> str:
    """Map a feature column to a reporting group."""
    lower = name.lower()
    if "_x_" in lower:
        return "interactions"
    # Prefer more specific groups before pollution (which matches many substrings).
    ordered = [
        "stubble_burning",
        "traffic",
        "industry",
        "construction",
        "dust",
        "regional_transport",
        "dispersion",
        "temporal",
        "weather",
        "interactions",
        "spatial",
        "pollution",
    ]
    for group in ordered:
        patterns = FEATURE_GROUPS[group]
        for pat in patterns:
            if lower == pat or lower.startswith(pat) or pat in lower:
                # Avoid classifying aqi_lag as temporal via "hour" substring tricks:
                if group == "temporal" and pat in {"hour", "month"} and not (
                    lower == pat or lower.startswith(pat + "_") or lower.startswith(pat)
                ):
                    continue
                if group == "temporal" and pat == "hour" and "hour" not in lower.split("_")[0:2] and not lower.startswith("hour"):
                    if lower not in {"hour", "hour_sin", "hour_cos"} and not lower.startswith("hour_"):
                        # e.g. fire_count_6h should not match hour
                        if "hour" in lower and not lower.startswith("hour"):
                            continue
                return group
    # Lag/roll of pollutants → pollution
    base = lower.split("_lag_")[0].split("_roll_")[0]
    for group, patterns in FEATURE_GROUPS.items():
        if base in patterns or any(base.startswith(p) for p in patterns if len(p) > 2):
            return group
    return "other"


def group_importance(importances: dict[str, float]) -> dict[str, float]:
    """Sum absolute importances by group and normalise to percentages.

    Returns percentages that sum to ~100 from the supplied importance dict only.
    Never invents groups that have zero mass.
    """
    totals: dict[str, float] = {}
    for feat, value in importances.items():
        group = classify_feature(feat)
        totals[group] = totals.get(group, 0.0) + float(abs(value))
    grand = sum(totals.values())
    if grand <= 0:
        return {}
    return {g: round(100.0 * v / grand, 2) for g, v in sorted(totals.items(), key=lambda x: -x[1])}

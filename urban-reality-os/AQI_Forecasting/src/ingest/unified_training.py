"""Canonical weather + spatial exclusion + unified training table builder.

No model training. Raw files immutable. Berlin OSM archive explicitly excluded.
"""

from __future__ import annotations

import json
import re
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.config import resolve_path, station_index, timezone_name
from src.factors.fires import add_fire_features, load_firms_detections
from src.ingest.finalize_pollution import finalize_primary_pollution
from src.ingest.spatial_roads import add_road_spatial_features, write_spatial_road_outputs
from src.utils import ensure_ist, setup_logging, write_parquet
from src.weather_ingest import (
    GREATER_NOIDA_WEATHER_FALLBACK,
    load_interim_weather,
    weather_location_for_station_location,
)
from src.weather_modes import WEATHER_MODE_HISTORICAL_OBSERVATION

LOGGER = setup_logging("ingest.unified_training")

BERLIN_OSM_PATTERN = re.compile(r"planet_12\.881.*52\.302.*52\.731", re.I)
EXCLUDED_SPATIAL = [
    "data/raw/spatial/osm/planet_12.881,52.302_13.896,52.731.osm.geopackage.zip",
]

WEATHER_KEEP = [
    "timestamp",
    "location_id",
    "temperature",
    "humidity",
    "dew_point",
    "precipitation",
    "surface_pressure",
    "pressure",
    "cloud_cover",
    "visibility",
    "wind_speed",
    "wind_direction",
    "wind_gusts",
    "pbl_height",
    "weather_source",
    "weather_input_mode",
    "weather_grid_fallback",
]


def is_excluded_spatial_path(path: str | Path) -> bool:
    name = Path(path).name
    return bool(BERLIN_OSM_PATTERN.search(name)) or "12.881" in name and "52.302" in name


def write_canonical_weather() -> dict[str, Any]:
    weather = load_interim_weather()
    if weather.empty:
        raise FileNotFoundError(
            "No data/interim/weather/weather_ncr_*.parquet — run scripts/prepare_weather_yearly.py first"
        )
    weather = weather.copy()
    weather["timestamp"] = ensure_ist(weather["timestamp"]).dt.floor("h")
    if "pressure" not in weather.columns and "surface_pressure" in weather.columns:
        weather["pressure"] = weather["surface_pressure"]
    weather["weather_source"] = "yearly_csv_interim"
    if "weather_input_mode" not in weather.columns:
        weather["weather_input_mode"] = WEATHER_MODE_HISTORICAL_OBSERVATION
    # Dedup location_id + timestamp
    before = len(weather)
    key = ["location_id", "timestamp"] if "location_id" in weather.columns else ["timestamp"]
    weather = weather.sort_values(key).drop_duplicates(key, keep="last")
    out_dir = resolve_path("data/processed/weather")
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / "weather_ncr_hourly.parquet"
    write_parquet(weather, out)
    report = {
        "path": str(out),
        "rows_before_dedup": before,
        "rows": int(len(weather)),
        "duplicates_removed": before - len(weather),
        "timestamp_min": str(weather["timestamp"].min()),
        "timestamp_max": str(weather["timestamp"].max()),
        "location_ids": sorted(weather["location_id"].dropna().astype(str).unique().tolist())
        if "location_id" in weather.columns
        else [],
        "primary": True,
        "secondary_not_merged": [
            "data/raw/weather/open_meteo_ncr.parquet (shorter span)",
            "data/raw/weather/era5_*_2024_nov.nc (Nov 2024 sample only)",
        ],
        "timezone": timezone_name(),
    }
    reports = resolve_path("reports/data_audit")
    reports.mkdir(parents=True, exist_ok=True)
    (reports / "weather_canonical.json").write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    LOGGER.info("Canonical weather → %s (%s rows)", out, f"{len(weather):,}")
    return report


def spatial_exclusion_manifest() -> dict[str, Any]:
    root = resolve_path("data/raw/spatial")
    excluded = []
    retained = []
    for p in root.rglob("*"):
        if not p.is_file():
            continue
        rel = str(p.relative_to(resolve_path("."))).replace("\\", "/")
        if is_excluded_spatial_path(p):
            excluded.append({"path": rel, "reason": "Berlin bbox in filename — not Delhi/NCR", "used_in_pipeline": False})
        else:
            retained.append(rel)
    manifest = {
        "excluded_from_delhi_ncr_processing": excluded,
        "model_ready_spatial": "data/raw/spatial/delhi_ncr_road_density_proximity.csv",
        "crosswalk": "data/processed/spatial/station_road_density_crosswalk.parquet",
        "osm_pbf_role": "provenance only — never ML input",
        "berlin_pattern": BERLIN_OSM_PATTERN.pattern,
    }
    out = resolve_path("reports/data_audit/spatial_exclusion_manifest.json")
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    return manifest


def _attach_weather(pollution: pd.DataFrame, weather: pd.DataFrame) -> pd.DataFrame:
    pol = pollution.copy()
    mapped = pol["location_id"].map(
        lambda x: weather_location_for_station_location(x) if pd.notna(x) else (None, None)
    )
    pol["weather_location_id"] = mapped.map(lambda t: t[0] if isinstance(t, tuple) else None)
    pol["weather_grid_fallback"] = mapped.map(
        lambda t: GREATER_NOIDA_WEATHER_FALLBACK if (isinstance(t, tuple) and t[1] and "Greater Noida" in str(t[1])) else None
    )
    # Explicit Greater Noida fallback
    gn = pol["location_id"].astype(str).str.lower() == "greater_noida"
    pol.loc[gn, "weather_location_id"] = GREATER_NOIDA_WEATHER_FALLBACK
    pol.loc[gn, "weather_grid_fallback"] = GREATER_NOIDA_WEATHER_FALLBACK

    wcols = [c for c in WEATHER_KEEP if c in weather.columns and c != "weather_grid_fallback"]
    w = weather[wcols].rename(columns={"location_id": "weather_location_id"})
    merged = pol.merge(w, on=["weather_location_id", "timestamp"], how="left")
    merged["weather_join_ok"] = merged["temperature"].notna().astype(int) if "temperature" in merged.columns else 0
    return merged


def build_sample_integration(
    *,
    start: str = "2022-11-01",
    end: str = "2022-11-07",
    include_fires: bool = True,
) -> dict[str, Any]:
    """Small join proof before full unified build."""
    pol_path = resolve_path("data/processed/pollution/cpcb_pollutant_ncr_hourly.parquet")
    wx_path = resolve_path("data/processed/weather/weather_ncr_hourly.parquet")
    pol = pd.read_parquet(pol_path)
    pol = pol[pol["yaml_matched"] == 1].copy() if "yaml_matched" in pol.columns else pol
    pol["timestamp"] = ensure_ist(pol["timestamp"])
    t0 = pd.Timestamp(start, tz=timezone_name())
    t1 = pd.Timestamp(end, tz=timezone_name()) + pd.Timedelta(days=1)
    pol = pol[(pol["timestamp"] >= t0) & (pol["timestamp"] < t1)]
    n_pol = len(pol)
    weather = pd.read_parquet(wx_path)
    weather["timestamp"] = ensure_ist(weather["timestamp"])
    joined = _attach_weather(pol, weather)
    joined = add_road_spatial_features(joined)
    fire_note = "skipped"
    if include_fires:
        fires = load_firms_detections()
        joined = add_fire_features(joined, fires=fires)
        fire_note = "add_fire_features applied"
    n_after = len(joined)
    unmatched_wx = int((joined.get("weather_join_ok", 0) == 0).sum()) if "weather_join_ok" in joined.columns else None
    road_ok = (
        int((joined.get("road_spatial_match_status") == "matched_nearest_cell").sum())
        if "road_spatial_match_status" in joined.columns
        else None
    )
    out_dir = resolve_path("data/processed/unified")
    out_dir.mkdir(parents=True, exist_ok=True)
    sample_path = out_dir / "unified_sample_week.parquet"
    write_parquet(joined, sample_path)
    report = {
        "sample_path": str(sample_path),
        "window": [start, end],
        "rows_pollution": n_pol,
        "rows_after_join": n_after,
        "row_loss": n_pol - n_after,
        "unmatched_weather_rows": unmatched_wx,
        "weather_match_rate": float(joined["weather_join_ok"].mean()) if "weather_join_ok" in joined.columns else None,
        "road_matched_rows": road_ok,
        "fire": fire_note,
        "fire_cols": [c for c in joined.columns if c.startswith("fire_") or c.startswith("firms_")],
        "missingness": {
            c: float(joined[c].isna().mean())
            for c in ["pm25", "pm10", "temperature", "humidity", "wind_speed", "road_density_km_per_km2"]
            if c in joined.columns
        },
    }
    resolve_path("reports/data_audit").mkdir(parents=True, exist_ok=True)
    (resolve_path("reports/data_audit") / "unified_sample_join.json").write_text(
        json.dumps(report, indent=2, default=str), encoding="utf-8"
    )
    LOGGER.info("Sample unified join: pol=%s after=%s wx_miss=%s", n_pol, n_after, unmatched_wx)
    return report


def build_unified_training(
    *,
    yaml_matched_only: bool = True,
    include_fires: bool = False,
) -> dict[str, Any]:
    """Full pollution+weather+spatial unified table.

    Fire features default off for the full table (expensive); applied in feature_engineering
    via existing ``add_fire_features``. Sample integration verifies fire join separately.
    """
    pol = pd.read_parquet(resolve_path("data/processed/pollution/cpcb_pollutant_ncr_hourly.parquet"))
    pol["timestamp"] = ensure_ist(pol["timestamp"]).dt.floor("h")
    if yaml_matched_only and "yaml_matched" in pol.columns:
        n_before_filter = len(pol)
        pol = pol[pol["yaml_matched"] == 1].copy()
    else:
        n_before_filter = len(pol)
    weather = pd.read_parquet(resolve_path("data/processed/weather/weather_ncr_hourly.parquet"))
    weather["timestamp"] = ensure_ist(weather["timestamp"]).dt.floor("h")
    n_pol = len(pol)
    joined = _attach_weather(pol, weather)
    joined = add_road_spatial_features(joined)
    if include_fires:
        joined = add_fire_features(joined, fires=load_firms_detections())
    # Leakage flags (documentation columns — not features to train on)
    joined["target_aqi_not_in_table"] = 1  # AQI computed later from pollutants at t; horizons are future
    joined["weather_mode"] = WEATHER_MODE_HISTORICAL_OBSERVATION
    joined["leakage_note"] = (
        "weather columns are historical_observation at timestamp t; "
        "for direct horizon models training_alignment=target_horizon shifts weather in train._xy"
    )

    out_dir = resolve_path("data/processed/unified")
    out_dir.mkdir(parents=True, exist_ok=True)
    out = out_dir / "unified_station_hourly.parquet"
    write_parquet(joined, out)

    report = {
        "path": str(out),
        "rows": int(len(joined)),
        "rows_pollution_input": n_pol,
        "rows_before_yaml_filter": n_before_filter,
        "n_stations": int(joined["station_id"].nunique()),
        "timestamp_min": str(joined["timestamp"].min()),
        "timestamp_max": str(joined["timestamp"].max()),
        "yaml_matched_only": yaml_matched_only,
        "include_fires_in_unified": include_fires,
        "weather_match_rate": float(joined["weather_join_ok"].mean()) if "weather_join_ok" in joined.columns else None,
        "unmatched_weather_rows": int((joined["weather_join_ok"] == 0).sum()) if "weather_join_ok" in joined.columns else None,
        "road_match_rate": float((joined.get("road_spatial_match_status") == "matched_nearest_cell").mean())
        if "road_spatial_match_status" in joined.columns
        else None,
        "missingness": {
            c: float(joined[c].isna().mean())
            for c in [
                "pm25",
                "pm10",
                "no2",
                "so2",
                "co",
                "o3",
                "nh3",
                "temperature",
                "humidity",
                "wind_speed",
                "precipitation",
                "road_density_km_per_km2",
            ]
            if c in joined.columns
        },
        "join_keys": ["station_id+timestamp (pollution)", "weather_location_id+timestamp", "station_id→road crosswalk"],
        "excluded_spatial": EXCLUDED_SPATIAL,
        "fires": "deferred to feature_engineering.add_fire_features unless include_fires=True",
    }
    (resolve_path("reports/data_audit") / "unified_training_build.json").write_text(
        json.dumps(report, indent=2, default=str), encoding="utf-8"
    )
    LOGGER.info("Unified training table → %s (%s rows)", out, f"{len(joined):,}")
    return report


def run_pipeline() -> dict[str, Any]:
    pol = finalize_primary_pollution()
    wx = write_canonical_weather()
    spatial = write_spatial_road_outputs()
    excl = spatial_exclusion_manifest()
    sample = build_sample_integration(include_fires=True)
    # Guard: fail if catastrophic weather join loss on sample
    if sample.get("weather_match_rate") is not None and sample["weather_match_rate"] < 0.5:
        raise RuntimeError(f"Sample weather join rate too low: {sample['weather_match_rate']}")
    unified = build_unified_training(yaml_matched_only=True, include_fires=False)
    return {
        "pollution": pol,
        "weather": wx,
        "spatial_matched": spatial.get("n_matched"),
        "spatial_exclusion": excl,
        "sample": sample,
        "unified": unified,
    }


if __name__ == "__main__":
    print(json.dumps(run_pipeline(), indent=2, default=str)[:4000])

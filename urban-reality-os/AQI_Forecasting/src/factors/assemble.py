"""Assemble all multi-factor feature groups with availability metadata."""

from __future__ import annotations

import json

import pandas as pd

from src.factors.availability import availability_table
from src.factors.construction import add_construction_proxy_features
from src.factors.dispersion import add_dispersion_features
from src.factors.dust import add_dust_features
from src.factors.fires import add_fire_features, load_firms_detections
from src.factors.industry import add_industry_proxy_features
from src.factors.interactions import add_extended_temporal_features, add_interaction_features
from src.factors.regional_transport import add_regional_transport_features
from src.factors.traffic import add_traffic_proxy_features
from src.utils import setup_logging

LOGGER = setup_logging("factors.assemble")

# Columns that define ablation feature sets (prefixes / exact names resolved later)
ABLATION_SETS = {
    "A_pollution_only": {
        "include_prefixes": [],
        "include_exact": [
            "aqi",
            "pm25",
            "pm10",
            "no2",
            "so2",
            "co",
            "o3",
            "nh3",
        ],
        "include_lag_roll_of": ["aqi", "pm25", "pm10", "no2", "so2", "co", "o3", "nh3"],
        "include_temporal_basic": True,
    },
    "B_plus_weather": {
        "extends": "A_pollution_only",
        "include_exact_extra": [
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
            "heat_index",
            "pbl_height",
        ],
        "include_lag_roll_of_extra": [
            "temperature",
            "humidity",
            "wind_speed",
            "precipitation",
            "pressure",
            "pbl_height",
        ],
    },
    "C_plus_regional": {
        "extends": "B_plus_weather",
        "include_prefixes_extra": [
            "upwind_",
            "neighbor_",
            "pollution_gradient",
            "regional_",
            "dispersion_",
            "stagnation_",
            "inversion_",
            "stability_",
            "pbl_",
            "temp_delta",
            "pressure_anomaly",
        ],
    },
    "D_full_external": {
        "extends": "C_plus_regional",
        "include_prefixes_extra": [
            "fire_",
            "firms_",
            "stubble_",
            "traffic_",
            "road_density",
            "road_length_km",
            "n_road_segments",
            "dist_to_nearest_road_m",
            "road_spatial_",
            "industry_",
            "industrial_",
            "construction_",
            "dust_",
            "dry_spell",
            "days_since_rain",
            "holiday_",
            "is_central_gov_delhi_holiday",
            "central_gov_delhi_holiday",
            "days_to_central_gov_delhi_holiday",
            "days_after_central_gov_delhi_holiday",
            "applies_all_ncr_holiday",
            "is_diwali",
            "is_holi",
            "is_winter",
            "is_summer",
            "is_monsoon",
            "is_pre_monsoon",
            "is_post_monsoon",
            "is_wheat_burning",
            "pm25_x_",
            "aqi_x_",
            "fire_x_",
            "traffic_intensity_x_",
            "industry_x_",
            "rainfall_x_",
            "regional_x_",
            "construction_x_",
        ],
    },
}


def assemble_multifactor_features(df: pd.DataFrame, include_fires: bool = True) -> pd.DataFrame:
    """Apply all factor modules. Missing sources degrade to zeros / proxies with flags."""
    # Lazy imports avoid circular import: ingest.spatial_roads → factors.geometry → factors.__init__ → assemble
    from src.ingest.calendar_holidays import add_official_holiday_features
    from src.ingest.spatial_roads import add_road_spatial_features

    out = add_extended_temporal_features(df)
    out = add_official_holiday_features(out)
    out = add_dispersion_features(out)
    out = add_regional_transport_features(out)
    out = add_traffic_proxy_features(out)
    out = add_road_spatial_features(out)
    out = add_industry_proxy_features(out)
    out = add_construction_proxy_features(out)
    out = add_dust_features(out)
    # Multi-year ERA5 archive (data/raw/era5_Data → processed station parquet)
    try:
        from src.era5.join import add_era5_archive_features

        out = add_era5_archive_features(out)
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("ERA5 archive features skipped: %s", exc)
        out["era5_archive_status"] = "UNAVAILABLE"
        out["era5_archive_coverage_flag"] = 0.0

    # Optional ERA5 Nov-2024 PBL sample (skip if archive already covers PBL)
    try:
        from src.factors.era5_optional import add_era5_optional_features, write_era5_coverage_note

        if "era5_boundary_layer_height" in out.columns and out["era5_boundary_layer_height"].notna().any():
            LOGGER.info("ERA5 archive PBL present — Nov-2024 optional PBL join skipped")
            out["era5_data_status"] = "ARCHIVE"
        else:
            out = add_era5_optional_features(out)
            write_era5_coverage_note()
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("ERA5 optional features skipped: %s", exc)
        out["era5_pbl_height"] = pd.NA
        out["era5_coverage_flag"] = 0.0
    if include_fires:
        fires = load_firms_detections()
        out = add_fire_features(out, fires=fires)
    else:
        from src.factors.fires import _empty_fire_features

        empty = _empty_fire_features(len(out), out.index)
        for c in empty.columns:
            out[c] = empty[c].to_numpy()
        out["stubble_season_proxy"] = out.get("is_stubble_season", 0)
    out = add_interaction_features(out)

    # Persist availability snapshot next to processed data when caller saves catalog
    out.attrs["factor_availability"] = availability_table()
    LOGGER.info("Multi-factor assembly complete. Columns=%s", out.shape[1])
    return out


def resolve_ablation_columns(all_columns: list[str], set_name: str) -> list[str]:
    """Return feature columns belonging to an ablation set."""
    spec = ABLATION_SETS[set_name]
    chain = []
    cur = set_name
    while cur:
        chain.append(cur)
        parent = ABLATION_SETS[cur].get("extends")
        cur = parent
    chain = list(reversed(chain))

    exact: set[str] = set()
    prefixes: list[str] = []
    lag_bases: set[str] = set()
    temporal_basic = False
    for name in chain:
        s = ABLATION_SETS[name]
        exact.update(s.get("include_exact") or [])
        exact.update(s.get("include_exact_extra") or [])
        prefixes.extend(s.get("include_prefixes") or [])
        prefixes.extend(s.get("include_prefixes_extra") or [])
        lag_bases.update(s.get("include_lag_roll_of") or [])
        lag_bases.update(s.get("include_lag_roll_of_extra") or [])
        temporal_basic = temporal_basic or bool(s.get("include_temporal_basic"))

    temporal_cols = {
        "hour",
        "dayofweek",
        "month",
        "dayofyear",
        "is_weekend",
        "hour_sin",
        "hour_cos",
        "doy_sin",
        "doy_cos",
        "month_sin",
        "month_cos",
        "is_stubble_season",
    }

    selected = []
    for c in all_columns:
        if c in exact or (temporal_basic and c in temporal_cols):
            selected.append(c)
            continue
        if any(c.startswith(p) or p in c for p in prefixes if p):
            selected.append(c)
            continue
        base = c.split("_lag_")[0].split("_roll_")[0]
        if base in lag_bases and ("_lag_" in c or "_roll_" in c):
            selected.append(c)
            continue
    # Deduplicate preserving order
    seen = set()
    out = []
    for c in selected:
        if c not in seen and c in all_columns:
            seen.add(c)
            out.append(c)
    return out


def write_availability_report(path) -> None:
    rows = availability_table()
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(rows, indent=2), encoding="utf-8")
    html_rows = "".join(
        f"<tr><td>{r['factor']}</td><td><b>{r['status']}</b></td><td>{r.get('source') or ''}</td>"
        f"<td>{(r.get('notes') or '')[:240]}</td></tr>"
        for r in rows
    )
    html = f"""<!DOCTYPE html><html><head><meta charset="utf-8"><title>Factor availability</title>
<style>body{{font-family:Segoe UI,sans-serif;margin:2rem}}table{{border-collapse:collapse;width:100%}}
td,th{{border:1px solid #ccc;padding:.4rem;text-align:left;vertical-align:top}}th{{background:#f5f5f5}}</style>
</head><body><h1>External factor availability</h1>
<p>Statuses: AVAILABLE / PARTIALLY_AVAILABLE / PROXY / UNAVAILABLE. Proxies are not observations.</p>
<table><thead><tr><th>Factor</th><th>Status</th><th>Source</th><th>Notes</th></tr></thead>
<tbody>{html_rows}</tbody></table></body></html>"""
    path.with_suffix(".html").write_text(html, encoding="utf-8")


if __name__ == "__main__":
    from src.config import resolve_path

    write_availability_report(resolve_path("reports/factor_availability.json"))
    print("Wrote reports/factor_availability.json")

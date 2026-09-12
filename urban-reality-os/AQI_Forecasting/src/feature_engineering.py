"""Leakage-safe lag, rolling, and calendar features.

At origin time t, every feature uses only observations at or before t.
Targets are future AQI values created with a negative shift and are never
fed back into the feature matrix.
"""

from __future__ import annotations

import json

import numpy as np
import pandas as pd

from src.config import load_config, resolve_path
from src.utils import season_from_month, setup_logging, write_parquet

LOGGER = setup_logging("features")

STAT_FUNCS = {
    "mean": "mean",
    "std": "std",
    "min": "min",
    "max": "max",
    "median": "median",
}


def add_calendar_features(df: pd.DataFrame, ts_col: str = "timestamp") -> pd.DataFrame:
    out = df.copy()
    ts = out[ts_col]
    out["hour"] = ts.dt.hour
    out["dayofweek"] = ts.dt.dayofweek
    out["month"] = ts.dt.month
    out["dayofyear"] = ts.dt.dayofyear
    out["is_weekend"] = (out["dayofweek"] >= 5).astype(int)
    out["season"] = out["month"].map(season_from_month)
    out["is_stubble_season"] = out["month"].isin([10, 11]).astype(int)
    out["hour_sin"] = np.sin(2 * np.pi * out["hour"] / 24)
    out["hour_cos"] = np.cos(2 * np.pi * out["hour"] / 24)
    out["doy_sin"] = np.sin(2 * np.pi * out["dayofyear"] / 366)
    out["doy_cos"] = np.cos(2 * np.pi * out["dayofyear"] / 366)
    out["month_sin"] = np.sin(2 * np.pi * out["month"] / 12)
    out["month_cos"] = np.cos(2 * np.pi * out["month"] / 12)
    return out


def _rolling(series: pd.Series, window: int, stat: str) -> pd.Series:
    roll = series.rolling(window=window, min_periods=max(1, window // 2))
    if stat == "mean":
        return roll.mean()
    if stat == "std":
        return roll.std()
    if stat == "min":
        return roll.min()
    if stat == "max":
        return roll.max()
    if stat == "median":
        return roll.median()
    raise ValueError(stat)


def add_lag_rolling(
    df: pd.DataFrame,
    variables: list[str],
    lags: list[int],
    windows: list[int],
    stats: list[str],
    group_col: str = "station_id",
) -> tuple[pd.DataFrame, list[dict]]:
    # Avoid df.copy() + repeated inserts (OOM on ~2M×300 frames). Build new cols then concat once.
    catalog: list[dict] = []
    new_cols: dict[str, pd.Series] = {}
    for var in variables:
        if var not in df.columns:
            LOGGER.warning("Skipping missing variable %s", var)
            continue
        grouped = df.groupby(group_col, sort=False)[var]
        for lag in lags:
            col = f"{var}_lag_{lag}h"
            new_cols[col] = grouped.shift(lag)
            catalog.append(
                {
                    "name": col,
                    "kind": "lag",
                    "source": var,
                    "uses_data_through": f"t-{lag}h",
                    "available_at_origin": True,
                }
            )
        for window in windows:
            min_p = max(1, window // 2)
            roller = grouped.rolling(window=window, min_periods=min_p)
            for stat in stats:
                col = f"{var}_roll_{window}h_{stat}"
                rolled = getattr(roller, stat)()
                new_cols[col] = rolled.reset_index(level=0, drop=True)
                catalog.append(
                    {
                        "name": col,
                        "kind": "rolling",
                        "source": var,
                        "window_hours": window,
                        "stat": stat,
                        "uses_data_through": "t",
                        "available_at_origin": True,
                    }
                )
    if new_cols:
        block = pd.DataFrame(new_cols, index=df.index)
        # float32 cuts peak RAM roughly in half for lag/roll blocks
        for c in block.columns:
            if pd.api.types.is_float_dtype(block[c]):
                block[c] = block[c].astype("float32")
        out = pd.concat([df, block], axis=1)
    else:
        out = df
    return out, catalog


def add_targets(df: pd.DataFrame, horizons: list[int], target_col: str = "aqi") -> pd.DataFrame:
    out = df.copy()
    grouped = out.groupby("station_id", group_keys=False)
    for h in horizons:
        out[f"target_aqi_h{h}"] = grouped[target_col].shift(-h)
        out[f"target_timestamp_h{h}"] = grouped["timestamp"].shift(-h)
    return out


def build_feature_table(df: pd.DataFrame | None = None, station_ids: list[str] | None = None) -> pd.DataFrame:
    cfg = load_config()
    if df is None:
        path = resolve_path(cfg["paths"]["processed_dir"]) / "hourly_station.parquet"
        df = pd.read_parquet(path)
        df["timestamp"] = pd.to_datetime(df["timestamp"], utc=True).dt.tz_convert(
            cfg["project"]["timezone"]
        )
        if station_ids:
            df = df[df["station_id"].isin(station_ids)].copy()
            LOGGER.info("Feature table restricted to %s stations (%s rows)", len(station_ids), f"{len(df):,}")

    work = df.sort_values(["station_id", "timestamp"]).reset_index(drop=True)
    work = add_calendar_features(work)

    # Multi-factor external / proxy / regional / dispersion features.
    from src.factors.assemble import assemble_multifactor_features, write_availability_report

    include_fires = bool(cfg.get("factors", {}).get("include_fires", True))
    work = assemble_multifactor_features(work, include_fires=include_fires)
    write_availability_report(resolve_path(cfg["paths"]["reports_dir"]) / "factor_availability.json")
    # Peak-RAM control on ~2M-row tables (no feature redesign)
    for c in work.select_dtypes(include=["float64"]).columns:
        work[c] = work[c].astype("float32")
    work = work.copy()  # defragment once after multifactor inserts

    feat_cfg = cfg["features"]
    catalog: list[dict] = []
    work, cat_p = add_lag_rolling(
        work,
        feat_cfg["primary_vars"],
        feat_cfg["primary_lags"],
        feat_cfg["primary_windows"],
        feat_cfg["rolling_stats_primary"],
    )
    for c in work.select_dtypes(include=["float64"]).columns:
        work[c] = work[c].astype("float32")
    work, cat_s = add_lag_rolling(
        work,
        feat_cfg["secondary_vars"],
        feat_cfg["secondary_lags"],
        feat_cfg["secondary_windows"],
        feat_cfg["rolling_stats_secondary"],
    )
    catalog.extend(cat_p)
    catalog.extend(cat_s)
    for c in work.select_dtypes(include=["float64"]).columns:
        work[c] = work[c].astype("float32")

    # Short lags for key regional / fire signals (leakage-safe).
    transport_vars = [
        c
        for c in [
            "upwind_aqi",
            "upwind_pm25",
            "neighbor_aqi_idw",
            "fire_influence_index",
            "upwind_fire_frp_weighted_24h",
            "dispersion_stagnation_index",
            "dust_risk_proxy",
            "traffic_intensity_proxy",
        ]
        if c in work.columns
    ]
    if transport_vars:
        work, cat_t = add_lag_rolling(work, transport_vars, [1, 6, 24], [24], ["mean"])
        catalog.extend(cat_t)

    horizons = sorted(set(cfg["models"]["direct_horizons"] + [1, cfg["project"]["forecast_horizon_hours"]]))
    work = add_targets(work, horizons)

    blocked = {
        "timestamp",
        "station_id",
        "station_name",
        "location_id",
        "location_name",
        "quality_flags",
        "season",
        "dominant_pollutant",
        "aqi_category",
        "weather_source",
        "traffic_data_status",
        "industry_data_status",
        "construction_data_status",
        "dust_data_status",
        "satellite_dust_status",
        "regional_transport_status",
        "dispersion_data_status",
    }
    feature_cols = []
    for c in work.columns:
        if c in blocked or c.startswith("target_"):
            continue
        if work[c].dtype.kind in "biufc":
            feature_cols.append(c)
        else:
            coerced = pd.to_numeric(work[c], errors="coerce")
            if coerced.notna().any() and coerced.dtype.kind in "biufc":
                work[c] = coerced
                feature_cols.append(c)

    catalog.extend(
        {
            "name": c,
            "kind": "multifactor",
            "uses_data_through": "t",
            "available_at_origin": True,
        }
        for c in feature_cols
        if not any(x["name"] == c for x in catalog)
    )

    out_path = resolve_path(cfg["paths"]["processed_dir"]) / "model_table.parquet"
    id_cols = [
        "timestamp",
        "station_id",
        "station_name",
        "location_id",
        "latitude",
        "longitude",
        "dominant_pollutant",
        "aqi_category",
    ]
    target_cols = [c for c in work.columns if c.startswith("target_")]
    seen = set()
    feature_cols = [c for c in feature_cols if not (c in seen or seen.add(c))]
    keep = []
    seen_keep = set()
    for c in id_cols + feature_cols + target_cols:
        if c in work.columns and c not in seen_keep:
            keep.append(c)
            seen_keep.add(c)
    slim = work.loc[:, keep].copy()
    if slim.columns.duplicated().any():
        slim = slim.loc[:, ~slim.columns.duplicated()].copy()
    for col in feature_cols + [c for c in target_cols if c.startswith("target_aqi")]:
        if col in slim.columns and isinstance(slim[col], pd.Series):
            slim[col] = pd.to_numeric(slim[col], errors="coerce")
    float_cols = slim.select_dtypes(include=["float64", "float32", "int64", "int32"]).columns
    slim[float_cols] = slim[float_cols].astype("float32")
    write_parquet(slim, out_path)
    cat_path = resolve_path(cfg["paths"]["processed_dir"]) / "feature_catalog.json"
    cat_path.write_text(json.dumps(catalog, indent=2), encoding="utf-8")
    feat_list_path = resolve_path(cfg["paths"]["processed_dir"]) / "feature_columns.json"
    feat_list_path.write_text(json.dumps(feature_cols, indent=2), encoding="utf-8")
    LOGGER.info("Wrote feature table %s with %s rows and %s columns", out_path, f"{len(slim):,}", slim.shape[1])
    return slim


if __name__ == "__main__":
    build_feature_table()

"""Join processed ERA5 station features into the pollution / feature pipeline."""

from __future__ import annotations

from pathlib import Path

import numpy as np
import pandas as pd

from src.config import resolve_path
from src.era5 import ERA5_PROCESSED_REL
from src.utils import ensure_ist, setup_logging

LOGGER = setup_logging("era5.join")

ERA5_FEATURE_PREFIX = "era5_"


def era5_station_hourly_path() -> Path:
    return resolve_path(ERA5_PROCESSED_REL) / "station_hourly.parquet"


def era5_features_available() -> bool:
    return era5_station_hourly_path().exists()


def load_era5_station_features() -> pd.DataFrame:
    path = era5_station_hourly_path()
    if not path.exists():
        return pd.DataFrame()
    df = pd.read_parquet(path)
    if "timestamp" in df.columns:
        df["timestamp"] = ensure_ist(df["timestamp"]).dt.floor("h")
    return df


def required_era5_columns(feature_list: list[str]) -> list[str]:
    return [c for c in feature_list if c.startswith(ERA5_FEATURE_PREFIX)]


def assert_era5_compatible(feature_list: list[str], available: pd.DataFrame | set[str]) -> None:
    """Raise a clear error if a trained model expects ERA5 cols that are missing."""
    need = required_era5_columns(feature_list)
    if not need:
        return
    cols = set(available.columns) if isinstance(available, pd.DataFrame) else set(available)
    missing = [c for c in need if c not in cols]
    if missing:
        raise RuntimeError(
            "Trained model expects ERA5 features that are not available in the current "
            f"feature frame: {missing[:12]}{'…' if len(missing) > 12 else ''}. "
            "Build them with: python scripts/build_era5_features.py "
            f"(expected parquet: {era5_station_hourly_path()})"
        )


def add_era5_archive_features(df: pd.DataFrame) -> pd.DataFrame:
    """Left-join multi-year ERA5 station features onto an hourly station frame.

    Does not replace primary Open-Meteo/yearly weather columns. Missing archive
    → ``era5_archive_status=UNAVAILABLE`` and NaN ERA5 columns are not invented.
    """
    out = df.copy()
    era = load_era5_station_features()
    if era.empty:
        out["era5_archive_status"] = "UNAVAILABLE"
        out["era5_archive_coverage_flag"] = 0.0
        LOGGER.warning(
            "ERA5 archive features unavailable (run scripts/build_era5_features.py). "
            "Primary weather unchanged."
        )
        return out

    out["timestamp"] = ensure_ist(out["timestamp"]).dt.floor("h")
    # Prefer already-prefixed columns from processed parquet
    value_cols = [
        c
        for c in era.columns
        if c.startswith(ERA5_FEATURE_PREFIX) or c in ("era5_lat", "era5_lon")
    ]
    # Also allow unprefixed processed tables
    if not any(c.startswith(ERA5_FEATURE_PREFIX) and c not in ("era5_lat", "era5_lon") for c in era.columns):
        from src.era5.features import prefix_era5_columns

        era = prefix_era5_columns(era)
        value_cols = [
            c
            for c in era.columns
            if c.startswith(ERA5_FEATURE_PREFIX) or c in ("era5_lat", "era5_lon")
        ]

    keep = ["station_id", "timestamp"] + [c for c in value_cols if c in era.columns]
    # Drop note text columns from numeric join
    keep = [c for c in keep if not str(c).endswith("_note")]
    merged = out.merge(era[keep], on=["station_id", "timestamp"], how="left", suffixes=("", "_era5dup"))
    for c in list(merged.columns):
        if c.endswith("_era5dup"):
            base = c[: -len("_era5dup")]
            merged[base] = merged[base].combine_first(merged[c])
            merged.drop(columns=[c], inplace=True)

    cov = (
        merged["era5_temperature"].notna()
        if "era5_temperature" in merged.columns
        else (
            merged["era5_temperature_c"].notna()
            if "era5_temperature_c" in merged.columns
            else merged["era5_wind_speed"].notna()
        )
    )
    if "era5_boundary_layer_height" in merged.columns and "pbl_height" in merged.columns:
        merged["pbl_height"] = merged["pbl_height"].where(
            ~merged["era5_boundary_layer_height"].notna(),
            merged["era5_boundary_layer_height"].where(
                merged["era5_boundary_layer_height"].notna(), merged["pbl_height"]
            ),
        )
    merged["era5_archive_coverage_flag"] = cov.astype(float)
    merged["era5_archive_status"] = np.where(cov, "AVAILABLE", "OUT_OF_COVERAGE")
    n = int(cov.sum())
    LOGGER.info("ERA5 archive join: covered_rows=%s / %s", f"{n:,}", f"{len(merged):,}")
    return merged

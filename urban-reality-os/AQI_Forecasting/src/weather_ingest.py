"""Historical yearly weather CSV ingest helpers (Open-Meteo-style reanalysis/archive).

Raw files under ``data/raw/weather/`` are never modified. Normalized outputs live in
``data/interim/weather/``.

These series are treated as ``historical_observation`` (archive/reanalysis) unless
metadata proves they are archived forecast runs — they must not be used as if they
were forecasts available at prediction time.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

from src.config import resolve_path, timezone_name
from src.weather_modes import WEATHER_MODE_HISTORICAL_OBSERVATION

# Display city in CSV → project location_id
CITY_TO_LOCATION_ID: dict[str, str] = {
    "delhi": "delhi",
    "noida": "noida",
    "gurugram": "gurugram",
    "gurgaon": "gurugram",
    "ghaziabad": "ghaziabad",
    "faridabad": "faridabad",
}

# Weather grids present in the yearly CSVs (5 cities). Greater Noida has stations
# in locations.yaml but no dedicated weather point in the raw files.
WEATHER_GRID_LOCATION_IDS: tuple[str, ...] = (
    "delhi",
    "noida",
    "gurugram",
    "ghaziabad",
    "faridabad",
)

# Explicit nearest-grid fallback until a Greater Noida weather point is added.
GREATER_NOIDA_WEATHER_FALLBACK = "noida"
GREATER_NOIDA_FALLBACK_NOTE = (
    "Greater Noida (location_id=greater_noida) has no dedicated weather grid in "
    "data/raw/weather/*.csv. Proposed join: nearest-grid fallback to Noida weather "
    "(location_id=noida), labelled weather_grid_fallback=noida. Prefer adding a "
    "separate Greater Noida point later."
)

RAW_TO_FEATURE: dict[str, str] = {
    "temperature_2m": "temperature",
    "relative_humidity_2m": "humidity",
    "dew_point_2m": "dew_point",
    "precipitation": "precipitation",
    "surface_pressure": "surface_pressure",
    "cloud_cover": "cloud_cover",
    "visibility": "visibility",
    "wind_speed_10m": "wind_speed",
    "wind_direction_10m": "wind_direction",
    "wind_gusts_10m": "wind_gusts",
    "boundary_layer_height": "pbl_height",
    "is_day": "is_day",
    "sunshine_duration": "sunshine_duration",
    "wind_speed_925hPa": "wind_speed_925hPa",
    "wind_direction_925hPa": "wind_direction_925hPa",
    "wind_speed_850hPa": "wind_speed_850hPa",
    "wind_direction_850hPa": "wind_direction_850hPa",
}

# Physical range checks (do not clip — only flag). Units as documented in the report.
VALID_RANGES: dict[str, tuple[float, float]] = {
    "temperature": (-20.0, 55.0),
    "humidity": (0.0, 100.0),
    "dew_point": (-30.0, 45.0),
    "precipitation": (0.0, 200.0),
    "surface_pressure": (900.0, 1050.0),
    "cloud_cover": (0.0, 100.0),
    "visibility": (0.0, 100_000.0),
    "wind_speed": (0.0, 50.0),
    "wind_direction": (0.0, 360.0),
    "wind_gusts": (0.0, 80.0),
    "pbl_height": (0.0, 5000.0),
    "wind_speed_925hPa": (0.0, 80.0),
    "wind_direction_925hPa": (0.0, 360.0),
    "wind_speed_850hPa": (0.0, 80.0),
    "wind_direction_850hPa": (0.0, 360.0),
}

# Do not impute these; keep missingness flags.
NO_IMPUTE_COLUMNS: tuple[str, ...] = (
    "visibility",
    "pbl_height",
    "wind_speed_925hPa",
    "wind_direction_925hPa",
    "wind_speed_850hPa",
    "wind_direction_850hPa",
)

EXPECTED_RAW_COLUMNS: tuple[str, ...] = (
    "city",
    "latitude",
    "longitude",
    "date",
    "temperature_2m",
    "relative_humidity_2m",
    "dew_point_2m",
    "precipitation",
    "surface_pressure",
    "cloud_cover",
    "visibility",
    "wind_speed_10m",
    "wind_direction_10m",
    "wind_gusts_10m",
    "boundary_layer_height",
    "is_day",
    "sunshine_duration",
    "wind_speed_925hPa",
    "wind_direction_925hPa",
    "wind_speed_850hPa",
    "wind_direction_850hPa",
)


def raw_weather_dir() -> Path:
    return resolve_path("data/raw/weather")


def interim_weather_dir() -> Path:
    return resolve_path("data/interim/weather")


def normalize_city_to_location_id(city: str) -> str | None:
    if city is None or (isinstance(city, float) and np.isnan(city)):
        return None
    key = str(city).strip().lower().replace(" ", "_")
    # "Greater Noida" → greater_noida (not in weather grids)
    if key in CITY_TO_LOCATION_ID:
        return CITY_TO_LOCATION_ID[key]
    if key.replace("_", "") == "greaternoida":
        return "greater_noida"
    return CITY_TO_LOCATION_ID.get(key)


def weather_location_for_station_location(location_id: str | None) -> tuple[str | None, str | None]:
    """Return (weather_location_id, fallback_note).

    Greater Noida maps to Noida with an explicit fallback label.
    """
    if not location_id:
        return None, None
    lid = str(location_id).strip().lower()
    if lid == "greater_noida":
        return GREATER_NOIDA_WEATHER_FALLBACK, GREATER_NOIDA_FALLBACK_NOTE
    if lid in WEATHER_GRID_LOCATION_IDS:
        return lid, None
    return None, f"No weather grid mapping for location_id={lid}"


def parse_weather_timestamp_utc(date_col: pd.Series) -> pd.Series:
    """Parse raw ``date`` as UTC. Do not assume Asia/Kolkata."""
    ts = pd.to_datetime(date_col, utc=True, errors="coerce")
    return ts


def expected_hours_for_year(year: int, n_cities: int = 5) -> int:
    days = 366 if (year % 4 == 0 and (year % 100 != 0 or year % 400 == 0)) else 365
    return days * 24 * n_cities


def range_violation_rate(series: pd.Series, low: float, high: float) -> float:
    s = pd.to_numeric(series, errors="coerce")
    valid = s.dropna()
    if valid.empty:
        return float("nan")
    return float(((valid < low) | (valid > high)).mean())


def normalize_weather_year(df: pd.DataFrame, *, source_file: str, year: int) -> pd.DataFrame:
    """Map raw yearly weather to project feature names; preserve UTC + IST timestamps.

    Does **not** impute visibility, upper-air winds, or PBL.
    """
    out = df.copy()
    if "date" not in out.columns:
        raise ValueError(f"{source_file}: missing date column")

    # Preserve raw UTC string/value then explicit timestamp_utc
    out["date_raw"] = out["date"].astype(str)
    out["timestamp_utc"] = parse_weather_timestamp_utc(out["date"])
    tz = timezone_name()
    out["timestamp"] = out["timestamp_utc"].dt.tz_convert(tz)

    out["location_id"] = out["city"].map(normalize_city_to_location_id)
    out["city"] = out["city"].astype(str)

    for raw, feat in RAW_TO_FEATURE.items():
        if raw in out.columns:
            out[feat] = pd.to_numeric(out[raw], errors="coerce")

    # Project alias used by preprocessing / Open-Meteo frames
    if "surface_pressure" in out.columns:
        out["pressure"] = out["surface_pressure"]

    out["weather_input_mode"] = WEATHER_MODE_HISTORICAL_OBSERVATION
    out["weather_kind"] = "historical_observation_reanalysis_or_archive"
    out["source_file"] = source_file
    out["year"] = int(year)

    for col in NO_IMPUTE_COLUMNS:
        if col in out.columns:
            out[f"{col}_available"] = out[col].notna().astype("int8")
        else:
            out[f"{col}_available"] = np.int8(0)

    # Drop exact duplicate city-hours (keep last)
    before = len(out)
    out = out.sort_values(["location_id", "timestamp_utc"]).drop_duplicates(
        subset=["location_id", "timestamp_utc"], keep="last"
    )
    out.attrs["duplicates_removed"] = before - len(out)

    keep = [
        "city",
        "location_id",
        "latitude",
        "longitude",
        "date_raw",
        "timestamp_utc",
        "timestamp",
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
        "is_day",
        "sunshine_duration",
        "wind_speed_925hPa",
        "wind_direction_925hPa",
        "wind_speed_850hPa",
        "wind_direction_850hPa",
        "weather_input_mode",
        "weather_kind",
        "source_file",
        "year",
    ] + [f"{c}_available" for c in NO_IMPUTE_COLUMNS]
    keep = [c for c in keep if c in out.columns]
    return out[keep].reset_index(drop=True)


def inventory_weather_file(path: Path) -> dict[str, Any]:
    """Inspect one raw yearly CSV without writing derived data."""
    size_mb = path.stat().st_size / 1e6
    df = pd.read_csv(path, low_memory=False)
    year_match = path.stem.replace("weather_", "")
    try:
        year = int(year_match)
    except ValueError:
        year = -1

    cols = list(df.columns)
    missing_expected = [c for c in EXPECTED_RAW_COLUMNS if c not in cols]
    extra_cols = [c for c in cols if c not in EXPECTED_RAW_COLUMNS]

    ts = parse_weather_timestamp_utc(df["date"]) if "date" in df.columns else pd.Series(dtype="datetime64[ns, UTC]")
    cities = sorted(df["city"].dropna().astype(str).unique().tolist()) if "city" in df.columns else []
    coords = {}
    if {"city", "latitude", "longitude"}.issubset(df.columns):
        for city, g in df.groupby("city"):
            coords[str(city)] = {
                "latitude": float(pd.to_numeric(g["latitude"], errors="coerce").dropna().iloc[0])
                if g["latitude"].notna().any()
                else None,
                "longitude": float(pd.to_numeric(g["longitude"], errors="coerce").dropna().iloc[0])
                if g["longitude"].notna().any()
                else None,
            }

    n_cities = max(len(cities), 1)
    expected = expected_hours_for_year(year, n_cities=len(cities) or 5) if year > 0 else None
    dup_rate = float(df.duplicated(subset=["city", "date"]).mean()) if {"city", "date"}.issubset(df.columns) else None

    missingness = {}
    for c in cols:
        if c in ("city", "date"):
            missingness[c] = float(df[c].isna().mean())
        else:
            missingness[c] = float(pd.to_numeric(df[c], errors="coerce").isna().mean()) if c not in ("city",) else float(df[c].isna().mean())

    # Recompute missingness simply for all columns
    missingness = {c: float(df[c].isna().mean()) for c in cols}

    range_flags = {}
    # Temporary rename for range checks
    tmp = df.copy()
    for raw, feat in RAW_TO_FEATURE.items():
        if raw in tmp.columns:
            tmp[feat] = pd.to_numeric(tmp[raw], errors="coerce")
    for feat, (lo, hi) in VALID_RANGES.items():
        if feat in tmp.columns:
            range_flags[feat] = {
                "min": float(tmp[feat].min()) if tmp[feat].notna().any() else None,
                "max": float(tmp[feat].max()) if tmp[feat].notna().any() else None,
                "out_of_range_rate": range_violation_rate(tmp[feat], lo, hi),
                "valid_range": [lo, hi],
            }

    date_start = str(ts.min()) if ts.notna().any() else None
    date_end = str(ts.max()) if ts.notna().any() else None
    complete = False
    partial_reason = None
    if year > 0 and expected and ts.notna().any():
        # Unique city-hours
        n_unique = int(df.drop_duplicates(["city", "date"]).shape[0]) if {"city", "date"}.issubset(df.columns) else len(df)
        complete = n_unique >= expected * 0.995 and ts.min().year == year
        # Year complete if spans full calendar year and row count ~ expected
        if year == 2026:
            complete = False
            partial_reason = "2026 file ends mid-year / current year extract"
        elif n_unique < expected * 0.995:
            complete = False
            partial_reason = f"unique city-hours {n_unique} < expected {expected}"
        elif ts.max().year > year or (ts.max().month == 12 and ts.max().day >= 30):
            complete = n_unique >= expected * 0.995
        if ts.min().normalize() > pd.Timestamp(f"{year}-01-01", tz="UTC"):
            complete = False
            partial_reason = (partial_reason or "") + "; late start"
        if year < 2026 and ts.max() < pd.Timestamp(f"{year}-12-31 20:00", tz="UTC"):
            complete = False
            partial_reason = (partial_reason or "") + "; early end"

    return {
        "filename": path.name,
        "year": year,
        "file_size_mb": round(size_mb, 3),
        "rows": int(len(df)),
        "columns": cols,
        "n_columns": len(cols),
        "missing_expected_columns": missing_expected,
        "extra_columns": extra_cols,
        "cities": cities,
        "coordinates_by_city": coords,
        "date_start_utc": date_start,
        "date_end_utc": date_end,
        "timezone_raw": "UTC (date column offset +00:00)",
        "conversion_method": "pd.to_datetime(..., utc=True) → timestamp_utc; .tz_convert(Asia/Kolkata) → timestamp",
        "expected_hourly_rows": expected,
        "unique_city_hour_rows": int(df.drop_duplicates(["city", "date"]).shape[0])
        if {"city", "date"}.issubset(df.columns)
        else int(len(df)),
        "duplicate_timestamp_rate": dup_rate,
        "missingness": missingness,
        "range_summary": range_flags,
        "year_complete": complete,
        "partial_reason": partial_reason,
        "weather_kind": "historical_observation (reanalysis/archive assumed; not archived forecast)",
    }


def load_interim_weather(
    years: list[int] | None = None,
) -> pd.DataFrame:
    """Load normalized interim weather parquet(s)."""
    interim = interim_weather_dir()
    paths = sorted(interim.glob("weather_ncr_*.parquet"))
    if years is not None:
        want = {int(y) for y in years}
        paths = [p for p in paths if any(p.name.endswith(f"_{y}.parquet") for y in want)]
    if not paths:
        return pd.DataFrame()
    return pd.concat([pd.read_parquet(p) for p in paths], ignore_index=True)

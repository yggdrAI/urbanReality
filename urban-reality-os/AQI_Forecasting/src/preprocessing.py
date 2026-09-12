"""Clean, align, merge weather, and compute Indian AQI. Raw files are never overwritten."""

from __future__ import annotations

import numpy as np
import pandas as pd

from src.aqi_calculator import add_aqi_columns
from src.config import load_config, resolve_path, station_index
from src.data_collection import load_historical_pollution
from src.data_validation import validate_pollution
from src.utils import ensure_ist, setup_logging, write_parquet
from src.weather_ingest import (
    interim_weather_dir,
    load_interim_weather,
    weather_location_for_station_location,
)
from src.weather_modes import WEATHER_MODE_HISTORICAL_OBSERVATION

LOGGER = setup_logging("preprocessing")


def _load_open_meteo() -> pd.DataFrame | None:
    cfg = load_config()
    path = resolve_path(cfg["paths"]["raw_weather_dir"]) / "open_meteo_ncr.parquet"
    if not path.exists():
        LOGGER.warning("Open-Meteo parquet not found at %s", path)
        return None
    weather = pd.read_parquet(path)
    weather["timestamp"] = ensure_ist(weather["timestamp"])
    weather["timestamp"] = weather["timestamp"].dt.floor("h")
    weather["weather_source"] = "open_meteo_ncr_parquet"
    return weather


def _load_yearly_interim_weather() -> pd.DataFrame | None:
    """Prefer normalized yearly CSVs under data/interim/weather/."""
    interim = interim_weather_dir()
    if not any(interim.glob("weather_ncr_*.parquet")):
        return None
    weather = load_interim_weather()
    if weather.empty:
        return None
    weather = weather.copy()
    weather["timestamp"] = pd.to_datetime(weather["timestamp"])
    if weather["timestamp"].dt.tz is None:
        weather["timestamp"] = weather["timestamp"].dt.tz_localize("Asia/Kolkata")
    weather["timestamp"] = weather["timestamp"].dt.floor("h")
    weather["weather_source"] = "yearly_csv_interim"
    if "weather_input_mode" not in weather.columns:
        weather["weather_input_mode"] = WEATHER_MODE_HISTORICAL_OBSERVATION
    LOGGER.info(
        "Loaded yearly interim weather: %s rows, %s–%s",
        f"{len(weather):,}",
        weather["timestamp"].min(),
        weather["timestamp"].max(),
    )
    return weather


def load_training_weather() -> pd.DataFrame | None:
    """Load meteorology for pollution joins.

    Preference: yearly interim parquet (2016–2026 CSVs) → legacy open_meteo_ncr.parquet.
    """
    cfg = load_config()
    prefer_yearly = bool((cfg.get("weather") or {}).get("prefer_yearly_interim", True))
    if prefer_yearly:
        yearly = _load_yearly_interim_weather()
        if yearly is not None and not yearly.empty:
            return yearly
        LOGGER.warning("Yearly interim weather missing; falling back to open_meteo_ncr.parquet")
    return _load_open_meteo()


def align_hourly(df: pd.DataFrame, freq: str = "1h") -> pd.DataFrame:
    parts = []
    for station_id, grp in df.groupby("station_id", sort=False):
        grp = grp.sort_values("timestamp").drop_duplicates(["timestamp"], keep="last")
        grp = grp.set_index("timestamp")
        full = pd.date_range(grp.index.min(), grp.index.max(), freq=freq, tz=grp.index.tz)
        grp = grp.reindex(full)
        grp["station_id"] = station_id
        grp.index.name = "timestamp"
        parts.append(grp.reset_index())
    return pd.concat(parts, ignore_index=True)


def interpolate_limited(df: pd.DataFrame, cols: list[str], limit: int) -> pd.DataFrame:
    out = df.copy()
    for station_id, idx in out.groupby("station_id").groups.items():
        out.loc[idx, cols] = (
            out.loc[idx, cols]
            .interpolate(method="linear", limit=limit, limit_direction="both")
        )
    return out


def _attach_weather_grid_keys(pollution: pd.DataFrame) -> pd.DataFrame:
    """Map station location_id → weather grid location (Greater Noida → Noida)."""
    out = pollution.copy()
    grids = []
    for lid in out.get("location_id", pd.Series(index=out.index, dtype=object)):
        grid, _note = weather_location_for_station_location(lid)
        grids.append(grid)
    out["weather_location_id"] = grids
    out["weather_grid_fallback"] = np.where(
        out["location_id"].astype(str).str.lower() == "greater_noida",
        "noida",
        None,
    )
    return out


def merge_weather(pollution: pd.DataFrame, weather: pd.DataFrame | None) -> pd.DataFrame:
    cfg = load_config()
    out = _attach_weather_grid_keys(pollution)
    bundled_map = {
        "temperature_C": "temperature_bundled",
        "wind_speed_kmh": "wind_speed_kmh_bundled",
        "wind_direction_deg": "wind_direction_bundled",
        "pbl_height_m": "pbl_height_bundled",
    }
    for src, dst in bundled_map.items():
        if src in out.columns:
            out[dst] = out[src]

    if weather is None or weather.empty:
        LOGGER.warning("No external weather available; using bundled meteorology with quality flags.")
        if "temperature_C" in out.columns:
            out["temperature"] = out["temperature_C"]
        if "wind_speed_kmh" in out.columns:
            out["wind_speed"] = out["wind_speed_kmh"] / 3.6
        if "wind_direction_deg" in out.columns:
            out["wind_direction"] = out["wind_direction_deg"]
        if "pbl_height_m" in out.columns and "pbl_height" not in out.columns:
            out["pbl_height"] = out["pbl_height_m"]
        out["humidity"] = np.nan
        out["pressure"] = np.nan
        out["precipitation"] = np.nan
        out["cloud_cover"] = np.nan
        out["visibility"] = np.nan
        out["shortwave_radiation"] = np.nan
        out["weather_source"] = "bundled_file"
        out["weather_input_mode"] = WEATHER_MODE_HISTORICAL_OBSERVATION
        return out

    weather = weather.copy()
    weather["timestamp"] = pd.to_datetime(weather["timestamp"])
    weather["timestamp"] = weather["timestamp"].dt.tz_convert(out["timestamp"].dt.tz)
    weather["timestamp"] = weather["timestamp"].dt.floor("h")
    # Align pollution timestamps to hour floor for the join (pipeline already floors; tests may not).
    out = out.copy()
    out["timestamp"] = pd.to_datetime(out["timestamp"]).dt.floor("h")
    if "location_id" not in weather.columns:
        raise ValueError("Weather frame missing location_id")

    keep = [
        "timestamp",
        "location_id",
        "temperature",
        "humidity",
        "dew_point",
        "precipitation",
        "rain",
        "pressure",
        "surface_pressure",
        "cloud_cover",
        "visibility",
        "wind_speed",
        "wind_direction",
        "wind_gusts",
        "shortwave_radiation",
        "pbl_height",
        "is_day",
        "sunshine_duration",
        "weather_source",
        "weather_input_mode",
        "visibility_available",
        "pbl_height_available",
        "wind_speed_925hPa_available",
        "wind_direction_925hPa_available",
        "wind_speed_850hPa_available",
        "wind_direction_850hPa_available",
        "wind_speed_925hPa",
        "wind_direction_925hPa",
        "wind_speed_850hPa",
        "wind_direction_850hPa",
    ]
    keep = [c for c in keep if c in weather.columns]
    weather = weather[keep].drop_duplicates(["location_id", "timestamp"])
    weather = weather.rename(columns={"location_id": "_wx_loc"})

    merged = out.merge(
        weather,
        left_on=["weather_location_id", "timestamp"],
        right_on=["_wx_loc", "timestamp"],
        how="left",
        suffixes=("", "_wx"),
    )
    if "_wx_loc" in merged.columns:
        merged = merged.drop(columns=["_wx_loc"])

    if "weather_source" in merged.columns:
        merged["weather_source"] = np.where(
            merged["temperature"].notna(),
            merged["weather_source"].fillna("yearly_csv_interim"),
            "bundled_file",
        )
    else:
        merged["weather_source"] = np.where(
            merged["temperature"].notna(), "external_weather", "bundled_file"
        )

    if "weather_input_mode" not in merged.columns:
        merged["weather_input_mode"] = WEATHER_MODE_HISTORICAL_OBSERVATION
    else:
        merged["weather_input_mode"] = merged["weather_input_mode"].fillna(
            WEATHER_MODE_HISTORICAL_OBSERVATION
        )

    if "pbl_height" in merged.columns and "pbl_height_bundled" in merged.columns:
        merged["pbl_height"] = merged["pbl_height"].where(
            merged["pbl_height"].notna(), merged["pbl_height_bundled"]
        )
    elif "pbl_height_bundled" in merged.columns and "pbl_height" not in merged.columns:
        merged["pbl_height"] = merged["pbl_height_bundled"]

    if bool(cfg["preprocessing"].get("replace_bundled_weather_with_open_meteo", True)):
        LOGGER.info(
            "Weather join coverage (temperature non-null): %.1f%% | source mix=%s",
            100 * merged["temperature"].notna().mean(),
            merged["weather_source"].value_counts(dropna=False).to_dict(),
        )
    return merged


def build_processed_dataset() -> pd.DataFrame:
    cfg = load_config()
    raw = load_historical_pollution()
    flagged, _report = validate_pollution(raw)
    flagged["timestamp"] = ensure_ist(flagged["timestamp"]).dt.floor("h")

    meta = station_index()
    # Train only on locations.yaml stations (coords + weather grid). Keep UNMATCHED_*
    # in the primary pollution parquet but exclude them from hourly_station / model_table.
    before_n = flagged["station_id"].nunique()
    flagged = flagged[flagged["station_id"].isin(meta.keys())].copy()
    LOGGER.info(
        "Filtered to yaml stations for training table: %s → %s stations (%s rows)",
        before_n,
        flagged["station_id"].nunique(),
        f"{len(flagged):,}",
    )
    if flagged.empty:
        raise RuntimeError("No yaml-matched stations in pollution archive after filter.")
    flagged["location_id"] = flagged["station_id"].map(lambda s: meta.get(s, {}).get("location_id"))
    if "station_name" not in flagged.columns:
        flagged["station_name"] = flagged["station_id"].map(lambda s: meta.get(s, {}).get("station_name"))
    else:
        flagged["station_name"] = flagged["station_name"].fillna(
            flagged["station_id"].map(lambda s: meta.get(s, {}).get("station_name"))
        )

    aligned = align_hourly(flagged, freq=cfg["preprocessing"]["freq"])
    pollutant_cols = [c for c in cfg["pollutants"] if c in aligned.columns]
    aligned = interpolate_limited(
        aligned,
        pollutant_cols,
        int(cfg["preprocessing"]["interpolate_limit_hours"]),
    )

    weather = load_training_weather()
    merged = merge_weather(aligned, weather)
    merged = add_aqi_columns(merged, cap=True, prefix="")
    if "cpcb_aqi" in merged.columns:
        merged["source_aqi"] = merged["cpcb_aqi"]
        merged["aqi_source_minus_calculated"] = merged["source_aqi"] - merged["aqi"]

    wind_dir = merged.get("wind_direction")
    if wind_dir is not None:
        rad = np.deg2rad(wind_dir.astype(float))
        merged["wind_sin"] = np.sin(rad)
        merged["wind_cos"] = np.cos(rad)

    if "temperature" in merged.columns and "humidity" in merged.columns:
        t = merged["temperature"].astype(float)
        rh = merged["humidity"].astype(float)
        hi = t.copy()
        mask = t.notna() & rh.notna() & (t >= 27)
        t_f = t * 9 / 5 + 32
        hi_f = (
            -42.379
            + 2.04901523 * t_f
            + 10.14333127 * rh
            - 0.22475541 * t_f * rh
            - 6.83783e-3 * t_f**2
            - 5.481717e-2 * rh**2
            + 1.22874e-3 * t_f**2 * rh
            + 8.5282e-4 * t_f * rh**2
            - 1.99e-6 * t_f**2 * rh**2
        )
        hi = hi.mask(mask, (hi_f - 32) * 5 / 9)
        merged["heat_index"] = hi

    merged["audit_interpolated"] = merged[pollutant_cols].isna().any(axis=1) == False  # noqa: E712
    out = resolve_path(cfg["paths"]["processed_dir"]) / "hourly_station.parquet"
    write_parquet(merged, out)
    LOGGER.info("Wrote processed dataset %s (%s rows)", out, f"{len(merged):,}")
    return merged


if __name__ == "__main__":
    build_processed_dataset()

"""Clean, align, merge weather, and compute Indian AQI. Raw files are never overwritten."""

from __future__ import annotations

import numpy as np
import pandas as pd

from src.aqi_calculator import add_aqi_columns
from src.config import load_config, resolve_path, station_index
from src.data_collection import load_historical_pollution
from src.data_validation import validate_pollution
from src.utils import ensure_ist, setup_logging, write_parquet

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
    return weather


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


def merge_weather(pollution: pd.DataFrame, weather: pd.DataFrame | None) -> pd.DataFrame:
    cfg = load_config()
    out = pollution.copy()
    bundled_map = {
        "temperature_C": "temperature_bundled",
        "wind_speed_kmh": "wind_speed_kmh_bundled",
        "wind_direction_deg": "wind_direction_bundled",
        "pbl_height_m": "pbl_height",
    }
    for src, dst in bundled_map.items():
        if src in out.columns:
            out[dst] = out[src]

    if weather is None or weather.empty:
        LOGGER.warning("No Open-Meteo weather available; using bundled meteorology with quality flags.")
        if "temperature_C" in out.columns:
            out["temperature"] = out["temperature_C"]
        if "wind_speed_kmh" in out.columns:
            out["wind_speed"] = out["wind_speed_kmh"] / 3.6
        if "wind_direction_deg" in out.columns:
            out["wind_direction"] = out["wind_direction_deg"]
        out["humidity"] = np.nan
        out["pressure"] = np.nan
        out["precipitation"] = np.nan
        out["cloud_cover"] = np.nan
        out["visibility"] = np.nan
        out["shortwave_radiation"] = np.nan
        out["weather_source"] = "bundled_file"
        return out

    weather = weather.copy()
    weather["timestamp"] = weather["timestamp"].dt.tz_convert(out["timestamp"].dt.tz)
    keep = [
        "timestamp",
        "location_id",
        "temperature",
        "humidity",
        "dew_point",
        "precipitation",
        "rain",
        "pressure",
        "cloud_cover",
        "visibility",
        "wind_speed",
        "wind_direction",
        "wind_gusts",
        "shortwave_radiation",
    ]
    keep = [c for c in keep if c in weather.columns]
    weather = weather[keep].drop_duplicates(["location_id", "timestamp"])
    merged = out.merge(weather, on=["location_id", "timestamp"], how="left", suffixes=("", "_om"))
    merged["weather_source"] = np.where(merged["temperature"].notna(), "open_meteo", "bundled_file")
    if bool(cfg["preprocessing"].get("replace_bundled_weather_with_open_meteo", True)):
        LOGGER.info(
            "Open-Meteo coverage: %.1f%% of rows",
            100 * merged["temperature"].notna().mean(),
        )
    return merged


def build_processed_dataset() -> pd.DataFrame:
    cfg = load_config()
    raw = load_historical_pollution()
    flagged, _report = validate_pollution(raw)
    flagged["timestamp"] = ensure_ist(flagged["timestamp"]).dt.floor("h")

    meta = station_index()
    flagged["location_id"] = flagged["station_id"].map(lambda s: meta.get(s, {}).get("location_id"))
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

    weather = _load_open_meteo()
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
        # Simplified heat index (°C) after Steadman / Rothfusz, valid roughly above 27 °C.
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

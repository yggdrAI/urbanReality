"""NASA FIRMS fire ingestion and wind/distance-weighted burning features."""

from __future__ import annotations

import json
import time
from datetime import date, datetime, timedelta
from io import StringIO
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import requests

from src.config import env, load_config, resolve_path, timezone_name
from src.factors.geometry import (
    bearing_deg,
    distance_decay,
    haversine_km,
    is_upwind,
    time_decay_hours,
)
from src.utils import ensure_ist, setup_logging, write_parquet

LOGGER = setup_logging("factors.fires")

FIRE_BBOX = (73.0, 26.0, 80.5, 32.5)
RADII_KM = (25, 50, 100, 200)
LOOKBACK_HOURS = (6, 12, 24, 48, 72)
# Default download windows used by download_stubble_season_fires (IST).
STUBBLE_SEASON_START_MD = (10, 1)
STUBBLE_SEASON_END_MD = (11, 30)
COVERAGE_MANIFEST_NAME = "firms_coverage.json"


def _tz() -> ZoneInfo:
    return ZoneInfo(timezone_name())


def stubble_season_window(year: int) -> tuple[pd.Timestamp, pd.Timestamp]:
    """Inclusive FIRMS download window for a stubble season year (Asia/Kolkata)."""
    tz = _tz()
    start = pd.Timestamp(datetime(year, *STUBBLE_SEASON_START_MD, 0, 0), tz=tz)
    end = pd.Timestamp(datetime(year, *STUBBLE_SEASON_END_MD, 23, 0), tz=tz)
    return start, end


def coverage_manifest_path() -> Path:
    return resolve_path("data/raw/fires") / COVERAGE_MANIFEST_NAME


def write_firms_coverage_manifest(
    windows: list[dict[str, Any]],
    *,
    source: str,
    notes: str | None = None,
) -> Path:
    """Persist temporal FIRMS coverage windows (not detection presence)."""
    path = coverage_manifest_path()
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "schema_version": 1,
        "bbox": {"west": FIRE_BBOX[0], "south": FIRE_BBOX[1], "east": FIRE_BBOX[2], "north": FIRE_BBOX[3]},
        "radii_km": list(RADII_KM),
        "lookback_hours": list(LOOKBACK_HOURS),
        "source": source,
        "notes": notes
        or (
            "firms_coverage_flag=1 only when a station-hour timestamp falls inside one of "
            "these windows. Zero fire counts with coverage=1 mean no detections in the "
            "bbox/radius lookback; coverage=0 means FIRMS was not ingested for that time."
        ),
        "windows": windows,
        "written_at": datetime.now(tz=_tz()).isoformat(),
    }
    path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    LOGGER.info("Wrote FIRMS coverage manifest with %s window(s) → %s", len(windows), path)
    return path


def _parse_window_bounds(raw: dict[str, Any]) -> tuple[pd.Timestamp, pd.Timestamp] | None:
    try:
        start = pd.Timestamp(raw["start"])
        end = pd.Timestamp(raw["end"])
    except (KeyError, TypeError, ValueError):
        return None
    tz = _tz()
    if start.tzinfo is None:
        start = start.tz_localize(tz)
    else:
        start = start.tz_convert(tz)
    if end.tzinfo is None:
        end = end.tz_localize(tz)
    else:
        end = end.tz_convert(tz)
    if end < start:
        return None
    return start, end


def load_firms_coverage_windows(fires: pd.DataFrame | None = None) -> list[tuple[pd.Timestamp, pd.Timestamp]]:
    """Return temporal coverage windows for FIRMS (manifest preferred, then inference).

    Pass an explicit DataFrame (including empty) to avoid silently reloading detections
    from disk. Pass ``fires=None`` only when the caller wants default on-disk FIRMS.
    """
    manifest = coverage_manifest_path()
    if manifest.exists():
        try:
            payload = json.loads(manifest.read_text(encoding="utf-8"))
            windows: list[tuple[pd.Timestamp, pd.Timestamp]] = []
            for raw in payload.get("windows") or []:
                parsed = _parse_window_bounds(raw if isinstance(raw, dict) else {})
                if parsed:
                    windows.append(parsed)
            if windows:
                return windows
        except (json.JSONDecodeError, OSError) as exc:
            LOGGER.warning("Could not read FIRMS coverage manifest: %s", exc)

    if fires is None:
        fires = load_firms_detections()
    return infer_firms_coverage_windows(fires)


def infer_firms_coverage_windows(fires: pd.DataFrame) -> list[tuple[pd.Timestamp, pd.Timestamp]]:
    """Infer coverage from download metadata or detection span (never 'any row ⇒ all hours')."""
    if fires is None or fires.empty:
        return []

    windows: list[tuple[pd.Timestamp, pd.Timestamp]] = []
    if "season_year" in fires.columns:
        years = sorted({int(y) for y in fires["season_year"].dropna().unique()})
        for year in years:
            windows.append(stubble_season_window(year))
        if windows:
            return windows

    if "timestamp" not in fires.columns:
        return []
    ts = pd.to_datetime(fires["timestamp"], errors="coerce").dropna()
    if ts.empty:
        return []
    # Detection-derived span: only hours between first and last detection are treated
    # as covered when no download manifest / season_year exists. Gaps inside the span
    # are still flagged covered (API season downloads include zero-fire days).
    start = ts.min().floor("h")
    end = ts.max().ceil("h")
    return [(start, end)]


def timestamp_in_firms_coverage(
    timestamps: pd.Series | pd.DatetimeIndex | np.ndarray,
    windows: list[tuple[pd.Timestamp, pd.Timestamp]],
) -> np.ndarray:
    """Boolean coverage mask for each timestamp."""
    idx = pd.DatetimeIndex(pd.to_datetime(timestamps))
    if idx.tz is None:
        idx = idx.tz_localize(_tz())
    else:
        idx = idx.tz_convert(_tz())
    if not windows:
        return np.zeros(len(idx), dtype=bool)
    covered = np.zeros(len(idx), dtype=bool)
    for start, end in windows:
        covered |= (idx >= start) & (idx <= end)
    return covered


def _firms_url(map_key: str, source: str, day_range: int, start: date | None = None) -> str:
    west, south, east, north = FIRE_BBOX
    area = f"{west},{south},{east},{north}"
    base = f"https://firms.modaps.eosdis.nasa.gov/api/area/csv/{map_key}/{source}/{area}/{day_range}"
    if start is not None:
        base = f"{base}/{start.isoformat()}"
    return base


def download_firms_window(
    start: date,
    end: date,
    source: str = "VIIRS_SNPP_NRT",
    day_range: int = 5,
) -> pd.DataFrame:
    map_key = env("NASA_FIRMS_MAP_KEY")
    if not map_key:
        LOGGER.warning("NASA_FIRMS_MAP_KEY missing; fire download skipped.")
        return pd.DataFrame()

    frames: list[pd.DataFrame] = []
    cursor = start
    while cursor <= end:
        url = _firms_url(map_key, source, day_range, cursor)
        LOGGER.info("FIRMS fetch %s to %s", cursor, min(cursor + timedelta(days=day_range - 1), end))
        try:
            response = requests.get(url, timeout=120)
            response.raise_for_status()
            text = response.text.strip()
            if text and not text.lower().startswith("invalid") and "no data" not in text.lower():
                chunk = pd.read_csv(StringIO(text))
                if not chunk.empty:
                    frames.append(chunk)
            else:
                LOGGER.warning("FIRMS empty/invalid for %s", cursor)
        except requests.RequestException as exc:
            LOGGER.error("FIRMS request failed for %s: %s", cursor, exc)
        cursor = cursor + timedelta(days=day_range)
        time.sleep(0.35)

    if not frames:
        return pd.DataFrame()
    return pd.concat(frames, ignore_index=True)


def download_stubble_season_fires(years: list[int] | None = None) -> Path | None:
    years = years or [2017, 2018]
    out_dir = resolve_path("data/raw/fires")
    out_dir.mkdir(parents=True, exist_ok=True)
    all_frames = []
    for year in years:
        for source in ("VIIRS_SNPP_SP", "VIIRS_SNPP_NRT", "MODIS_SP"):
            frame = download_firms_window(date(year, 10, 1), date(year, 11, 30), source=source)
            if not frame.empty:
                frame["firms_source"] = source
                frame["season_year"] = year
                all_frames.append(frame)
                LOGGER.info("Year %s source %s → %s rows", year, source, len(frame))
                break
            LOGGER.warning("No FIRMS rows for %s with %s", year, source)
    if not all_frames:
        LOGGER.warning("No FIRMS stubble-season data downloaded.")
        return None
    combined = pd.concat(all_frames, ignore_index=True)
    subset = [c for c in ["latitude", "longitude", "acq_date", "acq_time"] if c in combined.columns]
    if subset:
        combined = combined.drop_duplicates(subset=subset)
    path = out_dir / "firms_stubble_seasons.parquet"
    write_parquet(combined, path)
    combined.head(5000).to_csv(out_dir / "firms_stubble_sample.csv", index=False)
    years_written = sorted({int(y) for y in combined.get("season_year", pd.Series(dtype=float)).dropna().unique()})
    if not years_written:
        years_written = list(years)
    write_firms_coverage_manifest(
        [
            {
                "start": stubble_season_window(y)[0].isoformat(),
                "end": stubble_season_window(y)[1].isoformat(),
                "year": y,
                "kind": "stubble_season_download",
                "radius_km_max": max(RADII_KM),
            }
            for y in years_written
        ],
        source="download_stubble_season_fires",
        notes=(
            "Windows match FIRMS Area API download ranges (1 Oct–30 Nov IST per year). "
            "Zero detections inside a window still have firms_coverage_flag=1."
        ),
    )
    LOGGER.info("Wrote %s fire rows to %s", f"{len(combined):,}", path)
    return path


def load_firms_detections() -> pd.DataFrame:
    path = resolve_path("data/raw/fires/firms_stubble_seasons.parquet")
    if path.exists():
        fires = pd.read_parquet(path)
    else:
        csvs = [p for p in resolve_path("data/raw/fires").glob("*.csv") if p.stat().st_size > 0]
        if not csvs:
            return pd.DataFrame()
        fires = pd.concat([pd.read_csv(p) for p in csvs], ignore_index=True)

    if fires.empty:
        return fires
    if "acq_date" in fires.columns:
        times = fires.get("acq_time", 0).fillna(0).astype(int).astype(str).str.zfill(4)
        fires["timestamp"] = pd.to_datetime(
            fires["acq_date"].astype(str) + " " + times.str[:2] + ":" + times.str[2:],
            utc=True,
            errors="coerce",
        ).dt.tz_convert(load_config()["project"]["timezone"])
    elif "timestamp" in fires.columns:
        fires["timestamp"] = ensure_ist(fires["timestamp"])
    else:
        return pd.DataFrame()

    fires["latitude"] = pd.to_numeric(fires["latitude"], errors="coerce")
    fires["longitude"] = pd.to_numeric(fires["longitude"], errors="coerce")
    fires["frp"] = pd.to_numeric(fires.get("frp", 0), errors="coerce").fillna(0.0)
    if "confidence" in fires.columns:
        conf = fires["confidence"]
        if pd.api.types.is_numeric_dtype(conf):
            fires = fires[pd.to_numeric(conf, errors="coerce").fillna(0) >= 60]
        else:
            fires = fires[conf.astype(str).str.lower().isin(["n", "h", "nominal", "high"])]
    return fires.dropna(subset=["timestamp", "latitude", "longitude"]).reset_index(drop=True)


def _empty_fire_features(n: int, index) -> pd.DataFrame:
    cols = {}
    for r in RADII_KM:
        cols[f"fire_count_{r}km_24h"] = np.zeros(n)
        cols[f"fire_frp_sum_{r}km_24h"] = np.zeros(n)
    for h in LOOKBACK_HOURS:
        cols[f"fire_count_200km_{h}h"] = np.zeros(n)
        cols[f"fire_frp_sum_200km_{h}h"] = np.zeros(n)
    cols["upwind_fire_count_200km_24h"] = np.zeros(n)
    cols["upwind_fire_frp_weighted_24h"] = np.zeros(n)
    cols["fire_influence_index"] = np.zeros(n)
    cols["hours_since_nearest_fire"] = np.full(n, np.nan)
    cols["firms_coverage_flag"] = np.zeros(n)
    return pd.DataFrame(cols, index=index)


def add_fire_features(df: pd.DataFrame, fires: pd.DataFrame | None = None) -> pd.DataFrame:
    """Attach fire features using hourly fire aggregates per station (leakage-safe).

    ``firms_coverage_flag`` is 1 only when the station-hour timestamp falls inside a
    known FIRMS coverage window (download manifest or inferred season/detection span).
    It is NOT set merely because any fire detection exists for the station.
    Outside coverage windows, counts remain 0 with coverage_flag=0 (unknown, not
    observed-zero). Inside coverage with no detections within 200 km, counts are 0
    with coverage_flag=1.
    """
    out = df.copy()
    if fires is None:
        fires = load_firms_detections()
    coverage_windows = load_firms_coverage_windows(fires)

    if fires.empty:
        LOGGER.warning("No FIRMS detections; fire features zeros (coverage from manifest if any).")
        empty = _empty_fire_features(len(out), out.index)
        # Honour an explicit coverage manifest even when the detection table is empty.
        if coverage_windows and "timestamp" in out.columns:
            empty["firms_coverage_flag"] = timestamp_in_firms_coverage(
                out["timestamp"], coverage_windows
            ).astype(float)
        for c in empty.columns:
            out[c] = empty[c].to_numpy()
        out["stubble_season_proxy"] = out.get("is_stubble_season", 0)
        return out

    station_meta = out.groupby("station_id", sort=False)[["latitude", "longitude"]].first().dropna()
    parts = []
    for station_id, meta in station_meta.iterrows():
        slat, slon = float(meta["latitude"]), float(meta["longitude"])
        dist = haversine_km(slat, slon, fires["latitude"].to_numpy(), fires["longitude"].to_numpy())
        mask = dist <= 200
        if not mask.any():
            continue
        local = fires.loc[mask, ["timestamp", "frp"]].copy()
        local["distance_km"] = dist[mask]
        local["bearing_to_fire"] = bearing_deg(
            slat, slon, fires.loc[mask, "latitude"].to_numpy(), fires.loc[mask, "longitude"].to_numpy()
        )
        local["station_id"] = station_id
        local["hour"] = local["timestamp"].dt.floor("h")
        parts.append(local)

    fire_s = pd.concat(parts, ignore_index=True) if parts else pd.DataFrame()
    feature_blocks = []

    for station_id, grp in out.groupby("station_id", sort=False):
        grp = grp.sort_values("timestamp")
        fs = fire_s[fire_s["station_id"] == station_id] if not fire_s.empty else fire_s
        n = len(grp)
        feats = _empty_fire_features(n, grp.index)
        idx = pd.DatetimeIndex(grp["timestamp"])
        covered = timestamp_in_firms_coverage(idx, coverage_windows).astype(float)
        feats["firms_coverage_flag"] = covered

        if fs.empty:
            feats["timestamp"] = grp["timestamp"].to_numpy()
            feats["station_id"] = station_id
            feature_blocks.append(feats)
            continue

        # Hourly buckets
        hourly = (
            fs.groupby("hour")
            .agg(
                fire_count=("frp", "size"),
                frp_sum=("frp", "sum"),
                dist_mean=("distance_km", "mean"),
                bearing_mean=("bearing_to_fire", "mean"),
            )
            .sort_index()
        )
        for r in RADII_KM:
            ring = fs[fs["distance_km"] <= r].groupby("hour").agg(cnt=("frp", "size"), frp=("frp", "sum"))
            hourly[f"cnt_{r}"] = ring["cnt"]
            hourly[f"frp_{r}"] = ring["frp"]
        hourly = hourly.fillna(0.0)

        # Expand to full station hourly index via reindex + rolling lookbacks
        aligned = hourly.reindex(idx).fillna(0.0)
        winds = grp["wind_direction"].to_numpy() if "wind_direction" in grp.columns else np.full(n, np.nan)
        wspd = grp["wind_speed"].to_numpy() if "wind_speed" in grp.columns else np.ones(n)

        for r in RADII_KM:
            cnt = aligned.get(f"cnt_{r}", pd.Series(0.0, index=aligned.index))
            frp = aligned.get(f"frp_{r}", pd.Series(0.0, index=aligned.index))
            feats[f"fire_count_{r}km_24h"] = cnt.rolling(24, min_periods=1).sum().to_numpy()
            feats[f"fire_frp_sum_{r}km_24h"] = frp.rolling(24, min_periods=1).sum().to_numpy()

        # Prefer ring-200 if present
        if "cnt_200" in aligned.columns:
            cnt200 = aligned["cnt_200"]
            frp200 = aligned["frp_200"]
        else:
            cnt200 = aligned["fire_count"] if "fire_count" in aligned.columns else pd.Series(0.0, index=aligned.index)
            frp200 = aligned["frp_sum"] if "frp_sum" in aligned.columns else pd.Series(0.0, index=aligned.index)

        for h in LOOKBACK_HOURS:
            feats[f"fire_count_200km_{h}h"] = cnt200.rolling(h, min_periods=1).sum().to_numpy()
            feats[f"fire_frp_sum_200km_{h}h"] = frp200.rolling(h, min_periods=1).sum().to_numpy()

        # Upwind / influence: use last-24h fire events weighted (approximate via hourly means)
        bearings = aligned.get("bearing_mean", pd.Series(np.nan, index=aligned.index)).to_numpy()
        frp_h = aligned["frp_sum"].to_numpy() if "frp_sum" in aligned.columns else np.zeros(n)
        dist_h = aligned.get("dist_mean", pd.Series(50.0, index=aligned.index)).fillna(50).to_numpy()
        upwind_count = np.zeros(n)
        upwind_frp_w = np.zeros(n)
        influence = np.zeros(n)
        # Rolling 24h of upwind-weighted hourly FRP
        for i in range(n):
            lo = max(0, i - 23)
            u_c = 0.0
            u_f = 0.0
            inf = 0.0
            for j in range(lo, i + 1):
                if frp_h[j] <= 0:
                    continue
                age = i - j
                td = float(time_decay_hours(np.array([age]), 12.0)[0])
                dd = float(distance_decay(np.array([dist_h[j]]), 50.0)[0])
                wind_factor = 1.0 / (1.0 + max(float(wspd[i]) if np.isfinite(wspd[i]) else 1.0, 0.0) / 5.0)
                up = False
                if np.isfinite(winds[i]) and np.isfinite(bearings[j]):
                    up = bool(is_upwind(winds[i], bearings[j], 45.0))
                if up:
                    u_c += 1.0
                    u_f += frp_h[j] * dd * td * wind_factor
                inf += frp_h[j] * dd * td * (0.3 + 0.7 * float(up)) * wind_factor
            upwind_count[i] = u_c
            upwind_frp_w[i] = u_f
            influence[i] = inf
        feats["upwind_fire_count_200km_24h"] = upwind_count
        feats["upwind_fire_frp_weighted_24h"] = upwind_frp_w
        feats["fire_influence_index"] = influence

        # Hours since nearest fire (from fire event list)
        fire_hours = np.sort(fs["hour"].drop_duplicates().to_numpy())
        since = np.full(n, np.nan)
        k = 0
        for i, t in enumerate(idx):
            while k < len(fire_hours) and fire_hours[k] <= t:
                k += 1
            if k > 0:
                since[i] = (t - fire_hours[k - 1]) / np.timedelta64(1, "h")
        feats["hours_since_nearest_fire"] = since

        feats["timestamp"] = grp["timestamp"].to_numpy()
        feats["station_id"] = station_id
        feature_blocks.append(feats)

    fire_feats = pd.concat(feature_blocks).drop(columns=["timestamp", "station_id"], errors="ignore")
    for c in fire_feats.columns:
        out[c] = fire_feats[c].reindex(out.index).to_numpy()
    out["stubble_season_proxy"] = out.get("is_stubble_season", 0)
    LOGGER.info(
        "Added FIRMS fire features (coverage rows=%s / %s; windows=%s).",
        int((out["firms_coverage_flag"] > 0).sum()),
        len(out),
        len(coverage_windows),
    )
    return out


if __name__ == "__main__":
    download_stubble_season_fires()

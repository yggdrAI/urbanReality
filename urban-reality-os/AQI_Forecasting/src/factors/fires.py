"""NASA FIRMS active-fire ingestion and wind/distance-weighted features.

Naming: these are FIRMS active-fire detections — not confirmed crop-residue burning.
Crop-burning influence is a derived predictive signal only.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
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
from src.utils import setup_logging, write_parquet

LOGGER = setup_logging("factors.fires")

# Broad North India source region (Delhi-NCR + upwind states). Used for interim filter /
# Area API downloads — not "Delhi alone".
FIRE_BBOX = (72.0, 24.5, 82.0, 34.0)
NORTH_INDIA_BBOX = FIRE_BBOX
RADII_KM = (25, 50, 100, 200, 500)
SOURCE_RADIUS_KM = 500
LOOKBACK_HOURS = (6, 12, 24, 48, 72)
# Documented policy: no confidence threshold at ingest/feature load.
CONFIDENCE_THRESHOLD: float | None = None
# Default download windows used by download_stubble_season_fires (IST).
STUBBLE_SEASON_START_MD = (10, 1)
STUBBLE_SEASON_END_MD = (11, 30)
COVERAGE_MANIFEST_NAME = "firms_coverage.json"
INTERIM_FIRES_DIR = "data/interim/fires"
COVERAGE_MANIFEST_CSV = "firms_coverage_manifest.csv"


def _tz() -> ZoneInfo:
    return ZoneInfo(timezone_name())


def parse_firms_timestamp_utc(acq_date: pd.Series, acq_time: pd.Series) -> pd.Series:
    """Parse FIRMS ``acq_date`` + zero-padded ``acq_time`` as UTC (not India local)."""
    dates = acq_date.astype(str).str.strip()
    times = (
        pd.to_numeric(acq_time, errors="coerce")
        .fillna(0)
        .astype(int)
        .astype(str)
        .str.zfill(4)
    )
    stamp = dates + " " + times.str[:2] + ":" + times.str[2:4]
    return pd.to_datetime(stamp, utc=True, errors="coerce")


def filter_bbox(
    df: pd.DataFrame,
    west: float,
    south: float,
    east: float,
    north: float,
    *,
    lat_col: str = "latitude",
    lon_col: str = "longitude",
) -> pd.DataFrame:
    lat = pd.to_numeric(df[lat_col], errors="coerce")
    lon = pd.to_numeric(df[lon_col], errors="coerce")
    mask = (lon >= west) & (lon <= east) & (lat >= south) & (lat <= north)
    return df.loc[mask].copy()


def stubble_season_window(year: int) -> tuple[pd.Timestamp, pd.Timestamp]:
    """Inclusive FIRMS download window for a stubble season year (Asia/Kolkata)."""
    tz = _tz()
    start = pd.Timestamp(datetime(year, *STUBBLE_SEASON_START_MD, 0, 0), tz=tz)
    end = pd.Timestamp(datetime(year, *STUBBLE_SEASON_END_MD, 23, 0), tz=tz)
    return start, end


def interim_fires_dir() -> Path:
    return resolve_path(INTERIM_FIRES_DIR)


def coverage_manifest_csv_path() -> Path:
    return interim_fires_dir() / COVERAGE_MANIFEST_CSV


def coverage_manifest_path() -> Path:
    """Legacy JSON path under raw/ (still written by stubble-season download)."""
    return resolve_path("data/raw/fires") / COVERAGE_MANIFEST_NAME


def interim_coverage_json_path() -> Path:
    return interim_fires_dir() / COVERAGE_MANIFEST_NAME


def write_firms_coverage_manifest(
    windows: list[dict[str, Any]],
    *,
    source: str,
    notes: str | None = None,
) -> Path:
    """Persist temporal FIRMS coverage windows (not detection presence) as JSON."""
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
        "confidence_threshold": CONFIDENCE_THRESHOLD,
    }
    path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    LOGGER.info("Wrote FIRMS coverage manifest with %s window(s) → %s", len(windows), path)
    return path


@dataclass(frozen=True)
class FirmsCoverageRegion:
    """Temporal + spatial coverage for a successful FIRMS ingest."""

    start: pd.Timestamp
    end: pd.Timestamp
    west: float
    south: float
    east: float
    north: float
    source_radius_km: float = float(SOURCE_RADIUS_KM)
    source_file: str | None = None

    def as_time_window(self) -> tuple[pd.Timestamp, pd.Timestamp]:
        return self.start, self.end


def point_to_bbox_distance_km(lat: float, lon: float, west: float, south: float, east: float, north: float) -> float:
    """Great-circle distance from a point to the nearest point inside a lat/lon bbox."""
    clamped_lat = float(np.clip(lat, south, north))
    clamped_lon = float(np.clip(lon, west, east))
    return float(haversine_km(lat, lon, clamped_lat, clamped_lon))


def station_spatially_covered(
    lat: float,
    lon: float,
    region: FirmsCoverageRegion,
) -> bool:
    """True if the station can use fires from this ingest bbox within ``source_radius_km``.

    Station inside the bbox ⇒ covered. Station outside ⇒ covered only if distance to
    the bbox is ≤ ``source_radius_km`` (so NCR stations remain covered for the North-India
    bbox; a station far outside the ingested region is not).
    """
    if not np.isfinite(lat) or not np.isfinite(lon):
        return False
    d = point_to_bbox_distance_km(lat, lon, region.west, region.south, region.east, region.north)
    return d <= float(region.source_radius_km)


def _parse_window_bounds(raw: dict[str, Any]) -> tuple[pd.Timestamp, pd.Timestamp] | None:
    try:
        start = pd.Timestamp(raw["start"])
        end = pd.Timestamp(raw["end"])
    except (KeyError, TypeError, ValueError):
        return None
    tz = _tz()
    if start.tzinfo is None:
        start = start.tz_localize("UTC").tz_convert(tz)
    else:
        start = start.tz_convert(tz)
    if end.tzinfo is None:
        end = end.tz_localize("UTC").tz_convert(tz)
    else:
        end = end.tz_convert(tz)
    if end < start:
        return None
    return start, end


def _bbox_from_row(row: dict[str, Any] | pd.Series, default: tuple[float, float, float, float] = FIRE_BBOX) -> tuple[float, float, float, float]:
    try:
        west = float(row.get("bbox_west", default[0]))  # type: ignore[arg-type]
        south = float(row.get("bbox_south", default[1]))  # type: ignore[arg-type]
        east = float(row.get("bbox_east", default[2]))  # type: ignore[arg-type]
        north = float(row.get("bbox_north", default[3]))  # type: ignore[arg-type]
        return west, south, east, north
    except (TypeError, ValueError):
        return default


def _regions_from_coverage_csv(path: Path) -> list[FirmsCoverageRegion]:
    """Coverage = successful raw-file date spans ∩ declared ingest bbox."""
    if not path.exists():
        return []
    try:
        manifest = pd.read_csv(path)
    except (OSError, pd.errors.ParserError) as exc:
        LOGGER.warning("Could not read coverage CSV %s: %s", path, exc)
        return []
    if manifest.empty:
        return []
    regions: list[FirmsCoverageRegion] = []
    for _, row in manifest.iterrows():
        status = str(row.get("download_status", "")).lower()
        if not status.startswith("ok"):
            continue
        start_raw = row.get("date_start_utc")
        end_raw = row.get("date_end_utc")
        if pd.isna(start_raw) or pd.isna(end_raw):
            continue
        parsed = _parse_window_bounds({"start": start_raw, "end": end_raw})
        if not parsed:
            continue
        west, south, east, north = _bbox_from_row(row)
        regions.append(
            FirmsCoverageRegion(
                start=parsed[0],
                end=parsed[1],
                west=west,
                south=south,
                east=east,
                north=north,
                source_radius_km=float(SOURCE_RADIUS_KM),
                source_file=str(row.get("source_file")) if pd.notna(row.get("source_file")) else None,
            )
        )
    return regions


def _regions_from_json(path: Path) -> list[FirmsCoverageRegion]:
    if not path.exists():
        return []
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        default_bbox = payload.get("bbox") or {}
        default = (
            float(default_bbox.get("west", FIRE_BBOX[0])),
            float(default_bbox.get("south", FIRE_BBOX[1])),
            float(default_bbox.get("east", FIRE_BBOX[2])),
            float(default_bbox.get("north", FIRE_BBOX[3])),
        )
        regions: list[FirmsCoverageRegion] = []
        for raw in payload.get("windows") or []:
            if not isinstance(raw, dict):
                continue
            parsed = _parse_window_bounds(raw)
            if not parsed:
                continue
            bbox = raw.get("bbox") if isinstance(raw.get("bbox"), dict) else {}
            west = float(bbox.get("west", default[0]))
            south = float(bbox.get("south", default[1]))
            east = float(bbox.get("east", default[2]))
            north = float(bbox.get("north", default[3]))
            regions.append(
                FirmsCoverageRegion(
                    start=parsed[0],
                    end=parsed[1],
                    west=west,
                    south=south,
                    east=east,
                    north=north,
                    source_radius_km=float(raw.get("radius_km_max", SOURCE_RADIUS_KM)),
                    source_file=raw.get("source_file"),
                )
            )
        return regions
    except (json.JSONDecodeError, OSError, TypeError, ValueError) as exc:
        LOGGER.warning("Could not read FIRMS coverage JSON %s: %s", path, exc)
        return []


def load_firms_coverage_regions(fires: pd.DataFrame | None = None) -> list[FirmsCoverageRegion]:
    """Return FIRMS coverage regions (time + bbox). Prefer interim CSV manifest."""
    csv_regions = _regions_from_coverage_csv(coverage_manifest_csv_path())
    if csv_regions:
        return csv_regions

    for path in (interim_coverage_json_path(), coverage_manifest_path()):
        regions = _regions_from_json(path)
        if regions:
            return regions

    # Infer time-only windows with default North-India bbox
    windows = []
    if fires is None:
        try:
            fires = load_firms_detections()
        except Exception:  # noqa: BLE001
            fires = pd.DataFrame()
    for start, end in infer_firms_coverage_windows(fires if fires is not None else pd.DataFrame()):
        windows.append(
            FirmsCoverageRegion(
                start=start,
                end=end,
                west=FIRE_BBOX[0],
                south=FIRE_BBOX[1],
                east=FIRE_BBOX[2],
                north=FIRE_BBOX[3],
            )
        )
    return windows


def load_firms_coverage_windows(fires: pd.DataFrame | None = None) -> list[tuple[pd.Timestamp, pd.Timestamp]]:
    """Backward-compatible time windows (ignores spatial fields)."""
    return [r.as_time_window() for r in load_firms_coverage_regions(fires)]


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

    if "timestamp" not in fires.columns and "timestamp_utc" not in fires.columns:
        return []
    col = "timestamp" if "timestamp" in fires.columns else "timestamp_utc"
    ts = pd.to_datetime(fires[col], errors="coerce", utc=True).dropna()
    if ts.empty:
        return []
    start = ts.min().tz_convert(_tz()).floor("h")
    end = ts.max().tz_convert(_tz()).ceil("h")
    return [(start, end)]


def timestamp_in_firms_coverage(
    timestamps: pd.Series | pd.DatetimeIndex | np.ndarray,
    windows: list[tuple[pd.Timestamp, pd.Timestamp]] | list[FirmsCoverageRegion],
    *,
    latitudes: np.ndarray | pd.Series | None = None,
    longitudes: np.ndarray | pd.Series | None = None,
) -> np.ndarray:
    """Boolean coverage mask: time window and (optional) spatial bbox/radius check."""
    idx = pd.DatetimeIndex(pd.to_datetime(timestamps))
    if idx.tz is None:
        idx = idx.tz_localize(_tz())
    else:
        idx = idx.tz_convert(_tz())
    if not windows:
        return np.zeros(len(idx), dtype=bool)

    # Normalize to FirmsCoverageRegion
    regions: list[FirmsCoverageRegion] = []
    for w in windows:
        if isinstance(w, FirmsCoverageRegion):
            regions.append(w)
        else:
            start, end = w
            regions.append(
                FirmsCoverageRegion(
                    start=start,
                    end=end,
                    west=FIRE_BBOX[0],
                    south=FIRE_BBOX[1],
                    east=FIRE_BBOX[2],
                    north=FIRE_BBOX[3],
                )
            )

    covered = np.zeros(len(idx), dtype=bool)
    lats = None if latitudes is None else np.asarray(latitudes, dtype=float)
    lons = None if longitudes is None else np.asarray(longitudes, dtype=float)
    for region in regions:
        time_ok = (idx >= region.start) & (idx <= region.end)
        if lats is None or lons is None:
            covered |= time_ok
            continue
        # Per-row spatial check (stations usually constant; still vectorize via python loop for clarity)
        spatial = np.array(
            [station_spatially_covered(float(la), float(lo), region) for la, lo in zip(lats, lons)],
            dtype=bool,
        )
        covered |= time_ok & spatial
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
                "radius_km_max": SOURCE_RADIUS_KM,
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


def load_firms_detections(
    *,
    years: list[int] | None = None,
    apply_confidence_threshold: bool = False,
) -> pd.DataFrame:
    """Load FIRMS active-fire detections for feature engineering.

    Prefers ``data/interim/fires/firms_north_india_YYYY.parquet``. Does **not** drop
    detections by confidence unless ``apply_confidence_threshold`` is explicitly True
    (default False; ``CONFIDENCE_THRESHOLD`` is None).
    """
    interim = interim_fires_dir()
    parquet_paths = sorted(interim.glob("firms_north_india_*.parquet"))
    if years is not None:
        want = {int(y) for y in years}
        parquet_paths = [p for p in parquet_paths if any(p.name.endswith(f"_{y}.parquet") for y in want)]

    if parquet_paths:
        frames = [pd.read_parquet(p) for p in parquet_paths]
        fires = pd.concat(frames, ignore_index=True)
        LOGGER.info(
            "Loaded %s FIRMS active-fire rows from %s interim parquet(s).",
            f"{len(fires):,}",
            len(parquet_paths),
        )
    else:
        path = resolve_path("data/raw/fires/firms_stubble_seasons.parquet")
        if path.exists():
            fires = pd.read_parquet(path)
        else:
            csvs = [
                p
                for p in resolve_path("data/raw/fires").glob("*.csv")
                if p.stat().st_size > 0 and not p.name.startswith("firms_stubble_sample")
            ]
            if not csvs:
                return pd.DataFrame()
            fires = pd.concat([pd.read_csv(p) for p in csvs], ignore_index=True)

    if fires.empty:
        return fires

    if "timestamp_utc" in fires.columns:
        ts_utc = pd.to_datetime(fires["timestamp_utc"], utc=True, errors="coerce")
    elif "acq_date" in fires.columns:
        ts_utc = parse_firms_timestamp_utc(fires["acq_date"], fires.get("acq_time", 0))
    elif "timestamp" in fires.columns:
        ts_utc = pd.to_datetime(fires["timestamp"], utc=True, errors="coerce")
    else:
        return pd.DataFrame()

    fires = fires.copy()
    fires["timestamp_utc"] = ts_utc
    fires["timestamp"] = ts_utc.dt.tz_convert(load_config()["project"]["timezone"])
    fires["latitude"] = pd.to_numeric(fires["latitude"], errors="coerce")
    fires["longitude"] = pd.to_numeric(fires["longitude"], errors="coerce")
    fires["frp"] = pd.to_numeric(fires.get("frp", 0), errors="coerce").fillna(0.0)

    if apply_confidence_threshold and CONFIDENCE_THRESHOLD is not None and "confidence" in fires.columns:
        conf = fires["confidence"]
        if pd.api.types.is_numeric_dtype(conf):
            fires = fires[pd.to_numeric(conf, errors="coerce").fillna(0) >= CONFIDENCE_THRESHOLD]
        else:
            fires = fires[conf.astype(str).str.lower().isin(["n", "h", "nominal", "high"])]
        LOGGER.info("Applied confidence threshold=%s → %s rows", CONFIDENCE_THRESHOLD, len(fires))
    elif CONFIDENCE_THRESHOLD is None:
        LOGGER.debug("No FIRMS confidence threshold applied (policy: retain all detections).")

    return fires.dropna(subset=["timestamp", "latitude", "longitude"]).reset_index(drop=True)


def _empty_fire_features(n: int, index) -> pd.DataFrame:
    cols = {}
    for r in RADII_KM:
        cols[f"fire_count_{r}km_24h"] = np.zeros(n)
        cols[f"fire_frp_sum_{r}km_24h"] = np.zeros(n)
    for h in LOOKBACK_HOURS:
        cols[f"fire_count_{SOURCE_RADIUS_KM}km_{h}h"] = np.zeros(n)
        cols[f"fire_frp_sum_{SOURCE_RADIUS_KM}km_{h}h"] = np.zeros(n)
        if SOURCE_RADIUS_KM != 200:
            cols[f"fire_count_200km_{h}h"] = np.zeros(n)
            cols[f"fire_frp_sum_200km_{h}h"] = np.zeros(n)
    cols["upwind_fire_count_200km_24h"] = np.zeros(n)
    cols["upwind_fire_frp_weighted_24h"] = np.zeros(n)
    cols[f"upwind_fire_count_{SOURCE_RADIUS_KM}km_24h"] = np.zeros(n)
    cols[f"upwind_fire_frp_weighted_{SOURCE_RADIUS_KM}km_24h"] = np.zeros(n)
    cols[f"fire_frp_dist_wind_time_weighted_{SOURCE_RADIUS_KM}km_24h"] = np.zeros(n)
    cols["fire_influence_index"] = np.zeros(n)
    cols["hours_since_nearest_fire"] = np.full(n, np.nan)
    cols["firms_coverage_flag"] = np.zeros(n)
    return pd.DataFrame(cols, index=index)


def add_fire_features(df: pd.DataFrame, fires: pd.DataFrame | None = None) -> pd.DataFrame:
    """Attach fire features using hourly fire aggregates per station (leakage-safe).

    ``firms_coverage_flag`` is 1 only when the station-hour is inside a successful
    FIRMS ingest **date span** and the station is **spatially** within
    ``source_radius_km`` of that ingest bbox (interim CSV manifest preferred).
    It is NOT set merely because any fire detection exists for the station.
    Outside coverage, counts remain 0 with coverage_flag=0 (unknown, not
    observed-zero). Inside coverage with no detections within ``SOURCE_RADIUS_KM``,
    counts are 0 with coverage_flag=1.

    Source detections within ``SOURCE_RADIUS_KM`` (default 500 km) are eligible;
    ring features at 25/50/100/200/500 km are computed separately. Influence uses
    distance, wind-direction (upwind), FRP, and time-decay weighting.
    """
    out = df.copy()
    if fires is None:
        fires = load_firms_detections()
    coverage_regions = load_firms_coverage_regions(fires)

    if fires.empty:
        LOGGER.warning("No FIRMS detections; fire features zeros (coverage from manifest if any).")
        empty = _empty_fire_features(len(out), out.index)
        if coverage_regions and "timestamp" in out.columns:
            empty["firms_coverage_flag"] = timestamp_in_firms_coverage(
                out["timestamp"],
                coverage_regions,
                latitudes=out["latitude"] if "latitude" in out.columns else None,
                longitudes=out["longitude"] if "longitude" in out.columns else None,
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
        mask = dist <= SOURCE_RADIUS_KM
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
        lats = grp["latitude"].to_numpy(dtype=float) if "latitude" in grp.columns else None
        lons = grp["longitude"].to_numpy(dtype=float) if "longitude" in grp.columns else None
        covered = timestamp_in_firms_coverage(
            idx, coverage_regions, latitudes=lats, longitudes=lons
        ).astype(float)
        feats["firms_coverage_flag"] = covered

        if fs.empty:
            feats["timestamp"] = grp["timestamp"].to_numpy()
            feats["station_id"] = station_id
            feature_blocks.append(feats)
            continue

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

        aligned = hourly.reindex(idx).fillna(0.0)
        winds = grp["wind_direction"].to_numpy() if "wind_direction" in grp.columns else np.full(n, np.nan)
        wspd = grp["wind_speed"].to_numpy() if "wind_speed" in grp.columns else np.ones(n)

        for r in RADII_KM:
            cnt = aligned.get(f"cnt_{r}", pd.Series(0.0, index=aligned.index))
            frp = aligned.get(f"frp_{r}", pd.Series(0.0, index=aligned.index))
            feats[f"fire_count_{r}km_24h"] = cnt.rolling(24, min_periods=1).sum().to_numpy()
            feats[f"fire_frp_sum_{r}km_24h"] = frp.rolling(24, min_periods=1).sum().to_numpy()

        src_key = f"cnt_{SOURCE_RADIUS_KM}"
        if src_key in aligned.columns:
            cnt_src = aligned[src_key]
            frp_src = aligned[f"frp_{SOURCE_RADIUS_KM}"]
        else:
            cnt_src = aligned["fire_count"] if "fire_count" in aligned.columns else pd.Series(0.0, index=aligned.index)
            frp_src = aligned["frp_sum"] if "frp_sum" in aligned.columns else pd.Series(0.0, index=aligned.index)

        for h in LOOKBACK_HOURS:
            feats[f"fire_count_{SOURCE_RADIUS_KM}km_{h}h"] = cnt_src.rolling(h, min_periods=1).sum().to_numpy()
            feats[f"fire_frp_sum_{SOURCE_RADIUS_KM}km_{h}h"] = frp_src.rolling(h, min_periods=1).sum().to_numpy()

        if "cnt_200" in aligned.columns:
            cnt200 = aligned["cnt_200"]
            frp200 = aligned["frp_200"]
        else:
            cnt200 = cnt_src
            frp200 = frp_src
        if SOURCE_RADIUS_KM != 200:
            for h in LOOKBACK_HOURS:
                feats[f"fire_count_200km_{h}h"] = cnt200.rolling(h, min_periods=1).sum().to_numpy()
                feats[f"fire_frp_sum_200km_{h}h"] = frp200.rolling(h, min_periods=1).sum().to_numpy()

        bearings = aligned.get("bearing_mean", pd.Series(np.nan, index=aligned.index)).to_numpy()
        frp_h = aligned["frp_sum"].to_numpy() if "frp_sum" in aligned.columns else np.zeros(n)
        dist_h = aligned.get("dist_mean", pd.Series(50.0, index=aligned.index)).fillna(50).to_numpy()
        upwind_count = np.zeros(n)
        upwind_frp_w = np.zeros(n)
        influence = np.zeros(n)
        weighted_500 = np.zeros(n)
        length_scale = 100.0
        for i in range(n):
            lo = max(0, i - 23)
            u_c = 0.0
            u_f = 0.0
            inf = 0.0
            w500 = 0.0
            for j in range(lo, i + 1):
                if frp_h[j] <= 0:
                    continue
                age = i - j
                td = float(time_decay_hours(np.array([age]), 12.0)[0])
                dd = float(distance_decay(np.array([dist_h[j]]), length_scale)[0])
                wind_factor = 1.0 / (1.0 + max(float(wspd[i]) if np.isfinite(wspd[i]) else 1.0, 0.0) / 5.0)
                up = False
                if np.isfinite(winds[i]) and np.isfinite(bearings[j]):
                    up = bool(is_upwind(winds[i], bearings[j], 45.0))
                if up:
                    u_c += 1.0
                    u_f += frp_h[j] * dd * td * wind_factor
                inf += frp_h[j] * dd * td * (0.3 + 0.7 * float(up)) * wind_factor
                w500 += frp_h[j] * dd * td * wind_factor * (0.3 + 0.7 * float(up))
            upwind_count[i] = u_c
            upwind_frp_w[i] = u_f
            influence[i] = inf
            weighted_500[i] = w500

        feats["upwind_fire_count_200km_24h"] = upwind_count
        feats["upwind_fire_frp_weighted_24h"] = upwind_frp_w
        feats[f"upwind_fire_count_{SOURCE_RADIUS_KM}km_24h"] = upwind_count
        feats[f"upwind_fire_frp_weighted_{SOURCE_RADIUS_KM}km_24h"] = upwind_frp_w
        feats[f"fire_frp_dist_wind_time_weighted_{SOURCE_RADIUS_KM}km_24h"] = weighted_500
        feats["fire_influence_index"] = influence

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
        "Added FIRMS active-fire features (coverage rows=%s / %s; regions=%s; source_radius=%skm).",
        int((out["firms_coverage_flag"] > 0).sum()),
        len(out),
        len(coverage_regions),
        SOURCE_RADIUS_KM,
    )
    return out


if __name__ == "__main__":
    download_stubble_season_fires()

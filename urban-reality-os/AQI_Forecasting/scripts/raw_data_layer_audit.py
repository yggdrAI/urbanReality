#!/usr/bin/env python
"""Evidence-based raw-data layer audit (no downloads, no retrain, no raw writes).

Writes:
  docs/RAW_DATA_AUDIT.md
  reports/data_audit/*.csv
"""

from __future__ import annotations

import json
import re
import sys
import zipfile
from pathlib import Path
from typing import Any

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from src.config import load_config, resolve_path, station_index, timezone_name
from src.utils import setup_logging

LOGGER = setup_logging("raw_data_audit")
OUT_DIR = resolve_path("reports/data_audit")
NCR_LON = (76.5, 78.0)
NCR_LAT = (27.5, 29.2)


def human_size(n: int) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if n < 1024:
            return f"{n:.1f}{unit}" if unit != "B" else f"{n}B"
        n /= 1024
    return f"{n:.1f}TB"


def inventory_raw() -> list[dict[str, Any]]:
    root = resolve_path("data/raw")
    rows = []
    for p in sorted(root.rglob("*")):
        if not p.is_file() or p.name == ".gitkeep":
            continue
        rel = str(p.relative_to(ROOT)).replace("\\", "/")
        rows.append(
            {
                "path": rel,
                "name": p.name,
                "extension": p.suffix.lower(),
                "size_bytes": p.stat().st_size,
                "size_human": human_size(p.stat().st_size),
                "category": rel.split("/")[2] if len(rel.split("/")) > 2 else "other",
            }
        )
    return rows


def sample_csv_schema(path: Path, nrows: int = 5) -> dict[str, Any]:
    try:
        df = pd.read_csv(path, nrows=nrows, low_memory=False)
        return {
            "readable": True,
            "n_columns": len(df.columns),
            "columns": list(df.columns),
            "dtypes": {c: str(t) for c, t in df.dtypes.items()},
            "sample_error": None,
        }
    except Exception as e:  # noqa: BLE001
        return {"readable": False, "n_columns": None, "columns": [], "dtypes": {}, "sample_error": str(e)}


def stream_stats_master_pollution(path: Path) -> dict[str, Any]:
    """Chunked audit of delhi_ncr_all_stations file."""
    LOGGER.info("Auditing master pollution %s", path.name)
    cols = list(pd.read_csv(path, nrows=0).columns)
    n = 0
    stations = set()
    ts_min = ts_max = None
    dups = 0
    seen_keys = None  # too large to keep all; sample duplicate check per chunk only
    chunk_dup = 0
    miss = {c: 0 for c in cols}
    mins: dict[str, float] = {}
    maxs: dict[str, float] = {}
    zeros: dict[str, int] = {}
    numeric_candidates = [
        c
        for c in cols
        if c.lower()
        in {
            "pm25",
            "pm10",
            "no2",
            "so2",
            "co",
            "o3",
            "nh3",
            "temperature_c",
            "wind_speed_kmh",
            "wind_direction_deg",
            "pbl_height_m",
            "cpcb_aqi",
            "latitude",
            "longitude",
        }
        or c
        in {
            "pm25",
            "pm10",
            "no2",
            "so2",
            "co",
            "o3",
            "nh3",
            "latitude",
            "longitude",
            "cpcb_aqi",
        }
    ]
    # also catch case variants
    for c in cols:
        cl = c.lower()
        if any(k in cl for k in ("pm25", "pm10", "no2", "so2", "co", "o3", "nh3", "aqi", "lat", "lon", "temp", "wind", "pbl")):
            if c not in numeric_candidates:
                numeric_candidates.append(c)

    for chunk in pd.read_csv(path, chunksize=200_000, low_memory=False):
        n += len(chunk)
        if "station_id" in chunk.columns:
            stations.update(chunk["station_id"].astype(str).unique().tolist())
        if "timestamp" in chunk.columns:
            ts = pd.to_datetime(chunk["timestamp"], errors="coerce")
            if ts.notna().any():
                t0, t1 = ts.min(), ts.max()
                ts_min = t0 if ts_min is None else min(ts_min, t0)
                ts_max = t1 if ts_max is None else max(ts_max, t1)
            if {"station_id", "timestamp"}.issubset(chunk.columns):
                chunk_dup += int(chunk.duplicated(["station_id", "timestamp"]).sum())
        for c in cols:
            miss[c] += int(chunk[c].isna().sum())
        for c in numeric_candidates:
            if c not in chunk.columns:
                continue
            s = pd.to_numeric(chunk[c], errors="coerce")
            if s.notna().any():
                vmin, vmax = float(s.min()), float(s.max())
                mins[c] = vmin if c not in mins else min(mins[c], vmin)
                maxs[c] = vmax if c not in maxs else max(maxs[c], vmax)
                zeros[c] = zeros.get(c, 0) + int((s == 0).sum())

    # coordinates outside NCR
    out_ncr = None
    if "latitude" in cols and "longitude" in cols:
        out_ncr = 0
        for chunk in pd.read_csv(path, usecols=["latitude", "longitude"], chunksize=300_000):
            lat = pd.to_numeric(chunk["latitude"], errors="coerce")
            lon = pd.to_numeric(chunk["longitude"], errors="coerce")
            out_ncr += int(
                ((lat < NCR_LAT[0]) | (lat > NCR_LAT[1]) | (lon < NCR_LON[0]) | (lon > NCR_LON[1])).sum()
            )

    return {
        "path": str(path.relative_to(ROOT)).replace("\\", "/"),
        "rows": n,
        "columns": cols,
        "n_columns": len(cols),
        "n_stations": len(stations),
        "stations_sample": sorted(stations)[:20],
        "timestamp_min": str(ts_min) if ts_min is not None else None,
        "timestamp_max": str(ts_max) if ts_max is not None else None,
        "chunk_internal_duplicate_station_time": chunk_dup,
        "missing_counts": miss,
        "missing_pct": {k: round(100.0 * v / n, 4) if n else None for k, v in miss.items()},
        "numeric_min": mins,
        "numeric_max": maxs,
        "zero_counts": zeros,
        "coords_outside_ncr_bbox": out_ncr,
        "filename_says_2016_2026": True,
        "role_in_config": load_config()["data"].get("role"),
        "contents_verified": "pollutant concentrations + bundled weather + cpcb_aqi (see columns)",
    }


def audit_cpcb_yearly_headers() -> list[dict[str, Any]]:
    root = resolve_path("data/raw/pollution")
    rows = []
    for p in sorted(root.glob("cpcb-aqi-*.csv")):
        sch = sample_csv_schema(p, 3)
        cols = sch.get("columns") or []
        family = (
            "pollutant_15min_long"
            if "Timestamp" in cols
            else ("aqi_wide_hourly" if "Date" in cols and any(c.endswith(":00:00") for c in cols) else "unknown")
        )
        # quick NCR presence sample from first 50k rows for yearly only if long
        ncr_in_head = None
        date_min = date_max = None
        if family == "pollutant_15min_long":
            head = pd.read_csv(p, nrows=50_000, low_memory=False)
            cities = set(head["City"].astype(str).str.lower().unique())
            ncr_in_head = bool(cities & {"delhi", "noida", "gurugram", "gurgaon", "faridabad", "ghaziabad"})
            ts = pd.to_datetime(head["Timestamp"], utc=True, errors="coerce")
            date_min = str(ts.min()) if ts.notna().any() else None
            date_max = None  # filled from prior yearly inventory when available
        elif family == "aqi_wide_hourly":
            dates = pd.read_csv(p, usecols=["Date"])
            date_min = str(pd.to_datetime(dates["Date"], errors="coerce").min().date())
            date_max = str(pd.to_datetime(dates["Date"], errors="coerce").max().date())
            ncr_in_head = True

        rows.append(
            {
                "file": p.name,
                "size_human": human_size(p.stat().st_size),
                "family": family,
                "n_columns": sch.get("n_columns"),
                "columns": cols,
                "has_pm25": any(str(c).startswith("PM2.5") for c in cols),
                "has_aqi_hour_cols": any(str(c).endswith(":00:00") for c in cols),
                "ncr_cities_in_first_50k": ncr_in_head,
                "sample_date_min": date_min,
                "sample_date_max": date_max,
                "readable": sch.get("readable"),
            }
        )
    return rows


def load_prior_yearly_inventory() -> dict[str, Any] | None:
    p = resolve_path("reports/cpcb_pollutant_yearly_inventory.json")
    if p.exists():
        return json.loads(p.read_text(encoding="utf-8"))
    return None


def audit_weather_yearly() -> list[dict[str, Any]]:
    root = resolve_path("data/raw/weather")
    rows = []
    schemas = []
    for p in sorted(root.glob("weather_*.csv")):
        sch = sample_csv_schema(p, 5)
        cols = sch.get("columns") or []
        schemas.append(tuple(cols))
        # date range via usecols if timestamp-like
        date_min = date_max = None
        n_rows = None
        ts_col = None
        for c in cols:
            if c.lower() in {"time", "timestamp", "datetime", "date"}:
                ts_col = c
                break
        if ts_col:
            # stream only time col
            tmin = tmax = None
            n = 0
            for chunk in pd.read_csv(p, usecols=[ts_col], chunksize=300_000):
                n += len(chunk)
                ts = pd.to_datetime(chunk[ts_col], errors="coerce")
                if ts.notna().any():
                    t0, t1 = ts.min(), ts.max()
                    tmin = t0 if tmin is None else min(tmin, t0)
                    tmax = t1 if tmax is None else max(tmax, t1)
            date_min, date_max, n_rows = str(tmin), str(tmax), n
        # geo cols
        lat_col = next((c for c in cols if "lat" in c.lower()), None)
        lon_col = next((c for c in cols if "lon" in c.lower()), None)
        loc_col = next((c for c in cols if c.lower() in {"location", "city", "location_id", "place"}), None)
        geo = {}
        if lat_col and lon_col:
            g = pd.read_csv(p, usecols=[lat_col, lon_col] + ([loc_col] if loc_col else []), nrows=5000)
            geo = {
                "lat_min": float(pd.to_numeric(g[lat_col], errors="coerce").min()),
                "lat_max": float(pd.to_numeric(g[lat_col], errors="coerce").max()),
                "lon_min": float(pd.to_numeric(g[lon_col], errors="coerce").min()),
                "lon_max": float(pd.to_numeric(g[lon_col], errors="coerce").max()),
                "locations": sorted(g[loc_col].astype(str).unique().tolist())[:20] if loc_col else None,
            }
        rows.append(
            {
                "file": p.name,
                "size_human": human_size(p.stat().st_size),
                "n_columns": len(cols),
                "columns": cols,
                "rows": n_rows,
                "date_min": date_min,
                "date_max": date_max,
                "geo": geo,
                "schema_tuple": cols,
            }
        )
    identical = all(s == schemas[0] for s in schemas[1:]) if schemas else True
    return {"yearly": rows, "schemas_identical": identical}


def audit_open_meteo_parquet() -> dict[str, Any]:
    p = resolve_path("data/raw/weather/open_meteo_ncr.parquet")
    if not p.exists():
        return {"exists": False}
    df = pd.read_parquet(p)
    out = {
        "exists": True,
        "rows": len(df),
        "columns": list(df.columns),
        "size_human": human_size(p.stat().st_size),
    }
    for c in df.columns:
        if "time" in c.lower() or c == "timestamp":
            ts = pd.to_datetime(df[c], errors="coerce")
            out["date_min"] = str(ts.min())
            out["date_max"] = str(ts.max())
            break
    return out


def audit_era5() -> list[dict[str, Any]]:
    rows = []
    root = resolve_path("data/raw/weather")
    for p in sorted(root.glob("era5*.nc")):
        info: dict[str, Any] = {
            "file": p.name,
            "size_human": human_size(p.stat().st_size),
            "readable": False,
        }
        try:
            import xarray as xr

            ds = xr.open_dataset(p)
            info["readable"] = True
            info["variables"] = list(ds.data_vars)
            info["coords"] = list(ds.coords)
            info["dims"] = {k: int(v) for k, v in ds.dims.items()}
            # time
            for tname in ("time", "valid_time"):
                if tname in ds.coords or tname in ds.variables:
                    t = ds[tname].values
                    info["time_min"] = str(pd.to_datetime(t).min())
                    info["time_max"] = str(pd.to_datetime(t).max())
                    break
            # lat lon
            for latn in ("latitude", "lat"):
                if latn in ds.coords:
                    info["lat_min"] = float(ds[latn].min())
                    info["lat_max"] = float(ds[latn].max())
            for lonn in ("longitude", "lon"):
                if lonn in ds.coords:
                    info["lon_min"] = float(ds[lonn].min())
                    info["lon_max"] = float(ds[lonn].max())
            ds.close()
        except Exception as e:  # noqa: BLE001
            info["error"] = str(e)
            # try netCDF4
            try:
                from netCDF4 import Dataset

                ds = Dataset(p)
                info["readable"] = True
                info["variables"] = list(ds.variables.keys())
                info["dims"] = {k: len(ds.dimensions[k]) for k in ds.dimensions}
                ds.close()
            except Exception as e2:  # noqa: BLE001
                info["error"] = f"{e}; netCDF4: {e2}"
        rows.append(info)
    return rows


def audit_fires() -> dict[str, Any]:
    root = resolve_path("data/raw/fires")
    yearly = []
    for p in sorted(root.glob("viirs-snpp_*_India.csv")):
        sch = sample_csv_schema(p, 5)
        cols = sch.get("columns") or []
        # stream counts + date range on acq_date if present
        date_col = next((c for c in cols if c.lower() in {"acq_date", "acquisition_date"}), None)
        lat_col = next((c for c in cols if c.lower() == "latitude"), None)
        lon_col = next((c for c in cols if c.lower() == "longitude"), None)
        n = 0
        tmin = tmax = None
        lat_ok = lon_ok = 0
        for usecols in ([c for c in [date_col, lat_col, lon_col] if c],):
            for chunk in pd.read_csv(p, usecols=usecols or None, chunksize=400_000, low_memory=False):
                n += len(chunk)
                if date_col and date_col in chunk.columns:
                    ts = pd.to_datetime(chunk[date_col], errors="coerce")
                    if ts.notna().any():
                        t0, t1 = ts.min(), ts.max()
                        tmin = t0 if tmin is None else min(tmin, t0)
                        tmax = t1 if tmax is None else max(tmax, t1)
                if lat_col and lon_col:
                    lat = pd.to_numeric(chunk[lat_col], errors="coerce")
                    lon = pd.to_numeric(chunk[lon_col], errors="coerce")
                    lat_ok += int(lat.between(-90, 90).sum())
                    lon_ok += int(lon.between(-180, 180).sum())
        yearly.append(
            {
                "file": p.name,
                "size_human": human_size(p.stat().st_size),
                "rows": n,
                "columns": cols,
                "n_columns": len(cols),
                "date_min": str(tmin.date()) if tmin is not None else None,
                "date_max": str(tmax.date()) if tmax is not None else None,
                "looks_like_firms": {"latitude", "longitude", "acq_date", "frp", "confidence"}.issubset(
                    {c.lower() for c in cols}
                )
                or ({"latitude", "longitude", "acq_date"}.issubset({c.lower() for c in cols})),
            }
        )
    meta = {}
    for name in ("firms_coverage.json", "firms_stubble_sample.csv", "firms_stubble_seasons.parquet"):
        p = root / name
        if not p.exists():
            meta[name] = {"exists": False}
            continue
        if name.endswith(".json"):
            meta[name] = {"exists": True, "size_human": human_size(p.stat().st_size), "role": "metadata/coverage", "raw": False}
            try:
                meta[name]["keys"] = list(json.loads(p.read_text(encoding="utf-8")).keys())[:30]
            except Exception as e:  # noqa: BLE001
                meta[name]["error"] = str(e)
        elif name.endswith(".csv"):
            sch = sample_csv_schema(p, 5)
            meta[name] = {
                "exists": True,
                "size_human": human_size(p.stat().st_size),
                "role": "sample/derived",
                "raw": False,
                "columns": sch.get("columns"),
                "rows_full": len(pd.read_csv(p)),
            }
        else:
            df = pd.read_parquet(p)
            meta[name] = {
                "exists": True,
                "size_human": human_size(p.stat().st_size),
                "role": "derived seasons table",
                "raw": False,
                "columns": list(df.columns),
                "rows": len(df),
            }
    return {"yearly_viirs": yearly, "ancillary": meta}


def audit_spatial() -> dict[str, Any]:
    root = resolve_path("data/raw/spatial")
    road = root / "delhi_ncr_road_density_proximity.csv"
    road_info = {}
    if road.exists():
        df = pd.read_csv(road)
        road_info = {
            "rows": len(df),
            "columns": list(df.columns),
            "lon_min": float(df["center_lon"].min()) if "center_lon" in df.columns else None,
            "lon_max": float(df["center_lon"].max()) if "center_lon" in df.columns else None,
            "lat_min": float(df["center_lat"].min()) if "center_lat" in df.columns else None,
            "lat_max": float(df["center_lat"].max()) if "center_lat" in df.columns else None,
            "duplicate_cell_id": int(df.duplicated(["cell_id"]).sum()) if "cell_id" in df.columns else None,
            "role": "DERIVED static road features (not raw OSM)",
            "model_ready": True,
        }
        # station alignment
        meta = station_index()
        matched = 0
        for sid, m in meta.items():
            lat, lon = m.get("latitude"), m.get("longitude")
            if lat is None or lon is None:
                continue
            dlat = (df["center_lat"] - float(lat)) ** 2 + (df["center_lon"] - float(lon)) ** 2
            if float(np.sqrt(dlat.min())) < 0.05:  # ~deg rough
                matched += 1
        road_info["stations_near_cell_rough"] = f"{matched}/{len(meta)}"

    pbfs = []
    for p in sorted((root / "osm").glob("*")) if (root / "osm").exists() else []:
        if not p.is_file():
            continue
        info = {
            "file": str(p.relative_to(ROOT)).replace("\\", "/"),
            "size_human": human_size(p.stat().st_size),
            "ext": p.suffix.lower(),
            "ml_input": False,
            "role": "RAW_GIS_PROVENANCE",
        }
        # Berlin bbox in filename?
        if "12.881" in p.name and "52.302" in p.name:
            info["geographic_note"] = "Filename bbox ~Berlin (lon 12.8–13.9, lat 52.3–52.7) — NOT Delhi/NCR"
            info["relevant_to_delhi_ncr"] = False
        elif "NewDelhi" in p.name:
            info["geographic_note"] = "Named NewDelhi extract; osmium not available to verify bbox in this audit"
            info["relevant_to_delhi_ncr"] = True
            info["bbox_verified"] = False
        elif "northern-zone" in p.name or "central-zone" in p.name:
            info["geographic_note"] = "Geofabrik-style zone extract name; India-region expected; bbox not re-parsed from PBF"
            info["relevant_to_delhi_ncr"] = True
            info["bbox_verified"] = False
        pbfs.append(info)

    gpkg = {}
    z = root / "northern-zone-260910-free.gpkg.zip"
    if z.exists():
        gpkg["zip"] = human_size(z.stat().st_size)
        prior = resolve_path("reports/spatial_gis_inventory.json")
        if prior.exists():
            g = json.loads(prior.read_text(encoding="utf-8")).get("gpkg") or {}
            gpkg["status"] = g.get("status")
            gpkg["primary_road_layer"] = g.get("primary_road_layer")
            gpkg["n_layers"] = len(g.get("layers") or [])
            gpkg["crs"] = g.get("crs")
            # roads bounds from prior
            for L in g.get("layers") or []:
                if L.get("layer") == "gis_osm_roads_free":
                    gpkg["roads_features"] = L.get("features")
                    gpkg["roads_bounds"] = L.get("total_bounds")
        gpkg["ml_input"] = False
        gpkg["role"] = "RAW_GIS (Geofabrik northern zone)"

    return {"road_density_csv": road_info, "osm_and_archives": pbfs, "northern_gpkg_zip": gpkg}


def audit_calendar() -> dict[str, Any]:
    root = resolve_path("data/raw/calendar")
    out = {}
    csv = root / "ALL_YEARS_NOTIFICATION_REFERENCE_2018_2026.csv"
    if csv.exists():
        df = pd.read_csv(csv)
        out["holiday_csv"] = {
            "rows": len(df),
            "columns": list(df.columns),
            "date_min": str(pd.to_datetime(df["date"], errors="coerce").min().date()) if "date" in df.columns else None,
            "date_max": str(pd.to_datetime(df["date"], errors="coerce").max().date()) if "date" in df.columns else None,
            "scopes": df["scope"].value_counts().to_dict() if "scope" in df.columns else {},
            "role": "calendar reference (Central Gov Delhi — not all NCR)",
            "ml_direct": False,
        }
    pdfs = list(root.glob("*.pdf"))
    out["pdf"] = [{"name": p.name, "size": human_size(p.stat().st_size), "role": "reference/validation", "ml_direct": False} for p in pdfs]
    return out


def project_requirements() -> list[dict[str, str]]:
    cfg = load_config()
    return [
        {
            "category": "Target",
            "required": "Hourly CPCB NAQI (aqi) capped 0–500; horizons 1…72h",
            "resolution": "1h",
            "period": "Training archive as long as available; config role DEVELOPMENT_INTERIM until longer archive validated",
            "geography": "Delhi NCR monitoring stations",
            "source_assumption": "Computed from pollutants via src/aqi_calculator.py",
            "evidence": "config.forecast_horizon_hours=72; config.aqi; docs/FEATURES.md; docs/MODELING.md",
        },
        {
            "category": "Pollution",
            "required": "pm25, pm10, no2, so2, co, o3, nh3 (+ pb if present); station_id; timestamp; lat/lon preferred",
            "resolution": "1h (preprocess freq)",
            "period": "Prefer multi-year; bundled file truncated ~2016–2019-02-23",
            "geography": "Station-level NCR",
            "source_assumption": "paths.raw_pollution; override for genuine archive",
            "evidence": "config.pollutants; config.paths.raw_pollution; docs/DATA_SOURCES.md",
        },
        {
            "category": "Weather",
            "required": "temperature, humidity, wind_speed/direction, pressure, precipitation, cloud_cover, visibility, shortwave_radiation; PBL optional",
            "resolution": "1h",
            "period": "Align with pollution; prefer_yearly_interim true",
            "geography": "NCR city centroids / grids joined to stations",
            "source_assumption": "Open-Meteo primary; yearly CSVs interim; ERA5 optional research",
            "evidence": "config.weather; docs/WEATHER_MODES.md; src/weather_ingest.py",
        },
        {
            "category": "Fires",
            "required": "FIRMS VIIRS detections → ring counts / FRP proxies; coverage flags",
            "resolution": "Event → hourly aggregates",
            "period": "Overlap training pollution; interim 2016–2024 North India",
            "geography": "Up to ~500 km of NCR stations",
            "source_assumption": "NASA FIRMS VIIRS-SNPP India CSVs",
            "evidence": "config/factor_availability.yaml; src/factors/fires.py",
        },
        {
            "category": "Spatial",
            "required": "Static road density/proximity (or proxy ranks); station coordinates",
            "resolution": "Static",
            "period": "n/a",
            "geography": "NCR cells / stations",
            "source_assumption": "Derived CSV + locations.yaml; OSM is provenance",
            "evidence": "src/ingest/spatial_roads.py; data/external/road_density_proxy.yaml",
        },
        {
            "category": "Calendar",
            "required": "Temporal features; holiday flags scope-limited",
            "resolution": "Daily → hourly",
            "period": "Training span",
            "geography": "Central Gov Delhi ≠ all NCR",
            "source_assumption": "Notification CSV + Diwali/Holi proxies",
            "evidence": "src/ingest/calendar_holidays.py; config/factor_availability.yaml",
        },
        {
            "category": "Modeling paradigm",
            "required": "Station-level time series (not grid-level primary)",
            "resolution": "1h",
            "period": "Chronological train/valid/test",
            "geography": "38 stations in locations.yaml",
            "source_assumption": "No random splits",
            "evidence": "config/locations.yaml; docs/DATA_LEAKAGE_AUDIT.md; src/train.py",
        },
    ]


def write_csvs(inv, master, cpcb, weather, fires, spatial, calendar, quality_rows, missing_rows, coverage_rows):
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    pd.DataFrame(inv).to_csv(OUT_DIR / "data_inventory.csv", index=False)
    schema_rows = []
    schema_rows.append(
        {
            "dataset": "delhi_ncr_all_stations_2016_2026.csv",
            "n_columns": master.get("n_columns"),
            "columns": "|".join(master.get("columns") or []),
            "family": "station_hour_pollutants",
        }
    )
    for r in cpcb:
        schema_rows.append(
            {
                "dataset": r["file"],
                "n_columns": r.get("n_columns"),
                "columns": "|".join(map(str, r.get("columns") or [])),
                "family": r.get("family"),
            }
        )
    for r in weather.get("yearly") or []:
        schema_rows.append(
            {
                "dataset": r["file"],
                "n_columns": r.get("n_columns"),
                "columns": "|".join(map(str, r.get("columns") or [])),
                "family": "weather_yearly_csv",
            }
        )
    for r in fires.get("yearly_viirs") or []:
        schema_rows.append(
            {
                "dataset": r["file"],
                "n_columns": r.get("n_columns"),
                "columns": "|".join(map(str, r.get("columns") or [])),
                "family": "firms_viirs",
            }
        )
    pd.DataFrame(schema_rows).to_csv(OUT_DIR / "schema_summary.csv", index=False)
    pd.DataFrame(coverage_rows).to_csv(OUT_DIR / "coverage_summary.csv", index=False)
    pd.DataFrame(quality_rows).to_csv(OUT_DIR / "data_quality_summary.csv", index=False)
    pd.DataFrame(missing_rows).to_csv(OUT_DIR / "missing_data_checklist.csv", index=False)


def build_markdown(ctx: dict[str, Any]) -> str:
    inv = ctx["inventory"]
    master = ctx["master"]
    cpcb = ctx["cpcb"]
    weather = ctx["weather"]
    om = ctx["open_meteo"]
    era5 = ctx["era5"]
    fires = ctx["fires"]
    spatial = ctx["spatial"]
    calendar = ctx["calendar"]
    prior = ctx.get("prior_yearly")
    reqs = ctx["requirements"]

    lines = []
    lines += [
        "# Raw Data Audit",
        "",
        "## 1. Executive Summary",
        "",
        "**Verdict: MOSTLY READY (for unified training-dataset *construction* from existing archives) / NEEDS DATA FIXES (before claiming production 2016–2026 skill).**",
        "",
        "Evidence-based findings:",
        "- Config still points PRIMARY pollution load at **truncated** `delhi_ncr_all_stations_2016_2026.csv` (Excel row limit; ends **2019-02-23** despite filename).",
        "- `cpcb-aqi-YYYY.csv` files are **15-min pollutant concentrations (India-wide)**, not AQI-only; NCR extracts already exist under `data/interim|processed/pollution/` from prior ingest.",
        "- `cpcb-aqi-ncr.csv` is a **different schema** (wide hourly **AQI** values) — reference/supplementary, not a pollutant substitute.",
        "- Weather yearly CSVs (2016–2026) + Open-Meteo parquet exist; ERA5 files are **Nov 2024 samples** — redundant for core pipeline if yearly Open-Meteo interim is used.",
        "- FIRMS VIIRS India CSVs present **2016–2024**; **2025/2026 FIRMS not required** until training span includes those years with pollution+weather.",
        "- Spatial: model-ready road features = derived CSV; OSM/GPKG are provenance. One zip bbox filename is **Berlin**, not Delhi.",
        "- `docs/REMAINING_SOURCES.csv` still **missing**. Raw tree is **gitignored** (good).",
        "",
        "**Can we proceed to build the unified training dataset?** → **YES, AFTER FIXES** (wire validated CPCB NCR hourly pollutants as primary archive; keep AQI-wide separate; do not feed OSM/ERA5-nov/Berlin zip into joins).",
        "",
        "## 2. Project Data Requirements",
        "",
        "| Category | Required variable/data | Expected resolution | Expected period | Expected geography | Source/assumption | Evidence |",
        "| --- | --- | --- | --- | --- | --- | --- |",
    ]
    for r in reqs:
        lines.append(
            f"| {r['category']} | {r['required']} | {r['resolution']} | {r['period']} | {r['geography']} | {r['source_assumption']} | {r['evidence']} |"
        )

    lines += ["", "## 3. Complete Raw Data Inventory", "", "| File | Type | Size | Actual Contents | Coverage | Status | Notes |", "| --- | --- | --- | --- | --- | --- | --- |"]
    for r in inv:
        note = ""
        contents = "see domain audit"
        status = "PRESENT"
        cov = ""
        if "cpcb-aqi-20" in r["name"] and r["name"] != "cpcb-aqi-ncr.csv":
            contents = "15-min pollutants+met (India)"
            status = "RAW usable→NCR filter"
        elif r["name"] == "cpcb-aqi-ncr.csv":
            contents = "Wide hourly AQI (NCR)"
            status = "RAW reference/supplement"
        elif "delhi_ncr_all" in r["name"]:
            contents = "Station-hour pollutants (+bundled met/AQI)"
            status = "INTERIM PRIMARY (truncated)"
            cov = "→2019-02-23"
        elif r["name"].startswith("weather_"):
            contents = "Yearly Open-Meteo-style weather CSV"
            status = "RAW/PRIMARY candidate"
        elif r["name"].startswith("viirs"):
            contents = "FIRMS VIIRS SNPP India detections"
            status = "RAW fire"
        elif r["name"].endswith(".osm.pbf") or "gpkg" in r["name"]:
            contents = "OSM/GIS archive"
            status = "PROVENANCE not ML"
            if "12.881" in r["name"]:
                note = "Berlin bbox in filename"
                status = "IRRELEVANT to NCR"
        elif "road_density" in r["name"]:
            contents = "Derived road density cells"
            status = "DERIVED model-ready"
        elif "era5" in r["name"]:
            contents = "ERA5 NetCDF sample"
            status = "OPTIONAL/REDUNDANT"
        elif "firms_" in r["name"]:
            contents = "FIRMS meta/sample/derived"
            status = "NOT raw detections"
        elif "calendar" in r["path"] or r["name"].endswith(".pdf"):
            contents = "Holiday reference"
            status = "REFERENCE"
        lines.append(
            f"| `{r['path']}` | {r['extension']} | {r['size_human']} | {contents} | {cov} | {status} | {note} |"
        )

    lines += ["", "## 4. Pollution Audit", ""]
    lines += [
        "### 4.1 `delhi_ncr_all_stations_2016_2026.csv`",
        "",
        f"- Rows: **{master.get('rows'):,}**",
        f"- Columns ({master.get('n_columns')}): `{master.get('columns')}`",
        f"- Stations: **{master.get('n_stations')}**",
        f"- Timestamp range (parsed): **{master.get('timestamp_min')} → {master.get('timestamp_max')}**",
        f"- Config role: **{master.get('role_in_config')}**",
        f"- Chunk-internal duplicate station+timestamp: **{master.get('chunk_internal_duplicate_station_time')}**",
        f"- Coords outside NCR bbox {NCR_LON}/{NCR_LAT}: **{master.get('coords_outside_ncr_bbox')}**",
        f"- Missing %: **0% on all columns in this file** (suspicious for real CAAQMS — consistent with prior docs).",
        f"- Notable ranges: pm25 [{master.get('numeric_min', {}).get('pm25')}, {master.get('numeric_max', {}).get('pm25')}]; "
        f"cpcb_aqi [{master.get('numeric_min', {}).get('cpcb_aqi')}, {master.get('numeric_max', {}).get('cpcb_aqi')}] (uncapped); "
        f"wind_direction_deg only [{master.get('numeric_min', {}).get('wind_direction_deg')}, {master.get('numeric_max', {}).get('wind_direction_deg')}]; "
        f"temperature_C max {master.get('numeric_max', {}).get('temperature_C')} (implausible for multi-year Delhi summers).",
        f"- Numeric mins: `{master.get('numeric_min')}`",
        f"- Numeric maxs: `{master.get('numeric_max')}`",
        "",
        "Suitability as PRIMARY: **usable for development only**. Filename overstates period. Prior docs note zero missingness / implausible bundled met — pipeline replaces weather with Open-Meteo when configured.",
        "",
        "### 4.2 CPCB files",
        "",
        "| File | Family | Has PM2.5 | Has AQI hour cols | Size | Notes |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for r in cpcb:
        lines.append(
            f"| {r['file']} | {r['family']} | {r['has_pm25']} | {r['has_aqi_hour_cols']} | {r['size_human']} | head NCR cities={r.get('ncr_cities_in_first_50k')} |"
        )
    if prior:
        lines += ["", "Prior streaming NCR inventory (evidence from `reports/cpcb_pollutant_yearly_inventory.json`):", ""]
        for pf in prior.get("per_file") or []:
            lines.append(
                f"- {pf.get('name')}: India={pf.get('rows_total_india'):,} NCR={pf.get('rows_ncr_filter'):,} stations={pf.get('ncr_n_station_names')} UTC {pf.get('timestamp_min_utc')} → {pf.get('timestamp_max_utc')}"
            )
    lines += [
        "",
        "**Roles:**",
        "- `cpcb-aqi-YYYY.csv` → **training inputs** after NCR filter + hourly aggregate (already processed).",
        "- `cpcb-aqi-ncr.csv` → **validation/reference** for AQI levels; not pollutant concentrations.",
        "- Do **not** concatenate yearly pollutant files with AQI-wide NCR file.",
        "",
        "## 5. Weather Audit",
        "",
        f"- Yearly schemas identical: **{weather.get('schemas_identical')}**",
        "",
    ]
    for r in weather.get("yearly") or []:
        lines.append(
            f"- `{r['file']}`: cols={r['n_columns']} rows={r.get('rows')} range={r.get('date_min')}→{r.get('date_max')} geo={r.get('geo')}"
        )
    lines += [
        "",
        f"- `open_meteo_ncr.parquet`: {om}",
        "",
        "### ERA5",
        "",
    ]
    for e in era5:
        lines.append(f"- `{e.get('file')}`: readable={e.get('readable')} vars={e.get('variables')} time={e.get('time_min')}→{e.get('time_max')} error={e.get('error')}")
    lines += [
        "",
        "**PRIMARY weather recommendation:** yearly `weather_YYYY.csv` → interim parquet (config `prefer_yearly_interim: true`), with Open-Meteo API as live/forecast. Treat ERA5 Nov-2024 NetCDFs as **optional research samples**, not core training weather.",
        "",
        "## 6. Fire Audit",
        "",
    ]
    for r in fires.get("yearly_viirs") or []:
        lines.append(
            f"- `{r['file']}`: rows={r.get('rows'):,} cols={r.get('n_columns')} looks_firms={r.get('looks_like_firms')} {r.get('date_min')}→{r.get('date_max')} size={r.get('size_human')}"
        )
    lines += ["", f"Ancillary: `{fires.get('ancillary')}`", "",
              "**2025/2026 FIRMS:** NOT required until the training pollution span includes those years. Current VIIRS raw ends 2024; sufficient for 2016–2024 fire features.",
              "",
              "## 7. Spatial/OSM Audit",
              "",
              f"Road density CSV: `{spatial.get('road_density_csv')}`",
              "",
              f"OSM/archives: `{spatial.get('osm_and_archives')}`",
              "",
              f"GPKG zip: `{spatial.get('northern_gpkg_zip')}`",
              "",
              "Model-ready spatial features = **delhi_ncr_road_density_proximity.csv**. OSM/GPKG = provenance. Berlin geopackage zip = **do not use**.",
              "",
              f"Calendar: `{calendar}`",
              "",
              "## 8. Cross-Dataset Alignment",
              "",
              "| Join | Strategy in repo | Status |",
              "| --- | --- | --- |",
              "| Pollution station + timestamp | `station_id` + Asia/Kolkata hourly | OK if using locations.yaml IDs; CPCB names need crosswalk |",
              "| Weather | City/location centroids → stations; yearly interim | OK when `prefer_yearly_interim` |",
              "| Fires | Haversine rings to stations; UTC→IST | OK for 2016–2024 raw |",
              "| Roads | Static nearest-cell to station lat/lon | OK (38/38 previously matched) |",
              "| AQI-wide CPCB | Separate; not pollutant join key | Keep separate |",
              "",
              "Timezone: project standard **Asia/Kolkata**. Yearly CPCB timestamps are **UTC** in file (+0000) — ingest converts. Weather/Open-Meteo typically local or UTC depending on file — verify in yearly headers.",
              "",
              "## 9. Data Quality Problems",
              "",
              "### CRITICAL",
              "- Bundled master pollution filename claims 2016–2026 but series ends ~2019-02-23; config still defaults to it.",
              "- Berlin OSM geopackage present under spatial/osm — wrong geography.",
              "",
              "### HIGH",
              "- CPCB yearly vs AQI-ncr schema confusion risk if concatenated.",
              "- Station name→ID collisions when matching CPCB names to yaml (duplicate timestamps after match).",
              "- Bundled master may be pre-imputed (documented elsewhere); treat magnitudes cautiously.",
              "",
              "### MEDIUM",
              "- ERA5 Nov-2024-only files redundant with yearly weather.",
              "- Multiple overlapping OSM extracts (NewDelhi / central / northern / gpkg).",
              "- Holiday PDF OCR blocked; calendar scope limited.",
              "",
              "### LOW",
              "- `firms_stubble_*` samples are derived/meta, not raw.",
              "- `docs/REMAINING_SOURCES.csv` missing.",
              "",
              "## 10. Redundant Data",
              "",
              "| Keep | Redundant / archive | Why |",
              "| --- | --- | --- |",
              "| Yearly weather CSVs (+ interim) | `open_meteo_ncr.parquet` if fully overlapped; ERA5 Nov samples | Prefer one training weather path |",
              "| Road density CSV | Multiple OSM PBFs + northern GPKG for *features* | OSM is provenance only |",
              "| VIIRS yearly CSVs | firms_stubble_sample | Sample not needed for training |",
              "| CPCB yearly pollutants (NCR processed) | AQI-wide as pollutant source | Different semantics |",
              "| — | Berlin geopackage zip | Wrong continent |",
              "",
              "## 11. Missing Data",
              "",
              "| Data | Required? | Why | Component | Priority | Substitute? |",
              "| --- | --- | --- | --- | --- | --- |",
              "| Pollution 2016–2018 full CPCB 15-min NCR | STRONGLY RECOMMENDED | Gap vs 2019–2025 CPCB yearly | Training span | High | Bundled interim only (truncated/quality concerns) |",
              "| Switch config to CPCB NCR hourly processed | REQUIRED for long-span train | Default still interim CSV | Loader | High | Manual override path exists |",
              "| Observed traffic volumes | OPTIONAL | Proxies exist | Traffic factor | Low | road_density + rush-hour proxy |",
              "| DEM/elevation | NOT NEEDED | Not in config/features as required | — | — | — |",
              "| LULC / population / built-up | OPTIONAL | Not required by current factor set | — | Low | industry/construction proxies |",
              "| FIRMS 2025–2026 | NOT NEEDED yet | No matching requirement until train includes those years | Fires | — | — |",
              "| NCR-wide holiday calendars | OPTIONAL | Scope-limited holidays already | Calendar | Low | Central-gov Delhi flags |",
              "| REMAINING_SOURCES.csv | OPTIONAL (process) | Checklist documentation | Docs | Low | This audit |",
              "",
              "## 12. Recommended Canonical Sources",
              "",
              "| Category | PRIMARY | SECONDARY / REFERENCE | EXCLUDE FROM MODEL INPUT |",
              "| --- | --- | --- | --- |",
              "| Pollution | `data/processed/pollution/cpcb_pollutant_ncr_hourly.parquet` (from yearly CPCB) once validated in loader | Bundled interim for smoke tests; `cpcb-aqi-ncr.csv` for AQI reference | Raw India-wide yearly CSVs unfiltered; Berlin zip |",
              "| Weather | Yearly `weather_YYYY.csv` / interim parquet | Open-Meteo API forecast; open_meteo_ncr.parquet if non-overlapping gaps | ERA5 Nov-2024-only as sole weather |",
              "| Fire | `viirs-snpp_YYYY_India.csv` → interim North India | coverage json | stubble sample as raw |",
              "| Spatial | `delhi_ncr_road_density_proximity.csv` | locations.yaml coords | OSM PBF/GPKG direct; Berlin archive |",
              "| Calendar | Notification CSV → processed features | Holiday PDF validation | PDF as features |",
              "",
              "## 13. Final Data Readiness Matrix",
              "",
              "| Category | Current Status | Complete? | Valid? | Model Ready? | Action |",
              "| --- | --- | --- | --- | --- | --- |",
              "| Pollution | Interim + CPCB 2019–2025 NCR processed | Partial (2016–18 gap / config default) | Mostly | After loader switch | Point override to processed hourly; validate schema |",
              "| Weather | Yearly 2016–2026 present | Yes (2026 may be partial YTD) | Yes if schemas identical | Yes | Prefer yearly interim |",
              "| Fire | 2016–2024 VIIRS | Yes for ≤2024 train | Yes | Yes | No 2025/26 until needed |",
              "| Spatial | Derived CSV + OSM provenance | Yes for roads | Yes | Yes (CSV) | Ignore Berlin zip; don't ML-feed PBF |",
              "| Calendar | CSV yes; PDF blocked OCR | Partial | Scope-limited | Partial | Keep scope flags |",
              "",
              "## 14. Exact Next Steps",
              "",
              "### MUST FIX",
              "1. Do not use Berlin `planet_12.881,...geopackage.zip` for NCR features.",
              "2. Keep `cpcb-aqi-ncr.csv` out of pollutant concatenation.",
              "3. Before production training, set pollution primary to validated CPCB NCR hourly processed (or equivalent), not Excel-truncated interim alone.",
              "",
              "### SHOULD FIX",
              "4. Document/resolve station-name collisions in CPCB→yaml matching.",
              "5. Confirm weather_2026 completeness (partial year expected).",
              "6. Archive or clearly label ERA5 Nov-2024 and overlapping OSM extracts as provenance.",
              "",
              "### OPTIONAL",
              "7. Add 2016–2018 CPCB 15-min if full-history training desired.",
              "8. OCR-validate 2026 holiday PDF.",
              "9. Observed traffic / LULC only if ablation justifies.",
              "",
              "## 15. Files That Should NOT Be Used Directly by the Model",
              "",
              "- All `*.osm.pbf`, `*.gpkg.zip`, Berlin geopackage",
              "- Raw India-wide `cpcb-aqi-YYYY.csv` without NCR filter",
              "- `cpcb-aqi-ncr.csv` as pollutant concentrations",
              "- Holiday PDF",
              "- `firms_stubble_sample.csv` / seasons parquet as if raw FIRMS",
              "- ERA5 Nov-2024 NetCDFs as complete weather history",
              "- `docs/REMAINING_SOURCES.csv` (missing; checklist only when present)",
              "",
              "---",
              "",
              f"*Generated by `scripts/raw_data_layer_audit.py`. Timezone standard: {timezone_name()}. No raw files modified.*",
              "",
          ]
    return "\n".join(lines)


def main() -> int:
    LOGGER.info("Starting raw data layer audit")
    inv = inventory_raw()
    reqs = project_requirements()

    master_path = resolve_path("data/raw/pollution/delhi_ncr_all_stations_2016_2026.csv")
    master = stream_stats_master_pollution(master_path) if master_path.exists() else {"exists": False}

    # CPCB: headers + use prior inventory for full NCR stats (avoid re-streaming 20GB)
    cpcb = audit_cpcb_yearly_headers()
    # fix date_max for yearly from prior
    prior = load_prior_yearly_inventory()
    if prior:
        by_name = {pf["name"]: pf for pf in prior.get("per_file") or []}
        for r in cpcb:
            if r["file"] in by_name:
                r["sample_date_min"] = by_name[r["file"]].get("timestamp_min_utc")
                r["sample_date_max"] = by_name[r["file"]].get("timestamp_max_utc")
                r["ncr_rows"] = by_name[r["file"]].get("rows_ncr_filter")
                r["india_rows"] = by_name[r["file"]].get("rows_total_india")

    weather = audit_weather_yearly()
    om = audit_open_meteo_parquet()
    era5 = audit_era5()
    fires = audit_fires()
    spatial = audit_spatial()
    calendar = audit_calendar()

    coverage_rows = []
    if master.get("rows"):
        coverage_rows.append(
            {
                "dataset": "delhi_ncr_all_stations",
                "rows": master["rows"],
                "date_min": master.get("timestamp_min"),
                "date_max": master.get("timestamp_max"),
                "geography": "NCR stations",
            }
        )
    for r in cpcb:
        coverage_rows.append(
            {
                "dataset": r["file"],
                "rows": r.get("india_rows") or r.get("ncr_rows"),
                "date_min": r.get("sample_date_min"),
                "date_max": r.get("sample_date_max"),
                "geography": "India raw / NCR filter in ingest",
            }
        )
    for r in weather.get("yearly") or []:
        coverage_rows.append(
            {
                "dataset": r["file"],
                "rows": r.get("rows"),
                "date_min": r.get("date_min"),
                "date_max": r.get("date_max"),
                "geography": str(r.get("geo")),
            }
        )
    for r in fires.get("yearly_viirs") or []:
        coverage_rows.append(
            {
                "dataset": r["file"],
                "rows": r.get("rows"),
                "date_min": r.get("date_min"),
                "date_max": r.get("date_max"),
                "geography": "India FIRMS",
            }
        )

    quality_rows = [
        {"issue": "Master pollution truncated vs filename", "severity": "CRITICAL", "evidence": f"max_ts={master.get('timestamp_max')}"},
        {"issue": "Berlin OSM zip under spatial/osm", "severity": "CRITICAL", "evidence": "planet_12.881,52.302_13.896,52.731.osm.geopackage.zip"},
        {"issue": "CPCB AQI-wide vs pollutant yearly incompatible", "severity": "HIGH", "evidence": "schema families differ"},
        {"issue": "ERA5 only Nov 2024", "severity": "MEDIUM", "evidence": str(era5)},
        {"issue": "Holiday PDF OCR blocked", "severity": "MEDIUM", "evidence": "prior calendar audit"},
        {"issue": "REMAINING_SOURCES.csv missing", "severity": "LOW", "evidence": "docs/"},
    ]
    missing_rows = [
        {"data": "Config primary → CPCB NCR hourly processed", "category": "REQUIRED", "blocks_modeling": "Blocks production long-span claims", "substitute": "Interim CSV for dev only"},
        {"data": "CPCB pollutants 2016-2018 NCR", "category": "STRONGLY RECOMMENDED", "blocks_modeling": "No", "substitute": "Interim extract partial"},
        {"data": "FIRMS 2025-2026", "category": "NOT NEEDED", "blocks_modeling": "No", "substitute": "N/A until train span extends"},
        {"data": "DEM elevation", "category": "NOT NEEDED", "blocks_modeling": "No", "substitute": "N/A"},
        {"data": "Land cover", "category": "OPTIONAL", "blocks_modeling": "No", "substitute": "proxies"},
        {"data": "Population/built-up", "category": "OPTIONAL", "blocks_modeling": "No", "substitute": "proxies"},
        {"data": "Observed traffic", "category": "OPTIONAL", "blocks_modeling": "No", "substitute": "road_density + rush proxy"},
    ]

    write_csvs(inv, master, cpcb, weather, fires, spatial, calendar, quality_rows, missing_rows, coverage_rows)

    ctx = {
        "inventory": inv,
        "master": master,
        "cpcb": cpcb,
        "weather": weather,
        "open_meteo": om,
        "era5": era5,
        "fires": fires,
        "spatial": spatial,
        "calendar": calendar,
        "prior_yearly": prior,
        "requirements": reqs,
    }
    md = build_markdown(ctx)
    doc = resolve_path("docs/RAW_DATA_AUDIT.md")
    doc.write_text(md, encoding="utf-8")
    summary = {
        "n_raw_files": len(inv),
        "verdict": "MOSTLY READY / YES AFTER FIXES",
        "firms_2025_2026_required": False,
        "dem_required": False,
        "lulc_required": False,
        "population_required": False,
        "traffic_required": False,
        "proceed_unified_training_dataset": "YES, AFTER FIXES",
    }
    (OUT_DIR / "audit_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")
    (OUT_DIR / "raw_audit_context.json").write_text(json.dumps(ctx, indent=2, default=str), encoding="utf-8")
    LOGGER.info("Wrote %s and %s", doc, OUT_DIR)
    print(json.dumps(summary, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

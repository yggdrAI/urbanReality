"""Inspect OSM PBFs and GeoPackage (zipped) spatial sources — no ML feed-in."""

from __future__ import annotations

import json
import zipfile
from pathlib import Path
from typing import Any

from src.config import resolve_path
from src.utils import setup_logging

LOGGER = setup_logging("ingest.spatial_gis_inventory")


def spatial_raw_dir() -> Path:
    return resolve_path("data/raw/spatial")


def list_spatial_files() -> list[dict[str, Any]]:
    root = spatial_raw_dir()
    rows = []
    for p in sorted(root.rglob("*")):
        if not p.is_file():
            continue
        rows.append(
            {
                "path": str(p.relative_to(resolve_path("."))),
                "name": p.name,
                "size_mb": round(p.stat().st_size / 1e6, 3),
                "suffix": p.suffix.lower(),
            }
        )
    return rows


def inspect_gpkg_zip() -> dict[str, Any]:
    """northern-zone-260910-free.gpkg.zip — list archive + layers if extractable."""
    zpath = spatial_raw_dir() / "northern-zone-260910-free.gpkg.zip"
    result: dict[str, Any] = {
        "path": str(zpath),
        "exists": zpath.exists(),
        "role": "RAW_GIS_ARCHIVE",
        "ml_input": False,
        "raw_immutable": True,
    }
    if not zpath.exists():
        result["status"] = "MISSING"
        return result

    with zipfile.ZipFile(zpath, "r") as zf:
        names = zf.namelist()
        result["zip_members"] = names
        result["zip_n_members"] = len(names)
        gpkg_members = [n for n in names if n.lower().endswith(".gpkg")]
        result["gpkg_members"] = gpkg_members

    if not result.get("gpkg_members"):
        result["status"] = "ZIP_NO_GPKG_MEMBER"
        return result

    # Extract only to interim (do not modify raw zip)
    interim = resolve_path("data/interim/spatial")
    interim.mkdir(parents=True, exist_ok=True)
    member = result["gpkg_members"][0]
    target = interim / Path(member).name
    if not target.exists():
        with zipfile.ZipFile(zpath, "r") as zf:
            # extract member possibly nested
            info = zf.getinfo(member)
            with zf.open(info) as src, target.open("wb") as dst:
                while True:
                    buf = src.read(1024 * 1024)
                    if not buf:
                        break
                    dst.write(buf)
        LOGGER.info("Extracted GPKG member → %s", target)

    result["extracted_gpkg"] = str(target)
    result["extracted_size_mb"] = round(target.stat().st_size / 1e6, 3)

    # Layer inventory via pyogrio / geopandas
    try:
        import pyogrio

        layers = pyogrio.list_layers(target)
        # layers is ndarray of (name, geometry_type)
        layer_rows = []
        for row in layers:
            name = row[0]
            geom = row[1] if len(row) > 1 else None
            meta: dict[str, Any] = {"layer": name, "geometry_type": str(geom)}
            try:
                info = pyogrio.read_info(target, layer=name)
                meta["crs"] = info.get("crs")
                meta["features"] = info.get("features")
                fields = info.get("fields")
                dtypes = info.get("dtypes")
                # pyogrio may return numpy arrays — make JSON-safe
                meta["fields"] = [str(x) for x in list(fields)] if fields is not None else None
                meta["dtypes"] = [str(x) for x in list(dtypes)] if dtypes is not None else None
                if info.get("total_bounds") is not None:
                    meta["total_bounds"] = [float(x) for x in list(info["total_bounds"])]
            except Exception as exc:  # noqa: BLE001
                meta["info_error"] = str(exc)
            layer_rows.append(meta)
        result["layers"] = layer_rows
        result["status"] = "INSPECTED"
        roadish = []
        for L in layer_rows:
            n = str(L.get("layer", "")).lower()
            fields = [str(x).lower() for x in (L.get("fields") or [])]
            if any(k in n for k in ("road", "highway", "transport", "street", "rail")) or any(
                "highway" in f or f == "fclass" for f in fields
            ):
                if "road" in n or "rail" in n or "transport" in n:
                    roadish.append(L.get("layer"))
        result["road_like_layers"] = roadish
        result["primary_road_layer"] = "gis_osm_roads_free" if "gis_osm_roads_free" in [str(x) for x in roadish] else (roadish[0] if roadish else None)
        result["crs"] = "WGS 84 / CRS84 (lon/lat degrees)"
        result["usage_note"] = (
            "Geofabrik northern-zone free extract. Primary roads layer: gis_osm_roads_free "
            "(~1.89M LineStrings). Coverage bbox spans northern India — far larger than Delhi NCR. "
            "Do not feed whole GPKG into ML. Prefer existing delhi_ncr_road_density_proximity.csv "
            "for static station features unless regenerating density from this roads layer."
        )
    except Exception as exc:  # noqa: BLE001
        result["status"] = "LAYER_INSPECT_FAILED"
        result["error"] = str(exc)
    return result


def inspect_osm_pbfs() -> dict[str, Any]:
    osm_dir = spatial_raw_dir() / "osm"
    files = sorted(osm_dir.glob("*")) if osm_dir.exists() else []
    files += sorted(spatial_raw_dir().glob("*.osm.pbf"))
    try:
        import osmium  # noqa: F401

        osmium_ok = True
    except ImportError:
        osmium_ok = False

    rows = []
    excluded = []
    for p in files:
        if not p.is_file():
            continue
        # Berlin extract must never enter Delhi/NCR feature pipelines
        if "12.881" in p.name and "52.302" in p.name:
            excluded.append(
                {
                    "path": str(p),
                    "name": p.name,
                    "size_mb": round(p.stat().st_size / 1e6, 3),
                    "relevant_to_delhi_ncr": False,
                    "used_in_pipeline": False,
                    "reason": "Filename bbox is Berlin (Germany), not Delhi/NCR",
                }
            )
            continue
        if not (p.name.endswith(".osm.pbf") or p.name.endswith(".geopackage.zip") or p.suffix.lower() == ".zip"):
            if "osm" not in p.suffix.lower() and "pbf" not in p.name:
                continue
        if p.suffix.lower() not in {".pbf", ".zip"} and ".osm" not in p.name:
            continue
        rows.append(
            {
                "path": str(p),
                "name": p.name,
                "size_mb": round(p.stat().st_size / 1e6, 3),
                "role": "RAW_OSM_PBF",
                "ml_input": False,
                "regeneration_status": "READY_IF_OSMIUM" if osmium_ok else "BLOCKED_NO_OSMIUM",
            }
        )
    return {
        "osmium_available": osmium_ok,
        "pbfs": rows,
        "excluded_non_ncr": excluded,
        "notes": [
            "NewDelhi.osm.pbf — city extract (smaller)",
            "central-zone-260910.osm.pbf — Geofabrik-style central zone (large)",
            "northern-zone-260910.osm.pbf — northern zone extract",
            "planet_12.881,… geopackage.zip — EXCLUDED (Berlin bbox)",
            "Not interchangeable; coverage/date differ. Do not double-count into ML features.",
            "Existing derived CSV delhi_ncr_road_density_proximity.csv remains the usable static road feature source until OSM regen runs.",
        ],
    }


def write_spatial_gis_inventory() -> dict[str, Any]:
    report = {
        "files": list_spatial_files(),
        "gpkg": inspect_gpkg_zip(),
        "osm": inspect_osm_pbfs(),
        "road_density_csv": {
            "path": "data/raw/spatial/delhi_ncr_road_density_proximity.csv",
            "role": "DERIVED_STATIC_ROAD_FEATURES",
            "integrated": True,
            "note": "Already crosswalked via src/ingest/spatial_roads.py",
        },
    }
    reports = resolve_path("reports")
    reports.mkdir(parents=True, exist_ok=True)
    (reports / "spatial_gis_inventory.json").write_text(json.dumps(report, indent=2, default=str), encoding="utf-8")
    LOGGER.info("Wrote spatial GIS inventory")
    return report


if __name__ == "__main__":
    print(json.dumps(write_spatial_gis_inventory(), indent=2, default=str)[:4000])

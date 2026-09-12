"""Load YAML configuration, location metadata, and environment variables."""

from __future__ import annotations

import os
from functools import lru_cache
from pathlib import Path
from typing import Any

import yaml
from dotenv import load_dotenv

from src import PROJECT_ROOT

# Local AQI_Forecasting/.env first; then Urban Reality sibling envs for shared keys
# (e.g. OPENWEATHER_API_KEY) without overriding already-set values.
load_dotenv(PROJECT_ROOT / ".env")
for _extra in (
    PROJECT_ROOT.parent / ".env",
    PROJECT_ROOT.parent / "backend" / ".env",
    PROJECT_ROOT.parent / "server" / "src" / ".env",
):
    if _extra.exists():
        load_dotenv(_extra, override=False)


def _read_yaml(path: Path) -> dict[str, Any]:
    with path.open("r", encoding="utf-8") as fh:
        payload = yaml.safe_load(fh) or {}
    if not isinstance(payload, dict):
        raise ValueError(f"YAML at {path} must contain a mapping.")
    return payload


@lru_cache(maxsize=1)
def load_config(path: str | Path | None = None) -> dict[str, Any]:
    cfg_path = Path(path) if path else PROJECT_ROOT / "config" / "config.yaml"
    return _read_yaml(cfg_path)


@lru_cache(maxsize=1)
def load_locations(path: str | Path | None = None) -> dict[str, Any]:
    loc_path = Path(path) if path else PROJECT_ROOT / "config" / "locations.yaml"
    return _read_yaml(loc_path)


def project_path(*parts: str) -> Path:
    return PROJECT_ROOT.joinpath(*parts)


def resolve_path(relative: str | Path) -> Path:
    path = Path(relative)
    if not path.is_absolute():
        path = PROJECT_ROOT / path
    return path


def timezone_name() -> str:
    return str(load_config()["project"]["timezone"])


def env(name: str, default: str | None = None) -> str | None:
    value = os.getenv(name, default)
    if value is not None and value.strip() == "":
        return default
    return value


def station_index() -> dict[str, dict[str, Any]]:
    """Map station_id -> {name, latitude, longitude, location_id, location_name}."""
    locations = load_locations()["locations"]
    index: dict[str, dict[str, Any]] = {}
    for loc_id, loc in locations.items():
        for station in loc.get("stations", []):
            index[station["id"]] = {
                "station_id": station["id"],
                "station_name": station["name"],
                "latitude": station["latitude"],
                "longitude": station["longitude"],
                "location_id": loc_id,
                "location_name": loc["name"],
                "state": loc.get("state"),
            }
    return index


def location_centroids() -> dict[str, dict[str, Any]]:
    locations = load_locations()["locations"]
    return {
        loc_id: {
            "location_id": loc_id,
            "name": loc["name"],
            "latitude": loc["latitude"],
            "longitude": loc["longitude"],
            "state": loc.get("state"),
            "station_ids": [s["id"] for s in loc.get("stations", [])],
        }
        for loc_id, loc in locations.items()
    }


def location_for_station(station_id: str) -> str | None:
    meta = station_index().get(station_id)
    return None if meta is None else str(meta["location_id"])

"""As-of / forecast-vintage weather archive (training/serve parity infrastructure).

Does not retrain models. Does not modify production LightGBM.
"""

from __future__ import annotations

from functools import lru_cache
from typing import Any

import yaml

from src.config import resolve_path

CONFIG_REL = "config/historical_forecast_archive.yaml"
SCHEMA_VERSION = "1.1.0"

WEATHER_VALUE_COLS = (
    "temperature",
    "humidity",
    "dew_point",
    "precipitation",
    "pressure",
    "surface_pressure",
    "cloud_cover",
    "visibility",
    "wind_speed",
    "wind_direction",
    "wind_gusts",
    "shortwave_radiation",
)


@lru_cache(maxsize=1)
def load_archive_config() -> dict[str, Any]:
    path = resolve_path(CONFIG_REL)
    with path.open(encoding="utf-8") as fh:
        return yaml.safe_load(fh) or {}


def archive_path():
    cfg = load_archive_config()
    return resolve_path(cfg["paths"]["archive_parquet"])


def shards_dir():
    cfg = load_archive_config()
    return resolve_path(cfg["paths"]["shards_dir"])


def canonical_columns() -> list[str]:
    return list(load_archive_config().get("canonical_columns") or [])


def dedupe_keys() -> list[str]:
    return list(load_archive_config().get("dedupe_keys") or [])


# Lazy re-exports for convenience (avoid circular imports at module load of subpackages)
def plan_going_forward(*args, **kwargs):
    from src.weather_forecast_archive.collect import plan_going_forward as _f

    return _f(*args, **kwargs)


def collect_going_forward(*args, **kwargs):
    from src.weather_forecast_archive.collect import collect_going_forward as _f

    return _f(*args, **kwargs)


def provider_capability_report():
    from src.weather_forecast_archive.collect import provider_capability_report as _f

    return _f()


def coverage_report(*args, **kwargs):
    from src.weather_forecast_archive.coverage import coverage_report as _f

    return _f(*args, **kwargs)


def contract_document():
    from src.weather_forecast_archive.contract import contract_document as _f

    return _f()


__all__ = [
    "SCHEMA_VERSION",
    "WEATHER_VALUE_COLS",
    "archive_path",
    "shards_dir",
    "canonical_columns",
    "dedupe_keys",
    "load_archive_config",
    "plan_going_forward",
    "collect_going_forward",
    "provider_capability_report",
    "coverage_report",
    "contract_document",
]

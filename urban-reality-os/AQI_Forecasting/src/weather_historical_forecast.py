"""Historical weather-forecast clients (forecast-aware validation path).

Open-Meteo Previous Runs / Historical Forecast APIs provide as-of forecasts.
They do **not** cover the project's INTERIM pollution span (2016–2019-02-23):

- Previous Runs: typically from ~2024
- Historical Forecast archive: typically from ~2021

This module therefore:

1. Implements fetch helpers for when a modern pollution archive exists.
2. Probes API availability on a recent Delhi window (no fabricated payloads).
3. Writes an honest status report: UNAVAILABLE for INTERIM training alignment.

Never pretend archive reanalysis is a historical forecast.
"""

from __future__ import annotations

from datetime import date, timedelta
from typing import Any

import pandas as pd

from src.config import load_config, location_centroids, resolve_path
from src.data_collection import OPEN_METEO_HOURLY, _hourly_frame, _open_meteo_get
from src.utils import now_ist, save_json, setup_logging
from src.weather_modes import (
    WEATHER_MODE_HISTORICAL_FORECAST,
    WEATHER_MODE_HISTORICAL_OBSERVATION,
)

LOGGER = setup_logging("weather_hist_fc")

PREVIOUS_RUNS_URL = "https://previous-runs-api.open-meteo.com/v1/forecast"
HISTORICAL_FORECAST_URL = "https://historical-forecast-api.open-meteo.com/v1/forecast"


def fetch_previous_runs(
    location_id: str,
    start: str,
    end: str,
    *,
    lead_day: int = 1,
) -> pd.DataFrame:
    """Fetch Previous Runs series for a location (lead_day = 1 → issued ~24h earlier)."""
    cfg = load_config()
    centroids = location_centroids()
    if location_id not in centroids:
        raise KeyError(f"Unknown location '{location_id}'.")
    meta = centroids[location_id]
    # Map core variables to previous_dayN names where applicable
    base_vars = [
        "temperature_2m",
        "relative_humidity_2m",
        "dew_point_2m",
        "precipitation",
        "pressure_msl",
        "cloud_cover",
        "wind_speed_10m",
        "wind_direction_10m",
    ]
    if lead_day <= 0:
        hourly = ",".join(base_vars)
    else:
        hourly = ",".join(f"{v}_previous_day{lead_day}" for v in base_vars)

    payload = _open_meteo_get(
        PREVIOUS_RUNS_URL,
        {
            "latitude": meta["latitude"],
            "longitude": meta["longitude"],
            "start_date": start,
            "end_date": end,
            "hourly": hourly,
            "timezone": cfg["project"]["timezone"],
            "wind_speed_unit": "ms",
        },
    )
    frame = _hourly_frame_previous(payload, location_id, lead_day=lead_day)
    frame["weather_input_mode"] = WEATHER_MODE_HISTORICAL_FORECAST
    frame["forecast_lead_days"] = lead_day
    return frame


def _hourly_frame_previous(payload: dict[str, Any], location_id: str, lead_day: int) -> pd.DataFrame:
    hourly = payload.get("hourly") or {}
    if "time" not in hourly:
        return pd.DataFrame()
    frame = pd.DataFrame(hourly)
    from src.utils import ensure_ist

    frame["timestamp"] = ensure_ist(frame["time"])
    frame["location_id"] = location_id
    rename = {}
    suffix = "" if lead_day <= 0 else f"_previous_day{lead_day}"
    mapping = {
        f"temperature_2m{suffix}": "temperature",
        f"relative_humidity_2m{suffix}": "humidity",
        f"dew_point_2m{suffix}": "dew_point",
        f"precipitation{suffix}": "precipitation",
        f"pressure_msl{suffix}": "pressure",
        f"cloud_cover{suffix}": "cloud_cover",
        f"wind_speed_10m{suffix}": "wind_speed",
        f"wind_direction_10m{suffix}": "wind_direction",
    }
    frame = frame.rename(columns=mapping)
    keep = ["timestamp", "location_id", *mapping.values()]
    return frame[[c for c in keep if c in frame.columns]]


def fetch_historical_forecast(location_id: str, start: str, end: str) -> pd.DataFrame:
    """Historical Forecast API (same schema as live forecast; modern years only)."""
    cfg = load_config()
    centroids = location_centroids()
    if location_id not in centroids:
        raise KeyError(f"Unknown location '{location_id}'.")
    meta = centroids[location_id]
    payload = _open_meteo_get(
        HISTORICAL_FORECAST_URL,
        {
            "latitude": meta["latitude"],
            "longitude": meta["longitude"],
            "start_date": start,
            "end_date": end,
            "hourly": OPEN_METEO_HOURLY,
            "timezone": cfg["project"]["timezone"],
            "wind_speed_unit": "ms",
        },
    )
    frame = _hourly_frame(payload, location_id)
    frame["weather_input_mode"] = WEATHER_MODE_HISTORICAL_FORECAST
    return frame


def probe_forecast_aware_availability(location_id: str = "delhi") -> dict[str, Any]:
    """Probe recent API windows and compare to INTERIM pollution coverage."""
    cfg = load_config()
    pollution_end = "2019-02-23"
    pollution_start = "2016-01-01"
    today = date.today()
    # Short recent window for a live probe (no need for long downloads)
    probe_end = today - timedelta(days=3)
    probe_start = probe_end - timedelta(days=2)
    report: dict[str, Any] = {
        "generated_at": now_ist().isoformat(),
        "location_id": location_id,
        "interim_pollution_span": {"start": pollution_start, "end": pollution_end},
        "training_weather_mode_default": WEATHER_MODE_HISTORICAL_OBSERVATION,
        "apis": {},
        "alignment_with_interim_pollution": {
            "previous_runs": "UNAVAILABLE",
            "historical_forecast": "UNAVAILABLE",
            "reason": (
                "Open-Meteo Previous Runs (~2024+) and Historical Forecast (~2021+) "
                "do not overlap the INTERIM pollution extract ending 2019-02-23. "
                "Forecast-aware training/validation requires a modern pollution archive."
            ),
        },
        "recommendation": (
            "Keep training on historical_observation for the INTERIM extract. "
            "Use current_forecast at inference. When a post-2021 Delhi-NCR hourly "
            "archive is supplied, re-run this probe and train Model_fc with "
            "historical_forecast / previous_runs covariates."
        ),
    }

    # Probe previous runs
    try:
        frame = fetch_previous_runs(
            location_id,
            probe_start.isoformat(),
            probe_end.isoformat(),
            lead_day=1,
        )
        report["apis"]["previous_runs"] = {
            "status": "AVAILABLE" if not frame.empty else "EMPTY",
            "url": PREVIOUS_RUNS_URL,
            "probe_start": probe_start.isoformat(),
            "probe_end": probe_end.isoformat(),
            "n_rows": int(len(frame)),
            "columns": list(frame.columns),
        }
    except Exception as exc:  # noqa: BLE001
        report["apis"]["previous_runs"] = {
            "status": "ERROR",
            "url": PREVIOUS_RUNS_URL,
            "error": str(exc),
        }

    # Probe historical forecast
    try:
        frame = fetch_historical_forecast(
            location_id,
            probe_start.isoformat(),
            probe_end.isoformat(),
        )
        report["apis"]["historical_forecast"] = {
            "status": "AVAILABLE" if not frame.empty else "EMPTY",
            "url": HISTORICAL_FORECAST_URL,
            "probe_start": probe_start.isoformat(),
            "probe_end": probe_end.isoformat(),
            "n_rows": int(len(frame)),
            "columns": list(frame.columns),
        }
    except Exception as exc:  # noqa: BLE001
        report["apis"]["historical_forecast"] = {
            "status": "ERROR",
            "url": HISTORICAL_FORECAST_URL,
            "error": str(exc),
        }

    reports = resolve_path(cfg["paths"]["reports_dir"])
    reports.mkdir(parents=True, exist_ok=True)
    out = reports / "forecast_aware_weather_status.json"
    save_json(report, out)
    LOGGER.info("Wrote forecast-aware weather status → %s", out)
    return report


if __name__ == "__main__":
    probe_forecast_aware_availability()

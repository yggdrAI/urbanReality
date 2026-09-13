"""Train/serve weather contract for horizon forecasts (documentation + helpers)."""

from __future__ import annotations

from typing import Any

import pandas as pd

from src.weather_forecast_archive.schema import compute_lead_hours, to_utc


CONTRACT = {
    "pollution": "observations with timestamp <= forecast origin t",
    "observed_weather": "observations with timestamp <= t",
    "era5": "reanalysis as-of origin t only (never t+h)",
    "future_weather": "forecast issued/available at t for target t+h",
    "h12": {
        "forecast_origin": "t",
        "lead_hours": 12,
        "target_timestamp": "t + 12h",
        "forbidden": "observed weather at t+12 as W_future",
    },
}


def assert_h12_vintage_row(row: dict[str, Any] | pd.Series) -> None:
    origin = to_utc(row["forecast_origin"])
    target = to_utc(row["target_timestamp"])
    lead = float(row["lead_hours"])
    if origin > target:
        raise AssertionError("forecast_origin > target_timestamp")
    expected = compute_lead_hours(origin, target)
    if expected is None or abs(expected - lead) > 0.51:
        raise AssertionError(f"lead_hours mismatch: {lead} vs {expected}")
    if abs(lead - 12) > 0.51:
        raise AssertionError(f"not an h12 row: lead_hours={lead}")


def select_h12_vintage(
    archive: pd.DataFrame,
    *,
    station_id: str,
    forecast_origin,
) -> pd.Series | None:
    """Return the archive row for station at origin with lead_hours==12."""
    if archive.empty:
        return None
    origin = to_utc(forecast_origin)
    work = archive.copy()
    work["forecast_origin"] = to_utc(work["forecast_origin"])
    hit = work[
        (work["station_id"].astype(str) == str(station_id))
        & (work["forecast_origin"] == origin)
        & (pd.to_numeric(work["lead_hours"], errors="coerce") == 12)
    ]
    if hit.empty:
        return None
    return hit.iloc[0]


def contract_document() -> dict[str, Any]:
    return dict(CONTRACT)

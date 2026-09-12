"""Indian National Air Quality Index (CPCB NAQI) calculator.

Source: CPCB, "National Air Quality Index" (2014) and
https://cpcb.nic.in/National-Air-Quality-Index/

AQI is the maximum pollutant sub-index. Official publication requires at least
three pollutants including PM2.5 or PM10, and 16 hours of data for a 24-hour
average. This module implements the piecewise-linear sub-index formula and
those publication rules. Callers that pass instantaneous hourly concentrations
are computing a nowcast-style index, which is documented separately.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Mapping

import numpy as np
import pandas as pd

# Breakpoints: (BP_LO, BP_HI, I_LO, I_HI)
# Units: PM2.5/PM10/NO2/SO2/O3/NH3 µg/m³; CO mg/m³; Pb µg/m³.
# Last bin BP_HI is the CPCB "Severe" ceiling used to map onto 401–500.
BREAKPOINTS: dict[str, list[tuple[float, float, int, int]]] = {
    "pm25": [
        (0, 30, 0, 50),
        (31, 60, 51, 100),
        (61, 90, 101, 200),
        (91, 120, 201, 300),
        (121, 250, 301, 400),
        (251, 500, 401, 500),
    ],
    "pm10": [
        (0, 50, 0, 50),
        (51, 100, 51, 100),
        (101, 250, 101, 200),
        (251, 350, 201, 300),
        (351, 430, 301, 400),
        (431, 600, 401, 500),
    ],
    "no2": [
        (0, 40, 0, 50),
        (41, 80, 51, 100),
        (81, 180, 101, 200),
        (181, 280, 201, 300),
        (281, 400, 301, 400),
        (401, 600, 401, 500),
    ],
    "so2": [
        (0, 40, 0, 50),
        (41, 80, 51, 100),
        (81, 380, 101, 200),
        (381, 800, 201, 300),
        (801, 1600, 301, 400),
        (1601, 2000, 401, 500),
    ],
    "co": [
        (0.0, 1.0, 0, 50),
        (1.1, 2.0, 51, 100),
        (2.1, 10.0, 101, 200),
        (10.1, 17.0, 201, 300),
        (17.1, 34.0, 301, 400),
        (34.1, 50.0, 401, 500),
    ],
    "o3": [
        (0, 50, 0, 50),
        (51, 100, 51, 100),
        (101, 168, 101, 200),
        (169, 208, 201, 300),
        (209, 748, 301, 400),
        (749, 1000, 401, 500),
    ],
    "nh3": [
        (0, 200, 0, 50),
        (201, 400, 51, 100),
        (401, 800, 101, 200),
        (801, 1200, 201, 300),
        (1201, 1800, 301, 400),
        (1801, 2400, 401, 500),
    ],
    "pb": [
        (0.0, 0.5, 0, 50),
        (0.51, 1.0, 51, 100),
        (1.1, 2.0, 101, 200),
        (2.1, 3.0, 201, 300),
        (3.1, 3.5, 301, 400),
        (3.51, 5.0, 401, 500),
    ],
}

POLLUTANT_COLUMNS = {
    "pm25": "pm25",
    "pm10": "pm10",
    "no2": "no2",
    "so2": "so2",
    "co": "co",
    "o3": "o3",
    "nh3": "nh3",
    "pb": "pb",
}

AQI_CATEGORIES = [
    (0, 50, "Good", "#009966"),
    (51, 100, "Satisfactory", "#ffde33"),
    (101, 200, "Moderately Polluted", "#ff9933"),
    (201, 300, "Poor", "#cc0033"),
    (301, 400, "Very Poor", "#660099"),
    (401, 500, "Severe", "#7e0023"),
]


@dataclass(frozen=True)
class AQIResult:
    aqi: float | None
    category: str | None
    color: str | None
    dominant_pollutant: str | None
    sub_indices: dict[str, float]
    sufficient: bool
    capped: bool
    notes: str


def category_from_aqi(aqi: float | None) -> tuple[str | None, str | None]:
    if aqi is None or (isinstance(aqi, float) and np.isnan(aqi)):
        return None, None
    value = float(aqi)
    if value > 500:
        return "Severe", "#7e0023"
    for low, high, name, color in AQI_CATEGORIES:
        if low <= value <= high:
            return name, color
    return None, None


def _select_breakpoint(
    concentration: float, table: list[tuple[float, float, int, int]]
) -> tuple[float, float, int, int] | None:
    if np.isnan(concentration) or concentration < 0:
        return None
    for bp_lo, bp_hi, i_lo, i_hi in table:
        if concentration <= bp_hi:
            # Values that fall in the 1-unit CPCB gaps (e.g. 30.5 µg/m³ PM2.5)
            # are assigned to the next higher band.
            if concentration < bp_lo:
                return bp_lo, bp_hi, i_lo, i_hi
            return bp_lo, bp_hi, i_lo, i_hi
    return table[-1]


def sub_index(pollutant: str, concentration: float, cap: bool = True) -> float | None:
    """Piecewise linear CPCB sub-index for a single pollutant concentration."""
    key = pollutant.lower().replace(".", "").replace("_", "")
    if key == "pm2.5" or key == "pm2":
        key = "pm25"
    if key not in BREAKPOINTS:
        raise KeyError(f"Unsupported pollutant '{pollutant}'.")
    if concentration is None or (isinstance(concentration, float) and np.isnan(concentration)):
        return None
    conc = float(concentration)
    if conc < 0:
        return None
    table = BREAKPOINTS[key]
    band = _select_breakpoint(conc, table)
    if band is None:
        return None
    bp_lo, bp_hi, i_lo, i_hi = band
    if bp_hi == bp_lo:
        value = float(i_hi)
    else:
        # Ip = (I_HI - I_LO) / (BP_HI - BP_LO) * (Cp - BP_LO) + I_LO
        value = (i_hi - i_lo) / (bp_hi - bp_lo) * (conc - bp_lo) + i_lo
    if cap:
        value = min(max(value, 0.0), 500.0)
    return float(value)


def calculate_aqi(
    concentrations: Mapping[str, float | None],
    *,
    cap: bool = True,
    min_pollutants: int = 3,
    require_pm: bool = True,
) -> AQIResult:
    """Compute station AQI from a mapping of pollutant -> concentration."""
    sub: dict[str, float] = {}
    for name, value in concentrations.items():
        key = name.lower()
        if key not in BREAKPOINTS:
            continue
        if value is None or (isinstance(value, float) and np.isnan(value)):
            continue
        idx = sub_index(key, float(value), cap=False)
        if idx is None:
            continue
        sub[key] = idx

    notes: list[str] = []
    has_pm = ("pm25" in sub) or ("pm10" in sub)
    sufficient = len(sub) >= min_pollutants and (has_pm if require_pm else True)
    if len(sub) < min_pollutants:
        notes.append(f"Fewer than {min_pollutants} pollutants available.")
    if require_pm and not has_pm:
        notes.append("Neither PM2.5 nor PM10 available.")

    if not sub:
        return AQIResult(None, None, None, None, {}, False, cap, "No pollutant sub-indices.")

    dominant = max(sub, key=sub.get)
    raw = sub[dominant]
    capped_flag = cap and raw > 500
    aqi_value = min(raw, 500.0) if cap else raw
    if not sufficient:
        notes.append("AQI computed but CPCB publication rule not met.")
        category, color = category_from_aqi(aqi_value)
        return AQIResult(
            aqi=float(aqi_value),
            category=category,
            color=color,
            dominant_pollutant=dominant,
            sub_indices={k: (min(v, 500.0) if cap else v) for k, v in sub.items()},
            sufficient=False,
            capped=capped_flag,
            notes=" ".join(notes),
        )

    category, color = category_from_aqi(aqi_value)
    return AQIResult(
        aqi=float(aqi_value),
        category=category,
        color=color,
        dominant_pollutant=dominant,
        sub_indices={k: (min(v, 500.0) if cap else v) for k, v in sub.items()},
        sufficient=True,
        capped=capped_flag,
        notes=" ".join(notes) if notes else "OK",
    )


def aqi_from_row(row: Mapping[str, object], cap: bool = True) -> AQIResult:
    conc = {key: row.get(col) for key, col in POLLUTANT_COLUMNS.items() if col in row}
    numeric = {}
    for key, value in conc.items():
        try:
            numeric[key] = float(value) if value is not None and not pd.isna(value) else None
        except (TypeError, ValueError):
            numeric[key] = None
    return calculate_aqi(numeric, cap=cap)


def _sub_index_series(values: pd.Series, table: list[tuple[float, float, int, int]], cap: bool) -> pd.Series:
    result = pd.Series(np.nan, index=values.index, dtype="float64")
    conc = pd.to_numeric(values, errors="coerce")
    remaining = conc.notna() & (conc >= 0)
    for bp_lo, bp_hi, i_lo, i_hi in table:
        band = remaining & (conc <= bp_hi)
        denom = bp_hi - bp_lo if bp_hi != bp_lo else 1.0
        result.loc[band] = (i_hi - i_lo) / denom * (conc.loc[band] - bp_lo) + i_lo
        remaining = remaining & ~band
    if remaining.any():
        bp_lo, bp_hi, i_lo, i_hi = table[-1]
        denom = bp_hi - bp_lo if bp_hi != bp_lo else 1.0
        result.loc[remaining] = (i_hi - i_lo) / denom * (conc.loc[remaining] - bp_lo) + i_lo
    if cap:
        result = result.clip(0, 500)
    return result


def add_aqi_columns(df: pd.DataFrame, cap: bool = True, prefix: str = "") -> pd.DataFrame:
    """Vectorised CPCB AQI for a pollutant frame."""
    out = df.copy()
    sub_cols: dict[str, pd.Series] = {}
    for key, col in POLLUTANT_COLUMNS.items():
        if col not in out.columns:
            continue
        sub_cols[key] = _sub_index_series(out[col], BREAKPOINTS[key], cap=cap)
    if not sub_cols:
        out[f"{prefix}aqi"] = np.nan
        out[f"{prefix}aqi_category"] = None
        out[f"{prefix}dominant_pollutant"] = None
        out[f"{prefix}aqi_sufficient"] = False
        return out
    sub_df = pd.DataFrame(sub_cols)
    out[f"{prefix}aqi"] = sub_df.max(axis=1, skipna=True)
    # pandas raises on all-NA rows with idxmax(skipna=True); keep dominant as NA there
    dominant = pd.Series(pd.NA, index=sub_df.index, dtype="object")
    valid_dom = sub_df.notna().any(axis=1)
    if valid_dom.any():
        dominant.loc[valid_dom] = sub_df.loc[valid_dom].idxmax(axis=1, skipna=True)
    out[f"{prefix}dominant_pollutant"] = dominant
    present = sub_df.notna().sum(axis=1)
    has_pm = pd.Series(False, index=out.index)
    if "pm25" in sub_df.columns:
        has_pm = has_pm | sub_df["pm25"].notna()
    if "pm10" in sub_df.columns:
        has_pm = has_pm | sub_df["pm10"].notna()
    out[f"{prefix}aqi_sufficient"] = (present >= 3) & has_pm
    out[f"{prefix}aqi_category"] = pd.cut(
        out[f"{prefix}aqi"],
        bins=[-0.01, 50, 100, 200, 300, 400, 500],
        labels=["Good", "Satisfactory", "Moderately Polluted", "Poor", "Very Poor", "Severe"],
        include_lowest=True,
    ).astype("object")
    return out

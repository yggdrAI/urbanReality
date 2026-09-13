"""Value-gated atmospheric dispersion explanation from origin-time ERA5 features.

Does not claim single-variable causation. Only speaks when values support it.
"""

from __future__ import annotations

from typing import Any, Mapping


def _f(row: Mapping[str, Any], *keys: str) -> float | None:
    for k in keys:
        if k in row and row[k] is not None:
            try:
                v = float(row[k])
            except (TypeError, ValueError):
                continue
            if v == v:  # not NaN
                return v
    return None


def atmospheric_dispersion_explanation(row: Mapping[str, Any] | None) -> dict[str, Any]:
    """Return explanation payload for UI/API.

    Thresholds are conservative operational heuristics for Delhi NCR context:
    - low BLH + weak winds → unfavorable dispersion
    - high BLH + stronger winds → more favorable
    - recent precipitation → washout-favorable note
    """
    if not row:
        return {
            "available": False,
            "summary": None,
            "factors": {},
            "reason": "no_origin_row",
        }

    blh = _f(row, "era5_boundary_layer_height", "era5_pbl_height")
    wind = _f(row, "era5_wind_speed", "wind_speed")
    temp = _f(row, "era5_temperature", "temperature")
    # ERA5 t2m may be Kelvin
    if temp is not None and temp > 200:
        temp_c = temp - 273.15
    else:
        temp_c = temp
    precip = _f(row, "era5_precipitation", "precipitation")
    cloud = _f(row, "era5_cloud_cover", "cloud_cover")
    stag = _f(row, "era5_stagnation_proxy")
    covered = _f(row, "era5_archive_coverage_flag", "era5_coverage_flag")

    factors = {
        "boundary_layer_height_m": blh,
        "wind_speed_m_s": wind,
        "temperature_c": temp_c,
        "precipitation": precip,
        "cloud_cover": cloud,
        "stagnation_proxy": stag,
        "era5_coverage_flag": covered,
    }

    if covered is not None and covered < 0.5 and blh is None and wind is None:
        return {
            "available": False,
            "summary": None,
            "factors": factors,
            "reason": "era5_unavailable_at_origin",
        }

    if blh is None and wind is None:
        return {
            "available": False,
            "summary": None,
            "factors": factors,
            "reason": "insufficient_era5_fields",
        }

    unfavorable = False
    favorable = False
    bits: list[str] = []

    if blh is not None and blh < 400:
        unfavorable = True
        bits.append("boundary-layer height is low")
    elif blh is not None and blh > 1200:
        favorable = True
        bits.append("boundary-layer height is relatively deep")

    if wind is not None and wind < 1.5:
        unfavorable = True
        bits.append("winds are weak")
    elif wind is not None and wind > 4.0:
        favorable = True
        bits.append("winds are stronger")

    if precip is not None and precip > 0.0005:
        favorable = True
        bits.append("recent precipitation is present (washout-favorable)")

    if stag is not None and stag > 0.6:
        unfavorable = True
        bits.append("a stagnation proxy is elevated")

    if not bits:
        summary = (
            "Atmospheric dispersion indicators are mixed or near typical levels; "
            "no strong single-factor claim is made."
        )
        tone = "neutral"
    elif unfavorable and not favorable:
        summary = (
            "Atmospheric dispersion is currently unfavorable because "
            + " and ".join(bits)
            + ". This is contextual meteorology, not a claim that one variable caused the AQI."
        )
        tone = "unfavorable"
    elif favorable and not unfavorable:
        summary = (
            "Atmospheric dispersion looks relatively more favorable because "
            + " and ".join(bits)
            + ". This is contextual meteorology, not a causal apportionment."
        )
        tone = "favorable"
    else:
        summary = (
            "Atmospheric signals are mixed ("
            + "; ".join(bits)
            + "). Treat as context only — not a single-cause explanation of AQI."
        )
        tone = "mixed"

    return {
        "available": True,
        "tone": tone,
        "summary": summary,
        "factors": factors,
        "reason": "ok",
    }

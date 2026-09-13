"""Validate station-specific NASA fire influence for required NCR stations.

Writes reports/fire_impact/station_validation.json|.md

Uses live FIRMS when NASA_FIRMS_MAP_KEY is set; otherwise synthetic detections
placed NW of NCR so the pipeline and station isolation can still be verified.
"""

from __future__ import annotations

import json
import sys
from datetime import datetime, timezone
from pathlib import Path

_ROOT = Path(__file__).resolve().parents[1]
if str(_ROOT) not in sys.path:
    sys.path.insert(0, str(_ROOT))

from src.config import env, resolve_path, station_index
from src.factors.fire_impact_live import (
    enrich_detections_with_classification,
    station_fire_influence,
    why_aqi_high_panel,
)
from src.services.nasa_firms_live import getFireDetections
from src.utils import setup_logging

LOGGER = setup_logging("validate_fire_influence")

VALIDATION_STATIONS = ("DEL_DWK", "DEL_LOD", "DEL_BAW", "DEL_AV", "DEL_PB", "DEL_ALI")


def _synthetic_detections() -> list[dict]:
    """NW Haryana/Punjab-edge fires for offline isolation checks."""
    as_of = datetime.now(tz=timezone.utc).isoformat()
    seeds = [
        (29.15, 76.55, 22.0, 0.8),
        (29.40, 76.20, 35.0, 0.7),
        (29.80, 75.90, 18.0, 0.6),
        (28.90, 76.80, 8.0, 0.5),
    ]
    out = []
    for i, (lat, lon, frp, conf) in enumerate(seeds):
        out.append(
            {
                "id": f"synth_{i}",
                "latitude": lat,
                "longitude": lon,
                "acquisitionTime": as_of,
                "satellite": "N",
                "sensor": "VIIRS",
                "confidence": conf,
                "confidence_band": "high" if conf >= 0.75 else "medium",
                "frp": frp,
                "brightnessTemperature": 330.0,
                "dayNight": "D",
                "source": "NASA_FIRMS",
            }
        )
    return out


def _wind_for_station(station_id: str) -> tuple[float | None, float | None]:
    try:
        from src.data_collection import fetch_live_weather_for_station

        frame, _meta = fetch_live_weather_for_station(station_id, forecast_days=1, return_meta=True)
        if frame is not None and hasattr(frame, "empty") and not frame.empty:
            row = frame.iloc[0]
            wd = row.get("wind_direction")
            ws = row.get("wind_speed")
            return (
                float(wd) if wd is not None and wd == wd else None,
                float(ws) if ws is not None and ws == ws else None,
            )
    except Exception as exc:  # noqa: BLE001
        LOGGER.warning("Weather tip failed for %s: %s", station_id, exc)
    # Deterministic fallback so isolation still differs by station geometry
    fallback = {
        "DEL_DWK": (320.0, 3.5),
        "DEL_LOD": (310.0, 3.0),
        "DEL_BAW": (330.0, 4.0),
        "DEL_AV": (300.0, 2.5),
        "DEL_PB": (315.0, 3.2),
        "DEL_ALI": (290.0, 2.8),
    }
    return fallback.get(station_id, (315.0, 3.0))


def run_validation(stations: tuple[str, ...] = VALIDATION_STATIONS) -> dict:
    out_dir = resolve_path("reports/fire_impact")
    out_dir.mkdir(parents=True, exist_ok=True)

    key = env("NASA_FIRMS_MAP_KEY")
    mode = "live_firms" if key else "synthetic_firms"
    if key:
        raw = getFireDetections(day_range=3, force_refresh=False)
        detections = enrich_detections_with_classification(raw.get("detections") or [])
        firms_meta = {
            "count": raw.get("count"),
            "sensors_used": raw.get("sensors_used"),
            "freshness": raw.get("freshness"),
            "errors": raw.get("errors"),
        }
    else:
        detections = enrich_detections_with_classification(_synthetic_detections())
        firms_meta = {"count": len(detections), "note": "NASA_FIRMS_MAP_KEY missing — synthetic detections"}

    as_of = datetime.now(tz=timezone.utc).isoformat()
    rows = []
    for sid in stations:
        if sid not in station_index():
            rows.append({"station_id": sid, "error": "unknown_station"})
            continue
        wind_dir, wind_spd = _wind_for_station(sid)
        inf = station_fire_influence(
            sid,
            detections,
            wind_direction=wind_dir,
            wind_speed=wind_spd,
            aerosol={},
            as_of=as_of,
        )
        panel = why_aqi_high_panel(inf)
        rows.append(
            {
                "station_id": sid,
                "current_AQI": None,  # live AQI optional; identity is fire fields
                "upwind_fire_count": inf["fire_count_upwind"],
                "weighted_FRP": inf["weighted_frp_upwind"],
                "nearest_upwind_fire": inf["nearest_upwind_fire_km"],
                "wind_direction": inf["wind_direction"],
                "wind_speed": inf["wind_speed"],
                "fire_influence_score": inf["fire_influence_score"],
                "aerosol_index": inf.get("aerosol_index"),
                "fire_influence_level": inf.get("fire_influence_level"),
                "explanation": panel.get("explanation"),
            }
        )

    scores = [r["fire_influence_score"] for r in rows if r.get("fire_influence_score") is not None]
    unique_scores = len({round(float(s), 4) for s in scores})
    report = {
        "mode": mode,
        "generated_at": as_of,
        "firms": firms_meta,
        "stations": rows,
        "station_values_are_station_specific": unique_scores > 1 if len(scores) > 1 else True,
        "unique_influence_scores": unique_scores,
        "disclaimer": (
            "Station-isolation / pipeline validation — not scientific proof that "
            "fires caused a specific AQI value."
        ),
        "production_ml_uses_live_fire_features": False,
    }

    (out_dir / "station_validation.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    lines = [
        "# Fire influence station validation",
        "",
        f"Mode: **{mode}**",
        f"Station-specific: **{report['station_values_are_station_specific']}**",
        "",
        "| Station | Upwind fires | Weighted FRP | Nearest km | Wind | Influence |",
        "|---------|-------------:|-------------:|-----------:|------|----------:|",
    ]
    for r in rows:
        if r.get("error"):
            lines.append(f"| {r['station_id']} | error | | | | |")
            continue
        wind = f"{r['wind_direction']}° / {r['wind_speed']}"
        lines.append(
            f"| {r['station_id']} | {r['upwind_fire_count']} | {r['weighted_FRP']:.2f} | "
            f"{r['nearest_upwind_fire'] if r['nearest_upwind_fire'] is not None else '—'} | "
            f"{wind} | {r['fire_influence_score']:.4f} |"
        )
    lines.append("")
    lines.append(report["disclaimer"])
    (out_dir / "station_validation.md").write_text("\n".join(lines), encoding="utf-8")
    LOGGER.info("Wrote station validation (%s stations, mode=%s)", len(rows), mode)
    return report


if __name__ == "__main__":
    result = run_validation()
    print(json.dumps({k: result[k] for k in ("mode", "station_values_are_station_specific", "unique_influence_scores")}, indent=2))

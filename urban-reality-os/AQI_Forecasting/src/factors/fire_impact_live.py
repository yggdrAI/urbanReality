"""Live fire-impact analysis: density, crop-residue score, wind transport, influence.

Derived scores are labeled as estimated influence — not physical dispersion
or confirmed stubble-burning attribution.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any, Sequence

import numpy as np
import pandas as pd

from src.config import load_config, station_index
from src.factors.geometry import (
    angular_diff_deg,
    bearing_deg,
    distance_decay,
    haversine_km,
    is_upwind,
)
from src.services.nasa_firms_live import (
    SOURCE_LABEL,
    analysis_bbox,
    filter_detections_as_of,
    getFireDetections,
)
from src.services.nasa_omps import get_aerosol_for_station
from src.utils import setup_logging

LOGGER = setup_logging("factors.fire_impact_live")

RADII_KM = (25, 50, 100, 200)
UPWIND_TOLERANCE_DEG = 45.0
# Approximate agricultural source-region box (Punjab/Haryana/W-UP/N-Rajasthan).
AGRI_SOURCE_BBOX = (73.5, 27.0, 80.5, 32.5)
STUBBLE_MONTHS = {10, 11}  # Oct–Nov peak; Apr–May secondary optional
SECONDARY_STUBBLE_MONTHS = {4, 5}


def _as_of_utc(as_of: datetime | str | None) -> datetime:
    if as_of is None:
        return datetime.now(tz=timezone.utc)
    if isinstance(as_of, datetime):
        return as_of if as_of.tzinfo else as_of.replace(tzinfo=timezone.utc)
    dt = datetime.fromisoformat(str(as_of).replace("Z", "+00:00"))
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def wind_alignment_score(
    wind_from_deg: float,
    bearing_station_to_fire_deg: float,
    *,
    tolerance_deg: float = UPWIND_TOLERANCE_DEG,
) -> float:
    """1.0 = perfectly upwind, 0.0 = orthogonal/beyond tolerance, negative unused.

    Meteorological wind direction is the direction wind comes FROM.
    Fire is upwind when bearing(station → fire) ≈ wind_from.
    """
    if not np.isfinite(wind_from_deg) or not np.isfinite(bearing_station_to_fire_deg):
        return 0.0
    diff = float(angular_diff_deg(wind_from_deg, bearing_station_to_fire_deg))
    if diff > tolerance_deg:
        return 0.0
    return float(max(0.0, 1.0 - diff / tolerance_deg))


def wind_speed_factor(wind_speed_ms: float | None) -> float:
    """Gentle boost for moderate transport winds; damp calm and extreme gale.

    This is a heuristic — not a dispersion model.
    """
    if wind_speed_ms is None or not np.isfinite(wind_speed_ms):
        return 0.7
    sp = float(wind_speed_ms)
    if sp < 0.5:
        return 0.35
    if sp < 2.0:
        return 0.6
    if sp <= 8.0:
        return 1.0
    if sp <= 15.0:
        return 0.85
    return 0.55


def transport_weight(
    *,
    distance_km: float,
    wind_from_deg: float | None,
    bearing_station_to_fire_deg: float,
    wind_speed_ms: float | None,
    frp: float,
    length_scale_km: float = 100.0,
) -> dict[str, float]:
    """Documented heuristic transport weighting (Fire Influence Score components).

    transport_weight ≈ distance_decay × wind_alignment × wind_speed_factor × fire_intensity

    Not a physical atmospheric dispersion model.
    """
    dd = float(distance_decay(np.array([distance_km]), length_scale_km)[0])
    align = (
        wind_alignment_score(float(wind_from_deg), bearing_station_to_fire_deg)
        if wind_from_deg is not None and np.isfinite(wind_from_deg)
        else 0.25  # unknown wind: weak prior, not treated as upwind
    )
    wsp = wind_speed_factor(wind_speed_ms)
    intensity = float(np.log1p(max(frp, 0.0)))
    weight = dd * align * wsp * intensity
    return {
        "distance_decay": dd,
        "wind_alignment": align,
        "wind_speed_factor": wsp,
        "fire_intensity": intensity,
        "transport_weight": weight,
        "is_upwind": float(align > 0.0 and (wind_from_deg is not None)),
    }


def classify_potential_crop_residue(
    detection: dict[str, Any],
    *,
    neighbor_count_25km: int = 0,
    as_of: datetime | None = None,
) -> dict[str, Any]:
    """Transparent classification — never claims confirmed stubble burning."""
    reasons: list[str] = []
    score = 0.0
    lat = float(detection["latitude"])
    lon = float(detection["longitude"])
    frp = float(detection.get("frp") or 0.0)
    conf = detection.get("confidence")
    conf_f = float(conf) if conf is not None and np.isfinite(conf) else None

    # Agricultural source region
    aw, as_, ae, an = AGRI_SOURCE_BBOX
    in_agri = aw <= lon <= ae and as_ <= lat <= an
    if in_agri:
        score += 0.28
        reasons.append("Located in Punjab/Haryana/western-UP/northern-Rajasthan agricultural source region")

    # Seasonal timing
    ts = as_of or _as_of_utc(detection.get("acquisitionTime"))
    month = ts.month
    if month in STUBBLE_MONTHS:
        score += 0.28
        reasons.append(f"Acquisition month {month} falls in primary post-monsoon residue-burning season (Oct–Nov)")
    elif month in SECONDARY_STUBBLE_MONTHS:
        score += 0.12
        reasons.append(f"Acquisition month {month} falls in secondary wheat-residue season (Apr–May)")

    # Confidence
    if conf_f is not None:
        if conf_f >= 0.75:
            score += 0.12
            reasons.append("High satellite fire-detection confidence")
        elif conf_f >= 0.45:
            score += 0.06
            reasons.append("Medium satellite fire-detection confidence")

    # FRP typical of agricultural fires (very large FRP may be industrial/wildfire)
    if 1.0 <= frp <= 80.0:
        score += 0.12
        reasons.append(f"FRP {frp:.1f} MW in typical agricultural-fire range")
    elif frp > 80.0:
        score += 0.04
        reasons.append(f"High FRP {frp:.1f} MW — could be intense residue or non-agricultural fire")

    # Spatial clustering
    if neighbor_count_25km >= 5:
        score += 0.15
        reasons.append(f"Clustered with {neighbor_count_25km} other detections within 25 km")
    elif neighbor_count_25km >= 2:
        score += 0.08
        reasons.append(f"Nearby cluster of {neighbor_count_25km} detections within 25 km")

    score = float(min(1.0, score))
    if score >= 0.55 and in_agri and (month in STUBBLE_MONTHS or month in SECONDARY_STUBBLE_MONTHS):
        classification = "potential_crop_residue_burning"
        label = "Potential Crop-Residue Burning"
    else:
        classification = "satellite_fire_detection"
        label = "Satellite Fire Detection"
        if not reasons:
            reasons.append("Insufficient evidence for crop-residue classification")

    return {
        "classification": classification,
        "label": label,
        "confidence": round(score, 3),
        "potential_crop_residue_score": round(score, 3),
        "reason": reasons,
        "kind": "DERIVED",
    }


def enrich_detections_with_classification(
    detections: Sequence[dict[str, Any]],
) -> list[dict[str, Any]]:
    """Attach crop-residue classification; compute local neighbor counts once."""
    if not detections:
        return []
    lats = np.array([d["latitude"] for d in detections], dtype=float)
    lons = np.array([d["longitude"] for d in detections], dtype=float)
    enriched: list[dict[str, Any]] = []
    for i, d in enumerate(detections):
        dist = haversine_km(lats[i], lons[i], lats, lons)
        neighbors = int(np.sum((dist <= 25.0) & (dist > 0)))
        cls = classify_potential_crop_residue(d, neighbor_count_25km=neighbors)
        row = dict(d)
        row.update(cls)
        row["neighbor_count_25km"] = neighbors
        enriched.append(row)
    return enriched


def fire_density_around_point(
    detections: Sequence[dict[str, Any]],
    latitude: float,
    longitude: float,
    *,
    radii_km: Sequence[float] = RADII_KM,
) -> dict[str, float]:
    """Spatial aggregation: fire_count_XXkm, fire_density_XXkm, weighted_frp_XXkm."""
    out: dict[str, float] = {}
    if not detections:
        for r in radii_km:
            out[f"fire_count_{int(r)}km"] = 0.0
            out[f"fire_density_{int(r)}km"] = 0.0
            out[f"weighted_frp_{int(r)}km"] = 0.0
        return out

    flats = np.array([d["latitude"] for d in detections], dtype=float)
    flons = np.array([d["longitude"] for d in detections], dtype=float)
    frps = np.array([float(d.get("frp") or 0.0) for d in detections], dtype=float)
    dist = haversine_km(latitude, longitude, flats, flons)

    for r in radii_km:
        mask = dist <= float(r)
        count = float(mask.sum())
        area = np.pi * (float(r) ** 2)
        wfrp = float((frps[mask] * distance_decay(dist[mask], float(r))).sum()) if mask.any() else 0.0
        out[f"fire_count_{int(r)}km"] = count
        out[f"fire_density_{int(r)}km"] = count / area if area > 0 else 0.0
        out[f"weighted_frp_{int(r)}km"] = wfrp
    return out


def level_from_score(score: float, *, high: float = 8.0, moderate: float = 2.0) -> str:
    if score >= high:
        return "HIGH"
    if score >= moderate:
        return "MODERATE"
    return "LOW"


def station_fire_influence(
    station_id: str,
    detections: Sequence[dict[str, Any]],
    *,
    wind_direction: float | None,
    wind_speed: float | None,
    aerosol: dict[str, Any] | None = None,
    as_of: datetime | str | None = None,
    max_radius_km: float = 200.0,
) -> dict[str, Any]:
    """Station-specific fire influence — never mixes stations."""
    meta = station_index().get(station_id)
    if not meta:
        raise KeyError(f"Unknown station_id: {station_id}")

    slat, slon = float(meta["latitude"]), float(meta["longitude"])
    cutoff = _as_of_utc(as_of)
    fires = filter_detections_as_of(detections, cutoff)
    density = fire_density_around_point(fires, slat, slon)

    upwind_count = 0
    weighted_frp_upwind = 0.0
    nearest_upwind_km: float | None = None
    influence = 0.0
    alignments: list[float] = []
    corridor: list[dict[str, Any]] = []

    for d in fires:
        dist = float(haversine_km(slat, slon, d["latitude"], d["longitude"]))
        if dist > max_radius_km:
            continue
        bearing = float(np.asarray(bearing_deg(slat, slon, d["latitude"], d["longitude"])).reshape(-1)[0])
        tw = transport_weight(
            distance_km=dist,
            wind_from_deg=wind_direction,
            bearing_station_to_fire_deg=bearing,
            wind_speed_ms=wind_speed,
            frp=float(d.get("frp") or 0.0),
        )
        alignments.append(tw["wind_alignment"])
        influence += tw["transport_weight"]
        if tw["is_upwind"] > 0 and tw["wind_alignment"] > 0:
            upwind_count += 1
            weighted_frp_upwind += float(d.get("frp") or 0.0) * tw["distance_decay"] * tw["wind_alignment"]
            if nearest_upwind_km is None or dist < nearest_upwind_km:
                nearest_upwind_km = dist
            if tw["transport_weight"] > 0.05:
                corridor.append(
                    {
                        "fire_id": d.get("id"),
                        "latitude": d["latitude"],
                        "longitude": d["longitude"],
                        "distance_km": round(dist, 2),
                        "bearing_deg": round(bearing, 1),
                        "frp": d.get("frp"),
                        "transport_weight": round(tw["transport_weight"], 4),
                        "classification": d.get("classification") or d.get("label"),
                    }
                )

    mean_align = float(np.mean(alignments)) if alignments else 0.0
    aerosol = aerosol or {}
    fire_activity_level = level_from_score(
        float(density.get("fire_count_100km", 0)),
        high=40,
        moderate=10,
    )
    influence_level = level_from_score(influence, high=8.0, moderate=2.0)

    explanation = _build_explanation(
        upwind_count=upwind_count,
        wind_direction=wind_direction,
        wind_speed=wind_speed,
        influence_level=influence_level,
        fire_activity_level=fire_activity_level,
        aerosol=aerosol,
    )

    return {
        "station_id": station_id,
        "station_name": meta.get("station_name"),
        "latitude": slat,
        "longitude": slon,
        "timestamp": cutoff.isoformat(),
        "fire_count_upwind": upwind_count,
        "weighted_frp_upwind": round(weighted_frp_upwind, 3),
        "nearest_upwind_fire_km": round(nearest_upwind_km, 2) if nearest_upwind_km is not None else None,
        "wind_direction": wind_direction,
        "wind_speed": wind_speed,
        "wind_alignment": round(mean_align, 3),
        "fire_influence_score": round(influence, 4),
        "fire_influence_level": influence_level,
        "fire_activity_level": fire_activity_level,
        "aerosol_index": aerosol.get("aerosol_index"),
        "aerosol_optical_depth_proxy": aerosol.get("aerosol_optical_depth_proxy"),
        "aerosol_source": aerosol.get("aerosol_source"),
        "aerosol_category": aerosol.get("aerosol_category"),
        "density": {k: round(float(v), 6) if isinstance(v, float) else v for k, v in density.items()},
        "explanation": explanation,
        "transport_corridor": sorted(corridor, key=lambda x: -x["transport_weight"])[:25],
        "method": {
            "name": "Fire Influence Score",
            "formula": "distance_decay × wind_alignment × wind_speed_factor × log1p(FRP)",
            "disclaimer": (
                "Estimated transport influence heuristic — not a validated atmospheric "
                "dispersion or source-attribution model."
            ),
            "kind": "DERIVED",
        },
        "provenance": {
            "fire_source": SOURCE_LABEL,
            "aerosol_source": aerosol.get("aerosol_source"),
            "processing": "fire_impact_live.station_fire_influence",
        },
    }


def _build_explanation(
    *,
    upwind_count: int,
    wind_direction: float | None,
    wind_speed: float | None,
    influence_level: str,
    fire_activity_level: str,
    aerosol: dict[str, Any],
) -> str:
    parts: list[str] = []
    if upwind_count > 0 and wind_direction is not None:
        parts.append(
            f"Multiple satellite fire detections ({upwind_count}) are currently located "
            f"approximately upwind of this station. Current wind conditions "
            f"(from {wind_direction:.0f}°"
            + (f" at {wind_speed:.1f} m/s" if wind_speed is not None else "")
            + ") favor estimated transport toward NCR."
        )
    elif upwind_count == 0 and fire_activity_level != "LOW":
        parts.append(
            "Satellite fire activity is present in the broader region, but few detections "
            "are aligned upwind of this station under current wind conditions."
        )
    elif fire_activity_level == "LOW":
        parts.append(
            "Recent NASA FIRMS detections show limited fire activity in the analysis radius. "
            "Elevated AQI, if present, is more likely driven by local or other regional factors."
        )
    else:
        parts.append(
            "Fire influence is estimated from satellite detections and meteorology. "
            "This is potential contribution, not confirmed causation."
        )

    ai = aerosol.get("aerosol_index")
    aod = aerosol.get("aerosol_optical_depth_proxy")
    if ai is not None:
        parts.append(f"NASA aerosol index signal: {ai} ({aerosol.get('aerosol_category', 'n/a')}).")
    elif aod is not None:
        parts.append(
            f"Supporting aerosol optical depth proxy: {aod:.3f} "
            f"({aerosol.get('aerosol_category', 'n/a')}) — not OMPS AI / not AQI."
        )

    parts.append(
        f"Estimated fire influence: {influence_level}. "
        "Do not interpret as 'stubble burning caused this AQI' without a validated attribution model."
    )
    return " ".join(parts)


def why_aqi_high_panel(influence: dict[str, Any], *, current_aqi: float | None = None) -> dict[str, Any]:
    """UI payload for the WHY AQI IS HIGH intelligence section."""
    wind_dir = influence.get("wind_direction")
    wind_spd = influence.get("wind_speed")
    wind_txt = "—"
    if wind_dir is not None:
        wind_txt = f"{float(wind_dir):.0f}°"
        if wind_spd is not None:
            wind_txt += f" {float(wind_spd):.1f} m/s"

    aerosol_txt = "unavailable"
    if influence.get("aerosol_index") is not None:
        aerosol_txt = f"{influence['aerosol_index']} ({influence.get('aerosol_category')})"
    elif influence.get("aerosol_optical_depth_proxy") is not None:
        aerosol_txt = (
            f"AOD proxy {influence['aerosol_optical_depth_proxy']:.3f} "
            f"({influence.get('aerosol_category')})"
        )

    return {
        "title": "WHY AQI IS HIGH",
        "station_id": influence["station_id"],
        "current_aqi": current_aqi,
        "fire_activity": influence.get("fire_activity_level", "LOW"),
        "upwind_fire_detections": influence.get("fire_count_upwind", 0),
        "weighted_fire_intensity": influence.get("weighted_frp_upwind", 0),
        "wind": wind_txt,
        "nasa_aerosol_signal": aerosol_txt,
        "fire_influence": influence.get("fire_influence_level", "LOW"),
        "explanation": influence.get("explanation"),
        "disclaimer": (
            "Estimated influence from satellite fire detections and wind alignment. "
            "Not a claim that crop-residue burning caused a specific AQI value."
        ),
        "data_sources": [
            {"field": "fire detections", "source": "NASA_FIRMS", "kind": "OBSERVED"},
            {"field": "wind", "source": "Open-Meteo / meteorological pipeline", "kind": "OBSERVED"},
            {"field": "aerosol", "source": influence.get("aerosol_source") or "NASA_OMPS", "kind": "OBSERVED/PROXY"},
            {"field": "fire_influence_score", "source": "derived heuristic", "kind": "DERIVED"},
        ],
    }


def build_fire_impact_bundle(
    *,
    station_ids: Sequence[str] | None = None,
    day_range: int | None = None,
    weather_by_station: dict[str, dict[str, Any]] | None = None,
    as_of: datetime | str | None = None,
    include_aerosol: bool = True,
) -> dict[str, Any]:
    """Assemble detections + per-station influence for API / map."""
    firms = getFireDetections(day_range=day_range, endTime=as_of)
    detections = enrich_detections_with_classification(firms.get("detections") or [])
    idx = station_index()
    ids = list(station_ids) if station_ids else list(idx.keys())
    weather_by_station = weather_by_station or {}

    stations_out: list[dict[str, Any]] = []
    for sid in ids:
        if sid not in idx:
            continue
        wx = weather_by_station.get(sid) or {}
        aerosol = get_aerosol_for_station(sid) if include_aerosol else {}
        try:
            inf = station_fire_influence(
                sid,
                detections,
                wind_direction=_num(wx.get("wind_direction")),
                wind_speed=_num(wx.get("wind_speed")),
                aerosol=aerosol,
                as_of=as_of or firms.get("endTime"),
            )
        except KeyError:
            continue
        stations_out.append(inf)

    geojson = detections_to_geojson(detections)
    return {
        "firms": {
            "count": len(detections),
            "bbox": firms.get("bbox"),
            "sensors_used": firms.get("sensors_used"),
            "resolution": firms.get("resolution"),
            "source": SOURCE_LABEL,
            "freshness": firms.get("freshness"),
            "disclaimer": firms.get("disclaimer"),
            "errors": firms.get("errors") or [],
        },
        "detections": detections,
        "geojson": geojson,
        "stations": stations_out,
        "analysis_bbox": analysis_bbox(),
        "generated_at": datetime.now(tz=timezone.utc).isoformat(),
    }


def detections_to_geojson(detections: Sequence[dict[str, Any]]) -> dict[str, Any]:
    features = []
    for d in detections:
        features.append(
            {
                "type": "Feature",
                "geometry": {
                    "type": "Point",
                    "coordinates": [d["longitude"], d["latitude"]],
                },
                "properties": {
                    "id": d.get("id"),
                    "frp": d.get("frp"),
                    "confidence": d.get("confidence"),
                    "confidence_band": d.get("confidence_band"),
                    "acquisitionTime": d.get("acquisitionTime"),
                    "satellite": d.get("satellite"),
                    "sensor": d.get("sensor"),
                    "classification": d.get("classification"),
                    "label": d.get("label"),
                    "potential_crop_residue_score": d.get("potential_crop_residue_score"),
                    "source": d.get("source", SOURCE_LABEL),
                    "dayNight": d.get("dayNight"),
                },
            }
        )
    return {"type": "FeatureCollection", "features": features}


def influence_transport_geojson(
    influence: dict[str, Any],
) -> dict[str, Any]:
    """Conceptual transport lines: fire → station. Labeled estimated influence."""
    features = []
    slon, slat = influence["longitude"], influence["latitude"]
    for c in influence.get("transport_corridor") or []:
        features.append(
            {
                "type": "Feature",
                "geometry": {
                    "type": "LineString",
                    "coordinates": [
                        [c["longitude"], c["latitude"]],
                        [slon, slat],
                    ],
                },
                "properties": {
                    "kind": "estimated_transport_influence",
                    "station_id": influence["station_id"],
                    "fire_id": c.get("fire_id"),
                    "transport_weight": c.get("transport_weight"),
                    "distance_km": c.get("distance_km"),
                    "label": "Estimated transport influence",
                },
            }
        )
    # Wind ray from station (meteorological FROM direction → draw TO direction)
    wind_from = influence.get("wind_direction")
    if wind_from is not None and np.isfinite(wind_from):
        # Wind blows toward (wind_from + 180) % 360
        to_deg = (float(wind_from) + 180.0) % 360.0
        rad = np.radians(to_deg)
        # ~40 km conceptual arrow
        dlat = 40.0 / 111.0 * np.cos(rad)
        dlon = 40.0 / (111.0 * max(np.cos(np.radians(slat)), 0.2)) * np.sin(rad)
        features.append(
            {
                "type": "Feature",
                "geometry": {
                    "type": "LineString",
                    "coordinates": [[slon, slat], [slon + dlon, slat + dlat]],
                },
                "properties": {
                    "kind": "wind_transport",
                    "station_id": influence["station_id"],
                    "wind_from_deg": wind_from,
                    "label": "Wind transport direction",
                },
            }
        )
    return {"type": "FeatureCollection", "features": features}


def _num(v: Any) -> float | None:
    if v is None:
        return None
    try:
        f = float(v)
        return f if np.isfinite(f) else None
    except (TypeError, ValueError):
        return None


def build_temporal_series(
    station_id: str,
    *,
    aqi_series: pd.DataFrame,
    detections: Sequence[dict[str, Any]],
    weather_frame: pd.DataFrame,
    lags_h: Sequence[int] = (6, 12, 24, 48, 72),
) -> pd.DataFrame:
    """Exploratory time-series join for fire→AQI diagnostics (not causation).

    ``aqi_series`` columns: timestamp, aqi, station_id
    ``weather_frame`` columns: timestamp, wind_direction, wind_speed
    Only uses fires with acquisitionTime <= row timestamp (no leakage).
    """
    meta = station_index()[station_id]
    slat, slon = float(meta["latitude"]), float(meta["longitude"])
    work = aqi_series[aqi_series["station_id"] == station_id].copy()
    work["timestamp"] = pd.to_datetime(work["timestamp"], utc=True)
    work = work.sort_values("timestamp")
    wx = weather_frame.copy()
    wx["timestamp"] = pd.to_datetime(wx["timestamp"], utc=True)
    wx = wx.sort_values("timestamp")
    merged = pd.merge_asof(work, wx, on="timestamp", direction="backward", suffixes=("", "_wx"))

    rows = []
    for _, row in merged.iterrows():
        ts = row["timestamp"].to_pydatetime()
        past = filter_detections_as_of(detections, ts)
        dens = fire_density_around_point(past, slat, slon)
        inf = station_fire_influence(
            station_id,
            past,
            wind_direction=_num(row.get("wind_direction")),
            wind_speed=_num(row.get("wind_speed")),
            aerosol={},
            as_of=ts,
            max_radius_km=200.0,
        )
        rec = {
            "timestamp": ts.isoformat(),
            "station_id": station_id,
            "AQI": row.get("aqi"),
            "fire_count_upwind": inf["fire_count_upwind"],
            "weighted_frp": inf["weighted_frp_upwind"],
            "wind_direction": inf["wind_direction"],
            "wind_speed": inf["wind_speed"],
            "aerosol_index": None,
            **{k: dens[k] for k in dens if k.startswith("fire_count_") or k.startswith("weighted_frp_")},
        }
        rows.append(rec)

    out = pd.DataFrame(rows)
    if out.empty:
        return out
    out["timestamp"] = pd.to_datetime(out["timestamp"], utc=True)
    for h in lags_h:
        out[f"fire_activity_{h}h"] = (
            out["fire_count_upwind"].rolling(h, min_periods=1).sum().shift(0)
        )
        # lag of aerosol placeholder
        out[f"aerosol_index_lag_{h}h"] = out["aerosol_index"].shift(h)
    return out


def exploratory_correlations(series: pd.DataFrame) -> dict[str, Any]:
    """Pearson correlations as exploratory diagnostics only."""
    if series is None or series.empty or "AQI" not in series.columns:
        return {"note": "insufficient data", "correlations": {}}
    cols = [
        c
        for c in series.columns
        if c.startswith("fire_")
        or c.startswith("weighted_")
        or c.startswith("upwind")
        or c in {"aerosol_index", "fire_count_upwind", "weighted_frp"}
        or "fire_activity_" in c
    ]
    corrs = {}
    aqi = pd.to_numeric(series["AQI"], errors="coerce")
    for c in cols:
        x = pd.to_numeric(series[c], errors="coerce")
        if x.notna().sum() < 5 or aqi.notna().sum() < 5:
            continue
        if float(x.std(skipna=True) or 0) == 0.0 or float(aqi.std(skipna=True) or 0) == 0.0:
            continue
        r = float(aqi.corr(x))
        if r == r:
            corrs[c] = r
    return {
        "correlations": corrs,
        "disclaimer": "Exploratory diagnostics only — correlation is not causation.",
        "kind": "DIAGNOSTIC",
    }


def build_station_fire_aqi_series(
    df: pd.DataFrame,
    station_id: str,
    *,
    lags_h: Sequence[int] = (6, 12, 24, 48, 72),
) -> pd.DataFrame:
    """Build exploratory fire/AQI series for one station from a feature table."""
    work = df[df["station_id"] == station_id].copy()
    if work.empty:
        return work
    work["timestamp"] = pd.to_datetime(work["timestamp"], utc=True)
    work = work.sort_values("timestamp")

    out = pd.DataFrame(
        {
            "timestamp": work["timestamp"],
            "station_id": station_id,
            "AQI": pd.to_numeric(work.get("aqi"), errors="coerce"),
            "wind_direction": pd.to_numeric(work.get("wind_direction"), errors="coerce")
            if "wind_direction" in work.columns
            else np.nan,
            "wind_speed": pd.to_numeric(work.get("wind_speed"), errors="coerce")
            if "wind_speed" in work.columns
            else np.nan,
        }
    )
    if "upwind_fire_count_200km_24h" in work.columns:
        out["fire_count_upwind"] = pd.to_numeric(work["upwind_fire_count_200km_24h"], errors="coerce")
    elif "fire_count_100km_24h" in work.columns:
        out["fire_count_upwind"] = pd.to_numeric(work["fire_count_100km_24h"], errors="coerce")
    else:
        out["fire_count_upwind"] = 0.0

    if "upwind_fire_frp_weighted_24h" in work.columns:
        out["weighted_frp"] = pd.to_numeric(work["upwind_fire_frp_weighted_24h"], errors="coerce")
    elif "fire_frp_sum_100km_24h" in work.columns:
        out["weighted_frp"] = pd.to_numeric(work["fire_frp_sum_100km_24h"], errors="coerce")
    else:
        out["weighted_frp"] = 0.0

    out["aerosol_index"] = (
        pd.to_numeric(work["aerosol_index"], errors="coerce") if "aerosol_index" in work.columns else np.nan
    )

    for h in lags_h:
        out[f"fire_activity_{h}h"] = out["fire_count_upwind"].rolling(h, min_periods=1).sum()
        out[f"weighted_frp_lag_{h}h"] = out["weighted_frp"].shift(h)
        out[f"aerosol_index_lag_{h}h"] = out["aerosol_index"].shift(h)
        out[f"AQI_lead_{h}h"] = out["AQI"].shift(-h)

    return out.reset_index(drop=True)

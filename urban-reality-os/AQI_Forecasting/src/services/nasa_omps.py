"""NASA OMPS Aerosol Index support (optional, provenance-preserving).

OMPS AI is NOT PM2.5 and must never be converted to AQI. When live OMPS
grids are unavailable, the service returns a structured null with provenance
and optionally a supporting Open-Meteo CAMS AOD proxy labeled separately.
"""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import requests

from src.cache_store import default_store, make_cache_key, ttl_for
from src.config import env, load_config, station_index
from src.utils import setup_logging

LOGGER = setup_logging("services.nasa_omps")

SOURCE_OMPS = "NASA_OMPS"
SOURCE_PROXY = "Open-Meteo_CAMS_AOD"
NAMESPACE = "omps_aerosol"


def _category(ai: float | None) -> str:
    if ai is None:
        return "unavailable"
    if ai < 1.0:
        return "low"
    if ai < 2.5:
        return "moderate"
    return "high"


def get_aerosol_index_for_point(
    latitude: float,
    longitude: float,
    *,
    as_of: datetime | str | None = None,
    allow_proxy: bool = True,
) -> dict[str, Any]:
    """Spatially match aerosol information for a lat/lon.

    Primary: NASA OMPS AI from configured endpoint / local cache.
    Fallback: optional Open-Meteo CAMS AOD as supporting proxy (not OMPS AI).
    """
    cfg = (load_config().get("factors") or {}).get("omps") or {}
    endpoint = env("NASA_OMPS_AI_URL") or cfg.get("endpoint")

    result: dict[str, Any] = {
        "aerosol_index": None,
        "aerosol_timestamp": None,
        "aerosol_source": SOURCE_OMPS,
        "aerosol_category": "unavailable",
        "aerosol_optical_depth_proxy": None,
        "proxy_source": None,
        "note": (
            "NASA Aerosol Index indicates UV-absorbing aerosols/smoke presence. "
            "It is not PM2.5 and is not converted to AQI."
        ),
        "kind": "OBSERVED" if endpoint else "UNAVAILABLE",
    }

    cache_key = make_cache_key(
        "omps_point",
        params={"lat": round(latitude, 3), "lon": round(longitude, 3), "as_of": str(as_of)},
    )
    store = default_store()
    entry, status = store.get_with_status(NAMESPACE, cache_key, allow_stale=True)
    if entry is not None and status == "fresh" and isinstance(entry.payload, dict):
        out = dict(entry.payload)
        out["freshness"] = entry.freshness()
        return out

    if endpoint:
        try:
            resp = requests.get(
                endpoint,
                params={"lat": latitude, "lon": longitude},
                timeout=30,
            )
            resp.raise_for_status()
            data = resp.json()
            ai = data.get("aerosol_index", data.get("ai"))
            if ai is not None:
                ai_f = float(ai)
                result["aerosol_index"] = ai_f
                result["aerosol_timestamp"] = data.get("timestamp") or datetime.now(tz=timezone.utc).isoformat()
                result["aerosol_source"] = SOURCE_OMPS
                result["aerosol_category"] = _category(ai_f)
                result["kind"] = "OBSERVED"
        except (requests.RequestException, TypeError, ValueError, KeyError) as exc:
            LOGGER.warning("OMPS AI fetch failed: %s", exc)
            result["omps_error"] = str(exc)

    if result["aerosol_index"] is None and allow_proxy and cfg.get("allow_aod_proxy", True):
        proxy = _open_meteo_aod(latitude, longitude)
        if proxy is not None:
            result["aerosol_optical_depth_proxy"] = proxy["aod"]
            result["proxy_source"] = SOURCE_PROXY
            result["aerosol_timestamp"] = proxy.get("timestamp")
            # Do not set aerosol_index from AOD — keep fields distinct.
            result["aerosol_category"] = _aod_category(proxy["aod"])
            result["kind"] = "SUPPORTING_PROXY"
            result["note"] = (
                "NASA OMPS AI unavailable; Open-Meteo CAMS aerosol optical depth "
                "provided as a supporting smoke/aerosol presence proxy. "
                "AOD is not Aerosol Index and is not PM2.5/AQI."
            )

    store.set(
        NAMESPACE,
        cache_key,
        source=result["aerosol_source"],
        payload=result,
        request_params={"lat": latitude, "lon": longitude},
        ttl_seconds=ttl_for("open_meteo_air_quality"),
        observation_time=result.get("aerosol_timestamp"),
        validation_status="ok" if result.get("aerosol_index") is not None or result.get("aerosol_optical_depth_proxy") is not None else "empty",
    )
    entry2 = store.get(NAMESPACE, cache_key)
    result["freshness"] = entry2.freshness() if entry2 else {"status": "fresh"}
    return result


def get_aerosol_for_station(station_id: str, **kwargs: Any) -> dict[str, Any]:
    meta = station_index().get(station_id)
    if not meta:
        return {
            "station_id": station_id,
            "aerosol_index": None,
            "aerosol_source": SOURCE_OMPS,
            "error": "unknown station",
        }
    out = get_aerosol_index_for_point(float(meta["latitude"]), float(meta["longitude"]), **kwargs)
    out["station_id"] = station_id
    return out


def _open_meteo_aod(lat: float, lon: float) -> dict[str, Any] | None:
    url = "https://air-quality-api.open-meteo.com/v1/air-quality"
    try:
        resp = requests.get(
            url,
            params={
                "latitude": lat,
                "longitude": lon,
                "hourly": "aerosol_optical_depth",
                "timezone": "UTC",
                "forecast_days": 1,
            },
            timeout=30,
        )
        resp.raise_for_status()
        payload = resp.json()
        hourly = payload.get("hourly") or {}
        times = hourly.get("time") or []
        aods = hourly.get("aerosol_optical_depth") or []
        if not times or not aods:
            return None
        # Latest non-null
        for t, a in zip(reversed(times), reversed(aods)):
            if a is not None:
                return {"aod": float(a), "timestamp": str(t) + "Z" if "Z" not in str(t) else str(t)}
    except (requests.RequestException, TypeError, ValueError, KeyError) as exc:
        LOGGER.debug("Open-Meteo AOD proxy failed: %s", exc)
    return None


def _aod_category(aod: float) -> str:
    if aod < 0.3:
        return "low"
    if aod < 0.7:
        return "moderate"
    return "high"

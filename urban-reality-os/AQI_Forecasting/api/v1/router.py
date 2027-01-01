"""Canonical /api/v1 routes."""

from __future__ import annotations

from fastapi import APIRouter, Query

from api import handlers
from api.schemas import (
    CurrentAQI,
    ForecastResponse,
    HealthResponse,
    LocationOut,
    ModelInfo,
    PredictRequest,
    StationOut,
)

router = APIRouter(tags=["v1"])


@router.get("/station-history")
def station_history(station: str = Query(..., min_length=1, max_length=64)):
    return handlers.station_history(station)


@router.get("/health", response_model=HealthResponse)
def health() -> HealthResponse:
    return handlers.health()


@router.get("/locations", response_model=list[LocationOut])
def locations() -> list[LocationOut]:
    return handlers.locations()


@router.get("/stations", response_model=list[StationOut])
def stations(location: str | None = Query(default=None)) -> list[StationOut]:
    return handlers.stations(location=location)


@router.get("/current", response_model=list[CurrentAQI])
def current(
    location: str | None = Query(default=None),
    station: str | None = Query(default=None),
) -> list[CurrentAQI]:
    return handlers.current(location=location, station=station)


@router.get("/forecast", response_model=list[ForecastResponse])
def forecast_all(location: str | None = None, station: str | None = None) -> list[ForecastResponse]:
    return handlers.forecast_all(location=location, station=station)


@router.get("/forecast/{location}", response_model=list[ForecastResponse])
def forecast_location(location: str) -> list[ForecastResponse]:
    return handlers.forecast_location(location)


@router.get("/station-card")
def station_card(station: str = Query(..., description="Station id, e.g. DEL_AV")):
    """UI-oriented card: current AQI + 1/6/12/24h forecasts (+ uncertainty if present)."""
    return handlers.station_card(station=station)


@router.get("/ncr-map-surface")
def ncr_map_surface(
    location: str | None = Query(default="delhi", description="Location id, e.g. delhi"),
    include_forecasts: bool = Query(default=True),
    warm_batch: int = Query(default=4, ge=0, le=20),
):
    """Bulk NCR station AQI for map heatmap / forecast time slider."""
    return handlers.ncr_map_surface(
        location=location,
        include_forecasts=include_forecasts,
        warm_batch=warm_batch,
    )


@router.get("/pollutants")
def pollutants(location: str | None = None, station: str | None = None):
    return handlers.pollutants(location=location, station=station)


@router.get("/weather")
def weather(location: str = Query(..., description="Location id, e.g. delhi")):
    return handlers.weather(location=location)


@router.get("/fire-activity")
def fire_activity(location: str | None = None, station: str | None = None):
    return handlers.fire_activity(location=location, station=station)


@router.get("/nasa-fires")
def nasa_fires(
    day_range: int = Query(default=3, ge=1, le=10),
    west: float | None = None,
    south: float | None = None,
    east: float | None = None,
    north: float | None = None,
):
    """Live NASA FIRMS VIIRS detections (GeoJSON + normalized records)."""
    return handlers.nasa_fire_detections(
        day_range=day_range, west=west, south=south, east=east, north=north
    )


@router.get("/nasa-fire-impact")
def nasa_fire_impact(
    station: str | None = Query(default=None, description="Optional single station_id"),
    day_range: int = Query(default=3, ge=1, le=10),
    include_aerosol: bool = Query(default=True),
):
    """Station-specific fire influence, why-AQI panel, transport corridors."""
    return handlers.nasa_fire_impact(
        station=station, day_range=day_range, include_aerosol=include_aerosol
    )


@router.get("/nasa-aerosol")
def nasa_aerosol(
    station: str | None = Query(default=None),
    latitude: float | None = Query(default=None),
    longitude: float | None = Query(default=None),
):
    """NASA OMPS Aerosol Index (or supporting AOD proxy). Not PM2.5 / not AQI."""
    return handlers.nasa_aerosol(station=station, latitude=latitude, longitude=longitude)


@router.get("/fire-influence-validation")
def fire_influence_validation(stations: str | None = Query(default=None)):
    """Station-isolation validation for DEL_DWK / DEL_LOD / …"""
    return handlers.fire_influence_validation(stations=stations)


@router.get("/regional-transport")
def regional_transport(location: str | None = None, station: str | None = None):
    return handlers.regional_transport(location=location, station=station)


@router.get("/model-info", response_model=ModelInfo)
def model_info() -> ModelInfo:
    return handlers.model_info()


@router.get("/metrics")
def metrics():
    return handlers.metrics()


@router.get("/features")
def features():
    return handlers.features()


@router.get("/factors/availability")
def factor_availability():
    return handlers.factor_availability()


@router.get("/experimental/horizon-forecast")
def experimental_horizon_forecast(
    station: str = Query(..., description="Station id, e.g. DEL_AV"),
    horizon: int = Query(..., description="12, 48, or 72"),
    enable_experimental: bool = Query(False, description="Opt-in for staged candidates"),
):
    """Staged horizon candidates only — production /forecast unchanged."""
    return handlers.experimental_horizon_forecast(
        station=station, horizon=horizon, enable_experimental=enable_experimental
    )


@router.get("/explainability/groups")
def explainability_groups():
    return handlers.explainability_groups()


@router.get("/explainability/local")
def explainability_local(
    station: str = Query(..., description="Station id, e.g. DEL_AV"),
    horizon: int = Query(1, ge=1, le=72),
):
    return handlers.explainability_local(station=station, horizon=horizon)


@router.get("/ablation")
def ablation_metrics():
    return handlers.ablation_metrics()


@router.get("/data-freshness")
def data_freshness():
    return handlers.data_freshness_summary()


@router.post("/predict", response_model=ForecastResponse)
def predict(req: PredictRequest) -> ForecastResponse:
    return handlers.predict(req)


@router.post("/scenarios")
def scenarios(payload: dict):
    return handlers.scenarios(payload)

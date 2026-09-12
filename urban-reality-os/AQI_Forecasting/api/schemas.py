"""Pydantic response/request models for the FastAPI service."""

from __future__ import annotations

from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field


class DataFreshness(BaseModel):
    source: str
    retrieved_at: str | None = None
    observation_time: str | None = None
    data_age_seconds: float | None = None
    ttl_seconds: int | None = None
    status: Literal["fresh", "stale", "unavailable", "proxy", "historical", "miss"] = "fresh"
    coverage: str | None = None
    validation_status: str | None = None
    note: str | None = None
    cache_key: str | None = None
    namespace: str | None = None


class HealthResponse(BaseModel):
    status: str
    timezone: str
    production_model: str | None = None
    api_namespace: str | None = "/api/v1"
    cache_backend: str | None = None
    cache_path: str | None = None
    data_role: str | None = None


class StationOut(BaseModel):
    id: str
    name: str
    latitude: float
    longitude: float


class LocationOut(BaseModel):
    id: str
    name: str
    state: str | None = None
    latitude: float
    longitude: float
    stations: list[StationOut]


class CurrentAQI(BaseModel):
    location: str | None
    station: str
    station_name: str | None = None
    timestamp: str | None
    aqi: float | None
    aqi_category: str | None
    dominant_pollutant: str | None
    pollutants: dict[str, Any]
    weather: dict[str, Any]
    source: str
    note: str | None = None
    freshness: DataFreshness | None = None
    current_status: Literal["fresh", "stale", "unavailable"] | None = None
    current_age_minutes: float | None = None


class ForecastRow(BaseModel):
    model_config = ConfigDict(extra="ignore")

    timestamp: str
    forecast_hour: int
    predicted_aqi: float
    lower_bound: float | None = None
    upper_bound: float | None = None
    aqi_category: str | None = None
    dominant_pollutant: str | None = None
    method: str | None = None
    weather_input_mode: str | None = None
    weather_forecast_applied: bool | None = None
    weather_forecast_timestamp: str | None = None


class ForecastResponse(BaseModel):
    location: str | None
    station: str
    forecast_generated_at: str | None = None
    horizon_hours: int = 72
    forecasts: list[ForecastRow]
    freshness: DataFreshness | None = None


class PredictRequest(BaseModel):
    station_id: str = Field(..., examples=["DEL_AV"])
    location: str | None = None


class ModelInfo(BaseModel):
    production_model: str | None
    training_date: str | None = None
    dataset_range: list[str] | None = None
    n_features: int | None = None
    split: dict[str, Any] | None = None
    note: str
    data_role: str | None = None
    pollution_coverage: dict[str, Any] | None = None

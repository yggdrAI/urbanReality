"""REST API for current conditions, 72-hour forecasts, and model metadata.

Canonical namespace: ``/api/v1/*``.
Legacy unversioned routes remain as backward-compatible aliases for the dashboard.
"""

from __future__ import annotations

from fastapi import FastAPI, Response
from fastapi.middleware.cors import CORSMiddleware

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
from api.v1.router import router as v1_router
from src.config import load_config

cfg = load_config()

app = FastAPI(
    title=cfg["api"]["title"],
    version=cfg["api"]["version"],
    description=(
        "72-hour Delhi NCR AQI forecast service (Indian NAQI). "
        "Canonical API: /api/v1. Legacy unversioned routes are deprecated aliases."
    ),
)

# Allow Urban Reality Vite origin (and local dashboard) to call the API directly.
app.add_middleware(
    CORSMiddleware,
    allow_origins=[
        "http://localhost:5173",
        "http://127.0.0.1:5173",
        "http://localhost:3000",
        "http://127.0.0.1:3000",
    ],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(v1_router, prefix="/api/v1")


def _deprecate(response: Response) -> None:
    response.headers["Deprecation"] = "true"
    response.headers["Link"] = '</api/v1>; rel="successor-version"'
    response.headers["X-API-Warn"] = handlers.DEPRECATION_NOTE


# --- Legacy aliases (dashboard-compatible) ---


@app.get("/health", response_model=HealthResponse, deprecated=True, tags=["legacy"])
def health_alias(response: Response) -> HealthResponse:
    _deprecate(response)
    return handlers.health()


@app.get("/locations", response_model=list[LocationOut], deprecated=True, tags=["legacy"])
def locations_alias(response: Response) -> list[LocationOut]:
    _deprecate(response)
    return handlers.locations()


@app.get("/current", response_model=list[CurrentAQI], deprecated=True, tags=["legacy"])
def current_alias(
    response: Response,
    location: str | None = None,
    station: str | None = None,
) -> list[CurrentAQI]:
    _deprecate(response)
    return handlers.current(location=location, station=station)


@app.get("/forecast", response_model=list[ForecastResponse], deprecated=True, tags=["legacy"])
def forecast_all_alias(
    response: Response,
    location: str | None = None,
    station: str | None = None,
) -> list[ForecastResponse]:
    _deprecate(response)
    return handlers.forecast_all(location=location, station=station)


@app.get("/forecast/{location}", response_model=list[ForecastResponse], deprecated=True, tags=["legacy"])
def forecast_location_alias(location: str, response: Response) -> list[ForecastResponse]:
    _deprecate(response)
    return handlers.forecast_location(location)


@app.post("/predict", response_model=ForecastResponse, deprecated=True, tags=["legacy"])
def predict_alias(req: PredictRequest, response: Response) -> ForecastResponse:
    _deprecate(response)
    return handlers.predict(req)


@app.get("/model-info", response_model=ModelInfo, deprecated=True, tags=["legacy"])
def model_info_alias(response: Response) -> ModelInfo:
    _deprecate(response)
    return handlers.model_info()


@app.get("/metrics", deprecated=True, tags=["legacy"])
def metrics_alias(response: Response):
    _deprecate(response)
    return handlers.metrics()


@app.get("/features", deprecated=True, tags=["legacy"])
def features_alias(response: Response):
    _deprecate(response)
    return handlers.features()


@app.get("/factors/availability", deprecated=True, tags=["legacy"])
def factor_availability_alias(response: Response):
    _deprecate(response)
    return handlers.factor_availability()


@app.get("/explainability/groups", deprecated=True, tags=["legacy"])
def explainability_groups_alias(response: Response):
    _deprecate(response)
    return handlers.explainability_groups()


@app.get("/ablation", deprecated=True, tags=["legacy"])
def ablation_alias(response: Response):
    _deprecate(response)
    return handlers.ablation_metrics()


@app.post("/scenarios", deprecated=True, tags=["legacy"])
def scenarios_alias(payload: dict, response: Response):
    _deprecate(response)
    return handlers.scenarios(payload)


def main() -> None:
    import uvicorn

    uvicorn.run("api.app:app", host=cfg["api"]["host"], port=int(cfg["api"]["port"]), reload=False)


if __name__ == "__main__":
    main()

"""
Urban intelligence microservice — feature/score/prediction enrichment.
Node api-server calls POST /analyze with { geo, rawData, featuresSeed? }.
"""
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

from models.features import compute_features
from models.scores import compute_scores
from models.predictions import predict_future

app = FastAPI(title="Urban AI Engine", version="1.0.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
def health():
    return {"ok": True, "service": "urban-ai-engine"}


@app.post("/analyze")
def analyze(data: dict):
    raw = data.get("rawData") or {}
    geo = data.get("geo") or {}
    seed = data.get("featuresSeed") or {}

    features = compute_features(raw, geo)
    for k, v in seed.items():
        if v is not None and k in features:
            features[k] = v

    scores = compute_scores(features)
    predictions = predict_future(features, scores)

    return {
        "features": features,
        "scores": scores,
        "predictions": predictions,
        "insights": None,
    }

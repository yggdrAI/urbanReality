"""
FastAPI AI Engine for Urban Intelligence
Main server that exposes ML models via REST API
"""

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from typing import Dict, Any, List, Optional
import logging

# Import models
from models.features import compute_features, standardize_features, safe
from models.scores import compute_scores, get_score_recommendations
from models.predictions import predict_future, predict_infrastructure_needs, predict_intervention_impact

# Setup logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)

# Initialize FastAPI
app = FastAPI(
    title="Urban Intelligence AI Engine",
    description="ML backend for urban analysis and predictions",
    version="1.0.0"
)

# CORS middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# ============================================================================
# Request/Response Models
# ============================================================================

class AnalyzeRequest(BaseModel):
    """Request model for /analyze endpoint"""
    aqi: float = 100
    population: int = 50000
    hospitals: int = 0
    schools: int = 0
    temperature: float = 25
    humidity: float = 55
    wind_speed: float = 5
    urban_percentage: float = 50


class ScoreRequest(BaseModel):
    """Request model for /score endpoint"""
    features: Dict[str, float]


class PredictRequest(BaseModel):
    """Request model for /predict endpoint"""
    features: Dict[str, float]
    years: int = 10


class InterventionRequest(BaseModel):
    """Request model for /intervention-impact endpoint"""
    features: Dict[str, float]
    interventions: List[str]


# ============================================================================
# Endpoints
# ============================================================================

@app.get("/")
async def root():
    """Root endpoint - health check"""
    return {
        "status": "online",
        "service": "Urban Intelligence AI Engine",
        "version": "1.0.0"
    }


@app.post("/analyze")
async def analyze(request: AnalyzeRequest):
    """
    Compute features from raw city data
    
    Input: Raw metrics (AQI, population, hospitals, schools, etc.)
    Output: Engineered ML features
    """
    try:
        logger.info(f"Analyzing data: pop={request.population}, aqi={request.aqi}")
        
        # Convert request to dict
        data = request.dict()
        
        # Compute features
        features = compute_features(data)
        
        return {
            "status": "success",
            "features": features,
            "standardized": standardize_features(features)
        }
    
    except Exception as e:
        logger.error(f"Analysis error: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/score")
async def score(request: ScoreRequest):
    """
    Compute city scores from features
    
    Input: Features (from /analyze)
    Output: Multi-dimensional scores (healthcare, environment, livability, etc.)
    """
    try:
        logger.info("Computing scores")
        
        # Validate features
        if not request.features:
            raise ValueError("Features dictionary cannot be empty")
        
        # Compute scores
        scores = compute_scores(request.features)
        
        # Get recommendations
        recommendations = get_score_recommendations(scores)
        
        return {
            "status": "success",
            "scores": scores,
            "recommendations": recommendations
        }
    
    except Exception as e:
        logger.error(f"Scoring error: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/predict")
async def predict(request: PredictRequest):
    """
    Predict future city growth
    
    Input: Features + years to predict
    Output: Population, density, infrastructure, economic indices for each year
    """
    try:
        years = request.years or 10
        if years < 1 or years > 20:
            raise ValueError("Years must be between 1 and 20")
        
        logger.info(f"Predicting {years} years ahead")
        
        # Get predictions
        predictions = predict_future(request.features, years)
        
        return {
            "status": "success",
            "predictions": predictions,
            "base_year": 2024,
            "end_year": 2024 + years
        }
    
    except Exception as e:
        logger.error(f"Prediction error: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/infrastructure-needs")
async def infrastructure_needs(request: PredictRequest):
    """
    Predict infrastructure needs
    
    Input: Features + years to predict
    Output: Specific infrastructure capacity requirements (hospitals, schools, buses, etc.)
    """
    try:
        years = request.years or 10
        logger.info(f"Calculating infrastructure needs for {years} years")
        
        needs = predict_infrastructure_needs(request.features, years)
        
        return {
            "status": "success",
            "infrastructure_needs": needs
        }
    
    except Exception as e:
        logger.error(f"Infrastructure needs error: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/intervention-impact")
async def intervention_impact(request: InterventionRequest):
    """
    Estimate impact of proposed interventions
    
    Input: Features + list of interventions (green_spaces, hospitals, schools, public_transport, renewable_energy)
    Output: Expected impact on livability, environment, economy, timeline, cost
    """
    try:
        valid_interventions = {
            "green_spaces",
            "hospitals",
            "schools",
            "public_transport",
            "renewable_energy"
        }
        
        # Validate interventions
        for intervention in request.interventions:
            if intervention not in valid_interventions:
                raise ValueError(
                    f"Invalid intervention: {intervention}. "
                    f"Valid options: {', '.join(valid_interventions)}"
                )
        
        logger.info(f"Computing impact for: {request.interventions}")
        
        impacts = predict_intervention_impact(request.features, request.interventions)
        
        return {
            "status": "success",
            "interventions": request.interventions,
            "impacts": impacts
        }
    
    except Exception as e:
        logger.error(f"Intervention impact error: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.post("/full-analysis")
async def full_analysis(request: AnalyzeRequest):
    """
    One-stop endpoint for complete analysis
    
    Combines: feature engineering + scoring + predictions
    """
    try:
        logger.info("Running full analysis")
        
        # 1. Compute features
        data = request.dict()
        features = compute_features(data)
        
        # 2. Compute scores
        scores = compute_scores(features)
        
        # 3. Get predictions
        predictions = predict_future(features, 10)
        
        # 4. Get infrastructure needs
        infra_needs = predict_infrastructure_needs(features, 5)
        
        # 5. Get recommendations
        recommendations = get_score_recommendations(scores)
        
        return {
            "status": "success",
            "features": features,
            "scores": scores,
            "predictions": {year: pred for year, pred in list(predictions.items())[:3]},  # First 3 years
            "infrastructure_needs": {year: need for year, need in list(infra_needs.items())[:3]},
            "recommendations": recommendations,
            "metadata": {
                "base_year": 2024,
                "analysis_type": "full",
                "models_used": [
                    "feature_engineering",
                    "scoring",
                    "growth_prediction",
                    "infrastructure_needs"
                ]
            }
        }
    
    except Exception as e:
        logger.error(f"Full analysis error: {str(e)}")
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/health")
async def health_check():
    """Health check endpoint"""
    return {
        "status": "healthy",
        "service": "Urban Intelligence AI Engine",
        "timestamp": str(__import__('datetime').datetime.now())
    }


# ============================================================================
# Error Handlers
# ============================================================================

@app.exception_handler(ValueError)
async def value_error_handler(request, exc):
    return {
        "status": "error",
        "error": str(exc)
    }


# ============================================================================
# Main
# ============================================================================

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(
        app,
        host="0.0.0.0",
        port=8000,
        log_level="info"
    )

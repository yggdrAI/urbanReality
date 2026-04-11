"""
Scoring Models
Converts features into multi-dimensional city scores
"""

import numpy as np
from typing import Dict, Any


def safe(val: Any, fallback: float = 0.0) -> float:
    """Safely convert value to float"""
    if val is None or val == "":
        return fallback
    try:
        return float(val)
    except (ValueError, TypeError):
        return fallback


def normalize(value: float, min_val: float = 0.0, max_val: float = 100.0) -> float:
    """Normalize value to 0-100 scale"""
    if max_val == min_val:
        return 50.0
    normalized = ((value - min_val) / (max_val - min_val)) * 100
    return max(0, min(100, normalized))


def compute_scores(features: Dict[str, float]) -> Dict[str, float]:
    """
    Compute multi-dimensional scores from features
    
    Input: computed features from feature engineering
    Output: {
        healthcare: 0-100,
        environment: 0-100,
        infrastructure: 0-100,
        livability: 0-100,
        economic_potential: 0-100,
        growth_probability: 0-100,
        resilience: 0-100
    }
    """
    
    # Extract features with defaults
    hospital_density = safe(features.get("hospital_density"), 0)
    education_index = safe(features.get("education_index"), 0)
    environmental_quality = safe(features.get("environmental_quality"), 50)
    climate_stress = safe(features.get("climate_stress"), 50)
    infrastructure_index = safe(features.get("infrastructure_index"), 50)
    population_density = safe(features.get("population_density"), 500)
    urban_percentage = safe(features.get("urban_percentage"), 50)
    livability_baseline = safe(features.get("livability_baseline"), 50)
    
    # Healthcare Score (based on hospital density)
    # 0 hospitals per 10k = 0
    # 1 hospital per 10k = 50
    # 5+ hospitals per 10k = 100
    healthcare_score = normalize(hospital_density * 20, 0, 100)
    
    # Education Score (based on school density)
    education_score = normalize(education_index * 20, 0, 100)
    
    # Environment Score (direct from environmental quality)
    environment_score = environmental_quality
    
    # Infrastructure Score
    infrastructure_score = infrastructure_index
    
    # Livability Score (weighted combination of multiple factors)
    livability_score = livability_baseline
    
    # Economic Potential (function of population density and urban percentage)
    # Higher population density + higher urban percentage = higher potential
    economic_potential = (
        normalize(population_density, 0, 10000) * 0.6 +
        urban_percentage * 0.4
    )
    
    # Growth Probability (based on livability and economic potential)
    # Higher livability and economic potential increase growth
    growth_probability = (
        livability_score * 0.5 +
        economic_potential * 0.5
    )
    
    # Resilience Score (inverse of climate stress + infrastructure strength)
    resilience_score = (
        (100 - climate_stress) * 0.5 +
        infrastructure_score * 0.5
    )
    
    return {
        "healthcare": round(healthcare_score, 2),
        "education": round(education_score, 2),
        "environment": round(environment_score, 2),
        "infrastructure": round(infrastructure_score, 2),
        "livability": round(livability_score, 2),
        "economic_potential": round(economic_potential, 2),
        "growth_probability": round(growth_probability, 2),
        "resilience": round(resilience_score, 2),
        "overall_score": round(
            (livability_score + environment_score + infrastructure_score + resilience_score) / 4,
            2
        )
    }


def get_score_rating(score: float) -> str:
    """Convert numeric score to rating"""
    if score >= 80:
        return "Excellent"
    elif score >= 60:
        return "Good"
    elif score >= 40:
        return "Fair"
    elif score >= 20:
        return "Poor"
    else:
        return "Critical"


def get_score_recommendations(scores: Dict[str, float]) -> Dict[str, list]:
    """Generate recommendations based on scores"""
    recommendations = {
        "priorities": [],
        "strengths": [],
        "opportunities": []
    }
    
    # Identify weakest areas
    weak_areas = sorted(
        [(k, v) for k, v in scores.items() if k != "overall_score"],
        key=lambda x: x[1]
    )[:3]
    
    for area, score in weak_areas:
        if score < 40:
            recommendations["priorities"].append(
                f"Critical: Improve {area.replace('_', ' ')} (score: {score})"
            )
        elif score < 60:
            recommendations["priorities"].append(
                f"Focus on {area.replace('_', ' ')} (score: {score})"
            )
    
    # Identify strong areas
    strong_areas = sorted(
        [(k, v) for k, v in scores.items() if k != "overall_score"],
        key=lambda x: x[1],
        reverse=True
    )[:2]
    
    for area, score in strong_areas:
        if score > 70:
            recommendations["strengths"].append(
                f"Excellent {area.replace('_', ' ')}: {score}"
            )
    
    # Opportunities
    if scores.get("economic_potential", 0) > 60 and scores.get("livability", 0) > 60:
        recommendations["opportunities"].append("High growth potential with maintaining livability")
    
    if scores.get("healthcare", 0) > 70 and scores.get("education", 0) > 70:
        recommendations["opportunities"].append("Strong human capital development potential")
    
    if scores.get("environment", 0) > 80:
        recommendations["opportunities"].append("Excellent environmental foundation for sustainable development")
    
    return recommendations


if __name__ == "__main__":
    # Test
    test_features = {
        "population_density": 800,
        "hospital_density": 0.5,
        "education_index": 0.3,
        "environmental_quality": 75,
        "climate_stress": 30,
        "infrastructure_index": 65,
        "livability_baseline": 70,
        "urban_percentage": 75
    }
    
    scores = compute_scores(test_features)
    print("Scores:", scores)
    print("Recommendations:", get_score_recommendations(scores))

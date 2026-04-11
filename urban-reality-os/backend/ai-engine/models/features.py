"""
Feature Engineering
Transforms raw city data into ML-ready features
"""

import numpy as np
import pandas as pd
from typing import Dict, Any


def safe(val: Any, fallback: float = 0.0) -> float:
    """Safely convert value to float, handling None and NaN"""
    if val is None or val == "" or (isinstance(val, float) and np.isnan(val)):
        return fallback
    try:
        return float(val)
    except (ValueError, TypeError):
        return fallback


def compute_features(data: Dict[str, Any]) -> Dict[str, float]:
    """
    Compute ML features from raw city data
    
    Input: {
        population: int,
        hospitals: int,
        schools: int,
        aqi: float,
        temperature: float,
        humidity: float,
        wind_speed: float,
        urban_percentage: float
    }
    
    Output: {
        population_density: float,
        hospital_density: float,
        education_index: float,
        environmental_quality: float,
        climate_stress: float,
        infrastructure_index: float,
        livability_baseline: float
    }
    """
    
    # Extract and validate inputs
    population = safe(data.get("population"), 50000)
    hospitals = safe(data.get("hospitals"), 0)
    schools = safe(data.get("schools"), 0)
    aqi = safe(data.get("aqi"), 100)
    temperature = safe(data.get("temperature"), 25)
    humidity = safe(data.get("humidity"), 55)
    wind_speed = safe(data.get("wind_speed"), 5)
    urban_percentage = safe(data.get("urban_percentage"), 50)
    
    # Normalize population to per-sq-km
    population_density = population / 100  # Assuming area of 100 sq-km for normalization
    
    # Healthcare infrastructure density
    hospital_density = (hospitals / max(1, population)) * 10000
    
    # Education infrastructure
    education_index = (schools / max(1, population)) * 10000
    
    # Environmental quality (inverse of AQI)
    # AQI 0-50 = Good (score 100)
    # AQI 51-100 = Moderate (score 75)
    # AQI 101-150 = Unhealthy for sensitive groups (score 50)
    # AQI 151-200 = Unhealthy (score 25)
    # AQI 201+ = Very unhealthy (score 0)
    if aqi <= 50:
        environmental_quality = 100
    elif aqi <= 100:
        environmental_quality = 75
    elif aqi <= 150:
        environmental_quality = 50
    elif aqi <= 200:
        environmental_quality = 25
    else:
        environmental_quality = 0
    
    # Climate stress index (based on temperature and humidity)
    # Heat stress: temp > 35°C is high stress
    # Humidity stress: humidity > 80% is high stress
    temp_stress = max(0, (temperature - 20) / 15 * 100) if temperature > 20 else 0
    humidity_stress = max(0, (humidity - 50) / 50 * 100) if humidity > 50 else 0
    climate_stress = (temp_stress + humidity_stress) / 2
    
    # Infrastructure score (normalized)
    total_amenities = hospitals + schools
    infrastructure_index = min(100, (total_amenities / max(1, population)) * 10000)
    
    # Livability baseline (weighted average of factors)
    livability_baseline = (
        environmental_quality * 0.35 +
        infrastructure_index * 0.30 +
        (100 - climate_stress) * 0.20 +
        (urban_percentage) * 0.15
    )
    
    return {
        "population_density": round(population_density, 2),
        "hospital_density": round(hospital_density, 4),
        "education_index": round(education_index, 4),
        "environmental_quality": round(environmental_quality, 2),
        "climate_stress": round(climate_stress, 2),
        "infrastructure_index": round(infrastructure_index, 2),
        "livability_baseline": round(livability_baseline, 2),
        "urban_percentage": round(urban_percentage, 2),
        "raw_aqi": round(aqi, 2)
    }


def normalize_feature(value: float, min_val: float = 0, max_val: float = 100) -> float:
    """Min-max normalization"""
    if max_val == min_val:
        return 50.0
    return max(0, min(100, ((value - min_val) / (max_val - min_val)) * 100))


def standardize_features(features: Dict[str, float]) -> Dict[str, float]:
    """Standardize features for model consistency"""
    return {
        key: normalize_feature(value)
        for key, value in features.items()
        if not key.startswith("raw_")
    }


if __name__ == "__main__":
    # Test
    test_data = {
        "population": 100000,
        "hospitals": 5,
        "schools": 20,
        "aqi": 85,
        "temperature": 28,
        "humidity": 65,
        "wind_speed": 8,
        "urban_percentage": 75
    }
    
    features = compute_features(test_data)
    print("Features:", features)
    print("Standardized:", standardize_features(features))

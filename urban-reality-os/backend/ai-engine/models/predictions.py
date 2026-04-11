"""
Prediction Models
Forecasts future city development based on current features
"""

import numpy as np
from typing import Dict, Any, List


def safe(val: Any, fallback: float = 0.0) -> float:
    """Safely convert value to float"""
    if val is None or val == "":
        return fallback
    try:
        return float(val)
    except (ValueError, TypeError):
        return fallback


def predict_future(features: Dict[str, float], years: int = 10) -> Dict[str, Any]:
    """
    Predict future city growth trajectories
    
    Input: computed features
    Input: years to predict (1-20)
    Output: {
        year_YYYY: {
            population: estiamte,
            density_increase: pct,
            infrastructure_demand: score,
            environmental_pressure: score,
            economic_indices: {}
        },
        ...
    }
    """
    
    # Extract baseline metrics
    population_density = safe(features.get("population_density"), 500)
    livability = safe(features.get("livability_baseline"), 50)
    environmental_quality = safe(features.get("environmental_quality"), 50)
    urban_percentage = safe(features.get("urban_percentage"), 50)
    infrastructure_index = safe(features.get("infrastructure_index"), 50)
    
    # Clamp years
    years = max(1, min(20, years))
    
    # Calculate growth rates based on livability and economic potential
    # Higher livability = higher growth rate
    base_growth_rate = 0.015  # 1.5% base
    livability_multiplier = (livability / 100) * 0.03  # Up to 3% added growth
    growth_rate = base_growth_rate + livability_multiplier
    
    # Environmental degradation rate
    # Higher growth = more environmental pressure
    # Better initial environment = slower degradation
    env_degradation_rate = 0.02 * (growth_rate / base_growth_rate) * (1 - (environmental_quality / 100))
    
    # Infrastructure demand rate
    # Grows with population
    infra_demand_rate = growth_rate * 1.5
    
    predictions = {}
    current_year = 2024
    
    for year_offset in range(1, years + 1):
        year = current_year + year_offset
        
        # Population compound growth
        population_factor = (1 + growth_rate) ** year_offset
        estimated_population = population_density * population_factor * 100  # Convert back to absolute
        
        # Density increase percentage
        density_increase_pct = (population_factor - 1) * 100
        
        # Infrastructure demand (grows with population)
        # Assuming base infrastructure index needs to grow
        base_infrastructure = infrastructure_index
        required_infrastructure = base_infrastructure * (1 + (infra_demand_rate * year_offset))
        infrastructure_gap = max(0, required_infrastructure - base_infrastructure)
        infrastructure_demand = min(100, infrastructure_gap / 10)
        
        # Environmental pressure (increases with population)
        # Better environment degrades slower
        residual_env_quality = environmental_quality * (1 - (env_degradation_rate * year_offset)) ** 0.5
        environmental_pressure = 100 - residual_env_quality
        
        # Economic indices
        gdp_growth_index = (population_factor * 100) + ((livability - 50) / 5)
        fiscal_capacity = (infrastructure_index / 100) * population_factor * 100
        investment_attractiveness = (livability / 100) * population_factor * 100
        
        predictions[f"year_{year}"] = {
            "population": int(estimated_population),
            "density_increase_pct": round(density_increase_pct, 2),
            "population_factor": round(population_factor, 3),
            "infrastructure_demand_score": round(infrastructure_demand, 2),
            "environmental_pressure_score": round(environmental_pressure, 2),
            "residual_environmental_quality": round(residual_env_quality, 2),
            "economic_indices": {
                "gdp_growth_index": round(gdp_growth_index, 2),
                "fiscal_capacity": round(fiscal_capacity, 2),
                "investment_attractiveness": round(investment_attractiveness, 2)
            },
            "scenarios": {
                "conservative": {
                    "population": int(estimated_population * 0.85),
                    "growth_rate": round(growth_rate * 0.6, 4)
                },
                "moderate": {
                    "population": int(estimated_population),
                    "growth_rate": round(growth_rate, 4)
                },
                "aggressive": {
                    "population": int(estimated_population * 1.4),
                    "growth_rate": round(growth_rate * 1.4, 4)
                }
            }
        }
    
    return predictions


def predict_infrastructure_needs(features: Dict[str, float], years: int = 10) -> Dict[str, Any]:
    """
    Predict specific infrastructure needs
    """
    
    population_density = safe(features.get("population_density"), 500)
    hospital_density = safe(features.get("hospital_density"), 0.1)
    education_index = safe(features.get("education_index"), 0.1)
    livability = safe(features.get("livability_baseline"), 50)
    
    # Growth rate
    growth_rate = 0.015 + (livability / 100) * 0.03
    
    predictions = {}
    
    for year_offset in range(1, years + 1):
        factor = (1 + growth_rate) ** year_offset
        
        # Calculate needs based on standard ratios
        # Typical: 150 people per bed, 1 school per 1000 people, 1 police per 500 people
        predicted_population = population_density * factor * 100
        
        needs = {
            "hospital_beds_needed": int(predicted_population / 150) + int(safe(features.get("hospital_density"), 0) * 100),
            "schools_needed": int(predicted_population / 1000),
            "police_stations_needed": int(predicted_population / 500),
            "parking_spaces": int(predicted_population * 0.3),  # 1 space per 3-4 people
            "water_treatment_capacity_mld": max(50, int(predicted_population / 1000)),  # MLD = Million Liters/Day
            "power_capacity_mw": max(10, int(predicted_population / 50000) * 10),  # MW
            "public_transport_buses": max(1, int(predicted_population / 10000))
        }
        
        predictions[f"year_{2024 + year_offset}"] = needs
    
    return predictions


def predict_intervention_impact(features: Dict[str, float], interventions: List[str]) -> Dict[str, float]:
    """
    Estimate impact of proposed interventions
    
    Interventions: ["green_spaces", "hospitals", "schools", "public_transport", "renewable_energy"]
    """
    
    livability = safe(features.get("livability_baseline"), 50)
    environmental_quality = safe(features.get("environmental_quality"), 50)
    
    impact = {}
    
    for intervention in interventions:
        if intervention == "green_spaces":
            # Improves environmental quality and livability
            impact[intervention] = {
                "environmental_quality_increase": min(10, (100 - environmental_quality) * 0.15),
                "livability_increase": 5,
                "implementation_timeline_years": 2,
                "estimated_cost_millions": 50
            }
        elif intervention == "hospitals":
            impact[intervention] = {
                "healthcare_score_increase": 10,
                "livability_increase": 3,
                "population_attraction": 2,
                "implementation_timeline_years": 3,
                "estimated_cost_millions": 100
            }
        elif intervention == "schools":
            impact[intervention] = {
                "education_score_increase": 12,
                "livability_increase": 4,
                "human_capital_development": 5,
                "implementation_timeline_years": 2,
                "estimated_cost_millions": 80
            }
        elif intervention == "public_transport":
            impact[intervention] = {
                "infrastructure_score_increase": 8,
                "livability_increase": 6,
                "congestion_reduction": 15,
                "implementation_timeline_years": 4,
                "estimated_cost_millions": 500
            }
        elif intervention == "renewable_energy":
            impact[intervention] = {
                "environmental_quality_increase": 15,
                "livability_increase": 3,
                "emission_reduction_pct": 30,
                "implementation_timeline_years": 5,
                "estimated_cost_millions": 200
            }
    
    return impact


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
    
    predictions = predict_future(test_features, 10)
    print("Predictions:", predictions["year_2025"])
    
    infra_needs = predict_infrastructure_needs(test_features, 5)
    print("\nInfra Needs:", infra_needs["year_2025"])
    
    impacts = predict_intervention_impact(
        test_features, 
        ["green_spaces", "hospitals", "public_transport"]
    )
    print("\nIntervention Impacts:", impacts)

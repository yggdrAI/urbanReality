"""Unit tests for CPCB National AQI sub-index and category logic."""

from src.aqi_calculator import calculate_aqi, category_from_aqi, sub_index


def test_pm25_good_boundary():
    assert abs(sub_index("pm25", 30) - 50) < 1e-6
    name, _ = category_from_aqi(50)
    assert name == "Good"


def test_pm25_satisfactory_mid():
    # Cp=45, BP 31–60 → I 51–100
    value = sub_index("pm25", 45)
    expected = (100 - 51) / (60 - 31) * (45 - 31) + 51
    assert abs(value - expected) < 1e-6
    name, _ = category_from_aqi(value)
    assert name == "Satisfactory"


def test_pm10_moderate_upper():
    assert abs(sub_index("pm10", 250) - 200) < 1e-6


def test_co_units_mg_m3():
    value = sub_index("co", 1.5)
    assert 51 <= value <= 100


def test_missing_pollutant_skipped():
    result = calculate_aqi({"pm25": 80, "pm10": 160, "no2": 90, "pb": None})
    assert result.sufficient
    assert result.aqi is not None
    assert "pb" not in result.sub_indices


def test_requires_pm_and_three_pollutants():
    result = calculate_aqi({"no2": 40, "so2": 20, "co": 0.5}, require_pm=True)
    assert result.sufficient is False
    result_ok = calculate_aqi({"pm25": 40, "no2": 40, "so2": 20})
    assert result_ok.sufficient is True


def test_dominant_is_worst_sub_index():
    result = calculate_aqi({"pm25": 250, "pm10": 80, "no2": 40})
    assert result.dominant_pollutant == "pm25"


def test_cap_at_500():
    result = calculate_aqi({"pm25": 800, "pm10": 900, "no2": 50}, cap=True)
    assert result.aqi == 500
    assert result.category == "Severe"


def test_negative_concentration_ignored():
    assert sub_index("pm25", -5) is None

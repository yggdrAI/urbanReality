"""Leakage / recipe tests for horizon candidates."""

from src.horizon_models.leakage import assert_no_future_era5_in_horizon_weather, run_leakage_suite
from src.horizon_models.recipes import ablation_specs, build_feature_list, primary_recipe_flags
from src.horizon_models.selector import staging_forecast_payload


def test_no_era5_in_horizon_weather_columns():
    assert_no_future_era5_in_horizon_weather()


def test_h12_primary_excludes_era5():
    flags = primary_recipe_flags(12)
    assert flags["include_era5"] is False
    cols = build_feature_list(
        ["aqi", "aqi_lag_1h", "hour", "temperature", "era5_temperature", "neighbor_aqi_idw", "pm25_x_wind_speed"],
        horizon=12,
        **flags,
    )
    assert "era5_temperature" not in cols
    assert "aqi" in cols
    assert "temperature" in cols


def test_h48_primary_includes_era5():
    flags = primary_recipe_flags(48)
    assert flags["include_era5"] is True
    cols = build_feature_list(
        ["aqi", "hour", "temperature", "era5_temperature", "era5_boundary_layer_height", "neighbor_aqi_idw"],
        horizon=48,
        **flags,
    )
    assert "era5_temperature" in cols
    assert "era5_boundary_layer_height" in cols


def test_ablation_specs_h12_and_h48():
    assert "C_PT_W_S" in ablation_specs(12)
    assert "F_full_recipe" in ablation_specs(48)


def test_leakage_suite_synthetic():
    import pandas as pd

    n = 80
    df = pd.DataFrame(
        {
            "station_id": ["A"] * n,
            "timestamp": pd.date_range("2024-01-01", periods=n, freq="h", tz="Asia/Kolkata"),
            "aqi": list(range(n)),
        }
    )
    df["target_aqi_h12"] = df.groupby("station_id")["aqi"].shift(-12)
    out = run_leakage_suite(df, ["aqi", "era5_temperature"], 12)
    assert out["all_passed"] is True, out

def test_staging_payload_marks_experimental():
    p = staging_forecast_payload(horizon=48, predicted_aqi=210.0, category="Poor", model_version="horizon_h48:test")
    assert p["experimental"] is True
    assert p["production_traffic"] is False
    assert p["horizon"] == 48

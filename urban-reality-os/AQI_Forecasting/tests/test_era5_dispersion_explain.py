"""Unit tests for value-gated atmospheric dispersion explanations."""

from src.era5.dispersion_explain import atmospheric_dispersion_explanation


def test_unfavorable_low_blh_weak_wind():
    out = atmospheric_dispersion_explanation(
        {
            "era5_boundary_layer_height": 250.0,
            "era5_wind_speed": 0.8,
            "era5_archive_coverage_flag": 1.0,
        }
    )
    assert out["available"] is True
    assert out["tone"] == "unfavorable"
    assert "boundary-layer" in out["summary"].lower() or "winds" in out["summary"].lower()


def test_unavailable_without_fields():
    out = atmospheric_dispersion_explanation({"era5_archive_coverage_flag": 0.0})
    assert out["available"] is False


def test_no_single_cause_claim_when_mixed():
    out = atmospheric_dispersion_explanation(
        {
            "era5_boundary_layer_height": 200.0,
            "era5_wind_speed": 5.0,
            "era5_archive_coverage_flag": 1.0,
        }
    )
    assert out["available"] is True
    assert out["tone"] == "mixed"
    assert "not a single-cause" in out["summary"].lower() or "mixed" in out["summary"].lower()

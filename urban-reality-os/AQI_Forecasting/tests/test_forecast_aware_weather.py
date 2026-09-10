"""Forecast-aware weather availability (honest non-overlap with INTERIM span)."""

from pathlib import Path

import pandas as pd

from src.weather_historical_forecast import probe_forecast_aware_availability


def test_interim_alignment_contract_in_module_doc():
    import src.weather_historical_forecast as mod

    assert "2019" in (mod.__doc__ or "")
    assert "UNAVAILABLE" in (mod.__doc__ or "") or "do not cover" in (mod.__doc__ or "").lower()


def test_probe_writes_status_without_network(monkeypatch, tmp_path):
    import src.weather_historical_forecast as mod

    monkeypatch.setattr(mod, "fetch_previous_runs", lambda *a, **k: pd.DataFrame())
    monkeypatch.setattr(mod, "fetch_historical_forecast", lambda *a, **k: pd.DataFrame())

    def fake_resolve(rel):
        s = str(rel).replace("\\", "/")
        if "reports" in s:
            return tmp_path
        from src.config import resolve_path as real

        return real(rel)

    monkeypatch.setattr(mod, "resolve_path", fake_resolve)
    report = probe_forecast_aware_availability("delhi")
    assert report["alignment_with_interim_pollution"]["previous_runs"] == "UNAVAILABLE"
    assert report["alignment_with_interim_pollution"]["historical_forecast"] == "UNAVAILABLE"
    assert (tmp_path / "forecast_aware_weather_status.json").exists()

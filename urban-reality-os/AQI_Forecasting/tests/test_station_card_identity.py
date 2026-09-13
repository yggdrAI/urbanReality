"""Station-card / forecast responses must be keyed by canonical station_id."""

from __future__ import annotations

from fastapi.testclient import TestClient

from api.app import app

client = TestClient(app)

CANONICAL = ("DEL_LOD", "DEL_BAW", "DEL_AV", "DEL_PB", "DEL_ALI")


def test_stations_endpoint_returns_canonical_ids():
    r = client.get("/api/v1/stations")
    assert r.status_code == 200
    ids = {row["id"] for row in r.json()}
    for sid in ("DEL_LOD", "DEL_BAW", "DEL_AV"):
        assert sid in ids


def test_station_card_echoes_requested_station():
    for sid in ("DEL_LOD", "DEL_BAW", "DEL_AV"):
        r = client.get(f"/api/v1/station-card?station={sid}")
        if r.status_code == 404:
            continue
        assert r.status_code == 200, r.text
        body = r.json()
        assert body.get("station") == sid
        assert body.get("station_id") == sid


def test_forecast_endpoint_returns_only_requested_station():
    for sid in ("DEL_LOD", "DEL_BAW"):
        r = client.get(f"/api/v1/forecast?station={sid}")
        if r.status_code == 404:
            continue
        assert r.status_code == 200, r.text
        payload = r.json()
        rows = payload if isinstance(payload, list) else [payload]
        assert rows, f"empty forecast for {sid}"
        for row in rows:
            assert row.get("station") == sid
            assert isinstance(row.get("forecasts"), list)
            assert len(row["forecasts"]) >= 1


def test_lod_and_baw_identity_and_distinct_when_inputs_differ():
    """LOD vs BAW must never swap identities; forecasts differ when tips/history differ."""
    cards = {}
    series = {}
    for sid in ("DEL_LOD", "DEL_BAW"):
        cr = client.get(f"/api/v1/station-card?station={sid}")
        fr = client.get(f"/api/v1/forecast?station={sid}")
        if cr.status_code == 404 or fr.status_code == 404:
            return
        assert cr.status_code == 200, cr.text
        assert fr.status_code == 200, fr.text
        cards[sid] = cr.json()
        payload = fr.json()
        rows = payload if isinstance(payload, list) else [payload]
        match = next(r for r in rows if r.get("station") == sid)
        series[sid] = match

    assert cards["DEL_LOD"]["station_id"] == "DEL_LOD"
    assert cards["DEL_BAW"]["station_id"] == "DEL_BAW"
    assert series["DEL_LOD"]["station"] == "DEL_LOD"
    assert series["DEL_BAW"]["station"] == "DEL_BAW"

    lod_h = {int(r["forecast_hour"]): r["predicted_aqi"] for r in series["DEL_LOD"]["forecasts"]}
    baw_h = {int(r["forecast_hour"]): r["predicted_aqi"] for r in series["DEL_BAW"]["forecasts"]}
    # If tip + history differ, at least one key horizon should differ.
    if cards["DEL_LOD"].get("current_aqi") != cards["DEL_BAW"].get("current_aqi"):
        assert any(lod_h.get(h) != baw_h.get(h) for h in (1, 6, 12, 24, 48, 72) if h in lod_h and h in baw_h)


def test_unknown_station_forecast_is_not_silent_global():
    r = client.get("/api/v1/forecast?station=NOT_A_REAL_STATION_XYZ")
    assert r.status_code in (404, 503)


def test_unknown_station_card_is_not_silent_global():
    r = client.get("/api/v1/station-card?station=NOT_A_REAL_STATION_XYZ")
    assert r.status_code in (404, 503)

"""API contract tests for /api/v1 and legacy aliases."""

from fastapi.testclient import TestClient

from api.app import app

client = TestClient(app)


def test_health():
    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["timezone"] == "Asia/Kolkata"
    assert res.headers.get("Deprecation") == "true"


def test_v1_health_is_canonical():
    res = client.get("/api/v1/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["api_namespace"] == "/api/v1"
    assert body["cache_backend"] == "sqlite"
    assert body.get("data_role") in {None, "DEVELOPMENT_INTERIM"} or "INTERIM" in str(body.get("data_role"))
    assert "Deprecation" not in res.headers


def test_locations_include_ncr_regions():
    res = client.get("/api/v1/locations")
    assert res.status_code == 200
    ids = {row["id"] for row in res.json()}
    assert {"delhi", "noida", "greater_noida", "ghaziabad", "gurugram", "faridabad"} <= ids
    delhi = next(row for row in res.json() if row["id"] == "delhi")
    assert any(s["id"] == "DEL_AV" for s in delhi["stations"])


def test_v1_stations():
    res = client.get("/api/v1/stations", params={"location": "delhi"})
    assert res.status_code == 200
    assert any(s["id"] == "DEL_AV" for s in res.json())


def test_unknown_forecast_station_404_or_503():
    res = client.get("/api/v1/forecast", params={"station": "DOES_NOT_EXIST"})
    assert res.status_code in {404, 503}


def test_data_freshness_endpoint():
    res = client.get("/api/v1/data-freshness")
    assert res.status_code == 200
    body = res.json()
    assert "sources" in body
    assert "pollution_historical" in body["sources"]
    assert body["sources"]["pollution_historical"]["role"] == "DEVELOPMENT_INTERIM"


def test_legacy_alias_still_works_for_dashboard():
    res = client.get("/locations")
    assert res.status_code == 200
    assert res.headers.get("Deprecation") == "true"

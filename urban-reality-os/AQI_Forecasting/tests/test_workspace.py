from concurrent.futures import ThreadPoolExecutor

import pandas as pd

from api.handlers import _forecast_key_hours
from src import live_feature_origin as origin


def test_map_three_hour_horizon_is_not_interpolated():
    result = _forecast_key_hours(pd.DataFrame([{"forecast_hour": 3, "predicted_aqi": 117.0}]))
    assert result["h3"]["predicted_aqi"] == 117
    assert result["h6"] is None


def test_concurrent_station_writes(tmp_path, monkeypatch):
    path = tmp_path / "observations.parquet"
    monkeypatch.setattr(origin, "live_obs_path", lambda: path)
    now = origin.now_ist()
    def append(n):
        return origin.append_live_observations([{"station_id": str(n), "timestamp": now}])
    with ThreadPoolExecutor(max_workers=4) as pool:
        list(pool.map(append, range(8)))
    assert set(pd.read_parquet(path).station_id) == set(map(str, range(8)))
    assert not list(tmp_path.glob("*.tmp.parquet"))


def test_history_preserves_gaps_and_station_identity(tmp_path, monkeypatch):
    from api import handlers
    monkeypatch.setattr(handlers, 'resolve_path', lambda _: tmp_path)
    monkeypatch.setattr(handlers, 'station_index', lambda: {'DEL_AV': {}})
    pd.DataFrame({
        'station_id': ['DEL_AV'] * 4 + ['other'],
        'timestamp': pd.to_datetime(['2026-01-01 10:00', '2026-01-02 09:00', '2026-01-02 10:00',
                                     '2026-01-02 11:00', '2026-01-02 12:00']),
        'aqi': [13, 0, None, 52, 300],
    }).to_parquet(tmp_path / 'hourly_station.parquet')
    data = handlers.station_history('DEL_AV')
    assert data['status'] == 'historical'
    assert [r['aqi'] for r in data['samples']] == [0, 52]
    assert data['samples'][0]['timestamp'].endswith('+05:30')

def test_city_workers_share_snapshot(monkeypatch):
    from api import handlers
    calls = []
    def fetch(cities, return_meta):
        calls.append(cities)
        return pd.DataFrame({"aqi": [1]}), {"status": "test"}
    monkeypatch.setattr(handlers, "_city_cache", {})
    monkeypatch.setattr(handlers, "fetch_cpcb_realtime", fetch)
    monkeypatch.setattr(handlers, "load_locations", lambda: {"live_city_filters": {"delhi": "Delhi"}})
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(handlers._city_snapshot, [["Delhi"]] * 8))
    assert len(calls) == 1
    results[0][0].loc[0, "aqi"] = 6
    assert results[1][0].loc[0, "aqi"] == 1

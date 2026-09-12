import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AQI_FORECAST_KEY_HORIZONS,
  DEFAULT_AQI_STATION_ID,
  fetchAqiForecastHealth,
  fetchAqiStations,
  fetchStationForecastCard,
  safeAqiNumber,
} from '../adapters/aqiForecastAdapter';
import useMapStore from '../store/useMapStore';
import MapEngine from '../engines/MapEngine';

const SOURCE_ID = 'ncr-aqi-stations';
const LAYER_ID = 'ncr-aqi-stations-layer';

function formatAqi(value) {
  const n = safeAqiNumber(value);
  return n == null ? '—' : String(Math.round(n));
}

function horizonLabel(h) {
  return `${h}h`;
}

/**
 * Delhi NCR AQI forecast panel — uses the existing AQI Forecasting API adapter.
 * Does not redesign the map; overlays a compact selection + forecast card.
 */
const AqiForecastPanel = memo(function AqiForecastPanel() {
  const stationId = useMapStore((s) => s.aqiForecastStationId) || DEFAULT_AQI_STATION_ID;
  const setStationId = useMapStore((s) => s.setAqiForecastStationId);
  const [stations, setStations] = useState([]);
  const [card, setCard] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [apiOk, setApiOk] = useState(null);
  const [collapsed, setCollapsed] = useState(false);
  const abortRef = useRef(null);
  const markersReady = useRef(false);

  const selectedStation = useMemo(
    () => stations.find((s) => s.id === stationId) || null,
    [stations, stationId],
  );

  const loadStations = useCallback(async () => {
    try {
      const list = await fetchAqiStations();
      setStations(list);
      useMapStore.getState().setAqiForecastStations?.(list);
      if (!list.some((s) => s.id === stationId) && list.length) {
        const preferred = list.find((s) => s.id === DEFAULT_AQI_STATION_ID) || list[0];
        setStationId(preferred.id);
      }
    } catch (err) {
      setError(err?.message || 'Could not load stations.');
      setStations([]);
    }
  }, [setStationId, stationId]);

  const loadCard = useCallback(async (id) => {
    if (!id) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchStationForecastCard(id, { signal: controller.signal });
      if (controller.signal.aborted) return;
      setCard(data);
    } catch (err) {
      if (controller.signal.aborted) return;
      setCard(null);
      setError(err?.message || 'Forecast unavailable.');
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }, []);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        await fetchAqiForecastHealth();
        if (alive) setApiOk(true);
      } catch {
        if (alive) setApiOk(false);
      }
      await loadStations();
    })();
    return () => {
      alive = false;
      abortRef.current?.abort();
    };
  }, [loadStations]);

  useEffect(() => {
    loadCard(stationId);
  }, [stationId, loadCard]);

  // Map markers for CPCB stations (click → select station)
  useEffect(() => {
    if (!stations.length) return undefined;
    const map = MapEngine.getMap?.() || null;
    if (!map || !map.getStyle) return undefined;

    const ensureLayer = () => {
      if (!map.getStyle()) return;
      const fc = {
        type: 'FeatureCollection',
        features: stations.map((s) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [Number(s.longitude), Number(s.latitude)] },
          properties: { id: s.id, name: s.name },
        })),
      };
      if (map.getSource(SOURCE_ID)) {
        map.getSource(SOURCE_ID).setData(fc);
      } else {
        map.addSource(SOURCE_ID, { type: 'geojson', data: fc });
        map.addLayer({
          id: LAYER_ID,
          type: 'circle',
          source: SOURCE_ID,
          paint: {
            'circle-radius': 7,
            'circle-color': '#38bdf8',
            'circle-stroke-width': 2,
            'circle-stroke-color': '#0f172a',
            'circle-opacity': 0.95,
          },
        });
      }
      markersReady.current = true;
    };

    const onClick = (e) => {
      const f = e?.features?.[0];
      const id = f?.properties?.id;
      if (id) setStationId(String(id));
    };

    const onEnter = () => {
      map.getCanvas().style.cursor = 'pointer';
    };
    const onLeave = () => {
      map.getCanvas().style.cursor = '';
    };

    const onLoad = () => ensureLayer();
    if (map.isStyleLoaded?.()) ensureLayer();
    else map.once('load', onLoad);
    map.on('style.load', ensureLayer);
    map.on('click', LAYER_ID, onClick);
    map.on('mouseenter', LAYER_ID, onEnter);
    map.on('mouseleave', LAYER_ID, onLeave);

    return () => {
      map.off('style.load', ensureLayer);
      map.off('click', LAYER_ID, onClick);
      map.off('mouseenter', LAYER_ID, onEnter);
      map.off('mouseleave', LAYER_ID, onLeave);
      try {
        if (map.getLayer(LAYER_ID)) map.removeLayer(LAYER_ID);
        if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);
      } catch {
        /* map may already be torn down */
      }
      markersReady.current = false;
    };
  }, [stations, setStationId]);

  // Fly to selected station
  useEffect(() => {
    if (!selectedStation) return;
    const map = MapEngine.getMap?.();
    if (!map?.flyTo) return;
    const lng = Number(selectedStation.longitude);
    const lat = Number(selectedStation.latitude);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom?.() || 10, 11), essential: true });
  }, [selectedStation?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const forecasts = card?.forecasts || {};
  const currentAqi = formatAqi(card?.current_aqi);
  const category = card?.aqi_category || '—';
  const generated = card?.forecast_generated_at
    ? String(card.forecast_generated_at).replace('T', ' ').slice(0, 19)
    : null;
  const currentTs = card?.current_timestamp
    ? String(card.current_timestamp).replace('T', ' ').slice(0, 19)
    : null;

  return (
    <div
      style={{
        position: 'fixed',
        left: 22,
        top: 96,
        zIndex: 29,
        width: collapsed ? 220 : 340,
        borderRadius: 12,
        border: '1px solid rgba(148,163,184,0.28)',
        background: 'rgba(8,15,32,0.92)',
        backdropFilter: 'blur(10px)',
        color: '#e2e8f0',
        padding: 14,
        boxShadow: '0 14px 32px rgba(0,0,0,0.35)',
        fontFamily: 'system-ui, sans-serif',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <div>
          <div style={{ fontSize: 14, fontWeight: 700 }}>NCR AQI Forecast</div>
          <div style={{ fontSize: 10, color: apiOk === false ? '#f87171' : '#94a3b8' }}>
            {apiOk === false ? 'API offline' : apiOk ? 'Live · LightGBM' : 'Connecting…'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          style={{ border: 'none', background: 'transparent', color: '#94a3b8', cursor: 'pointer', fontSize: 12 }}
        >
          {collapsed ? 'Expand' : 'Collapse'}
        </button>
      </div>

      {!collapsed && (
        <>
          <label style={{ display: 'block', fontSize: 10, color: '#94a3b8', marginBottom: 4 }}>
            Monitoring station
          </label>
          <select
            value={stationId}
            onChange={(e) => setStationId(e.target.value)}
            style={{
              width: '100%',
              marginBottom: 10,
              borderRadius: 8,
              border: '1px solid rgba(148,163,184,0.35)',
              background: 'rgba(15,23,42,0.9)',
              color: '#e2e8f0',
              padding: '8px 10px',
              fontSize: 12,
            }}
          >
            {stations.length === 0 && <option value={stationId}>{stationId}</option>}
            {stations.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name} ({s.id})
              </option>
            ))}
          </select>

          {loading && (
            <div style={{ fontSize: 12, color: '#93c5fd', marginBottom: 8 }}>Loading forecast…</div>
          )}
          {error && !loading && (
            <div
              style={{
                fontSize: 12,
                color: '#fecaca',
                background: 'rgba(127,29,29,0.35)',
                borderRadius: 8,
                padding: 8,
                marginBottom: 8,
              }}
            >
              {error}
            </div>
          )}

          {card && !error && (
            <>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                {selectedStation?.name || stationId}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 10 }}>
                <div style={{ background: 'rgba(30,41,59,0.55)', borderRadius: 8, padding: 8 }}>
                  <div style={{ fontSize: 10, color: '#94a3b8' }}>Current AQI</div>
                  <div style={{ fontSize: 22, fontWeight: 700 }}>{currentAqi}</div>
                </div>
                <div style={{ background: 'rgba(30,41,59,0.55)', borderRadius: 8, padding: 8 }}>
                  <div style={{ fontSize: 10, color: '#94a3b8' }}>Category</div>
                  <div style={{ fontSize: 14, fontWeight: 700, marginTop: 4 }}>{category}</div>
                </div>
              </div>
              {currentTs && (
                <div style={{ fontSize: 10, color: '#64748b', marginBottom: 8 }}>Obs: {currentTs}</div>
              )}

              <div style={{ fontSize: 10, color: '#94a3b8', marginBottom: 6 }}>Forecast (1 / 6 / 12 / 24 h)</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginBottom: 8 }}>
                {AQI_FORECAST_KEY_HORIZONS.map((h) => {
                  const row = forecasts[`h${h}`];
                  const pred = formatAqi(row?.predicted_aqi);
                  return (
                    <div
                      key={h}
                      style={{
                        background: 'rgba(15,23,42,0.7)',
                        borderRadius: 8,
                        padding: 8,
                        textAlign: 'center',
                      }}
                    >
                      <div style={{ fontSize: 10, color: '#94a3b8' }}>{horizonLabel(h)}</div>
                      <div style={{ fontSize: 16, fontWeight: 700 }}>{pred}</div>
                      <div style={{ fontSize: 9, color: '#64748b', marginTop: 2 }}>
                        {row?.aqi_category ? String(row.aqi_category).split(' ')[0] : ''}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div
                style={{
                  height: 56,
                  borderRadius: 8,
                  background: 'rgba(15,23,42,0.65)',
                  padding: 8,
                  display: 'flex',
                  alignItems: 'flex-end',
                  gap: 8,
                }}
              >
                {AQI_FORECAST_KEY_HORIZONS.map((h) => {
                  const row = forecasts[`h${h}`];
                  const val = safeAqiNumber(row?.predicted_aqi) ?? 0;
                  const max = Math.max(
                    ...AQI_FORECAST_KEY_HORIZONS.map((hh) => safeAqiNumber(forecasts[`h${hh}`]?.predicted_aqi) || 0),
                    1,
                  );
                  const barH = Math.max(4, Math.round((val / max) * 40));
                  return (
                    <div key={`bar-${h}`} style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                      <div
                        style={{
                          width: '100%',
                          height: barH,
                          background: 'linear-gradient(180deg,#38bdf8 0%,#0ea5e9 100%)',
                          borderRadius: 3,
                        }}
                        title={`${h}h: ${formatAqi(val)}`}
                      />
                      <div style={{ fontSize: 9, color: '#94a3b8' }}>{h}h</div>
                    </div>
                  );
                })}
              </div>
              {generated && (
                <div style={{ fontSize: 10, color: '#64748b', marginTop: 8 }}>
                  Forecast generated: {generated}
                </div>
              )}
            </>
          )}

          <div style={{ fontSize: 10, color: '#64748b', marginTop: 10 }}>
            Click cyan markers on the map or pick a station above.
          </div>
        </>
      )}
    </div>
  );
});

export default AqiForecastPanel;

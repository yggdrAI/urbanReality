import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AQI_FORECAST_KEY_HORIZONS,
  DEFAULT_AQI_STATION_ID,
  fetchAqiForecastHealth,
  fetchAqiStations,
  fetchStationForecastView,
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

function formatTs(value) {
  if (!value) return null;
  return String(value).replace('T', ' ').slice(0, 19);
}

function horizonLabel(h) {
  return `+${h}h`;
}

/**
 * Delhi NCR AQI forecast panel — uses the existing AQI Forecasting API adapter.
 * Does not redesign the map; overlays a compact selection + forecast card.
 */
const AqiForecastPanel = memo(function AqiForecastPanel() {
  const stationId = useMapStore((s) => s.aqiForecastStationId) || DEFAULT_AQI_STATION_ID;
  const setStationId = useMapStore((s) => s.setAqiForecastStationId);
  const [stations, setStations] = useState([]);
  const [view, setView] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [apiOk, setApiOk] = useState(null);
  const [collapsed, setCollapsed] = useState(false);
  const abortRef = useRef(null);
  const markersReady = useRef(false);
  const requestStationRef = useRef(null);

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

  const loadView = useCallback(async (id) => {
    if (!id) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    requestStationRef.current = id;
    setLoading(true);
    setError(null);
    // Clear previous station immediately so UI never shows stale AQI/forecast.
    setView(null);
    try {
      const data = await fetchStationForecastView(id, { signal: controller.signal });
      if (controller.signal.aborted) return;
      if (requestStationRef.current !== id) return;
      if (data?.station && String(data.station) !== String(id)) {
        setError(`Station mismatch for ${id}.`);
        setView(null);
        return;
      }
      setView(data);
    } catch (err) {
      if (controller.signal.aborted) return;
      if (requestStationRef.current !== id) return;
      setView(null);
      setError(err?.message || 'Forecast unavailable.');
    } finally {
      if (!controller.signal.aborted && requestStationRef.current === id) {
        setLoading(false);
      }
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
    loadView(stationId);
  }, [stationId, loadView]);

  // Periodic refresh of current AQI + forecast (matches server CPCB cache TTL scale).
  useEffect(() => {
    if (!stationId) return undefined;
    const id = setInterval(() => {
      loadView(stationId);
    }, 15 * 60 * 1000);
    return () => clearInterval(id);
  }, [stationId, loadView]);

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

  const keyForecasts = view?.keyForecasts || {};
  const series = view?.series || [];
  const currentAqi = formatAqi(view?.currentAqi);
  const category = view?.aqiCategory || '—';
  const currentTs = formatTs(view?.currentTimestamp);
  const generated = formatTs(view?.forecastGeneratedAt);
  const originTs = formatTs(view?.forecastOriginTimestamp);
  const currentLabel = view?.currentLabel || 'Latest available AQI';
  const delayed = Boolean(view?.dataDelayed);
  const statusChip = view
    ? `${view.statusLabel} · ${view.productionModel || 'LightGBM'}`
    : apiOk === false
      ? 'API offline'
      : apiOk
        ? 'Connected'
        : 'Connecting…';

  const seriesMax = useMemo(() => {
    const vals = series.map((r) => safeAqiNumber(r.predicted_aqi)).filter((n) => n != null);
    return Math.max(...vals, 1);
  }, [series]);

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
            {statusChip}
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

          {view && !error && (
            <>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 6 }}>
                {selectedStation?.name || view.stationName || stationId}
              </div>

              <div style={{ fontSize: 10, color: '#94a3b8', marginBottom: 4, letterSpacing: 0.3 }}>
                {view.currentStatus === 'unavailable' || view.currentAqi == null
                  ? 'CURRENT AQI'
                  : delayed
                    ? 'LATEST AVAILABLE AQI'
                    : 'CURRENT AQI'}
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 6 }}>
                <div style={{ background: 'rgba(30,41,59,0.55)', borderRadius: 8, padding: 8 }}>
                  <div style={{ fontSize: 10, color: delayed || view.currentAqi == null ? '#fbbf24' : '#94a3b8' }}>
                    {view.currentAqi == null ? 'Unavailable' : currentLabel}
                  </div>
                  <div style={{ fontSize: 22, fontWeight: 700 }} data-testid="aqi-current-value">
                    {view.currentAqi == null ? '—' : currentAqi}
                  </div>
                </div>
                <div style={{ background: 'rgba(30,41,59,0.55)', borderRadius: 8, padding: 8 }}>
                  <div style={{ fontSize: 10, color: '#94a3b8' }}>Category</div>
                  <div style={{ fontSize: 14, fontWeight: 700, marginTop: 4 }} data-testid="aqi-category">
                    {view.currentAqi == null ? '—' : category}
                  </div>
                </div>
              </div>
              {view.currentAqi == null ? (
                <div style={{ fontSize: 10, color: '#fbbf24', marginBottom: 8 }} data-testid="aqi-unavailable-banner">
                  CPCB data temporarily unavailable
                </div>
              ) : (
                <>
                  {currentTs && (
                    <div style={{ fontSize: 10, color: '#64748b', marginBottom: 2 }} data-testid="aqi-current-ts">
                      Observed: {currentTs}
                    </div>
                  )}
                  {view.currentSource && (
                    <div style={{ fontSize: 10, color: '#64748b', marginBottom: 2 }} data-testid="aqi-current-source">
                      Source: {view.currentSource}
                    </div>
                  )}
                  {delayed && (
                    <div style={{ fontSize: 10, color: '#fbbf24', marginBottom: 8 }} data-testid="aqi-delayed-banner">
                      Data delayed — not real-time
                      {view.currentAgeMinutes != null ? ` (~${Math.round(view.currentAgeMinutes)} min old)` : ''}
                    </div>
                  )}
                </>
              )}

              <div style={{ fontSize: 10, color: '#94a3b8', marginBottom: 4, marginTop: 4, letterSpacing: 0.3 }}>
                MODEL FORECAST — LIGHTGBM
                {view.forecastStatus ? ` · ${view.forecastStatus}` : ''}
              </div>
              <div style={{ fontSize: 10, color: '#94a3b8', marginBottom: 6 }}>
                Predicted AQI · +1 / +6 / +12 / +24 h
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 6, marginBottom: 8 }}>
                {AQI_FORECAST_KEY_HORIZONS.map((h) => {
                  const row = keyForecasts[`h${h}`];
                  const pred = formatAqi(row?.predicted_aqi);
                  return (
                    <div
                      key={h}
                      data-testid={`aqi-h${h}`}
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

              <div style={{ fontSize: 10, color: '#94a3b8', marginBottom: 4 }}>
                72-hour LightGBM forecast ({series.length}h)
              </div>
              <div
                data-testid="aqi-72h-chart"
                style={{
                  height: 56,
                  borderRadius: 8,
                  background: 'rgba(15,23,42,0.65)',
                  padding: '8px 6px 6px',
                  display: 'flex',
                  alignItems: 'flex-end',
                  gap: 1,
                  overflow: 'hidden',
                }}
              >
                {series.map((row) => {
                  const val = safeAqiNumber(row.predicted_aqi) ?? 0;
                  const barH = Math.max(2, Math.round((val / seriesMax) * 40));
                  return (
                    <div
                      key={`h-${row.forecast_hour}-${row.timestamp}`}
                      title={`+${row.forecast_hour}h @ ${formatTs(row.timestamp)}: ${formatAqi(val)}`}
                      style={{
                        flex: 1,
                        minWidth: 2,
                        height: barH,
                        background: 'linear-gradient(180deg,#38bdf8 0%,#0ea5e9 100%)',
                        borderRadius: 1,
                      }}
                    />
                  );
                })}
              </div>
              {originTs && (
                <div style={{ fontSize: 10, color: '#64748b', marginTop: 8 }} data-testid="aqi-forecast-origin">
                  Forecast origin: {originTs}
                </div>
              )}
              {generated && (
                <div style={{ fontSize: 10, color: '#64748b', marginTop: 2 }}>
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

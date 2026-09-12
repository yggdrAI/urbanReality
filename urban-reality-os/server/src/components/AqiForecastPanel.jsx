import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AQI_FORECAST_KEY_HORIZONS,
  DEFAULT_AQI_STATION_ID,
  categoryColorFromAqi,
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

function formatClock(value) {
  if (!value) return null;
  const s = String(value);
  const m = s.match(/T(\d{2}:\d{2})/);
  return m ? `${m[1]} IST` : formatTs(value);
}

function sectionTitle() {
  return {
    fontSize: 10,
    color: '#94a3b8',
    letterSpacing: 0.4,
    marginBottom: 4,
    marginTop: 8,
    fontWeight: 600,
  };
}

const PANEL_SCROLL_CLASS = 'aqi-forecast-panel-scroll';

/** SVG 72h forecast with optional conformal band + hover tip. */
function ForecastChart({ series, currentAqi, height = 110 }) {
  const [hover, setHover] = useState(null);
  const width = 300;
  const pad = { top: 10, right: 8, bottom: 22, left: 28 };
  const innerW = width - pad.left - pad.right;
  const innerH = height - pad.top - pad.bottom;

  const points = useMemo(() => {
    const rows = (series || [])
      .map((r) => ({
        h: Number(r.forecast_hour),
        y: safeAqiNumber(r.predicted_aqi),
        lo: safeAqiNumber(r.lower_bound),
        hi: safeAqiNumber(r.upper_bound),
        ts: r.timestamp,
        cat: r.aqi_category,
      }))
      .filter((r) => Number.isFinite(r.h) && r.y != null)
      .sort((a, b) => a.h - b.h);
    return rows;
  }, [series]);

  const { yMin, yMax, pathLine, pathBand, xAt, yAt } = useMemo(() => {
    if (!points.length) {
      return { yMin: 0, yMax: 500, pathLine: '', pathBand: '', xAt: () => 0, yAt: () => 0 };
    }
    const vals = points.flatMap((p) => [p.y, p.lo, p.hi].filter((v) => v != null));
    if (currentAqi != null) vals.push(currentAqi);
    let lo = Math.min(...vals, 0);
    let hi = Math.max(...vals, 50);
    const span = Math.max(hi - lo, 40);
    lo = Math.max(0, lo - span * 0.08);
    hi = Math.min(500, hi + span * 0.08);
    const xAtLocal = (h) => pad.left + ((h - 1) / 71) * innerW;
    const yAtLocal = (v) => pad.top + (1 - (v - lo) / (hi - lo)) * innerH;
    const line = points
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${xAtLocal(p.h).toFixed(1)},${yAtLocal(p.y).toFixed(1)}`)
      .join(' ');
    const withBand = points.filter((p) => p.lo != null && p.hi != null);
    let band = '';
    if (withBand.length >= 2) {
      const up = withBand.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAtLocal(p.h).toFixed(1)},${yAtLocal(p.hi).toFixed(1)}`);
      const down = [...withBand]
        .reverse()
        .map((p) => `L${xAtLocal(p.h).toFixed(1)},${yAtLocal(p.lo).toFixed(1)}`);
      band = `${up.join(' ')} ${down.join(' ')} Z`;
    }
    return { yMin: lo, yMax: hi, pathLine: line, pathBand: band, xAt: xAtLocal, yAt: yAtLocal };
  }, [points, currentAqi, innerH, innerW]);

  const ticks = [1, 6, 12, 24, 48, 72];

  if (!points.length) {
    return (
      <div style={{ height, borderRadius: 8, background: 'rgba(15,23,42,0.65)', fontSize: 11, color: '#64748b', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        No 72h series
      </div>
    );
  }

  return (
    <div style={{ position: 'relative', width: '100%', maxWidth: '100%', overflow: 'hidden' }} data-testid="aqi-72h-chart">
      <svg
        width="100%"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMidYMid meet"
        style={{ display: 'block', width: '100%', height: 'auto', maxWidth: '100%', background: 'rgba(15,23,42,0.65)', borderRadius: 8 }}
        onMouseLeave={() => setHover(null)}
      >
        {[0, 0.5, 1].map((t) => {
          const v = yMin + (yMax - yMin) * (1 - t);
          const y = pad.top + t * innerH;
          return (
            <g key={t}>
              <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} stroke="rgba(148,163,184,0.15)" />
              <text x={4} y={y + 3} fill="#64748b" fontSize="8">
                {Math.round(v)}
              </text>
            </g>
          );
        })}
        {pathBand ? <path d={pathBand} fill="rgba(56,189,248,0.18)" stroke="none" /> : null}
        <path d={pathLine} fill="none" stroke="#38bdf8" strokeWidth="1.8" />
        {ticks.map((h) => (
          <text key={h} x={xAt(h)} y={height - 6} fill="#64748b" fontSize="8" textAnchor="middle">
            {h === 1 ? 'NOW+1' : `${h}h`}
          </text>
        ))}
        {/* Invisible hit targets */}
        {points.map((p) => (
          <circle
            key={p.h}
            cx={xAt(p.h)}
            cy={yAt(p.y)}
            r={6}
            fill="transparent"
            onMouseEnter={() => setHover(p)}
          />
        ))}
        {hover ? (
          <circle cx={xAt(hover.h)} cy={yAt(hover.y)} r={3.5} fill="#e2e8f0" stroke="#0ea5e9" strokeWidth="1.5" />
        ) : null}
      </svg>
      {hover ? (
        <div
          style={{
            position: 'absolute',
            left: 8,
            top: 8,
            background: 'rgba(2,6,23,0.92)',
            border: '1px solid rgba(148,163,184,0.35)',
            borderRadius: 6,
            padding: '6px 8px',
            fontSize: 10,
            pointerEvents: 'none',
            maxWidth: 180,
          }}
        >
          <div style={{ color: '#94a3b8' }}>+{hover.h}h · {formatClock(hover.ts) || formatTs(hover.ts)}</div>
          <div style={{ fontWeight: 700, color: categoryColorFromAqi(hover.y) }}>
            Predicted {formatAqi(hover.y)} · {hover.cat || '—'}
          </div>
          {hover.lo != null && hover.hi != null ? (
            <div style={{ color: '#64748b' }}>
              Interval {formatAqi(hover.lo)}–{formatAqi(hover.hi)}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

/**
 * Delhi NCR AQI forecast panel — decision-support layout for SIH demo.
 * Consumes only the AQI Forecasting API via adapter (no client-side forecasting).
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
    setView(null);
    try {
      const data = await fetchStationForecastView(id, { signal: controller.signal, timeoutMs: 90000 });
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

  useEffect(() => {
    if (!stationId) return undefined;
    const id = setInterval(() => {
      loadView(stationId);
    }, 15 * 60 * 1000);
    return () => clearInterval(id);
  }, [stationId, loadView]);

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

  useEffect(() => {
    if (!selectedStation) return;
    const map = MapEngine.getMap?.();
    if (!map?.flyTo) return;
    const lng = Number(selectedStation.longitude);
    const lat = Number(selectedStation.latitude);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom?.() || 10, 11), essential: true });
  }, [selectedStation?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const decision = view?.decision || null;
  const series = view?.series || [];
  const currentAqi = formatAqi(view?.currentAqi);
  const category = view?.aqiCategory || '—';
  const aqiColor = categoryColorFromAqi(view?.currentAqi);
  const delayed = Boolean(view?.dataDelayed);
  const stationTitle = (selectedStation?.name || view?.stationName || stationId || '').toUpperCase();
  const statusChip = view
    ? `${view.statusLabel} · ${view.productionModel || 'LightGBM'}`
    : apiOk === false
      ? 'API offline'
      : apiOk
        ? 'Connected'
        : 'Connecting…';

  const trendText = useMemo(() => {
    if (!decision || decision.trendPct == null) return null;
    const pct = Math.round(Math.abs(decision.trendPct));
    const h = decision.trendHorizonHours || 6;
    if (decision.trendDirection === 'up') return `↑ ${pct}% expected in next ${h} hours`;
    if (decision.trendDirection === 'down') return `↓ ${pct}% expected in next ${h} hours`;
    return `→ Stable over next ${h} hours`;
  }, [decision]);

  const driverRows = (view?.forecastDrivers?.rows || []).slice(0, 5);
  const metricsH1 = view?.modelMetrics?.h1 || null;

  const stopWheelToMap = useCallback((e) => {
    // Keep wheel scrolling inside the panel; do not pan/zoom the map underneath.
    e.stopPropagation();
  }, []);

  return (
    <div
      className="aqi-forecast-panel-shell"
      onWheel={stopWheelToMap}
      style={{
        position: 'fixed',
        left: 22,
        top: 96,
        zIndex: 29,
        width: collapsed ? 220 : 340,
        maxWidth: 'min(340px, calc(100vw - 44px))',
        maxHeight: 'calc(100dvh - 96px - 24px)',
        height: 'auto',
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
        borderRadius: 12,
        border: '1px solid rgba(148,163,184,0.28)',
        background: 'rgba(8,15,32,0.94)',
        backdropFilter: 'blur(10px)',
        color: '#e2e8f0',
        boxShadow: '0 14px 32px rgba(0,0,0,0.35)',
        fontFamily: 'system-ui, sans-serif',
      }}
    >
      <style>{`
        .aqi-forecast-panel-scroll {
          scrollbar-width: thin;
          scrollbar-color: rgba(148,163,184,0.35) transparent;
        }
        .aqi-forecast-panel-scroll::-webkit-scrollbar {
          width: 6px;
        }
        .aqi-forecast-panel-scroll::-webkit-scrollbar-track {
          background: transparent;
        }
        .aqi-forecast-panel-scroll::-webkit-scrollbar-thumb {
          background: rgba(148,163,184,0.35);
          border-radius: 999px;
        }
        .aqi-forecast-panel-scroll::-webkit-scrollbar-thumb:hover {
          background: rgba(148,163,184,0.55);
        }
        @supports not (height: 100dvh) {
          .aqi-forecast-panel-shell {
            max-height: calc(100vh - 96px - 24px) !important;
          }
        }
      `}</style>

      {/* Sticky-feel chrome: title + station stay reachable */}
      <div
        style={{
          flex: '0 0 auto',
          padding: '12px 14px 8px',
          borderBottom: collapsed ? 'none' : '1px solid rgba(148,163,184,0.12)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: collapsed ? 0 : 8 }}>
          <div style={{ minWidth: 0, paddingRight: 8 }}>
            <div style={{ fontSize: 14, fontWeight: 700 }}>NCR AQI Forecast</div>
            <div
              style={{
                fontSize: 10,
                color: apiOk === false ? '#f87171' : '#94a3b8',
                overflowWrap: 'anywhere',
              }}
            >
              {statusChip}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            style={{ border: 'none', background: 'transparent', color: '#94a3b8', cursor: 'pointer', fontSize: 12, flexShrink: 0 }}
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
                maxWidth: '100%',
                boxSizing: 'border-box',
                marginBottom: 0,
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
          </>
        )}
      </div>

      {!collapsed && (
        <div
          className={PANEL_SCROLL_CLASS}
          onWheel={stopWheelToMap}
          style={{
            flex: '1 1 auto',
            minHeight: 0,
            overflowY: 'auto',
            overflowX: 'hidden',
            overscrollBehavior: 'contain',
            WebkitOverflowScrolling: 'touch',
            padding: '10px 14px 14px',
            boxSizing: 'border-box',
          }}
        >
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
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: 0.4,
                  color: '#cbd5e1',
                  overflowWrap: 'anywhere',
                }}
              >
                {stationTitle}
              </div>
              <div style={{ fontSize: 10, color: '#64748b', marginBottom: 6 }}>AQI FORECAST</div>

              {/* Hero current */}
              <div style={{ display: 'flex', alignItems: 'flex-end', gap: 12, marginBottom: 4 }}>
                <div>
                  <div
                    data-testid="aqi-current-value"
                    style={{ fontSize: 36, fontWeight: 800, lineHeight: 1, color: aqiColor }}
                  >
                    {view.currentAqi == null ? '—' : currentAqi}
                  </div>
                  <div style={{ fontSize: 10, color: '#64748b', marginTop: 4 }}>
                    {delayed ? 'LATEST AVAILABLE' : 'CURRENT AQI'}
                  </div>
                </div>
                <div style={{ paddingBottom: 4, minWidth: 0 }}>
                  <div
                    data-testid="aqi-category"
                    style={{
                      fontSize: 12,
                      fontWeight: 700,
                      color: aqiColor,
                      textTransform: 'uppercase',
                      overflowWrap: 'anywhere',
                    }}
                  >
                    {view.currentAqi == null ? '—' : category}
                  </div>
                  {trendText ? (
                    <div style={{ fontSize: 11, color: '#93c5fd', marginTop: 4, overflowWrap: 'anywhere' }}>
                      {trendText}
                    </div>
                  ) : null}
                  {decision?.uncertainty?.label ? (
                    <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 2, overflowWrap: 'anywhere' }}>
                      Forecast uncertainty: {decision.uncertainty.label}
                    </div>
                  ) : (
                    <div style={{ fontSize: 10, color: '#64748b', marginTop: 2 }}>
                      AI forecast · {view.productionModel || 'LightGBM'}
                    </div>
                  )}
                </div>
              </div>

              {view.currentAqi == null ? (
                <div style={{ fontSize: 10, color: '#fbbf24', marginBottom: 6 }} data-testid="aqi-unavailable-banner">
                  Current observation unavailable
                </div>
              ) : (
                <>
                  {formatTs(view.currentTimestamp) && (
                    <div style={{ fontSize: 10, color: '#64748b' }} data-testid="aqi-current-ts">
                      Observed: {formatTs(view.currentTimestamp)}
                    </div>
                  )}
                  {delayed && (
                    <div style={{ fontSize: 10, color: '#fbbf24', marginBottom: 4 }} data-testid="aqi-delayed-banner">
                      Data delayed — not real-time
                    </div>
                  )}
                </>
              )}

              {/* Risk alert */}
              {decision?.alert ? (
                <div
                  data-testid="aqi-risk-alert"
                  style={{
                    marginTop: 8,
                    marginBottom: 2,
                    borderRadius: 8,
                    border: '1px solid rgba(248,113,113,0.45)',
                    background: 'rgba(127,29,29,0.28)',
                    padding: 10,
                  }}
                >
                  <div style={{ fontSize: 11, fontWeight: 700, color: '#fecaca', overflowWrap: 'anywhere' }}>
                    ⚠ {decision.alert.title}
                  </div>
                  <div style={{ fontSize: 12, color: '#fee2e2', marginTop: 4 }}>
                    in approximately {decision.alert.hoursAhead} hours
                  </div>
                  <div style={{ fontSize: 18, fontWeight: 800, color: categoryColorFromAqi(decision.alert.predictedAqi), marginTop: 4 }}>
                    {formatAqi(decision.alert.predictedAqi)} AQI
                    {decision.alert.pctChange != null ? (
                      <span style={{ fontSize: 11, fontWeight: 600, color: '#fecaca', marginLeft: 8 }}>
                        ▲ {Math.round(Math.abs(decision.alert.pctChange))}% from current
                      </span>
                    ) : null}
                  </div>
                  {decision.alert.timestamp ? (
                    <div style={{ fontSize: 10, color: '#fca5a5', marginTop: 2 }}>
                      Around {formatClock(decision.alert.timestamp) || formatTs(decision.alert.timestamp)}
                    </div>
                  ) : null}
                </div>
              ) : null}

              {/* Mini timeline */}
              <div style={{ ...sectionTitle(), marginTop: 8 }}>NOW → KEY HORIZONS</div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: `repeat(${1 + AQI_FORECAST_KEY_HORIZONS.length}, minmax(0, 1fr))`,
                  gap: 4,
                  marginBottom: 2,
                }}
              >
                {(decision?.timeline || []).map((node) => (
                  <div
                    key={node.label}
                    data-testid={node.label === 'NOW' ? 'aqi-timeline-now' : `aqi-h${node.label.replace('+', '').replace('h', '')}`}
                    style={{ textAlign: 'center', minWidth: 0 }}
                  >
                    <div style={{ fontSize: 9, color: '#64748b' }}>{node.label}</div>
                    <div
                      style={{
                        fontSize: 13,
                        fontWeight: 700,
                        color: categoryColorFromAqi(node.aqi),
                      }}
                    >
                      {formatAqi(node.aqi)}
                      {node.warn ? ' ⚠' : ''}
                    </div>
                  </div>
                ))}
              </div>

              {/* 72h chart */}
              <div style={sectionTitle()}>72-HOUR AQI FORECAST</div>
              <ForecastChart series={series} currentAqi={safeAqiNumber(view.currentAqi)} />
              {decision?.peak ? (
                <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 6, overflowWrap: 'anywhere' }}>
                  Peak: <span style={{ color: categoryColorFromAqi(decision.peak.aqi), fontWeight: 700 }}>{formatAqi(decision.peak.aqi)} AQI</span>
                  {' · '}
                  +{decision.peak.hour}h
                  {decision.peak.timestamp ? ` · ${formatClock(decision.peak.timestamp) || formatTs(decision.peak.timestamp)}` : ''}
                </div>
              ) : null}
              {formatTs(view.forecastOriginTimestamp) && (
                <div style={{ fontSize: 10, color: '#64748b', marginTop: 2 }} data-testid="aqi-forecast-origin">
                  Forecast origin: {formatTs(view.forecastOriginTimestamp)}
                </div>
              )}

              {/* Why */}
              {driverRows.length > 0 && (
                <>
                  <div style={sectionTitle()}>WHY THIS FORECAST?</div>
                  <div style={{ fontSize: 9, color: '#64748b', marginBottom: 6, overflowWrap: 'anywhere' }}>
                    Global LightGBM feature-group importance (training) — associations, not causes.
                  </div>
                  {driverRows.map((row) => (
                    <div
                      key={row.name}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: 'minmax(0, 110px) minmax(0, 1fr) 36px',
                        gap: 6,
                        alignItems: 'center',
                        marginBottom: 4,
                      }}
                    >
                      <div style={{ fontSize: 10, color: '#cbd5e1', textTransform: 'capitalize', overflowWrap: 'anywhere' }}>
                        {String(row.name).replace(/_/g, ' ')}
                      </div>
                      <div style={{ height: 6, borderRadius: 3, background: 'rgba(51,65,85,0.8)', overflow: 'hidden', minWidth: 0 }}>
                        <div
                          style={{
                            width: `${Math.min(100, Math.max(2, row.pct))}%`,
                            height: '100%',
                            background: 'linear-gradient(90deg,#38bdf8,#818cf8)',
                          }}
                        />
                      </div>
                      <div style={{ fontSize: 10, color: '#94a3b8', textAlign: 'right' }}>{row.pct.toFixed(0)}%</div>
                    </div>
                  ))}
                </>
              )}

              {/* Model performance — real held-out metrics only */}
              {metricsH1 && (
                <>
                  <div style={sectionTitle()}>MODEL PERFORMANCE (held-out test)</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
                    <div style={{ background: 'rgba(15,23,42,0.65)', borderRadius: 6, padding: 8 }}>
                      <div style={{ fontSize: 9, color: '#64748b' }}>MAE · h1</div>
                      <div style={{ fontSize: 14, fontWeight: 700 }}>{metricsH1.mae?.toFixed(1)}</div>
                    </div>
                    <div style={{ background: 'rgba(15,23,42,0.65)', borderRadius: 6, padding: 8 }}>
                      <div style={{ fontSize: 9, color: '#64748b' }}>RMSE · h1</div>
                      <div style={{ fontSize: 14, fontWeight: 700 }}>{metricsH1.rmse?.toFixed(1)}</div>
                    </div>
                    <div style={{ background: 'rgba(15,23,42,0.65)', borderRadius: 6, padding: 8 }}>
                      <div style={{ fontSize: 9, color: '#64748b' }}>R² · h1</div>
                      <div style={{ fontSize: 14, fontWeight: 700 }}>{metricsH1.r2?.toFixed(2)}</div>
                    </div>
                  </div>
                  <div style={{ fontSize: 9, color: '#64748b', marginTop: 4 }}>
                    Chronological test split — not a live accuracy claim.
                  </div>
                </>
              )}

              {/* Actions */}
              {decision?.recommendations?.length > 0 && (
                <>
                  <div style={sectionTitle()}>RECOMMENDED ACTION</div>
                  {decision.recommendations.map((rec) => (
                    <div
                      key={`${rec.audience}-${rec.text}`}
                      style={{ fontSize: 11, marginBottom: 4, color: '#cbd5e1', overflowWrap: 'anywhere' }}
                    >
                      <span style={{ color: '#94a3b8', fontWeight: 600 }}>{rec.audience}</span>
                      {' — '}
                      {rec.text}
                    </div>
                  ))}
                </>
              )}

              {/* Data & model provenance */}
              <div style={sectionTitle()}>DATA & MODEL</div>
              <div style={{ fontSize: 10, color: '#94a3b8', lineHeight: 1.45, overflowWrap: 'anywhere' }} data-testid="aqi-current-source">
                <div>
                  <strong style={{ color: '#cbd5e1' }}>Observed</strong>
                  {': '}
                  {view.currentSource || 'unavailable'}
                </div>
                <div>
                  <strong style={{ color: '#cbd5e1' }}>Weather</strong>
                  {': Open-Meteo (ERA5-based forecast)'}
                </div>
                <div>
                  <strong style={{ color: '#cbd5e1' }}>Forecast</strong>
                  {`: ${view.productionModel || 'LightGBM'}`}
                  {view.forecastStatus ? ` · ${view.forecastStatus}` : ''}
                </div>
                {formatTs(view.forecastGeneratedAt) ? (
                  <div>
                    <strong style={{ color: '#cbd5e1' }}>Generated</strong>
                    {`: ${formatTs(view.forecastGeneratedAt)}`}
                  </div>
                ) : null}
                <div style={{ color: '#fbbf24', marginTop: 4 }}>⚠ Forecast is model-generated</div>
              </div>
            </>
          )}

          <div style={{ fontSize: 10, color: '#64748b', marginTop: 10, paddingBottom: 4 }}>
            Click cyan markers on the map or pick a station above.
          </div>
        </div>
      )}
    </div>
  );
});

export default AqiForecastPanel;

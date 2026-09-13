import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AQI_FORECAST_DISPLAY_HORIZONS,
  CONFORMAL_COVERAGE,
  DEFAULT_AQI_STATION_ID,
  categoryColorFromAqi,
  categoryNameFromAqi,
  fetchAqiForecastHealth,
  fetchAqiStations,
  fetchStationForecastView,
  safeAqiNumber,
} from '../adapters/aqiForecastAdapter';
import {
  buildEnrichedHotspots,
  fetchAqiDataFreshness,
} from '../adapters/aqiIntelligence';
import AqiIntelligenceHub from './AqiIntelligenceHub';
import AqiCopilotPanel from './AqiCopilotPanel';
import useMapStore from '../store/useMapStore';
import MapEngine from '../engines/MapEngine';

const SOURCE_ID = 'ncr-aqi-stations';
const LAYER_ID = 'ncr-aqi-stations-layer';
const MAP_MODES = [
  { id: 'current', label: 'NOW' },
  { id: 3, label: '+3h' },
  { id: 6, label: '+6h' },
  { id: 12, label: '+12h' },
  { id: 24, label: '+24h' },
  { id: 48, label: '+48h' },
  { id: 72, label: '+72h' },
];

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

function formatPollutant(value, digits = 1) {
  const n = safeAqiNumber(value);
  if (n == null) return '—';
  return n.toFixed(digits);
}

function sectionTitle(extra = {}) {
  return {
    fontSize: 10,
    color: '#94a3b8',
    letterSpacing: 0.4,
    marginBottom: 4,
    marginTop: 10,
    fontWeight: 600,
    ...extra,
  };
}

function StatusDot({ state }) {
  const color =
    state === 'connected' || state === 'ready' || state === 'active' || state === 'fallback_active'
      ? '#22c55e'
      : state === 'unavailable' || state === 'degraded'
        ? '#f87171'
        : state === 'unavailable_or_fallback' || state === 'warn'
          ? '#fbbf24'
          : '#64748b';
  return (
    <span
      aria-hidden
      style={{
        display: 'inline-block',
        width: 7,
        height: 7,
        borderRadius: 99,
        background: color,
        marginRight: 6,
        verticalAlign: 'middle',
      }}
    />
  );
}

const PANEL_SCROLL_CLASS = 'aqi-forecast-panel-scroll';

/** SVG 72h forecast with optional conformal band + hover tip + clickable horizons. */
function ForecastChart({ series, currentAqi, height = 118, peakHour = null, selectedHour = null, onSelectHour }) {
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

  const { yMin, yMax, pathLine, pathBand, pathArea, xAt, yAt } = useMemo(() => {
    if (!points.length) {
      return { yMin: 0, yMax: 500, pathLine: '', pathBand: '', pathArea: '', xAt: () => 0, yAt: () => 0 };
    }
    const vals = points.flatMap((p) => [p.y, p.lo, p.hi].filter((v) => v != null));
    if (currentAqi != null) vals.push(currentAqi);
    let lo = Math.min(...vals, 0);
    let hi = Math.max(...vals, 50);
    const span = Math.max(hi - lo, 40);
    lo = Math.max(0, lo - span * 0.08);
    hi = Math.min(500, hi + span * 0.08);
    const xAtLocal = (h) => pad.left + ((Math.max(1, h) - 1) / 71) * innerW;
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
    let area = '';
    if (points.length >= 2) {
      const top = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${xAtLocal(p.h).toFixed(1)},${yAtLocal(p.y).toFixed(1)}`);
      const baseY = yAtLocal(lo);
      area = `${top.join(' ')} L${xAtLocal(points[points.length - 1].h).toFixed(1)},${baseY.toFixed(1)} L${xAtLocal(points[0].h).toFixed(1)},${baseY.toFixed(1)} Z`;
    }
    return { yMin: lo, yMax: hi, pathLine: line, pathBand: band, pathArea: area, xAt: xAtLocal, yAt: yAtLocal };
  }, [points, currentAqi, innerH, innerW]);

  const ticks = [1, 3, 6, 12, 24, 48, 72];
  const peakPt = peakHour != null ? points.find((p) => p.h === Number(peakHour)) : null;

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
        style={{ display: 'block', width: '100%', height: 'auto', maxWidth: '100%', background: 'rgba(15,23,42,0.65)', borderRadius: 8, cursor: onSelectHour ? 'pointer' : 'default' }}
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
        {pathArea ? <path d={pathArea} fill="rgba(56,189,248,0.10)" stroke="none" /> : null}
        {pathBand ? <path d={pathBand} fill="rgba(56,189,248,0.18)" stroke="none" /> : null}
        <path d={pathLine} fill="none" stroke="#38bdf8" strokeWidth="1.8" />
        {currentAqi != null ? (
          <circle cx={xAt(1)} cy={yAt(currentAqi)} r={3.2} fill="#22c55e" stroke="#052e16" strokeWidth="1" />
        ) : null}
        {peakPt ? (
          <g>
            <circle cx={xAt(peakPt.h)} cy={yAt(peakPt.y)} r={4} fill="#ef4444" stroke="#fef2f2" strokeWidth="1.2" />
            <text x={xAt(peakPt.h)} y={yAt(peakPt.y) - 7} fill="#fecaca" fontSize="8" textAnchor="middle">Peak</text>
          </g>
        ) : null}
        {ticks.map((h) => (
          <text key={h} x={xAt(h)} y={height - 6} fill="#64748b" fontSize="8" textAnchor="middle">
            {h === 1 ? '+1' : `+${h}`}
          </text>
        ))}
        {points.map((p) => {
          const active = selectedHour != null && Number(selectedHour) === p.h;
          return (
            <circle
              key={p.h}
              cx={xAt(p.h)}
              cy={yAt(p.y)}
              r={active ? 5 : 7}
              fill={active ? 'rgba(56,189,248,0.35)' : 'transparent'}
              stroke={active ? '#38bdf8' : 'transparent'}
              onMouseEnter={() => setHover(p)}
              onClick={() => onSelectHour?.(p.h)}
            />
          );
        })}
        {hover ? (
          <circle cx={xAt(hover.h)} cy={yAt(hover.y)} r={3.5} fill="#e2e8f0" stroke="#0ea5e9" strokeWidth="1.5" />
        ) : null}
      </svg>
      <div style={{ display: 'flex', gap: 10, fontSize: 9, color: '#64748b', marginTop: 4, flexWrap: 'wrap' }}>
        <span style={{ color: '#22c55e' }}>● Observed/current</span>
        <span>— Forecast</span>
        <span>░ Uncertainty</span>
        {peakPt ? <span style={{ color: '#ef4444' }}>● Peak</span> : null}
      </div>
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
          {onSelectHour ? <div style={{ color: '#64748b' }}>Click to set map horizon</div> : null}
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
  const aqiMode = useMapStore((s) => s.aqiMode);
  const stationId = useMapStore((s) => s.aqiForecastStationId) || DEFAULT_AQI_STATION_ID;
  const setStationId = useMapStore((s) => s.setAqiForecastStationId);
  const mapHorizon = useMapStore((s) => s.aqiMapHorizon) || 'current';
  const setMapHorizon = useMapStore((s) => s.setAqiMapHorizon);
  const setAppMode = useMapStore((s) => s.setAppMode);
  const setAqiMode = useMapStore((s) => s.setAqiMode);
  const ncrSurface = useMapStore((s) => s.aqiMapSurface);
  const [stations, setStations] = useState([]);
  const [view, setView] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [apiOk, setApiOk] = useState(null);
  const [collapsed, setCollapsed] = useState(false);

  useEffect(() => {
    if (!aqiMode) {
      document.documentElement.removeAttribute('data-aqi-right-collapsed');
      return undefined;
    }
    document.documentElement.setAttribute('data-aqi-right-collapsed', collapsed ? 'true' : 'false');
    return () => document.documentElement.removeAttribute('data-aqi-right-collapsed');
  }, [aqiMode, collapsed]);

  /** @type {React.MutableRefObject<Record<string, { current?: number|null, h6?: number|null, h12?: number|null, h24?: number|null }>>} */
  const aqiCacheRef = useRef({});
  const abortRef = useRef(null);
  const markersReady = useRef(false);
  const requestStationRef = useRef(null);

  const selectedStation = useMemo(
    () => stations.find((s) => s.id === stationId) || null,
    [stations, stationId],
  );

  const paintMapAqi = useCallback(() => {
    const map = MapEngine.getMap?.() || null;
    if (!map?.getSource?.(SOURCE_ID) || !stations.length) return;
    const cache = aqiCacheRef.current;
    const fc = {
      type: 'FeatureCollection',
      features: stations.map((s) => {
        const entry = cache[s.id] || {};
        let aqi = null;
        if (mapHorizon === 'current') aqi = entry.current;
        else {
          const key = `h${mapHorizon}`;
          aqi = entry[key] ?? entry.current;
        }
        return {
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [Number(s.longitude), Number(s.latitude)] },
          properties: {
            id: s.id,
            name: s.name,
            aqi: aqi == null ? -1 : Number(aqi),
            hasAqi: aqi == null ? 0 : 1,
          },
        };
      }),
    };
    try {
      map.getSource(SOURCE_ID).setData(fc);
    } catch {
      /* style may be reloading */
    }
  }, [stations, mapHorizon]);

  const loadStations = useCallback(async () => {
    try {
      const list = await fetchAqiStations({ timeoutMs: 20000 });
      setStations(list);
      useMapStore.getState().setAqiForecastStations?.(list);
      const currentId = useMapStore.getState().aqiForecastStationId || DEFAULT_AQI_STATION_ID;
      if (!list.some((s) => s.id === currentId) && list.length) {
        const preferred = list.find((s) => s.id === DEFAULT_AQI_STATION_ID) || list[0];
        setStationId(preferred.id);
      }
    } catch (err) {
      setError(err?.message || 'Could not load stations.');
      setStations([]);
    }
  }, [setStationId]);

  const mapHorizonRef = useRef(mapHorizon);
  mapHorizonRef.current = mapHorizon;

  const loadView = useCallback(async (id) => {
    if (!id) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    requestStationRef.current = id;
    setLoading(true);
    setError(null);
    // Never keep another station's numbers under the newly selected title.
    setView((prev) => {
      const prevId = prev?.stationId || prev?.station || null;
      return prevId && String(prevId) === String(id) ? prev : null;
    });
    try {
      const data = await fetchStationForecastView(id, {
        signal: controller.signal,
        timeoutMs: 120000,
        onPartial: (partial) => {
          if (controller.signal.aborted) return;
          if (requestStationRef.current !== id) return;
          const sid = partial?.stationId || partial?.station;
          if (!sid || String(sid) !== String(id)) return;
          setView(partial);
          setLoading(false);
          const series = partial?.series || [];
          const at = (h) => safeAqiNumber(series.find((r) => Number(r.forecast_hour) === h)?.predicted_aqi);
          aqiCacheRef.current[id] = {
            current: safeAqiNumber(partial.currentAqi),
            h3: at(3),
            h6: at(6) ?? safeAqiNumber(partial.keyForecasts?.h6?.predicted_aqi),
            h12: at(12) ?? safeAqiNumber(partial.keyForecasts?.h12?.predicted_aqi),
            h24: at(24) ?? safeAqiNumber(partial.keyForecasts?.h24?.predicted_aqi),
            h48: at(48),
            h72: at(72),
          };
        },
      });
      if (controller.signal.aborted) return;
      if (requestStationRef.current !== id) return;
      const returnedId = data?.stationId || data?.station;
      if (!returnedId || String(returnedId) !== String(id)) {
        setError(`Station mismatch for ${id}.`);
        setView(null);
        return;
      }
      setView(data);
      const series = data?.series || [];
      const at = (h) => safeAqiNumber(series.find((r) => Number(r.forecast_hour) === h)?.predicted_aqi);
      aqiCacheRef.current[id] = {
        current: safeAqiNumber(data.currentAqi),
        h3: at(3),
        h6: at(6) ?? safeAqiNumber(data.keyForecasts?.h6?.predicted_aqi),
        h12: at(12) ?? safeAqiNumber(data.keyForecasts?.h12?.predicted_aqi),
        h24: at(24) ?? safeAqiNumber(data.keyForecasts?.h24?.predicted_aqi),
        h48: at(48),
        h72: at(72),
      };
      // Soft-attach related hotspots + freshness for intelligence hub
      try {
        const surface = useMapStore.getState().aqiMapSurface;
        const horizon = mapHorizonRef.current;
        if (surface) {
          data.relatedHotspots = buildEnrichedHotspots(
            surface,
            horizon === 'current' ? 'current' : horizon,
            5,
          );
          if (requestStationRef.current === id) setView({ ...data });
        }
        fetchAqiDataFreshness({ timeoutMs: 8000 })
          .then((fresh) => {
            if (requestStationRef.current !== id) return;
            setView((prev) => {
              if (!prev) return prev;
              const prevId = prev.stationId || prev.station;
              if (String(prevId) !== String(id)) return prev;
              return { ...prev, dataFreshness: fresh };
            });
          })
          .catch(() => {});
      } catch {
        /* ignore */
      }
    } catch (err) {
      if (controller.signal.aborted || err?.name === 'AbortError') return;
      if (requestStationRef.current !== id) return;
      setView(null);
      setError(err?.message || 'Forecast unavailable.');
    } finally {
      if (requestStationRef.current === id) {
        setLoading(false);
      }
    }
  }, []);

  useEffect(() => {
    if (!aqiMode) return undefined;
    let alive = true;
    (async () => {
      try {
        await fetchAqiForecastHealth();
        if (alive) setApiOk(true);
      } catch {
        if (alive) setApiOk(false);
      }
      if (alive) await loadStations();
    })();
    return () => {
      alive = false;
      // Do NOT abort in-flight station forecast here — loadStations identity churn /
      // Strict Mode remounts were cancelling 30–60s LightGBM card fetches and leaving
      // the panel stuck on "Loading forecast…".
    };
  }, [aqiMode, loadStations]);

  useEffect(() => {
    if (!aqiMode) {
      abortRef.current?.abort();
      return undefined;
    }
    loadView(stationId);
    return undefined;
  }, [aqiMode, stationId, loadView]);

  useEffect(() => {
    if (!aqiMode || !stationId) return undefined;
    const id = setInterval(() => {
      loadView(stationId);
    }, 15 * 60 * 1000);
    return () => clearInterval(id);
  }, [aqiMode, stationId, loadView]);

  useEffect(() => () => {
    abortRef.current?.abort();
  }, []);

  useEffect(() => {
    if (!aqiMode || !stations.length) return undefined;
    const map = MapEngine.getMap?.() || null;
    if (!map || !map.getStyle) return undefined;

    const ensureLayer = () => {
      if (!map.getStyle()) return;
      const cache = aqiCacheRef.current;
      const fc = {
        type: 'FeatureCollection',
        features: stations.map((s) => ({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [Number(s.longitude), Number(s.latitude)] },
          properties: {
            id: s.id,
            name: s.name,
            aqi: cache[s.id]?.current == null ? -1 : Number(cache[s.id].current),
            hasAqi: cache[s.id]?.current == null ? 0 : 1,
          },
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
            'circle-radius': [
              'case',
              ['==', ['get', 'id'], stationId || ''],
              9,
              7,
            ],
            'circle-color': [
              'case',
              ['==', ['get', 'hasAqi'], 0],
              '#38bdf8',
              [
                'interpolate',
                ['linear'],
                ['get', 'aqi'],
                50, '#22c55e',
                100, '#eab308',
                200, '#f97316',
                300, '#ef4444',
                400, '#a855f7',
                500, '#7f1d1d',
              ],
            ],
            'circle-stroke-width': 2,
            'circle-stroke-color': '#0f172a',
            'circle-opacity': 0.95,
          },
        });
      }
      markersReady.current = true;
      paintMapAqi();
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
  }, [stations, setStationId, stationId, paintMapAqi]);

  useEffect(() => {
    paintMapAqi();
  }, [paintMapAqi, view?.currentAqi, stationId]);

  // Attach NCR hotspots once map-surface is ready (may arrive after station view).
  // Only patch when the loaded view already matches the selected station.
  const viewStationKey = view?.stationId || view?.station || null;
  const viewMatchesSelected =
    Boolean(viewStationKey) && String(viewStationKey) === String(stationId);
  const hasRelatedHotspots = viewMatchesSelected && view?.relatedHotspots != null;
  useEffect(() => {
    if (!aqiMode || !viewMatchesSelected || !ncrSurface || hasRelatedHotspots) return;
    try {
      const related = buildEnrichedHotspots(
        ncrSurface,
        mapHorizon === 'current' ? 'current' : mapHorizon,
        5,
      );
      setView((prev) => {
        if (!prev) return prev;
        const prevId = prev.stationId || prev.station;
        if (String(prevId) !== String(stationId)) return prev;
        return { ...prev, relatedHotspots: related };
      });
    } catch {
      setView((prev) => {
        if (!prev) return prev;
        const prevId = prev.stationId || prev.station;
        if (String(prevId) !== String(stationId)) return prev;
        return { ...prev, relatedHotspots: [] };
      });
    }
  }, [aqiMode, viewMatchesSelected, ncrSurface, mapHorizon, hasRelatedHotspots, stationId]);

  useEffect(() => {
    if (!selectedStation) return;
    const map = MapEngine.getMap?.();
    if (!map?.flyTo) return;
    const lng = Number(selectedStation.longitude);
    const lat = Number(selectedStation.latitude);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom?.() || 10, 11), essential: true });
  }, [selectedStation?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Never render another station's numbers under the selected station title.
  const displayView = viewMatchesSelected ? view : null;
  const stationSwitchPending = Boolean(stationId) && !viewMatchesSelected;

  const decision = displayView?.decision || null;
  const series = displayView?.series || [];
  const currentAqi = formatAqi(displayView?.currentAqi);
  const category = displayView?.aqiCategory || categoryNameFromAqi(displayView?.currentAqi) || '—';
  const aqiColor = categoryColorFromAqi(displayView?.currentAqi);
  const delayed = Boolean(displayView?.dataDelayed);
  const stationTitle = (selectedStation?.name || displayView?.stationName || stationId || '').toUpperCase();
  const statusChip = displayView
    ? displayView.statusLabel
    : apiOk === false
      ? 'API offline'
      : loading || stationSwitchPending
        ? 'Loading station…'
        : apiOk
          ? 'Connected'
          : 'Connecting…';

  const peak = decision?.peak || null;
  const peakLo = peak?.lower;
  const peakHi = peak?.upper;
  const pollutants = displayView?.pollutants || {};
  const weather = displayView?.weather || {};
  const atmospheric = displayView?.atmosphericDispersion;
  const localExplain = displayView?.localExplain;
  const drivers = (displayView?.forecastDrivers?.rows || []).slice(0, 6);
  const metrics = displayView?.modelMetrics;
  const provenance = displayView?.provenance;
  const insight = decision?.insight;

  const stopWheelToMap = useCallback((e) => {
    e.stopPropagation();
  }, []);

  // Menu owns AQI story until Forecast mode is activated.
  if (!aqiMode) return null;

  return (
    <div
      className={`aqi-right-panel aqi-glass aqi-forecast-panel-shell${collapsed ? ' is-collapsed' : ''}`}
      onWheel={stopWheelToMap}
    >
      <style>{`
        .aqi-forecast-panel-scroll {
          scrollbar-width: thin;
          scrollbar-color: rgba(148,163,184,0.35) transparent;
        }
        .aqi-forecast-panel-scroll::-webkit-scrollbar { width: 5px; }
        .aqi-forecast-panel-scroll::-webkit-scrollbar-track { background: transparent; }
        .aqi-forecast-panel-scroll::-webkit-scrollbar-thumb {
          background: rgba(148,163,184,0.35);
          border-radius: 999px;
        }
        .aqi-forecast-panel-scroll::-webkit-scrollbar-thumb:hover {
          background: rgba(148,163,184,0.55);
        }
      `}</style>

      <div
        style={{
          flex: '0 0 auto',
          padding: '12px 14px 8px',
          borderBottom: collapsed ? 'none' : '1px solid rgba(148,163,184,0.12)',
        }}
      >
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: collapsed ? 0 : 8 }}>
          <div style={{ minWidth: 0, paddingRight: 8 }}>
            <div style={{ fontSize: 14, fontWeight: 700 }}>Delhi NCR Air Quality</div>
            <div style={{ fontSize: 10, color: apiOk === false ? '#f87171' : '#94a3b8', overflowWrap: 'anywhere' }}>
              {stations.length ? `${stations.length} stations` : 'Stations'} · {statusChip}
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
                marginBottom: 8,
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

            <div style={{ fontSize: 10, color: '#94a3b8', marginBottom: 4 }}>MAP LAYERS</div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4 }}>
              {MAP_MODES.map((mode) => {
                const active = mapHorizon === mode.id;
                return (
                  <button
                    key={String(mode.id)}
                    type="button"
                    onClick={() => setMapHorizon(mode.id)}
                    style={{
                      border: active ? '1px solid rgba(56,189,248,0.7)' : '1px solid rgba(148,163,184,0.25)',
                      background: active ? 'rgba(14,165,233,0.2)' : 'rgba(15,23,42,0.65)',
                      color: active ? '#e0f2fe' : '#94a3b8',
                      borderRadius: 6,
                      padding: '4px 8px',
                      fontSize: 10,
                      cursor: 'pointer',
                    }}
                  >
                    {mode.label}
                  </button>
                );
              })}
            </div>
            <div style={{ fontSize: 9, color: '#64748b', marginTop: 4 }}>
              Marker colors update for stations you open. Toggle to preview +6/+12/+24h where cached.
            </div>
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
          {(loading || stationSwitchPending) && !displayView && (
            <div style={{ fontSize: 12, color: '#93c5fd', marginBottom: 8 }}>
              Loading forecast for {stationId}…
            </div>
          )}
          {!loading && displayView?.seriesPending && (
            <div style={{ fontSize: 11, color: '#93c5fd', marginBottom: 8 }}>Loading 72h series…</div>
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

          {displayView && !error && (
            <>
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.4, color: '#cbd5e1', overflowWrap: 'anywhere' }}>
                {stationTitle}
              </div>
              {import.meta.env.DEV ? (
                <div style={{ fontSize: 9, color: '#64748b', marginBottom: 4 }} data-testid="aqi-station-diag">
                  selected={stationId} · view={displayView.stationId || displayView.station}
                </div>
              ) : null}

              {/* CURRENT CONDITIONS */}
              <div style={sectionTitle()}>CURRENT CONDITIONS</div>
              <div style={{ display: 'flex', gap: 12, alignItems: 'flex-end' }}>
                <div>
                  <div data-testid="aqi-current-value" style={{ fontSize: 36, fontWeight: 800, lineHeight: 1, color: aqiColor }}>
                    {displayView.currentAqi == null ? '—' : currentAqi}
                  </div>
                  <div data-testid="aqi-category" style={{ fontSize: 12, fontWeight: 700, color: aqiColor, textTransform: 'uppercase', marginTop: 4 }}>
                    {displayView.currentAqi == null ? '—' : category}
                  </div>
                </div>
                <div style={{ fontSize: 10, color: '#94a3b8', paddingBottom: 4, minWidth: 0 }}>
                  <div>{delayed ? 'LATEST AVAILABLE' : 'CURRENT AQI'}</div>
                  {formatTs(displayView.currentTimestamp) ? <div data-testid="aqi-current-ts">Obs {formatTs(displayView.currentTimestamp)}</div> : null}
                  {provenance?.currentBadge ? (
                    <div style={{ color: provenance.currentBadge.tone === 'ok' ? '#86efac' : '#fbbf24', marginTop: 2 }}>
                      {provenance.currentBadge.label}
                    </div>
                  ) : null}
                </div>
              </div>
              {delayed && (
                <div style={{ fontSize: 10, color: '#fbbf24', marginTop: 4 }} data-testid="aqi-delayed-banner">
                  Data delayed — not real-time
                </div>
              )}

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, marginTop: 8, fontSize: 11 }}>
                <div>PM2.5 <strong style={{ float: 'right' }}>{formatPollutant(pollutants.pm25)} µg/m³</strong></div>
                <div>PM10 <strong style={{ float: 'right' }}>{formatPollutant(pollutants.pm10)} µg/m³</strong></div>
                <div>NO₂ <strong style={{ float: 'right' }}>{formatPollutant(pollutants.no2)} µg/m³</strong></div>
                <div>O₃ <strong style={{ float: 'right' }}>{formatPollutant(pollutants.o3)} µg/m³</strong></div>
                <div>Temp <strong style={{ float: 'right' }}>{formatPollutant(weather.temperature)}°C</strong></div>
                <div>Humidity <strong style={{ float: 'right' }}>{formatPollutant(weather.humidity, 0)}%</strong></div>
                <div>Wind <strong style={{ float: 'right' }}>{formatPollutant(weather.wind_speed)} m/s</strong></div>
                <div>Pressure <strong style={{ float: 'right' }}>{formatPollutant(weather.pressure, 0)}</strong></div>
              </div>

              {/* FORECAST hero with uncertainty */}
              <div style={sectionTitle()}>72-HOUR FORECAST</div>
              {peak ? (
                <div style={{ textAlign: 'center', marginBottom: 6 }}>
                  <div style={{ fontSize: 28, fontWeight: 800, color: categoryColorFromAqi(peak.aqi) }}>{formatAqi(peak.aqi)}</div>
                  {peakLo != null && peakHi != null ? (
                    <div style={{ fontSize: 12, color: '#94a3b8' }}>
                      {formatAqi(peakLo)} — {formatAqi(peakHi)}
                    </div>
                  ) : decision?.uncertainty?.label ? (
                    <div style={{ fontSize: 11, color: '#94a3b8' }}>{decision.uncertainty.label}</div>
                  ) : null}
                  <div style={{ fontSize: 10, color: '#64748b', marginTop: 2 }}>
                    Peak AQI · +{peak.hour}h
                    {decision?.uncertainty ? ` · ${Math.round(CONFORMAL_COVERAGE * 100)}% conformal interval` : ''}
                  </div>
                </div>
              ) : null}

              {/* Risk timeline */}
              <div style={sectionTitle({ marginTop: 4 })}>AQI RISK TIMELINE</div>
              <div
                style={{
                  display: 'grid',
                  gridTemplateColumns: `repeat(${Math.min((decision?.timeline || []).length || 1, 7)}, minmax(0, 1fr))`,
                  gap: 3,
                }}
              >
                {(decision?.timeline || []).map((node) => (
                  <div
                    key={node.label}
                    data-testid={node.label === 'NOW' ? 'aqi-timeline-now' : `aqi-h${String(node.label).replace('+', '').replace('h', '')}`}
                    style={{ textAlign: 'center', minWidth: 0 }}
                  >
                    <div style={{ fontSize: 8, color: '#64748b' }}>{node.label}</div>
                    <div style={{ fontSize: 12, fontWeight: 700, color: categoryColorFromAqi(node.aqi) }}>
                      {formatAqi(node.aqi)}
                    </div>
                    <div style={{ fontSize: 7, color: categoryColorFromAqi(node.aqi), lineHeight: 1.15, overflowWrap: 'anywhere' }}>
                      {(node.category || '').split(' ')[0] || '—'}
                    </div>
                  </div>
                ))}
              </div>

              {decision?.deterioration ? (
                <div
                  data-testid="aqi-risk-alert"
                  style={{
                    marginTop: 8,
                    borderRadius: 8,
                    border: '1px solid rgba(248,113,113,0.45)',
                    background: 'rgba(127,29,29,0.28)',
                    padding: 10,
                  }}
                >
                  <div style={{ fontSize: 11, fontWeight: 700, color: '#fecaca' }}>⚠ {decision.deterioration.title}</div>
                  <div style={{ fontSize: 12, color: '#fee2e2', marginTop: 4 }}>
                    Entering <strong>{decision.deterioration.category}</strong> in about {decision.deterioration.hoursAhead} hours
                    {' '}({formatAqi(decision.deterioration.predictedAqi)} AQI)
                  </div>
                </div>
              ) : decision?.alert ? (
                <div
                  data-testid="aqi-risk-alert"
                  style={{
                    marginTop: 8,
                    borderRadius: 8,
                    border: '1px solid rgba(248,113,113,0.45)',
                    background: 'rgba(127,29,29,0.28)',
                    padding: 10,
                  }}
                >
                  <div style={{ fontSize: 11, fontWeight: 700, color: '#fecaca' }}>⚠ {decision.alert.title}</div>
                  <div style={{ fontSize: 12, color: '#fee2e2', marginTop: 4 }}>
                    in approximately {decision.alert.hoursAhead} hours · {formatAqi(decision.alert.predictedAqi)} AQI
                  </div>
                </div>
              ) : null}

              {decision?.bestPeriod ? (
                <div style={{ fontSize: 11, color: '#86efac', marginTop: 6 }}>
                  Best period: lowest predicted AQI <strong>{formatAqi(decision.bestPeriod.aqi)}</strong> around +{decision.bestPeriod.hour}h
                </div>
              ) : null}

              <div style={sectionTitle()}>FORECAST SERIES</div>
              <ForecastChart
                series={series}
                currentAqi={safeAqiNumber(displayView.currentAqi)}
                peakHour={peak?.hour}
                selectedHour={mapHorizon === 'current' ? null : mapHorizon}
                onSelectHour={(h) => {
                  const allowed = new Set([3, 6, 12, 24, 48, 72]);
                  if (allowed.has(Number(h))) setMapHorizon(Number(h));
                }}
              />
              {formatTs(displayView.forecastOriginTimestamp) && (
                <div style={{ fontSize: 10, color: '#64748b', marginTop: 2 }} data-testid="aqi-forecast-origin">
                  Forecast origin: {formatTs(displayView.forecastOriginTimestamp)}
                </div>
              )}

              {/* Key horizon cards — click syncs map */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6, marginTop: 8 }}>
                <button
                  type="button"
                  onClick={() => setMapHorizon('current')}
                  style={{
                    background: mapHorizon === 'current' ? 'rgba(34,197,94,0.2)' : 'rgba(15,23,42,0.65)',
                    border: mapHorizon === 'current' ? '1px solid rgba(34,197,94,0.5)' : '1px solid transparent',
                    borderRadius: 6,
                    padding: 8,
                    textAlign: 'center',
                    cursor: 'pointer',
                    color: '#e2e8f0',
                  }}
                >
                  <div style={{ fontSize: 9, color: '#64748b' }}>NOW</div>
                  <div style={{ fontSize: 14, fontWeight: 700, color: categoryColorFromAqi(displayView.currentAqi) }}>
                    {formatAqi(displayView.currentAqi)}
                  </div>
                </button>
                {AQI_FORECAST_DISPLAY_HORIZONS.filter((h) => [3, 6, 12, 24, 48, 72].includes(h)).map((h) => {
                  const node = (decision?.timeline || []).find((t) => t.hour === h);
                  const aqi = node?.aqi;
                  const active = mapHorizon === h;
                  return (
                    <button
                      key={h}
                      type="button"
                      onClick={() => setMapHorizon(h)}
                      style={{
                        background: active ? 'rgba(56,189,248,0.2)' : 'rgba(15,23,42,0.65)',
                        border: active ? '1px solid rgba(56,189,248,0.5)' : '1px solid transparent',
                        borderRadius: 6,
                        padding: 8,
                        textAlign: 'center',
                        cursor: 'pointer',
                        color: '#e2e8f0',
                      }}
                    >
                      <div style={{ fontSize: 9, color: '#64748b' }}>+{h}h</div>
                      <div style={{ fontSize: 14, fontWeight: 700, color: categoryColorFromAqi(aqi) }}>{formatAqi(aqi)}</div>
                    </button>
                  );
                })}
              </div>

              {/* INTELLIGENCE / AI insight */}
              {insight ? (
                <>
                  <div style={sectionTitle()}>AI FORECAST INSIGHT</div>
                  <div style={{ fontSize: 12, fontWeight: 700, color: '#e2e8f0' }}>{insight.headline}</div>
                  <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 4, lineHeight: 1.45 }}>{insight.body}</div>
                  {insight.expectedDelta != null ? (
                    <div style={{ fontSize: 11, color: insight.expectedDelta >= 0 ? '#fca5a5' : '#86efac', marginTop: 4 }}>
                      Expected change ~ {insight.expectedDelta >= 0 ? '+' : ''}{insight.expectedDelta} AQI
                    </div>
                  ) : null}
                </>
              ) : null}

              {/* WHY — local contributions preferred */}
              <div style={sectionTitle()}>WHY AQI MAY CHANGE</div>
              <div style={{ fontSize: 9, color: '#64748b', marginBottom: 6 }}>
                Model feature contributions — predictive associations, not causal effects.
              </div>
              {atmospheric?.available && atmospheric?.summary ? (
                <div
                  style={{
                    fontSize: 11,
                    color: '#cbd5e1',
                    lineHeight: 1.45,
                    marginBottom: 8,
                    padding: '6px 8px',
                    background: 'rgba(15,23,42,0.35)',
                    borderLeft: `2px solid ${
                      atmospheric.tone === 'unfavorable'
                        ? '#f87171'
                        : atmospheric.tone === 'favorable'
                          ? '#4ade80'
                          : '#94a3b8'
                    }`,
                  }}
                >
                  <div style={{ fontSize: 9, color: '#94a3b8', marginBottom: 2, letterSpacing: 0.4 }}>
                    ATMOSPHERIC CONDITIONS
                  </div>
                  {atmospheric.summary}
                </div>
              ) : null}
              {localExplain?.rows?.length ? (
                <>
                  {localExplain.rows.map((row) => (
                    <div
                      key={row.name}
                      style={{
                        display: 'grid',
                        gridTemplateColumns: '16px minmax(0, 1fr) 52px',
                        gap: 6,
                        fontSize: 11,
                        marginBottom: 3,
                        alignItems: 'center',
                      }}
                    >
                      <span style={{ color: row.value >= 0 ? '#fca5a5' : '#86efac' }}>{row.value >= 0 ? '↑' : '↓'}</span>
                      <span style={{ overflowWrap: 'anywhere' }}>{row.label}</span>
                      <span style={{ textAlign: 'right', color: '#94a3b8' }}>
                        {row.value >= 0 ? '+' : ''}{Math.round(row.value)}
                      </span>
                    </div>
                  ))}
                  {localExplain.expectedImpact != null ? (
                    <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 4 }}>
                      Shown contributions sum ≈ {localExplain.expectedImpact >= 0 ? '+' : ''}
                      {Math.round(localExplain.expectedImpact)} AQI pressure
                    </div>
                  ) : null}
                  <div style={{ fontSize: 9, color: '#64748b', marginTop: 2 }}>
                    Method: {localExplain.method || 'local'} · h={localExplain.horizon ?? '—'}
                  </div>
                </>
              ) : drivers.length ? (
                drivers.map((row) => (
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
                    <div style={{ fontSize: 10, color: '#94a3b8', textAlign: 'right' }}>
                      {Number.isFinite(Number(row.pct)) ? `${Number(row.pct).toFixed(0)}%` : '—'}
                    </div>
                  </div>
                ))
              ) : (
                <div style={{ fontSize: 11, color: '#64748b' }}>Explainability artifact unavailable.</div>
              )}

              {decision?.reliability ? (
                <>
                  <div style={sectionTitle()}>FORECAST RELIABILITY INDICATOR</div>
                  <div style={{ fontSize: 12, fontWeight: 700 }}>{decision.reliability.level}</div>
                  <div style={{ height: 8, borderRadius: 4, background: 'rgba(51,65,85,0.9)', overflow: 'hidden', marginTop: 4 }}>
                    <div style={{ width: `${decision.reliability.score}%`, height: '100%', background: '#38bdf8' }} />
                  </div>
                  <div style={{ fontSize: 9, color: '#64748b', marginTop: 4 }}>{decision.reliability.note}</div>
                </>
              ) : null}

              <AqiIntelligenceHub
                view={displayView}
                surface={ncrSurface}
                hotspot={(displayView.relatedHotspots || []).find((h) => String(h.id) === String(stationId)) || null}
                onSelectStation={(id) => {
                  setStationId(String(id));
                  useMapStore.getState().setAqiIntelligenceOpen?.(true);
                }}
                onOpenSimulation={() => {
                  setAqiMode(false);
                  setAppMode('simulation');
                }}
              />

              <AqiCopilotPanel
                view={displayView}
                surface={ncrSurface}
                hotspot={(displayView.relatedHotspots || []).find((h) => String(h.id) === String(stationId)) || null}
              />

              {/* Model benchmark */}
              {metrics?.comparisonH1?.length ? (
                <>
                  <div style={sectionTitle()}>MODEL BENCHMARK (held-out h=1)</div>
                  {metrics.comparisonH1.map((row) => (
                    <div key={row.model} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 2 }}>
                      <span style={{ textTransform: 'capitalize', color: row.model === 'lightgbm' ? '#e2e8f0' : '#94a3b8' }}>
                        {row.model.replace(/_/g, ' ')}
                      </span>
                      <span>MAE {row.mae?.toFixed(1)}</span>
                    </div>
                  ))}
                  {metrics.improvementVsPersistencePct != null ? (
                    <div style={{ fontSize: 10, color: '#86efac', marginTop: 4 }}>
                      LightGBM ≈ {metrics.improvementVsPersistencePct.toFixed(1)}% lower MAE than persistence
                    </div>
                  ) : null}
                  <div style={{ fontSize: 9, color: '#64748b', marginTop: 4 }}>{metrics.selectionNote}</div>
                </>
              ) : null}

              {metrics?.horizons?.length ? (
                <>
                  <div style={sectionTitle()}>HORIZON ACCURACY (LightGBM test MAE)</div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 6 }}>
                    {metrics.horizons.map((row) => (
                      <div key={row.horizon} style={{ background: 'rgba(15,23,42,0.65)', borderRadius: 6, padding: 8 }}>
                        <div style={{ fontSize: 9, color: '#64748b' }}>{row.horizon}h</div>
                        <div style={{ fontSize: 13, fontWeight: 700 }}>{row.mae?.toFixed(1)}</div>
                      </div>
                    ))}
                  </div>
                  <div style={{ fontSize: 9, color: '#64748b', marginTop: 4 }}>
                    Uncertainty increases with horizon — useful for risk windows, not perfect point accuracy.
                  </div>
                </>
              ) : null}

              {/* Provenance + system health */}
              {provenance ? (
                <>
                  <div style={sectionTitle()}>DATA SOURCES</div>
                  {(provenance.sources || []).map((s) => (
                    <div key={s.id} style={{ fontSize: 10, color: '#94a3b8', marginBottom: 3, overflowWrap: 'anywhere' }}>
                      <StatusDot state={s.state} />
                      <strong style={{ color: '#cbd5e1' }}>{s.name}</strong>
                      {' — '}
                      {s.role}
                      {s.state === 'fallback_active' ? ' [Fallback active]' : ''}
                    </div>
                  ))}
                  <div style={sectionTitle()}>SYSTEM STATUS</div>
                  {(provenance.system || []).map((s) => (
                    <div key={s.name} style={{ fontSize: 10, color: '#94a3b8', marginBottom: 2 }}>
                      <StatusDot state={s.state} />
                      {s.name}
                      <span style={{ float: 'right', textTransform: 'capitalize' }}>{String(s.state).replace(/_/g, ' ')}</span>
                    </div>
                  ))}
                </>
              ) : null}

              <div style={sectionTitle()}>DATA & MODEL</div>
              <div style={{ fontSize: 10, color: '#94a3b8', lineHeight: 1.45, overflowWrap: 'anywhere' }} data-testid="aqi-current-source">
                <div>
                  <strong style={{ color: '#cbd5e1' }}>Observed</strong>
                  {': '}
                  {displayView.currentSource || 'unavailable'}
                </div>
                <div>
                  <strong style={{ color: '#cbd5e1' }}>Forecast</strong>
                  {`: ${displayView.productionModel || 'LightGBM'}`}
                  {displayView.forecastStatus ? ` · ${displayView.forecastStatus}` : ''}
                </div>
                {formatTs(displayView.forecastGeneratedAt) ? (
                  <div>
                    <strong style={{ color: '#cbd5e1' }}>Generated</strong>
                    {`: ${formatTs(displayView.forecastGeneratedAt)}`}
                  </div>
                ) : null}
                <div style={{ color: '#fbbf24', marginTop: 4 }}>⚠ Forecast is model-generated</div>
              </div>
            </>
          )}

          <div style={{ fontSize: 10, color: '#64748b', marginTop: 10, paddingBottom: 4 }}>
            Click colored markers on the map or pick a station above.
          </div>
        </div>
      )}
    </div>
  );
});

export default AqiForecastPanel;

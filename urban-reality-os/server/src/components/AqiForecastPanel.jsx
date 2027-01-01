import {Panel,AirTabs,AirTime,Stat,Pill,Section,Freshness,Icon} from '../ui/workspace/Controls';
import {AqiScale} from '../ui/workspace/Charts';
import { Fragment, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import StationHistory from './aqi/StationHistory';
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


/* CPCB concentration bands → India AQI category colour (indicative). */
const CPCB_BANDS = {
  pm25: [30, 60, 90, 120, 250],
  pm10: [50, 100, 250, 350, 430],
  no2: [40, 80, 180, 280, 400],
  so2: [40, 80, 380, 800, 1600],
  o3: [50, 100, 168, 208, 748],
  co: [1, 2, 10, 17, 34],
};
const BAND_AQI = [25, 75, 150, 250, 350, 450];
function pollutantTone(key, value) {
  const v = Number(value);
  const bands = CPCB_BANDS[key];
  if (!bands || value == null || !Number.isFinite(v) || v < 0) return undefined;
  const idx = bands.findIndex((b) => v <= b);
  return categoryColorFromAqi(BAND_AQI[idx === -1 ? 5 : idx]);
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
      <div className="ur-chart ur-chart--empty">No 72-hour series</div>
    );
  }

  return (
    <div style={{ position: 'relative', width: '100%', maxWidth: '100%', overflow: 'hidden' }} data-testid="aqi-72h-chart">
      <svg
        width="100%"
        viewBox={`0 0 ${width} ${height}`}
        preserveAspectRatio="xMidYMid meet"
        style={{ display: 'block', width: '100%', height: 'auto', maxWidth: '100%', cursor: onSelectHour ? 'pointer' : 'default', overflow: 'visible' }}
        onMouseLeave={() => setHover(null)}
      >
        {[0, 0.5, 1].map((t) => {
          const v = yMin + (yMax - yMin) * (1 - t);
          const y = pad.top + t * innerH;
          return (
            <g key={t}>
              <line x1={pad.left} x2={width - pad.right} y1={y} y2={y} className="ur-chart__grid" />
              <text x={pad.left - 6} y={y + 3} textAnchor="end" className="ur-chart__axis">
                {Math.round(v)}
              </text>
            </g>
          );
        })}
        <defs><linearGradient id="ur-fc-area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#22d3ee" stopOpacity=".32" /><stop offset="1" stopColor="#22d3ee" stopOpacity="0" /></linearGradient></defs>
        {pathArea ? <path d={pathArea} fill="url(#ur-fc-area)" stroke="none" /> : null}
        {pathBand ? <path d={pathBand} fill="rgba(34,211,238,0.14)" stroke="none" /> : null}
        <path d={pathLine} fill="none" stroke="#22d3ee" strokeWidth="1.8" strokeLinejoin="round" strokeLinecap="round" />
        {currentAqi != null ? (
          <circle cx={xAt(1)} cy={yAt(currentAqi)} r={3.4} fill="#22c55e" stroke="#060b16" strokeWidth="1.5" />
        ) : null}
        {peakPt ? (
          <g>
            <circle cx={xAt(peakPt.h)} cy={yAt(peakPt.y)} r={4} fill="#ef4444" stroke="#060b16" strokeWidth="1.5" />
            <text x={xAt(peakPt.h)} y={yAt(peakPt.y) - 7} fill="#fca5a5" fontSize="9" textAnchor="middle">Peak</text>
          </g>
        ) : null}
        {ticks.map((h) => (
          <text key={h} x={xAt(h)} y={height - 6} className="ur-chart__axis" textAnchor="middle">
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
              fill={active ? 'rgba(34,211,238,0.3)' : 'transparent'}
              stroke={active ? '#22d3ee' : 'transparent'}
              onMouseEnter={() => setHover(p)}
              onClick={() => onSelectHour?.(p.h)}
            />
          );
        })}
        {hover ? (
          <circle cx={xAt(hover.h)} cy={yAt(hover.y)} r={3.5} fill="#e8eff8" stroke="#22d3ee" strokeWidth="1.5" />
        ) : null}
      </svg>
      <div style={{ display: 'flex', gap: 12, fontSize: 11, color: 'var(--ur-text-3)', marginTop: 6, flexWrap: 'wrap' }}>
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
            background: 'var(--ur-surface-solid)',
            border: '1px solid var(--ur-border-strong)',
            borderRadius: 8,
            padding: '6px 9px',
            fontSize: 11,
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
  const page=useMapStore(s=>s.workspace);
  const setPage=useMapStore(s=>s.setWorkspace);
  /** @type {React.MutableRefObject<Record<string, { current?: number|null, h6?: number|null, h12?: number|null, h24?: number|null }>>} */
  const aqiCacheRef = useRef({});
  const abortRef = useRef(null);
  const markersReady = useRef(false);
  const showFallback = useMapStore(s => s.aqiMapShowStations && !s.aqiMapSurface?.stations?.length);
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
      const cached = useMapStore.getState().aqiForecastStations;
      const list = cached?.length ? cached : await fetchAqiStations({ timeoutMs: 20000 });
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
    if (!aqiMode || !stations.length || !showFallback) return undefined;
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
      map.off('load', onLoad);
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
  }, [aqiMode, showFallback, stations, setStationId, stationId, paintMapAqi]);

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
    map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom?.() || 10, 11), essential: false });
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

  if(!aqiMode||!['station','forecast','insight','history','sources'].includes(page))return null;
  const timeline=decision?.timeline||[];
  const sourceTone=apiOk===false?'var(--ur-bad)':delayed?'var(--ur-warn)':'var(--ur-good)';
  const horizonNode=h=>timeline.find(t=>t.hour===h);
  return <Panel title="AQI intelligence" subtitle={selectedStation?`${selectedStation.name} · ${selectedStation.id}`:stationId} icon="air" side="right" close={()=>setPage(null)}>
    <AirTabs/>
    <div className="os-station" key={page}>
      <div className="ur-station-head">
        <i className="ur-dot" style={{background:sourceTone}}/>
        <select aria-label="Monitoring station" value={stationId} onChange={e=>setStationId(e.target.value)}>
          {!stations.length&&<option value={stationId}>{stationId}</option>}
          {stations.map(s=><option key={s.id} value={s.id}>{s.name} · {s.id}</option>)}
        </select>
      </div>
      <small role="status" className="ur-note">{statusChip}</small>
      {page==='forecast'&&<AirTime/>}
      {page==='history'&&<StationHistory key={stationId} station={stationId} expanded/>}
      {(loading || stationSwitchPending) && !displayView && <p role="status">Loading forecast for {stationId}…</p>}
      {!loading && displayView?.seriesPending && <p role="status">Loading 72-hour series…</p>}
      {error && !loading && <div className="ur-alert" role="alert">{error}</div>}

      {displayView && !error && <>
      {page==='station' && <>
        <div className="ur-hero__label" style={{marginTop:12}}>
          <span>Current AQI · India</span>
          <Freshness tone={sourceTone} label={formatClock(displayView.currentTimestamp)?`${delayed?'Delayed':'Updated'} ${formatClock(displayView.currentTimestamp)}`:null}/>
        </div>
        <div className="ur-hero">
          <strong data-testid="aqi-current-value" style={{color:aqiColor}}>{currentAqi}</strong>
          <div className="ur-hero__meta">
            <Pill tone={aqiColor}><span data-testid="aqi-category">{category}</span></Pill>
            <small>{displayView.currentSource || 'Unknown source'}</small>
          </div>
        </div>
        <AqiScale value={safeAqiNumber(displayView.currentAqi)}/>
        <Section title="Pollutants" aside={<small>µg/m³ · CO mg/m³</small>}>
          <div className="ur-stats" style={{'--cols':3}}>
            {Object.entries({pm25:'PM₂.₅',pm10:'PM₁₀',no2:'NO₂',so2:'SO₂',co:'CO',o3:'O₃'}).map(([key,name])=>
              <Stat key={key} label={name} value={formatPollutant(pollutants[key])} tone={pollutantTone(key,pollutants[key])}/>)}
          </div>
          <small className="ur-note">Underline shows the CPCB concentration band for each reading (indicative; not a 24-hour average).</small>
        </Section>
        {timeline.length>0&&<Section title="Forecast (AQI)" aside={<small>tap to show on map</small>}>
          <div className="ur-forecast-row">
            <Stat label="Now" value={formatAqi(displayView.currentAqi)} tone={categoryColorFromAqi(displayView.currentAqi)} active={mapHorizon==='current'} onClick={()=>setMapHorizon('current')}/>
            {[3,6,12,24,48,72].map(h=>{const n=horizonNode(h);return <Stat key={h} label={'+'+h+'h'} value={formatAqi(n?.aqi)} tone={n?categoryColorFromAqi(n.aqi):undefined} active={mapHorizon===h} onClick={()=>setMapHorizon(h)}/>})}
          </div>
        </Section>}
        {Object.values(weather).some(v=>v!=null)&&<Section title="Weather at station">
          <div className="ur-stats" style={{'--cols':4}}>
            {Object.entries({temperature:['Temp','°C'],humidity:['Humidity','%'],wind_speed:['Wind','m/s'],pressure:['Pressure','hPa']}).map(([key,[name,unit]])=>
              <Stat key={key} label={name} value={formatPollutant(weather[key])} unit={weather[key]!=null?unit:null}/>)}
          </div>
        </Section>}
        <Section title="AQI trend"><StationHistory station={stationId} key={stationId}/></Section>
        <button className="ur-result" onClick={()=>setPage('sources')}>Sources & model quality<small>Providers, pipeline status and model benchmark</small></button>
      </>}
      {page==='forecast' && <>
          {peak ? (
            <div className="ur-hero" style={{marginTop:4}}>
              <strong style={{color:categoryColorFromAqi(peak.aqi)}}>{formatAqi(peak.aqi)}</strong>
              <div className="ur-hero__meta">
                <Pill tone={categoryColorFromAqi(peak.aqi)}>Peak · +{peak.hour}h</Pill>
                <small>{peakLo != null && peakHi != null ? `${formatAqi(peakLo)}–${formatAqi(peakHi)} · ${Math.round(CONFORMAL_COVERAGE * 100)}% conformal interval` : decision?.uncertainty?.label || '72-hour maximum'}</small>
              </div>
            </div>
          ) : null}

          {timeline.length>0&&<Section title="Risk timeline">
            <div className="ur-forecast-row" style={{gridTemplateColumns:`repeat(${Math.min(timeline.length,7)},minmax(0,1fr))`}}>
              {timeline.map(node=><div key={node.label} data-testid={node.label === 'NOW' ? 'aqi-timeline-now' : `aqi-h${String(node.label).replace('+', '').replace('h', '')}`}>
                <Stat label={node.label==='NOW'?'Now':node.label} value={formatAqi(node.aqi)} tone={categoryColorFromAqi(node.aqi)} hint={(node.category || '').split(' ')[0] || '—'}/>
              </div>)}
            </div>
          </Section>}

          {decision?.deterioration ? (
            <div className="ur-alert" data-testid="aqi-risk-alert"><strong><Icon name="alert" size={15}/>{decision.deterioration.title}</strong>
              Entering <b>{decision.deterioration.category}</b> in about {decision.deterioration.hoursAhead} hours ({formatAqi(decision.deterioration.predictedAqi)} AQI)</div>
          ) : decision?.alert ? (
            <div className="ur-alert" data-testid="aqi-risk-alert"><strong><Icon name="alert" size={15}/>{decision.alert.title}</strong>
              In approximately {decision.alert.hoursAhead} hours · {formatAqi(decision.alert.predictedAqi)} AQI</div>
          ) : null}
          {decision?.bestPeriod ? <p className="ur-good-note">Best period: lowest predicted AQI <b>{formatAqi(decision.bestPeriod.aqi)}</b> around +{decision.bestPeriod.hour}h</p> : null}

          <Section title="Forecast series" aside={formatTs(displayView.forecastOriginTimestamp)?<small data-testid="aqi-forecast-origin">origin {formatTs(displayView.forecastOriginTimestamp)}</small>:null}>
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
          </Section>
          <div className="ur-forecast-row" style={{gridTemplateColumns:'repeat(4,minmax(0,1fr))',marginTop:10}}>
            <Stat label="Now" value={formatAqi(displayView.currentAqi)} tone={categoryColorFromAqi(displayView.currentAqi)} active={mapHorizon==='current'} onClick={()=>setMapHorizon('current')}/>
            {AQI_FORECAST_DISPLAY_HORIZONS.filter((h) => [3, 6, 12, 24, 48, 72].includes(h)).map((h) => {
              const node = horizonNode(h);
              return <Stat key={h} label={'+'+h+'h'} value={formatAqi(node?.aqi)} tone={node?categoryColorFromAqi(node.aqi):undefined} active={mapHorizon===h} onClick={()=>setMapHorizon(h)}/>;
            })}
          </div>
      </>}
      {page==='insight' && <>
          {insight ? (
            <Section title="AI forecast insight">
              <p style={{color:'var(--ur-text)',fontWeight:600,fontSize:13.5}}>{insight.headline}</p>
              <p>{insight.body}</p>
              {insight.expectedDelta != null ? <p style={{color: insight.expectedDelta >= 0 ? '#fca5a5' : '#86efac'}}>Expected change ≈ {insight.expectedDelta >= 0 ? '+' : ''}{insight.expectedDelta} AQI</p> : null}
            </Section>
          ) : null}

          <Section title="Why AQI may change" aside={<small>associations, not causes</small>}>
            {atmospheric?.available && atmospheric?.summary ? (
              <div className="ur-stat" style={{'--tone':atmospheric.tone === 'unfavorable' ? '#f87171' : atmospheric.tone === 'favorable' ? '#4ade80' : '#94a3b8',marginBottom:10}}>
                <span className="ur-stat__label">Atmospheric conditions</span>
                <span style={{fontSize:12.5,color:'var(--ur-text-2)',whiteSpace:'normal'}}>{atmospheric.summary}</span>
              </div>
            ) : null}
            {localExplain?.rows?.length ? (
              <>
                {localExplain.rows.map((row) => (
                  <div key={row.name} className="ur-hbar" style={{gridTemplateColumns:'16px minmax(0,1fr) 52px'}}>
                    <span style={{ color: row.value >= 0 ? '#fca5a5' : '#86efac' }}>{row.value >= 0 ? '↑' : '↓'}</span>
                    <span style={{ overflowWrap: 'anywhere', color:'var(--ur-text)' }}>{row.label}</span>
                    <span>{row.value >= 0 ? '+' : ''}{Math.round(row.value)}</span>
                  </div>
                ))}
                {localExplain.expectedImpact != null ? <p>Shown contributions sum ≈ {localExplain.expectedImpact >= 0 ? '+' : ''}{Math.round(localExplain.expectedImpact)} AQI pressure</p> : null}
                <small className="ur-note">Method: {localExplain.method || 'local'} · h={localExplain.horizon ?? '—'}</small>
              </>
            ) : drivers.length ? (
              drivers.map((row) => (
                <div key={row.name} className="ur-hbar">
                  <span style={{ textTransform: 'capitalize', overflowWrap: 'anywhere' }}>{String(row.name).replace(/_/g, ' ')}</span>
                  <i><b style={{ width: `${Math.min(100, Math.max(2, row.pct))}%` }} /></i>
                  <span>{Number.isFinite(Number(row.pct)) ? `${Number(row.pct).toFixed(0)}%` : '—'}</span>
                </div>
              ))
            ) : <p>Explainability artifact unavailable.</p>}
          </Section>

          {decision?.reliability ? (
            <Section title="Forecast reliability" aside={<small>{decision.reliability.level}</small>}>
              <div className="ur-hbar" style={{gridTemplateColumns:'1fr 44px'}}><i><b style={{ width: `${decision.reliability.score}%` }} /></i><span>{Math.round(decision.reliability.score)}</span></div>
              <small className="ur-note">{decision.reliability.note}</small>
            </Section>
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
      </>}
      {page==='sources' && <>
          {metrics?.comparisonH1?.length ? (
            <Section title="Model benchmark" aside={<small>held-out h=1 · MAE</small>}>
              <dl className="ur-kv">{metrics.comparisonH1.map((row) => <Fragment key={row.model}><dt style={{textTransform:'capitalize'}}>{row.model.replace(/_/g, ' ')}</dt><dd>{row.mae?.toFixed(1)}</dd></Fragment>)}</dl>
              {metrics.improvementVsPersistencePct != null ? <p className="ur-good-note">LightGBM ≈ {metrics.improvementVsPersistencePct.toFixed(1)}% lower MAE than persistence</p> : null}
              <small className="ur-note">{metrics.selectionNote}</small>
            </Section>
          ) : null}

          {metrics?.horizons?.length ? (
            <Section title="Horizon accuracy" aside={<small>LightGBM test MAE</small>}>
              <div className="ur-stats" style={{'--cols':3}}>
                {metrics.horizons.map((row) => <Stat key={row.horizon} label={row.horizon+'h'} value={row.mae?.toFixed(1)}/>)}
              </div>
              <small className="ur-note">Uncertainty increases with horizon — useful for risk windows, not perfect point accuracy.</small>
            </Section>
          ) : null}

          {provenance ? (
            <>
              <Section title="Data sources">
                <div className="ur-sources">
                  {(provenance.sources || []).map((s) => <div key={s.id}><StatusDot state={s.state} /><span><b>{s.name}</b> — {s.role}{s.state === 'fallback_active' ? ' · fallback active' : ''}</span></div>)}
                </div>
              </Section>
              <Section title="System status">
                <dl className="ur-kv">{(provenance.system || []).map((s) => <Fragment key={s.name}><dt><StatusDot state={s.state} />{s.name}</dt><dd style={{textTransform:'capitalize'}}>{String(s.state).replace(/_/g, ' ')}</dd></Fragment>)}</dl>
              </Section>
            </>
          ) : null}

          <Section title="Data & model">
            <dl className="ur-kv" data-testid="aqi-current-source">
              <dt>Observed</dt><dd>{displayView.currentSource || 'unavailable'}</dd>
              <dt>Forecast</dt><dd>{displayView.productionModel || 'Model unavailable'}{displayView.forecastStatus ? ` · ${displayView.forecastStatus}` : ''}</dd>
              {formatTs(displayView.forecastGeneratedAt) ? <><dt>Generated</dt><dd>{formatTs(displayView.forecastGeneratedAt)}</dd></> : null}
            </dl>
            <p style={{color:'var(--ur-warn)'}}>Forecast values are model-generated.</p>
          </Section>
        </>}
      </>}
      {page==='sources'&&<button className="ur-result" onClick={()=>setPage('status')}>Network status<small>Pipeline health for the NCR station network</small></button>}
    </div>
  </Panel>;
});
export default AqiForecastPanel;

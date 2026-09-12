import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import {
  aqiAtHorizon,
  buildCityOverview,
  buildSurfaceAlert,
  categoryAtHorizon,
  categoryColorFromAqi,
  categoryNameFromAqi,
  fetchNcrMapSurface,
  safeAqiNumber,
  surfaceToGeoJSON,
} from '../adapters/aqiForecastAdapter';
import {
  alertSeverityColor,
  buildAlertFeed,
  buildEnrichedHotspots,
} from '../adapters/aqiIntelligence';
import useMapStore from '../store/useMapStore';
import MapEngine from '../engines/MapEngine';

const SOURCE_ID = 'ncr-aqi-surface';
const HEAT_LAYER = 'ncr-aqi-surface-heat';
const CIRCLE_LAYER = 'ncr-aqi-surface-circles';
const LABEL_LAYER = 'ncr-aqi-surface-labels';
const HORIZONS = [
  { id: 'current', label: 'NOW' },
  { id: 3, label: '3H' },
  { id: 6, label: '6H' },
  { id: 12, label: '12H' },
  { id: 24, label: '24H' },
  { id: 48, label: '48H' },
  { id: 72, label: '72H' },
];

function formatAqi(v) {
  const n = safeAqiNumber(v);
  return n == null ? '—' : String(Math.round(n));
}

function glassPanel(extra = {}) {
  return {
    background: 'rgba(8,15,32,0.92)',
    border: '1px solid rgba(148,163,184,0.28)',
    borderRadius: 12,
    backdropFilter: 'blur(10px)',
    boxShadow: '0 12px 28px rgba(0,0,0,0.35)',
    color: '#e2e8f0',
    fontFamily: 'system-ui, sans-serif',
    ...extra,
  };
}

function flyToStation(row) {
  const map = MapEngine.getMap?.();
  if (!map?.flyTo || !row) return;
  const lng = Number(row.longitude);
  const lat = Number(row.latitude);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
  const quality = useMapStore.getState()?.displayQuality || 'standard';
  const cinematic = quality === 'cinematic';
  map.flyTo({
    center: [lng, lat],
    zoom: Math.max(map.getZoom?.() || 10, cinematic ? 14 : 12.2),
    pitch: cinematic ? 55 : Math.max(map.getPitch?.() || 0, 42),
    bearing: (map.getBearing?.() || 0) + (cinematic ? 12 : 0),
    essential: true,
    duration: cinematic ? 1200 : 900,
  });
}

/**
 * Map-first AQI intelligence workspace — only mounts while aqiMode is on.
 */
const AqiMapWorkspace = memo(function AqiMapWorkspace() {
  const aqiMode = useMapStore((s) => s.aqiMode);
  const stationId = useMapStore((s) => s.aqiForecastStationId);
  const setStationId = useMapStore((s) => s.setAqiForecastStationId);
  const setIntelligenceOpen = useMapStore((s) => s.setAqiIntelligenceOpen);
  const mapHorizon = useMapStore((s) => s.aqiMapHorizon) || 'current';
  const showHeatmap = useMapStore((s) => s.aqiMapShowHeatmap !== false);
  const setShowHeatmap = useMapStore((s) => s.setAqiMapShowHeatmap);
  const showStations = useMapStore((s) => s.aqiMapShowStations !== false);
  const setShowStations = useMapStore((s) => s.setAqiMapShowStations);
  const setTimelineSummary = useMapStore((s) => s.setAqiTimelineSummary);
  const setSystemStatus = useMapStore((s) => s.setAqiSystemStatus);
  const setMapSurface = useMapStore((s) => s.setAqiMapSurface);
  const setAqiAlerts = useMapStore((s) => s.setAqiAlerts);
  const aqiAlerts = useMapStore((s) => s.aqiAlerts) || [];
  const alertsOpen = useMapStore((s) => s.aqiAlertsOpen);
  const setAlertsOpen = useMapStore((s) => s.setAqiAlertsOpen);
  const navDrawerOpen = useMapStore((s) => s.navDrawerOpen);
  const focusHotspots = useMapStore((s) => s.aqiFocusHotspots);

  const [surface, setSurface] = useState(null);
  const [loading, setLoading] = useState(true);
  const [warming, setWarming] = useState(false);
  const [error, setError] = useState(null);
  const [hoverId, setHoverId] = useState(null);
  const [hotspotsOpen, setHotspotsOpen] = useState(true);
  const [statusOpen, setStatusOpen] = useState(false);
  const popupRef = useRef(null);
  const abortRef = useRef(null);
  const layersReady = useRef(false);
  const surfaceRef = useRef(null);

  const overview = useMemo(() => buildCityOverview(surface, mapHorizon), [surface, mapHorizon]);
  const hotspots = useMemo(() => buildEnrichedHotspots(surface, mapHorizon, 5), [surface, mapHorizon]);
  const alert = useMemo(() => buildSurfaceAlert(surface), [surface]);
  const alertFeed = useMemo(() => buildAlertFeed(surface), [surface]);
  const selectedRow = useMemo(() => {
    const stations = surface?.stations || [];
    return stations.find((s) => String(s.station_id) === String(stationId)) || null;
  }, [surface, stationId]);
  const hoverRow = useMemo(() => {
    if (!hoverId) return null;
    return (surface?.stations || []).find((s) => String(s.station_id) === String(hoverId)) || null;
  }, [surface, hoverId]);

  const regionalAqi = overview.avgAqi;
  const trend12 = useMemo(() => {
    if (!surface?.stations?.length) return null;
    const now = buildCityOverview(surface, 'current').avgAqi;
    const h12 = buildCityOverview(surface, 12).avgAqi;
    if (now == null || h12 == null || now <= 0) return null;
    return ((h12 - now) / now) * 100;
  }, [surface]);

  const peakAcross = useMemo(() => {
    if (!surface?.stations?.length) return null;
    let best = null;
    for (const h of [6, 12, 24, 48, 72]) {
      const o = buildCityOverview(surface, h);
      if (o.maxAqi == null) continue;
      if (!best || o.maxAqi > best.aqi) {
        best = { aqi: o.maxAqi, horizon: h, station: o.maxStation };
      }
    }
    return best;
  }, [surface]);

  const sourceBadge =
    surface?.cpcb_status === 'connected'
      ? { text: 'CPCB live', tone: '#86efac' }
      : surface?.secondary_status === 'connected'
        ? { text: 'CAMS fallback', tone: '#fbbf24' }
        : { text: 'Loading sources…', tone: '#94a3b8' };

  const horizonTitle =
    mapHorizon === 'current'
      ? 'NCR — LIVE AIR QUALITY'
      : `NCR — ${mapHorizon} HOUR AQI FORECAST`;

  const selectStation = useCallback((id, { fly = true, open = true } = {}) => {
    if (!id) return;
    setStationId(String(id));
    if (open) setIntelligenceOpen(true);
    if (fly) {
      const row = (surfaceRef.current?.stations || []).find((s) => String(s.station_id) === String(id));
      if (row) flyToStation(row);
    }
  }, [setStationId, setIntelligenceOpen]);

  const ensureLayers = useCallback((map) => {
    if (!map?.getStyle?.()) return;
    if (!map.getSource(SOURCE_ID)) {
      map.addSource(SOURCE_ID, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
    }
    if (!map.getLayer(HEAT_LAYER)) {
      map.addLayer({
        id: HEAT_LAYER,
        type: 'heatmap',
        source: SOURCE_ID,
        maxzoom: 15,
        paint: {
          'heatmap-weight': [
            'interpolate', ['linear'], ['get', 'value'],
            0, 0, 100, 0.35, 200, 0.65, 300, 0.85, 500, 1,
          ],
          'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 8, 0.65, 11, 1.05, 14, 1.4],
          'heatmap-color': [
            'interpolate', ['linear'], ['heatmap-density'],
            0, 'rgba(0,0,0,0)',
            0.15, 'rgba(34,197,94,0.55)',
            0.35, 'rgba(234,179,8,0.65)',
            0.55, 'rgba(249,115,22,0.72)',
            0.75, 'rgba(239,68,68,0.78)',
            1, 'rgba(168,85,247,0.85)',
          ],
          'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 8, 22, 11, 34, 14, 48],
          'heatmap-opacity': 0.62,
        },
      });
    }
    if (!map.getLayer(CIRCLE_LAYER)) {
      map.addLayer({
        id: CIRCLE_LAYER,
        type: 'circle',
        source: SOURCE_ID,
        paint: {
          'circle-radius': [
            'interpolate', ['linear'], ['zoom'],
            8, ['case', ['==', ['get', 'selected'], 1], 7, 4],
            11, ['case', ['==', ['get', 'selected'], 1], 10, 7],
            14, ['case', ['==', ['get', 'selected'], 1], 13, 9],
          ],
          'circle-color': [
            'case',
            ['==', ['get', 'hasAqi'], 0],
            '#64748b',
            [
              'interpolate', ['linear'], ['get', 'aqi'],
              50, '#22c55e',
              100, '#a3e635',
              200, '#eab308',
              300, '#f97316',
              400, '#ef4444',
              500, '#a855f7',
            ],
          ],
          'circle-stroke-width': [
            'case',
            ['==', ['get', 'selected'], 1], 3,
            2,
          ],
          'circle-stroke-color': [
            'case',
            ['==', ['get', 'selected'], 1], '#f8fafc',
            '#0f172a',
          ],
          'circle-opacity': 0.96,
          'circle-blur': [
            'interpolate', ['linear'], ['zoom'],
            8, 0.35, 11, 0.08, 13, 0,
          ],
        },
      });
    }
    if (!map.getLayer(LABEL_LAYER)) {
      map.addLayer({
        id: LABEL_LAYER,
        type: 'symbol',
        source: SOURCE_ID,
        minzoom: 11.5,
        filter: ['==', ['get', 'hasAqi'], 1],
        layout: {
          'text-field': ['to-string', ['round', ['get', 'aqi']]],
          'text-size': [
            'case',
            ['==', ['get', 'selected'], 1], 13,
            11,
          ],
          'text-font': ['Open Sans Bold', 'Arial Unicode MS Bold'],
          'text-offset': [0, -1.55],
          'text-anchor': 'bottom',
          'text-allow-overlap': true,
          'text-ignore-placement': true,
        },
        paint: {
          'text-color': '#f8fafc',
          'text-halo-color': 'rgba(2,6,23,0.92)',
          'text-halo-width': 1.6,
          'text-opacity': [
            'interpolate', ['linear'], ['zoom'],
            11.5, 0, 12.2, 1,
          ],
        },
      });
    }
    layersReady.current = true;
  }, []);

  const paintSurface = useCallback(() => {
    const map = MapEngine.getMap?.();
    if (!map?.getSource?.(SOURCE_ID)) return;
    const fc = surfaceToGeoJSON(surface, mapHorizon, stationId);
    try {
      map.getSource(SOURCE_ID).setData(fc);
      const heatVis = showHeatmap ? 'visible' : 'none';
      const stationVis = showStations ? 'visible' : 'none';
      if (map.getLayer(HEAT_LAYER)) map.setLayoutProperty(HEAT_LAYER, 'visibility', heatVis);
      if (map.getLayer(CIRCLE_LAYER)) map.setLayoutProperty(CIRCLE_LAYER, 'visibility', stationVis);
      if (map.getLayer(LABEL_LAYER)) map.setLayoutProperty(LABEL_LAYER, 'visibility', stationVis);
    } catch {
      /* style reload */
    }
  }, [surface, mapHorizon, stationId, showHeatmap, showStations]);

  const loadSurface = useCallback(async ({ warmBatch = 4 } = {}) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setError(null);
    try {
      setLoading((prev) => prev || !surfaceRef.current);
      if (surfaceRef.current) setWarming(true);
      const data = await fetchNcrMapSurface({
        location: 'delhi',
        includeForecasts: true,
        warmBatch,
        signal: controller.signal,
        timeoutMs: 180000,
      });
      if (controller.signal.aborted) return;
      surfaceRef.current = data;
      setSurface(data);
      setMapSurface?.(data);
      setAqiAlerts?.(buildAlertFeed(data));
      useMapStore.getState().setAqiForecastStations?.(
        (data.stations || []).map((s) => ({
          id: s.station_id,
          name: s.name,
          latitude: s.latitude,
          longitude: s.longitude,
        })),
      );
      setSystemStatus?.({
        cpcb: data.cpcb_status || 'unknown',
        secondary: data.secondary_status || 'unknown',
        forecastComplete: !!data.forecast_complete,
        stationsWithCurrent: data.stations_with_current,
        stationsWithForecast: data.stations_with_forecast,
        stationsTotal: data.stations_total,
        note: data.note,
      });
    } catch (err) {
      if (controller.signal.aborted) return;
      setError(err?.message || 'Map surface unavailable');
    } finally {
      if (!controller.signal.aborted) {
        setLoading(false);
        setWarming(false);
      }
    }
  }, [setSystemStatus, setMapSurface, setAqiAlerts]);

  useEffect(() => {
    if (!aqiMode) {
      abortRef.current?.abort();
      return undefined;
    }
    loadSurface({ warmBatch: 4 });
    return () => abortRef.current?.abort();
  }, [aqiMode, loadSurface]);

  useEffect(() => {
    if (!aqiMode || !surface || surface.forecast_complete) return undefined;
    const id = setInterval(() => loadSurface({ warmBatch: 4 }), 8000);
    return () => clearInterval(id);
  }, [aqiMode, surface?.forecast_complete, loadSurface]);

  // Publish timeline averages for BottomBar TimeSlider
  useEffect(() => {
    if (!aqiMode || !surface) {
      setTimelineSummary?.(null);
      return;
    }
    const byHorizon = {};
    for (const h of HORIZONS) {
      const o = buildCityOverview(surface, h.id);
      byHorizon[String(h.id)] = o.avgAqi;
    }
    let peak = null;
    for (const h of [6, 12, 24, 48, 72]) {
      const o = buildCityOverview(surface, h);
      if (o.maxAqi == null) continue;
      if (!peak || o.maxAqi > peak.aqi) peak = { aqi: o.maxAqi, horizon: h };
    }
    setTimelineSummary?.({
      byHorizon,
      peak,
      stationCount: overview.stationCount,
      withData: overview.withData,
      note: surface.note || 'Predicted AQI surface — interpolated from station forecasts',
    });
  }, [aqiMode, surface, overview.stationCount, overview.withData, setTimelineSummary]);

  useEffect(() => {
    if (!aqiMode) return undefined;
    const map = MapEngine.getMap?.();
    if (!map) return undefined;

    const onClick = (e) => {
      const id = e?.features?.[0]?.properties?.id;
      if (id) selectStation(String(id), { fly: true, open: true });
    };
    const onEnter = (e) => {
      map.getCanvas().style.cursor = 'pointer';
      const id = e?.features?.[0]?.properties?.id;
      if (id) setHoverId(String(id));
    };
    const onLeave = () => {
      map.getCanvas().style.cursor = '';
      setHoverId(null);
    };

    const boot = () => {
      ensureLayers(map);
      paintSurface();
    };
    if (map.isStyleLoaded?.()) boot();
    else map.once('load', boot);
    map.on('style.load', boot);
    map.on('click', CIRCLE_LAYER, onClick);
    map.on('mouseenter', CIRCLE_LAYER, onEnter);
    map.on('mouseleave', CIRCLE_LAYER, onLeave);

    return () => {
      map.off('style.load', boot);
      map.off('click', CIRCLE_LAYER, onClick);
      map.off('mouseenter', CIRCLE_LAYER, onEnter);
      map.off('mouseleave', CIRCLE_LAYER, onLeave);
      try {
        if (map.getLayer(LABEL_LAYER)) map.removeLayer(LABEL_LAYER);
        if (map.getLayer(CIRCLE_LAYER)) map.removeLayer(CIRCLE_LAYER);
        if (map.getLayer(HEAT_LAYER)) map.removeLayer(HEAT_LAYER);
        if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);
      } catch {
        /* torn down */
      }
      layersReady.current = false;
    };
  }, [aqiMode, ensureLayers, paintSurface, selectStation]);

  useEffect(() => {
    if (aqiMode) paintSurface();
  }, [aqiMode, paintSurface]);

  // Hover / selected map popup card
  useEffect(() => {
    if (!aqiMode) return undefined;
    const map = MapEngine.getMap?.();
    if (!map) return undefined;
    if (popupRef.current) {
      popupRef.current.remove();
      popupRef.current = null;
    }
    const row = hoverRow || selectedRow;
    if (!row || !Number.isFinite(Number(row.longitude)) || !Number.isFinite(Number(row.latitude))) {
      return undefined;
    }
    const aqi = aqiAtHorizon(row, mapHorizon);
    const cat = categoryAtHorizon(row, mapHorizon) || categoryNameFromAqi(aqi) || '—';
    const selected = String(row.station_id) === String(stationId);
    const el = document.createElement('div');
    el.style.cssText = 'font:12px system-ui,sans-serif;color:#e2e8f0;min-width:148px;';
    el.innerHTML = selected
      ? `
      <div style="border:1px solid rgba(148,163,184,0.35);border-radius:10px;padding:8px 10px;background:rgba(8,15,32,0.96)">
        <div style="font-size:10px;color:#94a3b8;letter-spacing:0.04em">${row.station_id || ''}</div>
        <div style="font-weight:700;margin-bottom:2px">${row.name || row.station_id}</div>
        <div style="font-size:26px;font-weight:800;line-height:1;color:${categoryColorFromAqi(aqi)}">${formatAqi(aqi)}</div>
        <div style="font-size:10px;color:#94a3b8;text-transform:uppercase;margin-top:2px">${cat}</div>
      </div>`
      : `
      <div style="font-weight:700;margin-bottom:2px">${row.name || row.station_id}</div>
      <div style="font-size:20px;font-weight:800;color:${categoryColorFromAqi(aqi)}">${formatAqi(aqi)}</div>
      <div style="font-size:10px;color:#94a3b8;text-transform:uppercase">${cat}</div>`;
    const popup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: selected ? 22 : 14,
      className: 'aqi-map-popup',
      maxWidth: '220px',
    })
      .setLngLat([Number(row.longitude), Number(row.latitude)])
      .setDOMContent(el)
      .addTo(map);
    popupRef.current = popup;
    return () => {
      popup.remove();
      if (popupRef.current === popup) popupRef.current = null;
    };
  }, [aqiMode, hoverRow, selectedRow, stationId, mapHorizon]);

  // Keep left rail clear of the nav drawer; keep right rail clear of the forecast panel.
  const showLeftRail = !navDrawerOpen;
  // Forecast panel owns right:22 / width ~360 — dock map chrome to its left.
  const rightRail = 392;

  useEffect(() => {
    if (focusHotspots) setHotspotsOpen(true);
  }, [focusHotspots]);

  if (!aqiMode) return null;

  return (
    <>
      {/* Mode banner */}
      <div
        style={{
          position: 'fixed',
          top: 70,
          left: '50%',
          transform: 'translateX(-50%)',
          zIndex: 30,
          ...glassPanel({
            padding: '6px 14px',
            borderRadius: 999,
            display: 'flex',
            alignItems: 'center',
            gap: 10,
            pointerEvents: 'none',
          }),
        }}
      >
        <span style={{ width: 7, height: 7, borderRadius: 99, background: sourceBadge.tone }} />
        <span style={{ fontSize: 11, fontWeight: 700, letterSpacing: '0.06em' }}>{horizonTitle}</span>
      </div>

      {/* Left rail: regional summary + alerts/hotspots (hidden while nav drawer is open) */}
      {showLeftRail && (
        <div
          style={{
            position: 'fixed',
            left: 22,
            top: 96,
            zIndex: 28,
            display: 'flex',
            flexDirection: 'column',
            gap: 8,
            alignItems: 'stretch',
            pointerEvents: 'auto',
            width: 240,
            maxHeight: 'calc(100dvh - 96px - 140px)',
            overflow: 'auto',
          }}
        >
          <div style={glassPanel({ padding: '12px 14px' })}>
            <div style={{ fontSize: 10, color: '#94a3b8', letterSpacing: '0.08em', fontWeight: 700 }}>
              DELHI NCR AIR QUALITY
            </div>
            <div style={{ fontSize: 36, fontWeight: 800, color: categoryColorFromAqi(regionalAqi), lineHeight: 1.05, marginTop: 6 }}>
              {loading && regionalAqi == null ? '…' : formatAqi(regionalAqi)}
            </div>
            <div style={{ fontSize: 11, fontWeight: 700, color: categoryColorFromAqi(regionalAqi), textTransform: 'uppercase' }}>
              {categoryNameFromAqi(regionalAqi) || '—'}
            </div>
            <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 6 }}>
              {overview.withData || 0} stations · {sourceBadge.text}
            </div>
            {trend12 != null && (
              <div style={{ fontSize: 11, color: trend12 >= 0 ? '#fbbf24' : '#86efac', marginTop: 8 }}>
                {trend12 >= 0 ? '↑' : '↓'} {Math.abs(trend12).toFixed(0)}% expected in 12h
              </div>
            )}
            {peakAcross && (
              <div style={{ marginTop: 10, paddingTop: 8, borderTop: '1px solid rgba(148,163,184,0.15)' }}>
                <div style={{ fontSize: 9, color: '#64748b', letterSpacing: '0.06em' }}>PEAK FORECAST</div>
                <div style={{ fontSize: 13, fontWeight: 700, color: categoryColorFromAqi(peakAcross.aqi) }}>
                  {formatAqi(peakAcross.aqi)} AQI · +{peakAcross.horizon}h
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                if (stationId) setIntelligenceOpen(true);
              }}
              style={{
                marginTop: 12,
                width: '100%',
                border: '1px solid rgba(56,189,248,0.45)',
                background: 'rgba(14,165,233,0.18)',
                color: '#e0f2fe',
                borderRadius: 8,
                padding: '8px 10px',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
                letterSpacing: '0.04em',
              }}
            >
              OPEN INTELLIGENCE
            </button>
            {loading && (
              <div style={{ fontSize: 10, color: '#93c5fd', marginTop: 8 }}>Loading NCR monitoring network…</div>
            )}
            {warming && !surface?.forecast_complete && (
              <div style={{ fontSize: 10, color: '#93c5fd', marginTop: 4 }}>
                Warming forecasts… {surface?.stations_with_forecast ?? 0}/{surface?.stations_with_current ?? '—'}
              </div>
            )}
            {error && <div style={{ fontSize: 10, color: '#fecaca', marginTop: 4 }}>{error}</div>}
          </div>

          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            <button
              type="button"
              onClick={() => setAlertsOpen(!alertsOpen)}
              style={{
                ...glassPanel({
                  padding: '7px 12px',
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                }),
              }}
            >
              <span style={{
                width: 7,
                height: 7,
                borderRadius: 99,
                background: aqiAlerts[0] ? alertSeverityColor(aqiAlerts[0].severity) : '#22c55e',
              }}
              />
              ALERTS {aqiAlerts.length ? `(${aqiAlerts.length})` : ''}
            </button>
            <button
              type="button"
              onClick={() => setStatusOpen((v) => !v)}
              style={{
                ...glassPanel({
                  padding: '7px 12px',
                  borderRadius: 999,
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  gap: 8,
                }),
              }}
            >
              <span style={{ width: 7, height: 7, borderRadius: 99, background: surface ? '#22c55e' : '#fbbf24' }} />
              SYSTEM
            </button>
          </div>

          {alertsOpen && (
            <div style={glassPanel({ padding: '10px 12px', fontSize: 11, maxHeight: 180, overflowY: 'auto' })}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>ACTIVE ALERTS</div>
              {!aqiAlerts.length && (
                <div style={{ color: '#64748b' }}>No threshold / deterioration alerts from current forecast.</div>
              )}
              {aqiAlerts.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => {
                    if (a.stationId) selectStation(a.stationId, { fly: true, open: true });
                  }}
                  style={{
                    display: 'block',
                    width: '100%',
                    textAlign: 'left',
                    border: '1px solid rgba(148,163,184,0.2)',
                    background: 'rgba(15,23,42,0.55)',
                    color: '#e2e8f0',
                    borderRadius: 8,
                    padding: 8,
                    marginBottom: 6,
                    cursor: a.stationId ? 'pointer' : 'default',
                  }}
                >
                  <div style={{ color: alertSeverityColor(a.severity), fontWeight: 700, fontSize: 10 }}>{a.severity}</div>
                  <div style={{ fontWeight: 700, marginTop: 2 }}>{a.title}</div>
                  <div style={{ color: '#cbd5e1', marginTop: 2 }}>{a.message}</div>
                  <div style={{ color: '#94a3b8', marginTop: 2, fontSize: 10 }}>{a.location}</div>
                </button>
              ))}
            </div>
          )}

          {statusOpen && (
            <div style={glassPanel({ padding: '10px 12px', fontSize: 11 })}>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>DATA PIPELINE</div>
              {[
                ['CPCB', surface?.cpcb_status === 'connected' ? 'Primary' : 'Unavailable'],
                ['CAMS', surface?.secondary_status === 'connected' ? 'Connected' : '—'],
                ['LightGBM', surface?.forecast_complete ? 'Ready' : 'Warming'],
                ['Forecast API', error ? 'Degraded' : 'Operational'],
              ].map(([k, v]) => (
                <div key={k} style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4, color: '#cbd5e1' }}>
                  <span style={{ color: '#94a3b8' }}>{k}</span>
                  <span>{v}</span>
                </div>
              ))}
            </div>
          )}

          <div style={glassPanel({ padding: '10px 12px' })}>
            <button
              type="button"
              onClick={() => setHotspotsOpen((v) => !v)}
              style={{
                width: '100%',
                border: 'none',
                background: 'transparent',
                color: '#e2e8f0',
                fontSize: 11,
                fontWeight: 700,
                textAlign: 'left',
                cursor: 'pointer',
                padding: 0,
              }}
            >
              HOTSPOTS · {mapHorizon === 'current' ? 'NOW' : `+${mapHorizon}H`} {hotspotsOpen ? '▾' : '▸'}
            </button>
            {hotspotsOpen && (
              <div style={{ marginTop: 8 }}>
                {hotspots.length === 0 && (
                  <div style={{ fontSize: 10, color: '#64748b' }}>Waiting for station data…</div>
                )}
                {hotspots.map((h, i) => (
                  <button
                    key={h.id}
                    type="button"
                    onClick={() => selectStation(h.id, { fly: true, open: true })}
                    style={{
                      display: 'block',
                      width: '100%',
                      textAlign: 'left',
                      background: 'transparent',
                      border: 'none',
                      color: '#e2e8f0',
                      padding: '6px 0',
                      cursor: 'pointer',
                      fontSize: 11,
                      borderBottom: '1px solid rgba(148,163,184,0.1)',
                    }}
                  >
                    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                      <span>
                        <span style={{ color: '#64748b' }}>#{String(i + 1).padStart(2, '0')} </span>
                        {h.name}
                      </span>
                      <span style={{ fontWeight: 700, color: categoryColorFromAqi(h.aqi) }}>
                        {formatAqi(h.aqi)}
                      </span>
                    </div>
                    <div style={{ fontSize: 9, color: '#94a3b8', marginTop: 2 }}>
                      {h.category || '—'}
                      {h.trendPct != null ? (
                        <span style={{ color: h.trendDirection === 'up' ? '#fbbf24' : '#86efac' }}>
                          {' · '}{h.trendDirection === 'up' ? '↑' : h.trendDirection === 'down' ? '↓' : '→'} {Math.abs(h.trendPct).toFixed(0)}%
                        </span>
                      ) : null}
                      {h.peak ? ` · peak +${h.peak.hour}h` : ''}
                      {' · '}{h.severity}
                    </div>
                  </button>
                ))}
                {(alertFeed[0] || alert) ? (
                  <div
                    style={{
                      marginTop: 8,
                      padding: 8,
                      borderRadius: 8,
                      border: '1px solid rgba(248,113,113,0.4)',
                      background: 'rgba(127,29,29,0.25)',
                      fontSize: 11,
                    }}
                  >
                    <div style={{ fontWeight: 700, color: '#fecaca' }}>
                      ⚠ {(alertFeed[0] || alert).title || 'AIR QUALITY ALERT'}
                    </div>
                    <div style={{ color: '#fee2e2', marginTop: 4 }}>
                      {alertFeed[0]
                        ? alertFeed[0].message
                        : `${alert.name}: AQI expected to exceed 200 within ~${alert.hoursAhead}h (${formatAqi(alert.predictedAqi)})`}
                    </div>
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Bottom-right: layer toggles + legend — clear of forecast panel */}
      <div
        style={{
          position: 'fixed',
          right: rightRail,
          bottom: 120,
          zIndex: 28,
          display: 'flex',
          flexDirection: 'column',
          gap: 8,
          alignItems: 'flex-end',
          pointerEvents: 'auto',
        }}
      >
        <div style={{ display: 'flex', gap: 6 }}>
          <button
            type="button"
            onClick={() => setShowStations(!showStations)}
            style={{
              ...glassPanel({
                padding: '6px 10px',
                fontSize: 10,
                fontWeight: 700,
                cursor: 'pointer',
                background: showStations ? 'rgba(14,165,233,0.25)' : 'rgba(8,15,32,0.92)',
              }),
            }}
          >
            Stations
          </button>
          <button
            type="button"
            onClick={() => setShowHeatmap(!showHeatmap)}
            style={{
              ...glassPanel({
                padding: '6px 10px',
                fontSize: 10,
                fontWeight: 700,
                cursor: 'pointer',
                background: showHeatmap ? 'rgba(14,165,233,0.25)' : 'rgba(8,15,32,0.92)',
              }),
            }}
          >
            Heatmap
          </button>
        </div>
        <div
          style={{
            ...glassPanel({
              padding: '8px 12px',
              pointerEvents: 'none',
              minWidth: 200,
            }),
          }}
        >
          <div style={{ fontSize: 9, color: '#94a3b8', letterSpacing: '0.08em', marginBottom: 6 }}>INDIA AQI</div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
            {[
              [25, 'Good'],
              [150, 'Mod'],
              [250, 'Poor'],
              [450, 'Severe'],
            ].map(([aqi, label]) => (
              <div key={label} style={{ textAlign: 'center', flex: 1 }}>
                <div style={{ width: 10, height: 10, borderRadius: 99, background: categoryColorFromAqi(aqi), margin: '0 auto 3px' }} />
                <div style={{ fontSize: 8, color: '#94a3b8' }}>{label}</div>
              </div>
            ))}
          </div>
          <div style={{ fontSize: 9, color: '#64748b', marginTop: 6, lineHeight: 1.35 }}>
            Predicted AQI surface — interpolated from station forecasts
          </div>
        </div>
      </div>
    </>
  );
});

export default AqiMapWorkspace;

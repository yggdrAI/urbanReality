import {AirTabs,AirTime,Panel} from '../ui/workspace/Controls';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import maplibregl from 'maplibre-gl';
import {
  aqiAtHorizon,
  buildCityOverview,
  buildSurfaceAlert,
  categoryAtHorizon,
  categoryColorFromAqi,
  categoryNameFromAqi,
  fetchNasaFireImpact,
  fetchNasaFires,
  fetchNcrMapSurface,
  safeAqiNumber,
  surfaceToGeoJSON,
} from '../adapters/aqiForecastAdapter';
import {
  FIRE_POINTS,
  ensureFireLayers,
  formatFirePopupHtml,
  paintAerosol,
  paintFireDetections,
  paintInfluenceStations,
  paintTransport,
} from '../adapters/aqiFireMapLayers';
import {
  alertSeverityColor,
  buildAlertFeed,
  buildEnrichedHotspots,
} from '../adapters/aqiIntelligence';
import useMapStore from '../store/useMapStore';
import MapEngine from '../engines/MapEngine';
import AqiH3DeckOverlay from '../engines/aqi/AqiH3DeckOverlay';
import {
  formatHorizonLabel,
  surfaceToH3Cells,
} from '../utils/h3AqiSurface.js';
import '../styles/aqiDashboard.css';

const SOURCE_ID = 'ncr-aqi-surface';
const POINTS = 'ncr-station-points';
const GROUP = 'ncr-station-groups';
const COUNT = 'ncr-station-count';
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
  const showStations = useMapStore((s) => s.aqiMapShowStations !== false);
  const showHexSurface = useMapStore((s) => !!s.aqiMapShowHexSurface);
  const showHex3d = useMapStore((s) => !!s.aqiMapShowHex3d);
  const showNasaFire = useMapStore((s) => !!s.aqiMapShowNasaFire);
  const fireDetectionCount = useMapStore((s) => s.aqiFireDetectionCount);
  const showSmokeAerosol = useMapStore((s) => !!s.aqiMapShowSmokeAerosol);
  const showWindTransport = useMapStore((s) => !!s.aqiMapShowWindTransport);
  const showFireInfluence = useMapStore((s) => !!s.aqiMapShowFireInfluence);
  const setFireImpact = useMapStore((s) => s.setAqiFireImpact);
  const setFireDetectionCount = useMapStore((s) => s.setAqiFireDetectionCount);
  const setFireLoadStatus = useMapStore((s) => s.setAqiFireLoadStatus);
  const setTimelineSummary = useMapStore((s) => s.setAqiTimelineSummary);
  const setSystemStatus = useMapStore((s) => s.setAqiSystemStatus);
  const setMapSurface = useMapStore((s) => s.setAqiMapSurface);
  const setAqiAlerts = useMapStore((s) => s.setAqiAlerts);
  const aqiAlerts = useMapStore((s) => s.aqiAlerts) || [];
  const alertsOpen = useMapStore((s) => s.aqiAlertsOpen);
  const setAlertsOpen = useMapStore((s) => s.setAqiAlertsOpen);
  const focusHotspots = useMapStore((s) => s.aqiFocusHotspots);

  const [surface, setSurface] = useState(null);
  const [loading, setLoading] = useState(true);
  const [warming, setWarming] = useState(false);
  const [error, setError] = useState(null);
  const [hoverId, setHoverId] = useState(null);
  const [hexHover, setHexHover] = useState(null);
  const [hexSelected, setHexSelected] = useState(null);
  const [hotspotsOpen, setHotspotsOpen] = useState(true);
  const [statusOpen, setStatusOpen] = useState(false);
  const [fireGeojson, setFireGeojson] = useState(null);
  const [stationFireImpact, setStationFireImpact] = useState(null);
  const [allFireStations, setAllFireStations] = useState([]);
  const popupRef = useRef(null);
  const hexPopupRef = useRef(null);
  const firePopupRef = useRef(null);
  const abortRef = useRef(null);
  const fireAbortRef = useRef(null);
  const layersReady = useRef(false);
  const surfaceRef = useRef(null);
  const fireLoadTimer = useRef(null);
  const hexHoverRef = useRef(null);

  const overview = useMemo(() => buildCityOverview(surface, mapHorizon), [surface, mapHorizon]);
  const hotspots = useMemo(() => buildEnrichedHotspots(surface, mapHorizon, 5), [surface, mapHorizon]);
  const alert = useMemo(() => buildSurfaceAlert(surface), [surface]);
  const alertFeed = useMemo(() => buildAlertFeed(surface), [surface]);
  const h3Cells = useMemo(
    () => (showHexSurface || showHex3d ? surfaceToH3Cells(surface, mapHorizon) : []),
    [surface, mapHorizon, showHexSurface, showHex3d],
  );
  const activeHex = hexHover || hexSelected;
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
    for (const h of [3, 6, 12, 24, 48, 72]) {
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
      ? { text: 'CPCB · see station times', tone: '#86efac' }
      : surface?.secondary_status === 'connected'
        ? { text: 'CAMS estimate', tone: '#fbbf24' }
        : { text: loading ? 'Loading sources…' : 'No live feed', tone: '#94a3b8' };

  const horizonTitle =
    mapHorizon === 'current'
      ? 'NCR · LATEST AVAILABLE'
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

  const onHexHover = useCallback((info) => {
    const cell = info?.object || null;
    const next = cell?.h3Index || null;
    if (hexHoverRef.current === next) return;
    hexHoverRef.current = next;
    setHexHover(cell);
    const map = MapEngine.getMap?.();
    if (map?.getCanvas?.()) {
      map.getCanvas().style.cursor = cell ? 'pointer' : '';
    }
  }, []);

  const onHexClick = useCallback((info) => {
    const cell = info?.object || null;
    if (!cell?.h3Index) {
      setHexSelected(null);
      return;
    }
    setHexSelected(cell);
    // Prefer existing station selection when the cell contains stations.
    const ids = Array.isArray(cell.stationIds) ? cell.stationIds : [];
    if (!ids.length) return;
    const stations = surfaceRef.current?.stations || [];
    let bestId = ids[0];
    let bestAqi = -Infinity;
    for (const id of ids) {
      const row = stations.find((s) => String(s.station_id) === String(id));
      const aqi = aqiAtHorizon(row, useMapStore.getState().aqiMapHorizon || 'current');
      if (aqi != null && aqi > bestAqi) {
        bestAqi = aqi;
        bestId = id;
      }
    }
    if (bestId) selectStation(bestId, { fly: false, open: true });
  }, [selectStation]);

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
    if (!map.getSource(POINTS)) {
      map.addSource(POINTS, { type:'geojson', cluster:true, clusterRadius:38, clusterMaxZoom:10,
        data:{type:'FeatureCollection',features:[]} });
    }
    if (!map.getLayer(GROUP)) {
      map.addLayer({id:GROUP,type:'circle',source:POINTS,filter:['has','point_count'],
        paint:{'circle-color':'#0c3047','circle-stroke-color':'#60e4ec','circle-stroke-width':1.5,'circle-radius':15}});
      map.addLayer({id:COUNT,type:'symbol',source:POINTS,filter:['has','point_count'],
        layout:{'text-field':['get','point_count_abbreviated'],'text-size':12,'text-allow-overlap':true},
        paint:{'text-color':'#ffffff'}});
    }
    if (!map.getLayer(CIRCLE_LAYER)) {
      map.addLayer({
        id: CIRCLE_LAYER,
        type: 'circle',
        source: POINTS,
        filter: ['!', ['has','point_count']],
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
    ensureFireLayers(map);
  }, []);

  const paintSurface = useCallback(() => {
    const map = MapEngine.getMap?.();
    if (!map?.getSource?.(SOURCE_ID)) return;
    const fc = surfaceToGeoJSON(surface, mapHorizon, stationId);
    try {
      map.getSource(SOURCE_ID).setData(fc);
      map.getSource(POINTS)?.setData(fc);
      const heatVis = showHeatmap ? 'visible' : 'none';
      const stationVis = showStations ? 'visible' : 'none';
      if (map.getLayer(HEAT_LAYER)) map.setLayoutProperty(HEAT_LAYER, 'visibility', heatVis);
      if (map.getLayer(CIRCLE_LAYER)) map.setLayoutProperty(CIRCLE_LAYER, 'visibility', stationVis);
      for (const layer of [GROUP,COUNT]) if(map.getLayer(layer)) map.setLayoutProperty(layer,'visibility',stationVis);
      if (map.getLayer(LABEL_LAYER)) map.setLayoutProperty(LABEL_LAYER, 'visibility', stationVis);
    } catch {
      /* style reload */
    }
  }, [surface, mapHorizon, stationId, showHeatmap, showStations]);

  const paintRef = useRef(paintSurface);
  useEffect(() => { paintRef.current = paintSurface; }, [paintSurface]);

  const paintFireLayers = useCallback(() => {
    const map = MapEngine.getMap?.();
    if (!map) return;
    ensureFireLayers(map);
    paintFireDetections(map, fireGeojson, { showFire: showNasaFire });
    const selectedInf = stationFireImpact?.stations?.[0] || stationFireImpact;
    paintAerosol(map, selectedInf || allFireStations, { showAerosol: showSmokeAerosol });
    paintTransport(map, selectedInf, {
      showTransport: showWindTransport,
      showInfluence: showFireInfluence,
    });
    paintInfluenceStations(map, allFireStations.length ? allFireStations : (selectedInf ? [selectedInf] : []), {
      showInfluence: showFireInfluence,
    });
  }, [
    fireGeojson,
    stationFireImpact,
    allFireStations,
    showNasaFire,
    showSmokeAerosol,
    showWindTransport,
    showFireInfluence,
  ]);

  const loadFireData = useCallback(async () => {
    const needFires = showNasaFire || showFireInfluence || showWindTransport || showSmokeAerosol;
    if (!needFires) {
      setFireLoadStatus?.('idle');
      return;
    }
    fireAbortRef.current?.abort();
    const controller = new AbortController();
    fireAbortRef.current = controller;
    setFireLoadStatus?.('loading');
    try {
      let nextGeo = null;
      let detectionCount = 0;
      // Prefer detections endpoint for map pins (cached); day_range=5 for demo coverage.
      if (showNasaFire || showFireInfluence || showWindTransport) {
        const fires = await fetchNasaFires({ dayRange: 5, signal: controller.signal, timeoutMs: 90000 });
        if (controller.signal.aborted) return;
        nextGeo = fires.geojson || { type: 'FeatureCollection', features: [] };
        detectionCount = Number(fires.count) || (nextGeo.features?.length || 0);
        setFireGeojson(nextGeo);
        setFireDetectionCount?.(detectionCount);
        setFireLoadStatus?.(detectionCount > 0 ? 'ready' : 'empty');

        // Demo: zoom out enough to see North-India source fires + NCR together
        if (showNasaFire && detectionCount > 0) {
          const map = MapEngine.getMap?.();
          const feats = nextGeo.features || [];
          if (map?.fitBounds && feats.length) {
            let minLng = Infinity;
            let minLat = Infinity;
            let maxLng = -Infinity;
            let maxLat = -Infinity;
            for (const f of feats) {
              const [lng, lat] = f.geometry?.coordinates || [];
              if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
              minLng = Math.min(minLng, lng);
              maxLng = Math.max(maxLng, lng);
              minLat = Math.min(minLat, lat);
              maxLat = Math.max(maxLat, lat);
            }
            // Always include Delhi NCR so AQI stations stay in frame
            minLng = Math.min(minLng, 76.8);
            maxLng = Math.max(maxLng, 77.5);
            minLat = Math.min(minLat, 28.3);
            maxLat = Math.max(maxLat, 28.9);
            if (Number.isFinite(minLng) && Number.isFinite(maxLng)) {
              try {
                map.fitBounds(
                  [[minLng, minLat], [maxLng, maxLat]],
                  { padding: 60, maxZoom: 7.8, duration: 1100 },
                );
              } catch { /* style reload */ }
            }
          }
        }
      }

      if (showFireInfluence) {
        const bulk = await fetchNasaFireImpact({
          dayRange: 5,
          includeAerosol: false,
          signal: controller.signal,
          timeoutMs: 120000,
        });
        if (controller.signal.aborted) return;
        setAllFireStations(bulk.stations || []);
        if (!nextGeo && bulk.geojson) {
          setFireGeojson(bulk.geojson);
          detectionCount = bulk.geojson.features?.length || 0;
          setFireDetectionCount?.(detectionCount);
          setFireLoadStatus?.(detectionCount > 0 ? 'ready' : 'empty');
        }
        if (stationId) {
          const selected = (bulk.stations || []).find((s) => String(s.station_id) === String(stationId));
          if (selected) {
            const wrapped = { ...bulk, stations: [selected] };
            if (showSmokeAerosol) {
              const impact = await fetchNasaFireImpact({
                station: stationId,
                dayRange: 5,
                includeAerosol: true,
                signal: controller.signal,
                timeoutMs: 90000,
              });
              if (!controller.signal.aborted && impact?.stations?.[0]) {
                setStationFireImpact(impact);
                setFireImpact?.(impact);
              } else {
                setStationFireImpact(wrapped);
                setFireImpact?.(wrapped);
              }
            } else {
              setStationFireImpact(wrapped);
              setFireImpact?.(wrapped);
            }
          }
        }
      } else if (stationId && (showWindTransport || showSmokeAerosol || showNasaFire)) {
        const impact = await fetchNasaFireImpact({
          station: stationId,
          dayRange: 5,
          includeAerosol: showSmokeAerosol,
          signal: controller.signal,
          timeoutMs: 90000,
        });
        if (controller.signal.aborted) return;
        setStationFireImpact(impact);
        setFireImpact?.(impact);
        if (!nextGeo && impact.geojson) {
          setFireGeojson(impact.geojson);
          detectionCount = impact.geojson.features?.length || impact.firms?.count || 0;
          setFireDetectionCount?.(detectionCount);
          setFireLoadStatus?.(detectionCount > 0 ? 'ready' : 'empty');
        }
      }
    } catch (err) {
      if (err?.name === 'AbortError') return;
      console.warn('[AQI] NASA fire layer load failed', err);
      setFireLoadStatus?.('error');
    }
  }, [
    showNasaFire,
    showFireInfluence,
    showWindTransport,
    showSmokeAerosol,
    stationId,
    setFireImpact,
    setFireDetectionCount,
    setFireLoadStatus,
  ]);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.dataset.aqiNasaFire = showNasaFire ? '1' : '0';
    root.dataset.aqiFireCount = String(fireDetectionCount ?? 0);
    return () => {
      delete root.dataset.aqiNasaFire;
      delete root.dataset.aqiFireCount;
    };
  }, [showNasaFire, fireDetectionCount]);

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
    if (!aqiMode || loading || warming || (!surface && !error)) return undefined;
    // Schedule after completion. A slow inference must not abort itself every 8s.
    const delay = error ? 60000 : surface.forecast_complete ? 300000 : surface.warmed_this_call ? 8000 : 45000;
    const id = setTimeout(() => loadSurface({warmBatch:4}),delay);
    return () => clearTimeout(id);
  }, [aqiMode, surface, loading, warming, error, loadSurface]);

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
    for (const h of [3, 6, 12, 24, 48, 72]) {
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
      paintRef.current();
    };
    if (map.isStyleLoaded?.()) boot();
    else map.once('load', boot);
    map.on('style.load', boot);
    const onGroup = async e => {
      const feature = e.features?.[0];
      const source = map.getSource(POINTS);
      if (!feature || !source) return;
      try {
        const zoom = await source.getClusterExpansionZoom(feature.properties.cluster_id);
        if (map.getSource(POINTS) === source) map.easeTo({center:feature.geometry.coordinates,zoom});
      } catch { /* source changed during zoom */ }
    };
    map.on('click', GROUP, onGroup);
    map.on('click', CIRCLE_LAYER, onClick);
    map.on('mouseenter', CIRCLE_LAYER, onEnter);
    map.on('mouseleave', CIRCLE_LAYER, onLeave);

    return () => {
      map.off('style.load', boot);
      map.off('load', boot);
      map.off('click', GROUP, onGroup);
      map.off('click', CIRCLE_LAYER, onClick);
      map.off('mouseenter', CIRCLE_LAYER, onEnter);
      map.off('mouseleave', CIRCLE_LAYER, onLeave);
      try {
        for (const layer of ['nasa-firms-clusters','nasa-firms-cluster-count','nasa-firms-points','nasa-aerosol-circles','nasa-fire-transport-lines','nasa-fire-influence-circles']) {
          if (map.getLayer(layer)) map.setLayoutProperty(layer,'visibility','none');
        }
        if (map.getLayer(LABEL_LAYER)) map.removeLayer(LABEL_LAYER);
        if (map.getLayer(CIRCLE_LAYER)) map.removeLayer(CIRCLE_LAYER);
        if (map.getLayer(HEAT_LAYER)) map.removeLayer(HEAT_LAYER);
        for (const layer of [GROUP,COUNT]) if(map.getLayer(layer)) map.removeLayer(layer);
        if(map.getSource(POINTS)) map.removeSource(POINTS);
        if (map.getSource(SOURCE_ID)) map.removeSource(SOURCE_ID);
      } catch {
        /* torn down */
      }
      layersReady.current = false;
    };
  }, [aqiMode, ensureLayers, selectStation]);

  useEffect(() => {
    if (aqiMode) paintSurface();
  }, [aqiMode, paintSurface]);

  // H3 + deck.gl: attach overlay once per AQI session (hide on exit — don't removeControl).
  useEffect(() => {
    if (!aqiMode) {
      AqiH3DeckOverlay.clear(false);
      setHexHover(null);
      setHexSelected(null);
      hexHoverRef.current = null;
      return undefined;
    }

    const map = MapEngine.getMap?.();
    if (!map) return undefined;

    const boot = () => {
      try {
        AqiH3DeckOverlay.initialize(map);
      } catch (err) {
        console.warn('[AQI] H3 deck overlay unavailable', err);
      }
    };

    if (map.isStyleLoaded?.()) boot();
    else map.once('load', boot);
    map.on('style.load', boot);

    return () => {
      map.off('load', boot);
      map.off('style.load', boot);
      AqiH3DeckOverlay.setProps({
        cells: [],
        visible: false,
        onHover: null,
        onClick: null,
      });
    };
  }, [aqiMode]);

  // Sync H3 cells / visibility with existing horizon + layer toggles.
  useEffect(() => {
    if (!aqiMode) return;
    if (AqiH3DeckOverlay.hasFailed()) return;
    try {
      AqiH3DeckOverlay.setProps({
        cells: h3Cells,
        visible: showHexSurface || showHex3d,
        extruded: showHex3d,
        selectedH3: hexSelected?.h3Index || null,
        hoveredH3: hexHover?.h3Index || null,
        onHover: onHexHover,
        onClick: onHexClick,
      });
    } catch (err) {
      console.warn('[AQI] H3 deck sync failed', err);
    }
  }, [
    aqiMode,
    h3Cells,
    showHexSurface,
    showHex3d,
    hexSelected?.h3Index,
    hexHover?.h3Index,
    onHexHover,
    onHexClick,
  ]);

  // Clear sticky hex selection when horizon changes or hex layer is off.
  useEffect(() => {
    setHexSelected(null);
    setHexHover(null);
    hexHoverRef.current = null;
  }, [mapHorizon, showHexSurface, showHex3d]);

  // Hex spatial-cell card (matches station card chrome).
  useEffect(() => {
    if (!aqiMode || !(showHexSurface || showHex3d)) {
      if (hexPopupRef.current) {
        hexPopupRef.current.remove();
        hexPopupRef.current = null;
      }
      return undefined;
    }
    const map = MapEngine.getMap?.();
    if (!map) return undefined;
    if (hexPopupRef.current) {
      hexPopupRef.current.remove();
      hexPopupRef.current = null;
    }
    const cell = activeHex;
    if (!cell || !Number.isFinite(cell.longitude) || !Number.isFinite(cell.latitude)) {
      return undefined;
    }
    const color = categoryColorFromAqi(cell.aqi);
    const el = document.createElement('div');
    el.className = 'aqi-hex-card';
    el.style.pointerEvents = 'none';
    const pmRow = cell.pm25 != null
      ? `<div class="aqi-hex-card__row"><span>PM2.5</span><strong>${Math.round(cell.pm25)} µg/m³</strong></div>`
      : '';
    el.innerHTML = `
      <div class="aqi-hex-card__kicker">AQI SPATIAL CELL</div>
      <div class="aqi-hex-card__aqi" style="color:${color}">${formatAqi(cell.aqi)}</div>
      <div class="aqi-hex-card__cat">${cell.category || categoryNameFromAqi(cell.aqi) || '—'}</div>
      ${pmRow}
      <div class="aqi-hex-card__row"><span>Stations</span><strong>${cell.stationCount ?? '—'}</strong></div>
      <div class="aqi-hex-card__row"><span>Forecast</span><strong>${formatHorizonLabel(mapHorizon)}</strong></div>
    `;
    const marker = new maplibregl.Marker({
      element: el,
      anchor: 'bottom',
      offset: [0, -12],
      pitchAlignment: 'viewport',
      rotationAlignment: 'viewport',
    })
      .setLngLat([Number(cell.longitude), Number(cell.latitude)])
      .addTo(map);
    hexPopupRef.current = marker;
    return () => {
      marker.remove();
      if (hexPopupRef.current === marker) hexPopupRef.current = null;
    };
  }, [aqiMode, showHexSurface, showHex3d, activeHex, mapHorizon]);

  // Debounced NASA fire / influence layer load
  useEffect(() => {
    if (!aqiMode) {
      fireAbortRef.current?.abort();
      return undefined;
    }
    const need = showNasaFire || showFireInfluence || showWindTransport || showSmokeAerosol;
    if (!need) return undefined;
    clearTimeout(fireLoadTimer.current);
    fireLoadTimer.current = setTimeout(() => loadFireData(), 350);
    return () => {
      clearTimeout(fireLoadTimer.current);
      fireAbortRef.current?.abort();
    };
  }, [aqiMode, loadFireData, showNasaFire, showFireInfluence, showWindTransport, showSmokeAerosol]);

  useEffect(() => {
    if (!aqiMode) return;
    paintFireLayers();
  }, [aqiMode, paintFireLayers]);

  // Fire detection click → popup
  useEffect(() => {
    if (!aqiMode || !showNasaFire) return undefined;
    const map = MapEngine.getMap?.();
    if (!map) return undefined;

    const onFireClick = (e) => {
      const f = e?.features?.[0];
      if (!f?.properties) return;
      const coords = f.geometry?.coordinates;
      if (!coords) return;
      if (firePopupRef.current) {
        firePopupRef.current.remove();
        firePopupRef.current = null;
      }
      const el = document.createElement('div');
      el.innerHTML = formatFirePopupHtml(f.properties);
      const marker = new maplibregl.Marker({ element: el.firstElementChild || el, anchor: 'bottom', offset: [0, -8] })
        .setLngLat(coords)
        .addTo(map);
      firePopupRef.current = marker;
    };
    const onEnter = () => { map.getCanvas().style.cursor = 'pointer'; };
    const onLeave = () => { map.getCanvas().style.cursor = ''; };

    map.on('click', FIRE_POINTS, onFireClick);
    map.on('mouseenter', FIRE_POINTS, onEnter);
    map.on('mouseleave', FIRE_POINTS, onLeave);
    return () => {
      map.off('click', FIRE_POINTS, onFireClick);
      map.off('mouseenter', FIRE_POINTS, onEnter);
      map.off('mouseleave', FIRE_POINTS, onLeave);
      if (firePopupRef.current) {
        firePopupRef.current.remove();
        firePopupRef.current = null;
      }
    };
  }, [aqiMode, showNasaFire]);

  // Selected / hover station card — custom Marker (no MapLibre Popup white chrome).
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
    const color = categoryColorFromAqi(aqi);
    const el = document.createElement('div');
    el.className = `aqi-station-card${selected ? ' is-selected' : ''}`;
    el.style.pointerEvents = 'none';
    el.innerHTML = `
      <div class="aqi-station-card__id">${row.station_id || ''}</div>
      <div class="aqi-station-card__name">${row.name || row.station_id || ''}</div>
      <div class="aqi-station-card__aqi" style="color:${color}">${formatAqi(aqi)}</div>
      <div class="aqi-station-card__cat">${cat}</div>`;
    const marker = new maplibregl.Marker({
      element: el,
      anchor: 'bottom',
      offset: [0, selected ? -14 : -10],
      pitchAlignment: 'viewport',
      rotationAlignment: 'viewport',
    })
      .setLngLat([Number(row.longitude), Number(row.latitude)])
      .addTo(map);
    popupRef.current = marker;
    return () => {
      marker.remove();
      if (popupRef.current === marker) popupRef.current = null;
    };
  }, [aqiMode, hoverRow, selectedRow, stationId, mapHorizon]);

  const page=useMapStore(s=>s.workspace);
  const setPage=useMapStore(s=>s.setWorkspace);
  useEffect(()=>{if(focusHotspots)setHotspotsOpen(true)},[focusHotspots]);
  useEffect(()=>{if(page==='status')setStatusOpen(true)},[page]);
  if(!aqiMode || !['overview','status'].includes(page))return null;
  return <Panel title="Air intelligence" icon="air" close={()=>setPage(null)}>
    <AirTabs/>
    <AirTime/>
    <div className="os-network">
          <div className="aqi-left-dock__summary">
            <div style={{ fontSize: 34, fontWeight: 800, color: categoryColorFromAqi(regionalAqi), lineHeight: 1.05 }}>
              {loading && regionalAqi == null ? '…' : formatAqi(regionalAqi)}
            </div>
            <div style={{ fontSize: 11, fontWeight: 700, color: categoryColorFromAqi(regionalAqi), textTransform: 'uppercase' }}>
              {categoryNameFromAqi(regionalAqi) || '—'}
            </div>
            <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 4 }}>
              {overview.withData || 0} stations · {sourceBadge.text}
            </div>
            <div className="aqi-left-dock__live">
              <span style={{ width: 6, height: 6, borderRadius: 99, background: sourceBadge.tone, flexShrink: 0 }} />
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{horizonTitle}</span>
            </div>
            {trend12 != null && (
              <div style={{ fontSize: 11, color: trend12 >= 0 ? '#fbbf24' : '#86efac', marginTop: 6 }}>
                {trend12 >= 0 ? '↑' : '↓'} {Math.abs(trend12).toFixed(0)}% expected in 12h
              </div>
            )}
            {peakAcross && (
              <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid rgba(148,163,184,0.14)' }}>
                <div style={{ fontSize: 9, color: '#64748b', letterSpacing: '0.06em' }}>PEAK FORECAST</div>
                <div style={{ fontSize: 13, fontWeight: 700, color: categoryColorFromAqi(peakAcross.aqi) }}>
                  {formatAqi(peakAcross.aqi)} AQI · +{peakAcross.horizon}h
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() => {
                setPage('station');
              }}
              style={{
                marginTop: 10,
                width: '100%',
                border: '1px solid rgba(56,189,248,0.45)',
                background: 'rgba(14,165,233,0.18)',
                color: '#e0f2fe',
                borderRadius: 8,
                padding: '7px 10px',
                fontSize: 11,
                fontWeight: 700,
                cursor: 'pointer',
                letterSpacing: '0.04em',
              }}
            >
              Inspect station
            </button>
            {loading && (
              <div style={{ fontSize: 10, color: '#93c5fd', marginTop: 6 }}>Loading NCR monitoring network…</div>
            )}
            {warming && !surface?.forecast_complete && (
              <div style={{ fontSize: 10, color: '#93c5fd', marginTop: 4 }}>
                Warming forecasts… {surface?.stations_with_forecast ?? 0}/{surface?.stations_with_current ?? '—'}
              </div>
            )}
            {error && <div style={{ fontSize: 10, color: '#fecaca', marginTop: 4 }}>{error}</div>}
          </div>

          <div className="aqi-left-dock__controls">
            <button
              type="button"
              className={`aqi-left-dock__chip${alertsOpen ? ' is-active' : ''}`}
              onClick={() => setAlertsOpen(!alertsOpen)}
            >
              <span style={{
                width: 6,
                height: 6,
                borderRadius: 99,
                background: aqiAlerts[0] ? alertSeverityColor(aqiAlerts[0].severity) : '#22c55e',
              }}
              />
              ALERTS{aqiAlerts.length ? ` (${aqiAlerts.length})` : ''}
            </button>
            <button
              type="button"
              className={`aqi-left-dock__chip${statusOpen ? ' is-active' : ''}`}
              onClick={() => setStatusOpen((v) => !v)}
            >
              <span style={{ width: 6, height: 6, borderRadius: 99, background: surface ? '#22c55e' : '#fbbf24' }} />
              SYSTEM
            </button>
          </div>

          {alertsOpen && (
            <div className="aqi-left-dock__drawer aqi-scroll">
              <div style={{ fontWeight: 700, marginBottom: 6, fontSize: 10, letterSpacing: '0.06em', color: '#94a3b8' }}>
                ACTIVE ALERTS
              </div>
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
                    border: '1px solid rgba(148,163,184,0.16)',
                    background: 'rgba(15,23,42,0.45)',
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
            <div className="aqi-left-dock__drawer">
              <div style={{ fontWeight: 700, marginBottom: 6, fontSize: 10, letterSpacing: '0.06em', color: '#94a3b8' }}>
                DATA PIPELINE
              </div>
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

          <div className="aqi-left-dock__hotspots">
            <button
              type="button"
              className="aqi-left-dock__hotspots-head"
              onClick={() => setHotspotsOpen((v) => !v)}
            >
              HOTSPOTS · {mapHorizon === 'current' ? 'NOW' : `+${mapHorizon}H`} {hotspotsOpen ? '▾' : '▸'}
            </button>
            {hotspotsOpen && (
              <div className="aqi-left-dock__hotspots-scroll aqi-scroll">
                {hotspots.length === 0 && (
                  <div style={{ fontSize: 10, color: '#64748b' }}>Waiting for station data…</div>
                )}
                {hotspots.map((h, i) => (
                  <button
                    key={h.id}
                    type="button"
                    className="aqi-hotspot-row"
                    onClick={() => selectStation(h.id, { fly: true, open: true })}
                  >
                    <span className="aqi-hotspot-row__rank">#{String(i + 1).padStart(2, '0')}</span>
                    <span className="aqi-hotspot-row__name">{h.name}</span>
                    <span className="aqi-hotspot-row__aqi" style={{ color: categoryColorFromAqi(h.aqi) }}>
                      {formatAqi(h.aqi)}
                    </span>
                    <span className="aqi-hotspot-row__meta">
                      {h.category || '—'}
                      {h.trendPct != null ? (
                        <span style={{ color: h.trendDirection === 'up' ? '#fbbf24' : '#86efac' }}>
                          {' · '}{h.trendDirection === 'up' ? '↑' : h.trendDirection === 'down' ? '↓' : '→'} {Math.abs(h.trendPct).toFixed(0)}%
                        </span>
                      ) : null}
                      {h.peak ? ` · peak +${h.peak.hour}h` : ''}
                      {' · '}{h.severity}
                    </span>
                  </button>
                ))}
                {(alertFeed[0] || alert) ? (
                  <div className="aqi-left-alert">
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
    <details className="os-key"><summary>India AQI scale</summary>
    {[[50,'Good'],[100,'Satisfactory'],[200,'Moderately polluted'],[300,'Poor'],[400,'Very poor'],[500,'Severe']].map(([n,label],i)=><div key={n}><i style={{background:categoryColorFromAqi(n)}}/>{label}<b>{[0,51,101,201,301,401][i]}–{n}</b></div>)}</details>
    <button className="ur-result" onClick={()=>setPage('environment')}>Layers & visibility →</button>
    <button className="ur-result" onClick={()=>setPage('analytics')}>Compare stations →</button>
  </Panel>;
});
export default AqiMapWorkspace;

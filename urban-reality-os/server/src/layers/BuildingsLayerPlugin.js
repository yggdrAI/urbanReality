// ================================================
// Buildings Layer Plugin — 3D extruded buildings
// 🔥 PERF: FrameController pulse (was setInterval 120ms)
// 🔥 PERF: Zero-allocation BBox/centroid (no temp arrays)
// 🔥 PERF: 500ms throttle gate on updateSubmersionState
// 🔥 PERF: 200-building cap per worker update
// 🔥 PERF: Pre-allocated buildings array (no GC per frame)
// 🔥 PERF: Zoom guard — skip when buildings not visible
// ================================================
import BaseLayerPlugin from './BaseLayerPlugin';
import { simulationEngine } from '../engines/SimulationEngine';
import DataEngine from '../engines/DataEngine';
import eventBus from '../core/EventBus';
import FrameController from '../core/FrameController';
import { createLogger } from '../core/Logger';
import useMapStore from '../store/useMapStore';

const log = createLogger('BuildingsLayerPlugin');
const TERRAIN_EXAGGERATION = 1.4;

/** @type {number} Minimum ms between submersion updates */
const UPDATE_THROTTLE_MS = 500;

/** @type {number} Maximum buildings per worker update (baseline) */
const MAX_BUILDINGS_PER_UPDATE = 200;

/** @type {number} Adaptive caps based on quality/FPS */
const MAX_BUILDINGS_LOW = 80;
const MAX_BUILDINGS_MEDIUM = 140;

/** @type {number} Minimum zoom to process buildings (baseline / Reality) */
const MIN_ZOOM = 13;
const HIGH_DETAIL_ZOOM = 16;
const LOD_SYNC_MS = 250;

function buildingMinZoom() {
  const q = useMapStore.getState()?.displayQuality;
  if (q === 'performance') return 15;
  if (q === 'cinematic') return 13;
  return MIN_ZOOM;
}

export default class BuildingsLayerPlugin extends BaseLayerPlugin {
  constructor() {
    super('buildings');
    this._worker = null;
    this._simulationUnsub = null;
    this._pulseTaskId = null;
    this._pulsePhase = 0;
    this._criticalFeatureIds = new Set();
    this._pendingUpdate = false;
    this._requestId = 0;
    this._lastHandledRequestId = 0;
    this._lastUpdateTime = 0;
    this._map = null;
    this._boundMoveEnd = null;
    this._facilityData = null;
    this._lodTimer = null;
    this._boundLodSync = null;

    // Pre-allocated reusable array — avoids GC per update
    this._buildingsBuffer = [];
  }

  init(map) {
    if (!map || this.initialized) return;
    if (!map.getSource('openmaptiles')) {
      log.info('openmaptiles source unavailable for current style; skipping buildings init');
      return;
    }

    this._map = map;
    this._addLayer(map, {
      id: '3d-buildings',
      source: 'openmaptiles',
      'source-layer': 'building',
      type: 'fill-extrusion',
      minzoom: MIN_ZOOM,
      paint: {
        // Hyper-realistic facade colors: material-aware palette keyed off
        // building type → concrete/glass/brick tones, height-stratified.
        'fill-extrusion-color': [
          'case',
          // ── Pointer hover highlight ────────────────────────────────────────
          ['boolean', ['feature-state', 'hover'], false], '#4fb8c9',
          // ── Simulation overrides (flood/critical) ─────────────────────────
          ['boolean', ['feature-state', 'isCritical'], false],
          ['interpolate', ['linear'], ['feature-state', 'pulsePhase'],
            0, '#fecaca', 0.5, '#dc2626', 1, '#fecaca'],
          ['boolean', ['feature-state', 'isSubmerged'], false],
          ['interpolate', ['linear'], ['feature-state', 'submersionRatio'],
            0, '#475569', 1, '#f97316'],
          // ── Material-aware palette for the dark city base map ─────────────
          // Height-stratified concrete → curtain-wall tones. Kept mid-dark so
          // the directional light and vertical gradient read as real facades
          // against the night-blue ground instead of glowing boxes.
          ['interpolate', ['linear'],
            ['coalesce',
              ['to-number', ['feature-state', 'adjustedHeight']],
              ['to-number', ['get', 'render_height']],
              ['to-number', ['get', 'height']],
              0,
            ],
            0,   '#3a3f47',   // ground storey — weathered concrete
            8,   '#454a52',   // low residential — render / brick in shade
            15,  '#50565f',   // low-mid — light concrete
            30,  '#5a616b',   // mid-rise — precast panels
            50,  '#4f6273',   // upper mid — tinted curtain wall
            80,  '#557089',   // high-rise — steel and blue glass
            120, '#6683a0',   // tower — reflective glass
            200, '#7d9bb8',   // supertall — sky reflection
          ],
        ],
        'fill-extrusion-height': [
          'coalesce',
          ['to-number', ['feature-state', 'adjustedHeight']],
          ['to-number', ['get', 'render_height']],
          ['to-number', ['get', 'height']],
          0,
        ],
        'fill-extrusion-base': [
          'coalesce',
          ['to-number', ['feature-state', 'adjustedBase']],
          ['to-number', ['get', 'render_min_height']],
          ['to-number', ['get', 'min_height']],
          0,
        ],
        // Smooth fade-in with near-full opacity at high zoom for realism
        'fill-extrusion-opacity': [
          'interpolate', ['linear'], ['zoom'],
          12.8, 0,
          13.4, 0.86,
          15.5, 0.94,
          17,   0.97,
        ],
        // Vertical gradient = roof lighter than facade (diffuse sky lighting).
        // (MapLibre has no ambient-occlusion / flood-light paint properties; passing
        // them made MapLibre reject this whole layer, so buildings never appeared.)
        'fill-extrusion-vertical-gradient': true,
      },
      layout: { visibility: 'none' },
    });

    this.initialized = true;
    this._bindHover(map);
    this._ensureWorker();
    this._startSimulationSubscription(map);
  }

  /** Highlight the building under the pointer (only when tiles carry feature ids). */
  _bindHover(map) {
    if (this._hoverBound) return;
    this._hoverBound = true;
    let hovered = null;
    const clear = () => {
      if (hovered == null) return;
      try { map.setFeatureState({ source: 'openmaptiles', sourceLayer: 'building', id: hovered }, { hover: false }); } catch (_) { /* style reloading */ }
      hovered = null;
      map.getCanvas().style.cursor = '';
    };
    this._hoverMove = (e) => {
      const f = e.features?.[0];
      const id = f?.id;
      if (id == null) { clear(); return; }
      if (id === hovered) return;
      clear();
      hovered = id;
      try { map.setFeatureState({ source: 'openmaptiles', sourceLayer: 'building', id }, { hover: true }); } catch (_) { hovered = null; }
      map.getCanvas().style.cursor = 'pointer';
    };
    this._hoverLeave = clear;
    map.on('mousemove', '3d-buildings', this._hoverMove);
    map.on('mouseleave', '3d-buildings', this._hoverLeave);
  }

  onAdd(map, data) {
    if (data?.facilityData) this._facilityData = data.facilityData;
    this.init(map);
  }

  onRemove(map) {
    this.destroy(map);
  }

  update(map, data) {
    if (!map) return;
    if (data?.facilityData) {
      this._facilityData = data.facilityData;
    }
  }

  updateSubmersionState(map, simulationState) {
    if (!map || !this._worker || !simulationState) return;

    // 🔥 Zoom guard — skip when buildings aren't visible
    const currentZoom = map.getZoom();
    const minZ = buildingMinZoom();
    const effectiveMinZoom = FrameController.isLowFPS() ? minZ + 1 : minZ;
    if (currentZoom < effectiveMinZoom) return;

    // 🔥 Throttle gate — max one update per UPDATE_THROTTLE_MS
    const now = performance.now();
    if (now - this._lastUpdateTime < UPDATE_THROTTLE_MS) return;
    this._lastUpdateTime = now;

    const sourceLayer = 'building';
    // Query only currently visible/viewport buildings for bounded cost.
    let features = map.queryRenderedFeatures({ layers: ['3d-buildings'] });

    if (!features || features.length === 0) {
      const layer = map.getLayer('3d-buildings');
      const layerVisibility = layer ? map.getLayoutProperty('3d-buildings', 'visibility') : 'none';
      if (layerVisibility === 'none') return;
      features = map.querySourceFeatures('openmaptiles', { sourceLayer });
    }

    if (!features || features.length === 0) return;

    // 🔥 Cap features adaptively based on quality/FPS
    const adaptiveCap = this._getAdaptiveBuildingCap(map.getZoom());
    const featureCount = Math.min(features.length, adaptiveCap);

    // 🔥 Reuse pre-allocated array
    const buildings = this._buildingsBuffer;
    buildings.length = 0;

    for (let i = 0; i < featureCount; i++) {
      const feature = features[i];
      if (!feature || !feature.properties) continue;

      const id = this._getFeatureId(feature, sourceLayer, i);
      if (id == null) continue;

      const props = feature.properties;
      const height = this._getNumeric(props.render_height ?? props.height ?? props['height:float'] ?? 0);
      const base = this._getNumeric(props.render_min_height ?? props.min_height ?? 0);
      const geometry = feature.geometry;

      // 🔥 Zero-allocation BBox — inline without temp array
      const bbox = this._geometryBBoxInline(geometry);
      if (!bbox) continue;

      // 🔥 Zero-allocation centroid — inline without temp array
      const centroid = this._geometryCentroidInline(geometry, bbox);
      const capacity = this._computeCapacity(props, height, bbox);
      const footprintArea = this._estimateFootprintArea(bbox);

      buildings.push({
        id,
        baseHeight: base,
        height,
        capacity,
        centroid,
        bbox,
        footprintArea,
        properties: props,
      });
    }

    if (buildings.length === 0) return;

    const facilities = this._extractCriticalFacilities(this._facilityData ?? DataEngine.getFacilityData());
    const requestId = ++this._requestId;
    this._worker.postMessage({
      requestId,
      buildings,
      waterLevel: simulationState.waterLevel,
      facilities,
      exaggeration: TERRAIN_EXAGGERATION,
    });
  }

  _ensureWorker() {
    if (this._worker || typeof Worker === 'undefined') return;
    try {
      this._worker = new Worker(new URL('../workers/buildingSubmersionWorker.js', import.meta.url), { type: 'module' });
      this._worker.onmessage = ({ data }) => this._handleWorkerResponse(data);
      this._worker.onerror = (err) => log.warn('buildingSubmersionWorker error:', err);
    } catch (err) {
      log.warn('Could not initialize building submersion worker:', err);
      this._worker = null;
    }
  }

  _handleWorkerResponse(data) {
    if (!data || data.requestId == null || data.requestId < this._lastHandledRequestId) return;
    this._lastHandledRequestId = data.requestId;
    const map = this._map;
    if (!map || !Array.isArray(data.updates)) return;

    const criticalFeatureIds = new Set();
    const updates = data.updates;
    for (let i = 0; i < updates.length; i++) {
      const update = updates[i];
      const state = {
        isSubmerged: update.isSubmerged,
        submersionRatio: update.submersionRatio,
        isCritical: update.isCritical,
        criticalType: update.criticalType || null,
        impactSeverity: update.impactSeverity || 0,
        impactPersons: update.impactPersons || 0,
        adjustedHeight: update.adjustedHeight,
        adjustedBase: update.adjustedBase,
        pulsePhase: this._pulsePhase,
      };
      try {
        map.setFeatureState({ source: 'openmaptiles', sourceLayer: 'building', id: update.id }, state);
      } catch (err) {
        // ignore missing feature IDs
      }
      if (update.isCritical) {
        criticalFeatureIds.add(update.id);
      }
    }

    this._criticalFeatureIds = criticalFeatureIds;
    if (criticalFeatureIds.size > 0) {
      this._startPulseAnimation();
    } else {
      this._stopPulseAnimation();
    }

    eventBus.emitDeferred('buildings:impact-updated', {
      personsAffected: data.personsAffected,
      impactedBuildings: data.impactedCount,
      criticalBuildings: data.criticalCount,
      totalAreaAffected: data.totalAreaAffected,
    });
  }

  _startSimulationSubscription(map) {
    if (this._simulationUnsub) return;
    this._simulationUnsub = simulationEngine.subscribe((state) => {
      this._scheduleUpdate(map, state);
    });

    this._boundMoveEnd = () => {
      if (!this._map) return;
      this._scheduleUpdate(this._map, { ...simulationEngine.state });
    };
    map.on('moveend', this._boundMoveEnd);

    this._boundLodSync = () => {
      if (this._lodTimer !== null) return;
      this._lodTimer = setTimeout(() => {
        this._lodTimer = null;
        if (this._map) this._syncLODState(this._map);
      }, LOD_SYNC_MS);
    };
    map.on('zoom', this._boundLodSync);
    map.on('pitch', this._boundLodSync);
    this._syncLODState(map);
  }

  _syncLODState(map) {
    if (!map || !map.getLayer('3d-buildings')) return;
    const zoom = map.getZoom();
    const pitch = map.getPitch();
    const minZ = buildingMinZoom();
    const quality = useMapStore.getState()?.displayQuality || 'standard';
    // Show buildings as soon as the camera tilts — Google Earth–like.
    // At zoom >= 16, hide fill-extrusion so RealisticBuildingRenderer can take over.
    // Performance quality: require steeper pitch to cut draw cost.
    const pitchGate = quality === 'performance' ? 28 : 20;
    const shouldShowFillExtrusion = zoom >= minZ && pitch >= pitchGate && zoom < 16;
    try {
      map.setLayoutProperty('3d-buildings', 'visibility', shouldShowFillExtrusion ? 'visible' : 'none');

    } catch (_) {
      // Style may be reloading; skip safely.
    }
  }

  _scheduleUpdate(map, state) {
    if (this._pendingUpdate) return;
    this._pendingUpdate = true;
    requestAnimationFrame(() => {
      this._pendingUpdate = false;
      this.updateSubmersionState(map, state);
    });
  }

  // 🔥 PERF: FrameController idle task at ~4fps (250ms) instead of setInterval(120ms)
  // Auto-throttled by FrameController when FPS is low
  _startPulseAnimation() {
    if (this._pulseTaskId !== null) return;
    this._pulseTaskId = FrameController.add(() => {
      this._pulsePhase = (this._pulsePhase + 0.08) % 1;
      if (!this._map || this._criticalFeatureIds.size === 0) return;

      // 🔥 Batch: single pulsePhase for all critical buildings
      const target = { source: 'openmaptiles', sourceLayer: 'building', id: null };
      const value = { pulsePhase: this._pulsePhase };
      for (const id of this._criticalFeatureIds) {
        target.id = id;
        try {
          this._map.setFeatureState(target, value);
        } catch (err) {
          // ignore missing IDs
        }
      }
    }, 250, 'building-pulse', 'idle');
  }

  _stopPulseAnimation() {
    if (this._pulseTaskId !== null) {
      FrameController.remove(this._pulseTaskId);
      this._pulseTaskId = null;
    }
  }

  /**
   * Switch building colors between day (height-based blue gradient) and
   * night (dark base + lit-window glow by height) modes.
   * Flood simulation overrides (isCritical, isSubmerged) are always preserved.
   * @param {boolean} isNight
   */
  setNightMode(isNight) {
    if (!this._map || !this._map.getLayer('3d-buildings')) return;
    try {
      const defaultColor = isNight
        ? // ── Night: dark concrete facades, amber/warm window glow scales with height ──
          ['interpolate', ['linear'],
            ['coalesce',
              ['to-number', ['feature-state', 'adjustedHeight']],
              ['to-number', ['get', 'render_height']],
              ['to-number', ['get', 'height']],
              0,
            ],
            0,   '#080c14',   // ground — near-black tarmac/base
            8,   '#0d1320',   // low storey — very dark concrete
            15,  '#111b2e',   // low-rise — dark navy, few windows
            30,  '#162038',   // mid-rise — faint lit-floor glow
            50,  '#1e2d4a',   // upper mid — office windows begin
            80,  '#233660',   // high-rise — warm amber office glow
            120, '#2a4278',   // tower — bright lit curtain wall
            200, '#344f90',   // supertall — brilliant blue-white crown
          ]
        : // ── Day: hyper-realistic material palette (warm concrete → glass/steel) ──
          ['interpolate', ['linear'],
            ['coalesce',
              ['to-number', ['feature-state', 'adjustedHeight']],
              ['to-number', ['get', 'render_height']],
              ['to-number', ['get', 'height']],
              0,
            ],
            0,   '#3a3f47',
            8,   '#454a52',
            15,  '#50565f',
            30,  '#5a616b',
            50,  '#4f6273',
            80,  '#557089',
            120, '#6683a0',
            200, '#7d9bb8',
          ];

      // Preserve flood-simulation overrides
      const colorExpr = [
        'case',
        ['boolean', ['feature-state', 'hover'], false], '#4fb8c9',
        ['boolean', ['feature-state', 'isCritical'], false],
        ['interpolate', ['linear'], ['feature-state', 'pulsePhase'],
          0, '#fecaca', 0.5, '#dc2626', 1, '#fecaca'],
        ['boolean', ['feature-state', 'isSubmerged'], false],
        ['interpolate', ['linear'], ['feature-state', 'submersionRatio'],
          0, '#475569', 1, '#f97316'],
        defaultColor,
      ];

      this._map.setPaintProperty('3d-buildings', 'fill-extrusion-color', colorExpr);

      // Night: slightly higher opacity + deeper AO so dark buildings read crisply
      this._map.setPaintProperty('3d-buildings', 'fill-extrusion-opacity', [
        'interpolate', ['linear'], ['zoom'],
        12.8, 0,
        13.4, isNight ? 0.90 : 0.86,
        15.5, isNight ? 0.97 : 0.92,
        17,   isNight ? 1.00 : 0.97,
      ]);

    } catch (_) {
      // Layer may not exist yet during style reload — safe to ignore
    }
  }

  destroy(map) {
    if (map && this._hoverMove) {
      try { map.off('mousemove', '3d-buildings', this._hoverMove); map.off('mouseleave', '3d-buildings', this._hoverLeave); } catch (_) { /* map gone */ }
      this._hoverMove = null; this._hoverLeave = null; this._hoverBound = false;
    }
    if (this._simulationUnsub) {
      this._simulationUnsub();
      this._simulationUnsub = null;
    }

    if (map && this._boundMoveEnd) {
      map.off('moveend', this._boundMoveEnd);
      this._boundMoveEnd = null;
    }
    if (map && this._boundLodSync) {
      map.off('zoom', this._boundLodSync);
      map.off('pitch', this._boundLodSync);
      this._boundLodSync = null;
    }
    if (this._lodTimer !== null) {
      clearTimeout(this._lodTimer);
      this._lodTimer = null;
    }

    this._stopPulseAnimation();

    if (this._worker) {
      this._worker.terminate();
      this._worker = null;
    }

    this._criticalFeatureIds.clear();
    this._buildingsBuffer.length = 0;
    this._map = null;
    super.destroy(map);
  }

  _getFeatureId(feature, sourceLayer, index) {
    if (feature.id != null) return feature.id;
    const props = feature.properties || {};
    if (props.osm_id != null) return props.osm_id;
    if (props.id != null) return props.id;
    return `${sourceLayer}:${index}`;
  }

  _getNumeric(value, fallback = 0) {
    if (typeof value === 'number') return value;
    if (typeof value === 'string' && value.trim() !== '') {
      const parsed = parseFloat(value);
      return Number.isFinite(parsed) ? parsed : fallback;
    }
    return fallback;
  }

  _estimateFootprintArea(bbox) {
    if (!bbox) return 40;
    const lat = (bbox.minY + bbox.maxY) / 2;
    const latMeters = 111320 * (bbox.maxY - bbox.minY);
    const lngMeters = 111320 * Math.cos((lat * Math.PI) / 180) * (bbox.maxX - bbox.minX);
    return Math.max(20, latMeters * lngMeters);
  }

  /**
   * 🔥 Zero-allocation BBox — iterates coordinates inline without temp arrays.
   * No .push(), no .forEach(), no intermediate arrays.
   */
  _geometryBBoxInline(geometry) {
    if (!geometry || !geometry.coordinates) return null;
    const coords = geometry.coordinates;
    const type = geometry.type;

    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let hasPoints = false;

    if (type === 'Polygon') {
      for (let r = 0; r < coords.length; r++) {
        const ring = coords[r];
        for (let c = 0; c < ring.length; c++) {
          const lng = ring[c][0], lat = ring[c][1];
          if (lng < minX) minX = lng;
          if (lat < minY) minY = lat;
          if (lng > maxX) maxX = lng;
          if (lat > maxY) maxY = lat;
          hasPoints = true;
        }
      }
    } else if (type === 'MultiPolygon') {
      for (let p = 0; p < coords.length; p++) {
        const polygon = coords[p];
        for (let r = 0; r < polygon.length; r++) {
          const ring = polygon[r];
          for (let c = 0; c < ring.length; c++) {
            const lng = ring[c][0], lat = ring[c][1];
            if (lng < minX) minX = lng;
            if (lat < minY) minY = lat;
            if (lng > maxX) maxX = lng;
            if (lat > maxY) maxY = lat;
            hasPoints = true;
          }
        }
      }
    }

    return hasPoints ? { minX, minY, maxX, maxY } : null;
  }

  /**
   * 🔥 Zero-allocation centroid — computed via running sum, no temp arrays.
   */
  _geometryCentroidInline(geometry, bbox) {
    if (!geometry || !geometry.type || !geometry.coordinates) {
      return bbox ? { lng: (bbox.minX + bbox.maxX) / 2, lat: (bbox.minY + bbox.maxY) / 2 } : { lng: 0, lat: 0 };
    }

    let sumLng = 0, sumLat = 0, count = 0;
    const coords = geometry.coordinates;

    if (geometry.type === 'Polygon' && coords[0]) {
      const ring = coords[0];
      for (let i = 0; i < ring.length; i++) {
        sumLng += ring[i][0];
        sumLat += ring[i][1];
        count++;
      }
    } else if (geometry.type === 'MultiPolygon' && coords[0] && coords[0][0]) {
      const ring = coords[0][0];
      for (let i = 0; i < ring.length; i++) {
        sumLng += ring[i][0];
        sumLat += ring[i][1];
        count++;
      }
    }

    if (count > 0) {
      return { lng: sumLng / count, lat: sumLat / count };
    }
    return bbox ? { lng: (bbox.minX + bbox.maxX) / 2, lat: (bbox.minY + bbox.maxY) / 2 } : { lng: 0, lat: 0 };
  }

  _computeCapacity(props, height, bbox) {
    const explicitCapacity = this._getNumeric(props.capacity ?? props.density ?? 0);
    if (explicitCapacity > 0) return explicitCapacity;
    const area = this._estimateFootprintArea(bbox);
    const floorCount = Math.max(1, Math.round(height / 3));
    return Math.max(10, Math.round(area * 0.12 * Math.max(1, floorCount / 2)));
  }

  _extractCriticalFacilities(facilityData) {
    if (!facilityData || typeof facilityData !== 'object') return [];
    const facilities = [];
    const addFacilities = (items, type) => {
      if (!Array.isArray(items)) return;
      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (item && typeof item.lat === 'number' && typeof item.lng === 'number') {
          facilities.push({ ...item, type });
        }
      }
    };
    addFacilities(facilityData.hospitals, 'hospital');
    addFacilities(facilityData.schools || facilityData.school, 'school');
    addFacilities(facilityData.policeStations, 'police');
    return facilities;
  }

  /**
   * Adaptive cap for how many buildings we process in a single
   * submersion update, based on the current quality hint from
   * FrameController. This keeps heavy queries bounded on low-end
   * devices and under sustained low FPS.
   */
  _getAdaptiveBuildingCap(zoom = MIN_ZOOM) {
    if (zoom < HIGH_DETAIL_ZOOM) return Math.round(MAX_BUILDINGS_PER_UPDATE * 0.6);
    const perfMode = useMapStore.getState().perfMode;
    if (perfMode === 'low') return MAX_BUILDINGS_LOW;
    if (perfMode === 'high') return MAX_BUILDINGS_PER_UPDATE;

    const quality = FrameController.getQualityHint();
    if (quality === 'low') return MAX_BUILDINGS_LOW;
    if (quality === 'medium') return MAX_BUILDINGS_MEDIUM;
    return MAX_BUILDINGS_PER_UPDATE;
  }
}

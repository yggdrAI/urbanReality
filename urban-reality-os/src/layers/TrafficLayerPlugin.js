// ================================================
// Traffic Layer Plugin — TomTom raster traffic tiles
// ================================================
import BaseLayerPlugin from './BaseLayerPlugin';
import EventBus from '../core/EventBus';
import { TOMTOM_KEY } from '../constants/mapConstants';

const SOURCE_TRAFFIC_SIM = 'traffic-sim';
const SOURCE_TRAFFIC_VEHICLES = 'traffic-sim-vehicles';

function buildTrafficEdgeFeatures(edges = [], blockedEdgeIds = new Set()) {
  return (edges || [])
    .filter((edge) => Array.isArray(edge.source) && Array.isArray(edge.target))
    .map((edge, idx) => ({
      id: edge.id || `edge-${idx}`,
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [edge.source, edge.target],
      },
      properties: {
        id: edge.id || `edge-${idx}`,
        blocked: blockedEdgeIds.has(edge.id),
        trafficLoad: Number(edge.trafficLoad) || 0,
        density: Number(edge.density) || 0,
        avgSpeed: Number(edge.avgSpeed) || 0,
      },
    }));
}

function buildTrafficVehicleFeatures(vehicles = []) {
  return (vehicles || [])
    .filter((vehicle) => Number.isFinite(vehicle?.lng) && Number.isFinite(vehicle?.lat))
    .map((vehicle) => ({
      type: 'Feature',
      geometry: {
        type: 'Point',
        coordinates: [vehicle.lng, vehicle.lat],
      },
      properties: {
        id: vehicle.id,
        heading: Number(vehicle.heading) || 0,
        kind: vehicle.kind || 'car',
        emergency: Boolean(vehicle.emergency),
      },
    }));
}

export default class TrafficLayerPlugin extends BaseLayerPlugin {
  constructor() {
    super('traffic');
    this._previousLoads = new Map();
    this._pulseState = new Map();
    this._pulseRaf = 0;
    this._eventOffs = [];
    this._weatherState = { fogDensity: 0.18, rainProbability: 0, rainfallMmHr: 0, nightFactor: 0 };
  }

  /**
   * @param {maplibregl.Map} map
   * @param {{ visible: boolean }} data
   */
  init(map, data) {
    if (!map || !TOMTOM_KEY) return;

    try {
      this._addSource(map, 'traffic', {
        type: 'raster',
        tiles: [
          `https://api.tomtom.com/traffic/map/4/tile/flow/relative/{z}/{x}/{y}.png?key=${TOMTOM_KEY}`,
        ],
        tileSize: 256,
      });

      this._addLayer(map, {
        id: 'traffic-layer',
        type: 'raster',
        source: 'traffic',
        paint: {
          'raster-opacity': 1.0,
          'raster-fade-duration': 300,
        },
        layout: {
          visibility: data?.visible ? 'visible' : 'none',
        },
      });

      // Position traffic under AQI or flood layers
      try {
        if (map.getLayer('aqi-layer')) {
          map.moveLayer('traffic-layer', 'aqi-layer');
        } else if (map.getLayer('flood-layer')) {
          map.moveLayer('traffic-layer', 'flood-layer');
        }
      } catch (e) {
        console.warn('[TrafficLayerPlugin] Could not reposition:', e);
      }

      this._addSource(map, SOURCE_TRAFFIC_SIM, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      this._addSource(map, SOURCE_TRAFFIC_VEHICLES, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });

      this._addLayer(map, {
        id: 'traffic-density-glow',
        type: 'line',
        source: SOURCE_TRAFFIC_SIM,
        paint: {
          'line-color': [
            'interpolate',
            ['linear'],
            ['get', 'trafficLoad'],
            0, '#22c55e',
            0.35, '#f59e0b',
            0.7, '#ef4444',
            1, '#b91c1c',
          ],
          'line-width': ['interpolate', ['linear'], ['get', 'trafficLoad'], 0, 1, 1, 7],
          'line-opacity': 0.7,
          'line-blur': 0.8,
        },
        layout: {
          visibility: data?.visible ? 'visible' : 'none',
          'line-cap': 'round',
          'line-join': 'round',
        },
      });

      this._addLayer(map, {
        id: 'traffic-density-pulse',
        type: 'line',
        source: SOURCE_TRAFFIC_SIM,
        paint: {
          'line-color': [
            'case',
            ['boolean', ['get', 'blocked'], false], '#f97316',
            ['interpolate', ['linear'], ['get', 'trafficLoad'],
              0, '#dbeafe',
              0.4, '#7dd3fc',
              0.75, '#f59e0b',
              1, '#ef4444'],
          ],
          'line-width': [
            'interpolate', ['linear'], ['feature-state', 'pulse'],
            0, 0.5,
            0.25, 2.2,
            0.7, 5.5,
            1, 7.5,
          ],
          'line-opacity': [
            'interpolate', ['linear'], ['feature-state', 'pulse'],
            0, 0,
            0.15, 0.18,
            0.8, 0.9,
            1, 0,
          ],
          'line-blur': 1.2,
        },
        layout: {
          visibility: data?.visible ? 'visible' : 'none',
          'line-cap': 'round',
          'line-join': 'round',
        },
      });

      this._addLayer(map, {
        id: 'traffic-vehicles-layer',
        type: 'circle',
        source: SOURCE_TRAFFIC_VEHICLES,
        paint: {
          'circle-color': [
            'match', ['get', 'kind'],
            'ambulance', '#f43f5e',
            'fire', '#ef4444',
            'police', '#3b82f6',
            'freight', '#f97316',
            'bus', '#a78bfa',
            'taxi', '#facc15',
            'bicycle', '#22c55e',
            'heavy', '#fb923c',
            '#60a5fa',
          ],
          'circle-radius': [
            'match', ['get', 'kind'],
            'ambulance', 4.2,
            'fire', 4.0,
            'police', 3.6,
            'freight', 3.8,
            'bus', 3.4,
            'heavy', 3.6,
            'bicycle', 2.0,
            2.6,
          ],
          'circle-opacity': ['case', ['get', 'emergency'], 1, 0.9],
          'circle-stroke-color': [
            'case', ['get', 'emergency'], '#fef08a', '#0b1020',
          ],
          'circle-stroke-width': ['case', ['get', 'emergency'], 1.4, 0.8],
        },
        layout: {
          visibility: data?.visible ? 'visible' : 'none',
        },
      });

      this.initialized = true;
      this._bindTrafficEvents();
      this._bindWeatherEvents();
    } catch (err) {
      console.error('[TrafficLayerPlugin] init error:', err);
    }
  }

  updateSimulation(map, snapshot) {
    if (!map || !snapshot) return;

    const edgeSource = map.getSource(SOURCE_TRAFFIC_SIM);
    const vehicleSource = map.getSource(SOURCE_TRAFFIC_VEHICLES);
    const blockedEdgeIds = new Set(snapshot?.metrics?.blockedEdgeIds || []);
    const edges = snapshot?.graph?.edges || [];

    if (edgeSource?.setData) {
      edgeSource.setData({
        type: 'FeatureCollection',
        features: buildTrafficEdgeFeatures(edges, blockedEdgeIds),
      });
    }

    this._pulseTrafficEdges(map, edges, blockedEdgeIds);

    if (vehicleSource?.setData) {
      vehicleSource.setData({
        type: 'FeatureCollection',
        features: buildTrafficVehicleFeatures(snapshot?.vehicles || []),
      });
    }
  }

  _bindTrafficEvents() {
    const onRerouted = ({ edgeIds = [], blockedEdgeIds = [] } = {}) => {
      const map = this._map;
      if (!map) return;
      const ids = new Set([...(edgeIds || []), ...(blockedEdgeIds || [])]);
      if (!ids.size) return;
      const now = performance.now();
      for (const id of ids) {
        this._pulseState.set(id, {
          start: now,
          duration: 1200,
        });
      }
      this._ensurePulseLoop();
    };

    EventBus.on('traffic:rerouted', onRerouted);
    this._eventOffs.push(() => EventBus.off('traffic:rerouted', onRerouted));
  }

  _bindWeatherEvents() {
    const onWeatherState = (state = {}) => {
      this._weatherState = {
        fogDensity: Number(state.fogDensity) || 0,
        rainProbability: Number(state.rainProbability) || 0,
        rainfallMmHr: Number(state.rainfallMmHr) || 0,
        nightFactor: Number(state.nightFactor) || 0,
        trafficMultiplier: Number(state.trafficMultiplier) || 1,
      };
      this._applyWeatherStyle();
    };

    EventBus.on('weather:state', onWeatherState);
    this._eventOffs.push(() => EventBus.off('weather:state', onWeatherState));
  }

  _applyWeatherStyle() {
    const map = this._map;
    if (!map) return;

    const weather = this._weatherState || {};
    const fogDensity = Math.max(0, Math.min(1, Number(weather.fogDensity) || 0));
    const rainfallMmHr = Math.max(0, Number(weather.rainfallMmHr) || 0);
    const nightFactor = Math.max(0, Math.min(1, Number(weather.nightFactor) || 0));

    const rasterOpacity = Math.max(0.74, Math.min(1, 1 - fogDensity * 0.16 + rainfallMmHr * 0.02 + nightFactor * 0.04));
    const glowOpacity = Math.max(0.52, Math.min(0.92, 0.72 - fogDensity * 0.1 + rainfallMmHr * 0.012 + nightFactor * 0.06));
    const pulseOpacity = Math.max(0.18, Math.min(0.96, 0.72 - fogDensity * 0.08 + nightFactor * 0.08));
    const vehicleOpacity = Math.max(0.74, Math.min(1, 0.9 - fogDensity * 0.06 + nightFactor * 0.05));

    try {
      if (map.getLayer('traffic-layer')) {
        map.setPaintProperty('traffic-layer', 'raster-opacity', rasterOpacity);
      }
      if (map.getLayer('traffic-density-glow')) {
        map.setPaintProperty('traffic-density-glow', 'line-opacity', glowOpacity);
      }
      if (map.getLayer('traffic-density-pulse')) {
        map.setPaintProperty('traffic-density-pulse', 'line-opacity', pulseOpacity);
      }
      if (map.getLayer('traffic-vehicles-layer')) {
        map.setPaintProperty('traffic-vehicles-layer', 'circle-opacity', vehicleOpacity);
      }
    } catch (_) {}
  }

  _pulseTrafficEdges(map, edges = [], blockedEdgeIds = new Set()) {
    const now = performance.now();
    for (const edge of edges) {
      if (!edge?.id) continue;
      const load = Number(edge.trafficLoad) || 0;
      const prev = this._previousLoads.get(edge.id) ?? load;
      const delta = load - prev;
      if (blockedEdgeIds.has(edge.id) || delta > 0.06 || load > 0.72) {
        this._pulseState.set(edge.id, {
          start: now,
          duration: blockedEdgeIds.has(edge.id) ? 1600 : 1100,
        });
      }
      this._previousLoads.set(edge.id, load);
    }

    this._ensurePulseLoop(map);
  }

  _ensurePulseLoop() {
    if (this._pulseRaf || !this._map) return;

    const step = () => {
      if (!this._map || !this._pulseState.size) {
        this._pulseRaf = 0;
        return;
      }

      const now = performance.now();
      for (const [edgeId, pulse] of this._pulseState) {
        const t = Math.max(0, Math.min(1, 1 - (now - pulse.start) / pulse.duration));
        if (t <= 0) {
          this._pulseState.delete(edgeId);
          try {
            this._map.setFeatureState({ source: SOURCE_TRAFFIC_SIM, id: edgeId }, { pulse: 0 });
          } catch (_) {}
          continue;
        }

        try {
          this._map.setFeatureState({ source: SOURCE_TRAFFIC_SIM, id: edgeId }, { pulse: t });
        } catch (_) {}
      }

      this._map.triggerRepaint?.();
      this._pulseRaf = requestAnimationFrame(step);
    };

    this._pulseRaf = requestAnimationFrame(step);
  }

  /**
   * Ensure traffic layer exists and set visibility.
   * Handles the case where we need to re-add after style switch.
   */
  ensure(map, visible) {
    if (!map || !TOMTOM_KEY) return;

    try {
      if (!map.getSource('traffic')) {
        this.destroy(map);
        this.init(map, { visible });
        return;
      }

      if (!map.getLayer('traffic-layer')) {
        this._addLayer(map, {
          id: 'traffic-layer',
          type: 'raster',
          source: 'traffic',
          paint: { 'raster-opacity': 1.0, 'raster-fade-duration': 300 },
          layout: { visibility: visible ? 'visible' : 'none' },
        });
        this.initialized = true;
      } else {
        this.toggle(map, visible);
      }

      const simulationLayerIds = ['traffic-density-glow', 'traffic-vehicles-layer'];
      const pulseLayerId = 'traffic-density-pulse';
      if (map.getLayer(pulseLayerId)) {
        map.setLayoutProperty(pulseLayerId, 'visibility', visible ? 'visible' : 'none');
      }
      for (const id of simulationLayerIds) {
        if (map.getLayer(id)) {
          map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
        }
      }
    } catch (err) {
      console.error('[TrafficLayerPlugin] ensure error:', err);
    }
  }

  destroy(map) {
    super.destroy(map);
    if (this._pulseRaf) {
      cancelAnimationFrame(this._pulseRaf);
      this._pulseRaf = 0;
    }
    this._eventOffs.forEach((off) => off?.());
    this._eventOffs = [];
    this._pulseState.clear();
    this._previousLoads.clear();
  }
}

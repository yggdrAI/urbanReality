// ================================================
// Traffic Layer Plugin — TomTom raster traffic tiles
// ================================================
import BaseLayerPlugin from './BaseLayerPlugin';
import { TOMTOM_KEY } from '../constants/mapConstants';

const SOURCE_TRAFFIC_SIM = 'traffic-sim';
const SOURCE_TRAFFIC_VEHICLES = 'traffic-sim-vehicles';

function buildTrafficEdgeFeatures(edges = []) {
  return (edges || [])
    .filter((edge) => Array.isArray(edge.source) && Array.isArray(edge.target))
    .map((edge, idx) => ({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [edge.source, edge.target],
      },
      properties: {
        id: edge.id || `edge-${idx}`,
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
      },
    }));
}

export default class TrafficLayerPlugin extends BaseLayerPlugin {
  constructor() {
    super('traffic');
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
        id: 'traffic-vehicles-layer',
        type: 'circle',
        source: SOURCE_TRAFFIC_VEHICLES,
        paint: {
          'circle-color': ['case', ['==', ['get', 'kind'], 'heavy'], '#f97316', '#60a5fa'],
          'circle-radius': ['case', ['==', ['get', 'kind'], 'heavy'], 3.6, 2.4],
          'circle-opacity': 0.92,
          'circle-stroke-color': '#0b1020',
          'circle-stroke-width': 0.8,
        },
        layout: {
          visibility: data?.visible ? 'visible' : 'none',
        },
      });

      this.initialized = true;
    } catch (err) {
      console.error('[TrafficLayerPlugin] init error:', err);
    }
  }

  updateSimulation(map, snapshot) {
    if (!map || !snapshot) return;

    const edgeSource = map.getSource(SOURCE_TRAFFIC_SIM);
    const vehicleSource = map.getSource(SOURCE_TRAFFIC_VEHICLES);

    if (edgeSource?.setData) {
      edgeSource.setData({
        type: 'FeatureCollection',
        features: buildTrafficEdgeFeatures(snapshot?.graph?.edges || []),
      });
    }

    if (vehicleSource?.setData) {
      vehicleSource.setData({
        type: 'FeatureCollection',
        features: buildTrafficVehicleFeatures(snapshot?.vehicles || []),
      });
    }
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
      for (const id of simulationLayerIds) {
        if (map.getLayer(id)) {
          map.setLayoutProperty(id, 'visibility', visible ? 'visible' : 'none');
        }
      }
    } catch (err) {
      console.error('[TrafficLayerPlugin] ensure error:', err);
    }
  }
}

import BaseLayerPlugin from './BaseLayerPlugin';

const SOURCE_DRAIN_RISK = 'drainage-risk';
const SOURCE_DRAIN_OVERFLOW = 'drainage-overflow';
const SOURCE_DRAIN_LINES = 'drainage-lines';
const SOURCE_DRAIN_NODES = 'drainage-nodes';

export default class DrainageLayerPlugin extends BaseLayerPlugin {
  constructor() {
    super('drainage');
  }

  init(map, data) {
    if (!map) return;

    const visible = Boolean(data?.visible);

    this._addSource(map, SOURCE_DRAIN_RISK, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });

    this._addSource(map, SOURCE_DRAIN_OVERFLOW, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });

    this._addSource(map, SOURCE_DRAIN_LINES, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });

    this._addSource(map, SOURCE_DRAIN_NODES, {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });

    this._addLayer(map, {
      id: this.layerId('risk-heat'),
      type: 'heatmap',
      source: SOURCE_DRAIN_RISK,
      paint: {
        'heatmap-weight': ['coalesce', ['get', 'risk'], 0],
        'heatmap-intensity': 0.9,
        'heatmap-radius': 18,
        'heatmap-opacity': 0.72,
        'heatmap-color': [
          'interpolate',
          ['linear'],
          ['heatmap-density'],
          0, 'rgba(34, 197, 94, 0.0)',
          0.35, '#22c55e',
          0.6, '#f59e0b',
          0.85, '#ef4444',
          1, '#7f1d1d',
        ],
      },
      layout: { visibility: visible ? 'visible' : 'none' },
    });

    this._addLayer(map, {
      id: this.layerId('drain-lines'),
      type: 'line',
      source: SOURCE_DRAIN_LINES,
      paint: {
        'line-color': '#38bdf8',
        'line-width': 1.8,
        'line-opacity': 0.85,
      },
      layout: { visibility: visible ? 'visible' : 'none' },
    });

    this._addLayer(map, {
      id: this.layerId('nodes'),
      type: 'circle',
      source: SOURCE_DRAIN_NODES,
      paint: {
        'circle-radius': 2.5,
        'circle-color': '#0ea5e9',
        'circle-stroke-color': '#f8fafc',
        'circle-stroke-width': 0.8,
        'circle-opacity': 0.9,
      },
      layout: { visibility: visible ? 'visible' : 'none' },
    });

    this._addLayer(map, {
      id: this.layerId('overflow'),
      type: 'circle',
      source: SOURCE_DRAIN_OVERFLOW,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['coalesce', ['get', 'depth'], 0], 0, 2, 0.4, 8],
        'circle-color': '#ef4444',
        'circle-opacity': 0.55,
        'circle-blur': 0.5,
      },
      layout: { visibility: visible ? 'visible' : 'none' },
    });

    this._setInitialized(true);
  }

  updateSimulation(map, snapshot) {
    if (!map || !snapshot) return;

    const riskSource = map.getSource(SOURCE_DRAIN_RISK);
    const overflowSource = map.getSource(SOURCE_DRAIN_OVERFLOW);
    const lineSource = map.getSource(SOURCE_DRAIN_LINES);
    const nodeSource = map.getSource(SOURCE_DRAIN_NODES);

    if (riskSource?.setData) {
      riskSource.setData(snapshot.riskPoints || { type: 'FeatureCollection', features: [] });
    }

    if (overflowSource?.setData) {
      overflowSource.setData(snapshot.overflowPoints || { type: 'FeatureCollection', features: [] });
    }

    if (lineSource?.setData) {
      lineSource.setData(snapshot.drains || { type: 'FeatureCollection', features: [] });
    }

    if (nodeSource?.setData) {
      nodeSource.setData(snapshot.nodes || { type: 'FeatureCollection', features: [] });
    }
  }
}

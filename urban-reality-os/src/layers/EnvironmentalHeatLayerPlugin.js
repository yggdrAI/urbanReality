import BaseLayerPlugin from './BaseLayerPlugin';

const METRIC_PROFILE = {
  aqi: {
    max: 300,
    stops: [0, '#22c55e', 50, '#22c55e', 100, '#eab308', 150, '#f97316', 200, '#dc2626', 300, '#9333ea'],
  },
  co2: {
    max: 1000,
    stops: [350, '#38bdf8', 450, '#38bdf8', 600, '#fde047', 800, '#ef4444', 1000, '#b91c1c'],
  },
  o2: {
    max: 100,
    stops: [0, '#dc2626', 25, '#f97316', 50, '#eab308', 75, '#22c55e', 100, '#0ea5e9'],
  },
  temperature: {
    max: 45,
    stops: [10, '#38bdf8', 20, '#fde047', 30, '#f59e0b', 38, '#f97316', 45, '#dc2626'],
  },
  humidity: {
    max: 100,
    stops: [20, '#f59e0b', 40, '#fde047', 60, '#22c55e', 80, '#0ea5e9', 95, '#1d4ed8'],
  },
};

function profileFor(metric) {
  return METRIC_PROFILE[metric] || METRIC_PROFILE.aqi;
}

function colorExpression(metric) {
  const ramps = {
    aqi: [
      0, 'rgba(0,0,0,0)',
      0.15, '#22c55e',
      0.38, '#eab308',
      0.62, '#f97316',
      0.82, '#dc2626',
      1, '#9333ea',
    ],
    co2: [
      0, 'rgba(0,0,0,0)',
      0.2, '#38bdf8',
      0.45, '#fde047',
      0.7, '#f97316',
      1, '#b91c1c',
    ],
    o2: [
      0, 'rgba(0,0,0,0)',
      0.2, '#dc2626',
      0.45, '#f97316',
      0.7, '#eab308',
      1, '#22c55e',
    ],
    temperature: [
      0, 'rgba(0,0,0,0)',
      0.2, '#38bdf8',
      0.45, '#fde047',
      0.7, '#f97316',
      1, '#dc2626',
    ],
    humidity: [
      0, 'rgba(0,0,0,0)',
      0.2, '#f59e0b',
      0.45, '#fde047',
      0.7, '#22c55e',
      1, '#0ea5e9',
    ],
  };

  return ['interpolate', ['linear'], ['heatmap-density'], ...((ramps[metric] || ramps.aqi))];
}

export default class EnvironmentalHeatLayerPlugin extends BaseLayerPlugin {
  constructor(id, metric = 'aqi') {
    super(id);
    this.metric = metric;
    this.source = `${id}-source`;
    this.heatLayer = `${id}-heatmap`;
    this.pointLayer = `${id}-points`;
  }

  init(map, data) {
    if (!map) return;
    const geojson = data?.geojson || { type: 'FeatureCollection', features: [] };
    const visible = data?.visible !== false;

    this._addSource(map, this.source, {
      type: 'geojson',
      data: geojson,
    });

    this._addLayer(map, {
      id: this.heatLayer,
      type: 'heatmap',
      source: this.source,
      maxzoom: 16,
      paint: {
        'heatmap-weight': ['interpolate', ['linear'], ['get', 'value'], 0, 0, profileFor(this.metric).max, 1],
        'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 3, 0.6, 9, 1.2, 14, 1.9],
        'heatmap-color': colorExpression(this.metric),
        'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 3, 14, 9, 24, 14, 40],
        'heatmap-opacity': visible ? 0.82 : 0,
      },
      layout: {
        visibility: visible ? 'visible' : 'none',
      },
    });

    // Probe layer enables hover/click interaction without visual clutter.
    this._addLayer(map, {
      id: this.pointLayer,
      type: 'circle',
      source: this.source,
      paint: {
        'circle-radius': ['interpolate', ['linear'], ['zoom'], 3, 3, 14, 8],
        'circle-color': this.metric === 'co2' ? '#38bdf8' : '#22c55e',
        'circle-opacity': 0.01,
        'circle-stroke-width': 0,
      },
      layout: {
        visibility: visible ? 'visible' : 'none',
      },
    });

    this.layerIds = [this.heatLayer, this.pointLayer];
    this.sourceIds = [this.source];
    this.initialized = true;
  }

  update(map, data) {
    if (!map || typeof map.getSource !== 'function' || typeof map.getLayer !== 'function') return;
    if (data?.metric && data.metric !== this.metric) {
      this.metric = data.metric;
      if (map.getLayer(this.heatLayer)) {
        map.setPaintProperty(this.heatLayer, 'heatmap-weight', ['interpolate', ['linear'], ['get', 'value'], 0, 0, profileFor(this.metric).max, 1]);
        map.setPaintProperty(this.heatLayer, 'heatmap-color', colorExpression(this.metric));
      }
    }
    const src = map.getSource(this.source);
    if (src?.setData && data?.geojson) {
      src.setData(data.geojson);
    }
  }
}

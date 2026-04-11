import BaseLayerPlugin from './BaseLayerPlugin';

const AQI_COLORS = [
  0, '#22c55e',
  50, '#22c55e',
  100, '#eab308',
  150, '#f97316',
  200, '#dc2626',
  300, '#9333ea',
];

const CO2_COLORS = [
  350, '#38bdf8',
  450, '#38bdf8',
  600, '#fde047',
  800, '#ef4444',
  1000, '#b91c1c',
];

function colorExpression(metric) {
  const stops = metric === 'co2' ? CO2_COLORS : AQI_COLORS;
  return ['interpolate', ['linear'], ['heatmap-density'],
    0, 'rgba(0,0,0,0)',
    0.2, stops[1],
    0.5, stops[5] || stops[3],
    0.8, stops[7] || stops[5],
    1, stops[stops.length - 1],
  ];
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
        'heatmap-weight': ['interpolate', ['linear'], ['get', 'value'], 0, 0, this.metric === 'co2' ? 1000 : 300, 1],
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
    if (!map) return;
    const src = map.getSource(this.source);
    if (src?.setData && data?.geojson) {
      src.setData(data.geojson);
    }
  }
}

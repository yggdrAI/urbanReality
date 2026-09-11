import BaseLayerPlugin from './BaseLayerPlugin';

export default class EnvironmentalWindLayerPlugin extends BaseLayerPlugin {
  constructor() {
    super('env-wind');
    this.source = 'env-wind-source';
    this.windLayer = 'env-wind-lines';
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
      id: this.windLayer,
      type: 'line',
      source: this.source,
      paint: {
        'line-color': [
          'interpolate',
          ['linear'],
          ['get', 'speed'],
          0, '#60a5fa',
          4, '#38bdf8',
          8, '#22c55e',
          12, '#eab308',
          18, '#f97316',
        ],
        'line-width': ['interpolate', ['linear'], ['zoom'], 3, 1.0, 10, 2.0, 14, 2.8],
        'line-opacity': visible ? 0.72 : 0,
      },
      layout: {
        visibility: visible ? 'visible' : 'none',
        'line-cap': 'round',
      },
    });

    this.layerIds = [this.windLayer];
    this.sourceIds = [this.source];
    this.initialized = true;
  }

  update(map, data) {
    if (!map || !data?.geojson) return;
    const source = map.getSource(this.source);
    if (source?.setData) source.setData(data.geojson);
  }
}

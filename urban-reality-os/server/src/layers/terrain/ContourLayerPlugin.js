import BaseLayerPlugin from '../BaseLayerPlugin';
import { CONTOUR_LAYER_ID, CONTOUR_SOURCE_ID } from '../../constants/geospatialConstants';
import { HAS_MAPTILER_KEY, MAPTILER_KEY } from '../../constants/mapConstants';

export default class ContourLayerPlugin extends BaseLayerPlugin {
  constructor() {
    super('terrainContours');
    this._visible = false;
  }

  init(map, data = {}) {
    if (!map || this.initialized) return;
    this._visible = !!data.visible;

    if (HAS_MAPTILER_KEY) {
      this._addSource(map, CONTOUR_SOURCE_ID, {
        type: 'vector',
        url: `https://api.maptiler.com/tiles/contours/tiles.json?key=${MAPTILER_KEY}`,
      });

      this._addLayer(map, {
        id: CONTOUR_LAYER_ID,
        type: 'line',
        source: CONTOUR_SOURCE_ID,
        'source-layer': 'contour',
        paint: {
          'line-color': [
            'interpolate',
            ['linear'],
            ['get', 'ele'],
            0, '#84cc16',
            500, '#eab308',
            1500, '#f97316',
            3000, '#ef4444',
          ],
          'line-width': [
            'interpolate',
            ['linear'],
            ['zoom'],
            10, 0.4,
            14, 1.2,
            16, 1.8,
          ],
          'line-opacity': 0.72,
        },
        layout: {
          'line-join': 'round',
          'line-cap': 'round',
          visibility: this._visible ? 'visible' : 'none',
        },
      });
    } else {
      this._addSource(map, CONTOUR_SOURCE_ID, {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
      });
      this._addLayer(map, {
        id: CONTOUR_LAYER_ID,
        type: 'line',
        source: CONTOUR_SOURCE_ID,
        paint: {
          'line-color': '#94a3b8',
          'line-width': 1,
          'line-opacity': 0.5,
        },
        layout: { visibility: 'none' },
      });
    }

    this.initialized = true;
  }

  toggle(map, visible) {
    this._visible = !!visible;
    if (!map?.getLayer?.(CONTOUR_LAYER_ID)) return;
    map.setLayoutProperty(CONTOUR_LAYER_ID, 'visibility', visible ? 'visible' : 'none');
  }
}

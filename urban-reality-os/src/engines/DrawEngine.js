import MapboxDraw, { patchMapboxDrawForMapLibre } from '../utils/mapboxDrawMapLibre';
import '@mapbox/mapbox-gl-draw/dist/mapbox-gl-draw.css';
import EventBus from '../core/EventBus';
import { createLogger } from '../core/Logger';
import { EMPTY_FEATURE_COLLECTION } from '../constants/geospatialConstants';

const log = createLogger('DrawEngine');

class DrawEngine {
  constructor() {
    this._map = null;
    this._draw = null;
    this._onChange = null;
    this._initialized = false;
  }

  initialize(map, { onChange } = {}) {
    if (!map) return this;
    if (this._map === map && this._draw) return this;

    this.destroy();
    this._map = map;
    this._onChange = onChange;

    patchMapboxDrawForMapLibre();

    this._draw = new MapboxDraw({
      displayControlsDefault: false,
      controls: {},
      defaultMode: 'simple_select',
    });

    map.addControl(this._draw);

    const sync = () => {
      const collection = this.getGeoJSON();
      this._onChange?.(collection);
      EventBus.emit('draw:changed', collection);
    };

    map.on('draw.create', sync);
    map.on('draw.update', sync);
    map.on('draw.delete', sync);

    this._offHandlers = [
      () => map.off('draw.create', sync),
      () => map.off('draw.update', sync),
      () => map.off('draw.delete', sync),
    ];

    this._initialized = true;
    log.info('Draw control initialized');
    return this;
  }

  setMode(mode) {
    if (!this._draw) return;
    try {
      this._draw.changeMode(mode || 'simple_select');
    } catch (err) {
      log.warn('Invalid draw mode', mode, err);
    }
  }

  getGeoJSON() {
    if (!this._draw) return EMPTY_FEATURE_COLLECTION;
    try {
      return this._draw.getAll();
    } catch {
      return EMPTY_FEATURE_COLLECTION;
    }
  }

  loadGeoJSON(collection) {
    if (!this._draw) return;
    try {
      this._draw.deleteAll();
      const features = collection?.features || [];
      features.forEach((feature) => this._draw.add(feature));
      this._onChange?.(this.getGeoJSON());
    } catch (err) {
      log.warn('Failed to load GeoJSON into draw control', err);
    }
  }

  clear() {
    if (!this._draw) return;
    this._draw.deleteAll();
    this._onChange?.(EMPTY_FEATURE_COLLECTION);
  }

  destroy() {
    this._offHandlers?.forEach((off) => off?.());
    this._offHandlers = [];

    if (this._map && this._draw) {
      try {
        this._map.removeControl(this._draw);
      } catch (err) {
        log.warn('Failed to remove draw control', err);
      }
    }

    this._draw = null;
    this._map = null;
    this._onChange = null;
    this._initialized = false;
  }

  isInitialized() {
    return this._initialized;
  }
}

export default new DrawEngine();

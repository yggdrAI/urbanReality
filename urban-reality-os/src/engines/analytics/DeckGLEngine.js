import { MapboxOverlay } from '@deck.gl/mapbox';
import EventBus from '../../core/EventBus';
import { createLogger } from '../../core/Logger';
import { buildDeckLayers } from './AnalyticsLayerRegistry';
import { createMockAnalyticsDataset } from '../../data/mockAnalyticsData';

const log = createLogger('DeckGLEngine');

class DeckGLEngine {
  constructor() {
    this._map = null;
    this._overlay = null;
    this._dataset = createMockAnalyticsDataset();
    this._visibility = {};
    this._initialized = false;
  }

  initialize(map) {
    if (!map || this._map === map) return this;
    this.destroy();
    this._map = map;

    this._overlay = new MapboxOverlay({
      interleaved: false,
      layers: buildDeckLayers(this._dataset, this._visibility),
    });

    map.addControl(this._overlay);
    this._initialized = true;
    log.info('Deck.gl overlay initialized');
    EventBus.emit('analytics:ready', { layerCount: Object.keys(this._dataset).length });
    return this;
  }

  setDataset(dataset) {
    this._dataset = dataset || createMockAnalyticsDataset();
    this._syncLayers();
  }

  setLayerVisibility(visibility = {}) {
    this._visibility = { ...this._visibility, ...visibility };
    this._syncLayers();
  }

  setLayerData(layerKey, geojson) {
    if (!layerKey) return;
    this._dataset = { ...this._dataset, [layerKey]: geojson };
    this._syncLayers();
  }

  getDataset() {
    return this._dataset;
  }

  _syncLayers() {
    if (!this._overlay) return;
    this._overlay.setProps({
      layers: buildDeckLayers(this._dataset, this._visibility),
    });
  }

  destroy() {
    // Intentionally do not tear down controls during React effect cleanup.
    // Removing draw/deck mid-session corrupts the MapLibre WebGL context.
  }

  isInitialized() {
    return this._initialized;
  }
}

export default new DeckGLEngine();

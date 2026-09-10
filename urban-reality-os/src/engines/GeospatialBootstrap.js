import MapEngine from './MapEngine';
import DrawEngine from './DrawEngine';
import DeckGLEngine from './analytics/DeckGLEngine';
import RoutingEngine from './RoutingEngine';
import TemporalSimulationEngine from './TemporalSimulationEngine';
import LayerEngine from './LayerEngine';
import ContourLayerPlugin from '../layers/terrain/ContourLayerPlugin';
import TerrainDataService from '../services/TerrainDataService';
import { terrainEngine } from './TerrainEngine';
import { createLogger } from '../core/Logger';

const log = createLogger('GeospatialBootstrap');

let contourPluginRegistered = false;
let analyticsReady = false;
let drawReady = false;
let contoursReady = false;

class GeospatialBootstrap {
  ensureAnalytics(map = MapEngine.getMap(), { analyticsLayers } = {}) {
    if (!map) return false;
    try {
      terrainEngine.init(map);
      if (!DeckGLEngine.isInitialized()) {
        DeckGLEngine.initialize(map);
      }
      if (analyticsLayers) {
        DeckGLEngine.setLayerVisibility(analyticsLayers);
      }
      RoutingEngine.initialize();
      TemporalSimulationEngine.initialize();
      analyticsReady = true;
      return true;
    } catch (err) {
      log.error('Failed to initialize analytics stack', err);
      return false;
    }
  }

  ensureDraw(map = MapEngine.getMap(), { onChange } = {}) {
    if (!map) return false;
    if (DrawEngine.isInitialized()) return true;
    try {
      DrawEngine.initialize(map, { onChange });
      drawReady = true;
      return true;
    } catch (err) {
      log.error('Failed to initialize draw engine', err);
      return false;
    }
  }

  ensureContours(map = MapEngine.getMap(), visible = false) {
    if (!map) return false;
    try {
      if (!contourPluginRegistered) {
        LayerEngine.registry.register(new ContourLayerPlugin());
        contourPluginRegistered = true;
      }
      const plugin = LayerEngine.getPlugin('terrainContours');
      if (!plugin?.isInitialized()) {
        plugin.init(map, { visible });
      } else {
        plugin.toggle(map, visible);
      }
      contoursReady = true;
      return true;
    } catch (err) {
      log.error('Failed to initialize contour layer', err);
      return false;
    }
  }

  sampleTerrain(map = MapEngine.getMap()) {
    if (!map) return Promise.resolve(null);
    const center = map.getCenter();
    return TerrainDataService.sampleForSimulation(map, { lng: center.lng, lat: center.lat });
  }

  isAnalyticsReady() {
    return analyticsReady;
  }

  isDrawReady() {
    return drawReady;
  }

  isContoursReady() {
    return contoursReady;
  }
}

export default new GeospatialBootstrap();

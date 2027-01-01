// ================================================
// useUrbanIntelligence.js — Master Integration Hook
// ================================================
// Initializes all 6 core engines, registers layer plugins,
// sets up event listeners, and manages lifecycle.
// ================================================

import { useEffect, useRef, useState } from 'react';
import useMapStore from '../store/useMapStore';
import EventBus from '../core/EventBus';
import LayerRegistry from '../layers/LayerRegistry';

// Engines
import PredictionEngine from '../engines/PredictionEngine';
import SatelliteEngine from '../engines/SatelliteEngine';
import PlanningEngine from '../engines/PlanningEngine';
import BuildingManager from '../core/building/BuildingManager';
import AIAssistant from '../engines/AIAssistant';
import MapEngine from '../engines/MapEngine';
import TrafficSimulationEngine from '../engines/TrafficSimulationEngine';
import DrainageEngine from '../engines/DrainageEngine';
import LayerEngine from '../engines/LayerEngine';
import CitySimulationEngine from '../engines/city/CitySimulationEngine';
import CitySimulationLayerPlugin from '../layers/CitySimulationLayerPlugin';
import ProceduralPlacementRenderer from '../renderers/ProceduralPlacementRenderer';
import { bootstrapCityBuilder } from '../engines/city/CityBuilderBootstrap';
import { bootstrapSimulationCore } from '../simulation/index.js';

// Layer Plugins
import PredictionLayerPlugin from '../layers/PredictionLayerPlugin';
import NDVILayerPlugin from '../layers/NDVILayerPlugin';
import PlanningLayerPlugin from '../layers/PlanningLayerPlugin';
import BuildLayerPlugin from '../layers/BuildLayerPlugin';

let buildEngineSingleton = null;
let proceduralRendererSingleton = null;

function getProceduralRenderer() {
  if (!proceduralRendererSingleton) {
    proceduralRendererSingleton = new ProceduralPlacementRenderer();
  }
  return proceduralRendererSingleton;
}

function getBuildEngine() {
  if (!buildEngineSingleton) {
    buildEngineSingleton = new BuildingManager({
      initialBudget: 1000000,
      gridSize: 0.001,
    });
  }
  return buildEngineSingleton;
}

function waitForStyleReady(map, timeoutMs = 20000) {
  if (!map) {
    return Promise.reject(new Error('Map instance unavailable'));
  }

  // Treat fully loaded map as ready even if style events are laggy.
  if (map.isStyleLoaded?.() || map.loaded?.()) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    let done = false;
    let timeoutId = null;

    const cleanup = () => {
      map.off?.('styledata', onStyleData);
      map.off?.('style.load', onStyleData);
      map.off?.('load', onStyleData);
      map.off?.('idle', onStyleData);
      map.off?.('error', onError);
      if (timeoutId) {
        clearTimeout(timeoutId);
      }
    };

    const finalize = (err = null) => {
      if (done) return;
      done = true;
      cleanup();
      if (err) reject(err);
      else resolve();
    };

    const onStyleData = () => {
      if (map.isStyleLoaded?.() || map.loaded?.()) {
        finalize();
      }
    };

    const onError = (err) => {
      // Only fail if map is still not loaded after an actual style error.
      if (map.isStyleLoaded?.() || map.loaded?.()) {
        finalize();
        return;
      }
      // Tile and optional layer errors can arrive while the base style is loading.
      if (err?.sourceId || err?.tile || /non-existing layer/i.test(err?.error?.message || '')) return;
      finalize(new Error(err?.error?.message || err?.message || 'Map style failed to load'));
    };

    timeoutId = setTimeout(() => {
      // Non-fatal: continue startup to avoid bricking the UI on delayed style events.
      console.warn('[Urban Intelligence] Style readiness timeout; continuing with best-effort initialization');
      finalize();
    }, timeoutMs);

    map.on?.('styledata', onStyleData);
    map.on?.('style.load', onStyleData);
    map.on?.('load', onStyleData);
    map.on?.('idle', onStyleData);
    map.on?.('error', onError);
  });
}

/**
 * Master initialization hook for Urban Intelligence system.
 * 
 * - Initializes all 6 engines
 * - Registers 4 layer plugins
 * - Sets up cross-engine event listeners
 * - Manages AI assistant continuous analysis
 * - Returns engine instances for component use
 */
export default function useUrbanIntelligence() {
  const enginesRef = useRef(null);
  const layersRef = useRef(null);
  const listenersRef = useRef([]);
  const [isReady, setIsReady] = useState(false);
  const [isInitialized, setIsInitialized] = useState(false);
  const [initError, setInitError] = useState(null);
  const mapReady = useMapStore((s) => s.mapReady);

  useEffect(() => {
    if (!mapReady || enginesRef.current) return; // Wait for base map before init

    (async () => {
      try {
        console.log('[Urban Intelligence] Initializing system...');

      // ═══════════════════════════════════════════════════════════
      // STEP 1: Initialize MapEngine (prerequisite for layers)
      // ═══════════════════════════════════════════════════════════
      const mapEngine = MapEngine;
      console.log('[UI] MapEngine ready');

      // ═══════════════════════════════════════════════════════════
      // STEP 2: Initialize core engines (these are already singletons)
      // ═══════════════════════════════════════════════════════════
      const predictionEngine = PredictionEngine;
      const satelliteEngine = SatelliteEngine;
      const planningEngine = PlanningEngine;
      const buildEngine = getBuildEngine();
      const aiAssistant = AIAssistant;
      const trafficEngine = TrafficSimulationEngine;
      const drainageEngine = DrainageEngine;

      // Initialize engines
      if (predictionEngine.initialize) {
        await predictionEngine.initialize();
      }
      if (satelliteEngine.initialize) {
        await satelliteEngine.initialize();
      }
      if (planningEngine.initialize) {
        await planningEngine.initialize();
      }
      trafficEngine.initialize({ map: mapEngine.getMap?.(), buildEngine });
      drainageEngine.initialize({
        map: mapEngine.getMap?.(),
        buildEngine,
        trafficEngine,
        getCityState: () => useMapStore.getState(),
      });

      const citySimulationEngine = CitySimulationEngine;
      citySimulationEngine.initialize({
        map: mapEngine.getMap?.(),
        buildEngine,
        trafficEngine,
      });
      // Phase 3: do NOT auto-start. User must Play via CityGameHUD → StartSimulation command.
      citySimulationEngine.setSpeed('paused');
      if (citySimulationEngine._state?.running) {
        citySimulationEngine.stop();
      }
      bootstrapSimulationCore({
        buildEngine,
        cityEngine: citySimulationEngine,
        map: mapEngine.getMap?.(),
      });

      console.log('[Engines] All engines initialized (city simulation paused until Play)');

      // ═══════════════════════════════════════════════════════════
      // STEP 3: Register layer plugins
      // ═══════════════════════════════════════════════════════════
      const layerRegistry = new LayerRegistry();
      const map = mapEngine.getMap();
      if (!map) {
        throw new Error('Map instance not available for Urban Intelligence layers');
      }

      // Avoid "Style is not done loading" during startup and style switches.
      await waitForStyleReady(map);
      // The map may have been destroyed or replaced while we waited.
      if (mapEngine.getMap() !== map || !map.style) {
        console.warn('[Urban Intelligence] Map changed during start-up; skipping layer registration');
        return;
      }

      const predictionLayer = new PredictionLayerPlugin();
      const ndviLayer = new NDVILayerPlugin();
      const planningLayer = new PlanningLayerPlugin();
      const buildLayer = new BuildLayerPlugin();
      const citySimLayer = new CitySimulationLayerPlugin();
      citySimLayer.setCityEngine(citySimulationEngine);

      layerRegistry.register(predictionLayer);
      layerRegistry.register(ndviLayer);
      layerRegistry.register(planningLayer);
      layerRegistry.register(buildLayer);
      layerRegistry.register(citySimLayer);

      // Initialize all layers with map instance
      predictionLayer.init(map);
      ndviLayer.init(map);
      planningLayer.init(map);
      buildLayer.init(map);
      citySimLayer.init(map);
      buildLayer.setPlacementsVisibility?.(true);
      buildEngine.setPlacementsVisible?.(true);

      const proceduralRenderer = getProceduralRenderer();
      proceduralRenderer.setPlacements(buildEngine.getPlacements?.() || []);
      try {
        if (!map.getLayer('procedural-placements')) {
          map.addLayer(proceduralRenderer.customLayer);
        }
        const mapLayer = map.getLayer('build-placements-extrusion');
        if (mapLayer) {
          map.setPaintProperty('build-placements-extrusion', 'fill-extrusion-opacity', 0.92);
          map.setPaintProperty('build-placements-extrusion', 'fill-extrusion-vertical-gradient', true);
        }
      } catch (e) {
        console.warn('[ProceduralPlacementRenderer] init failed:', e.message);
      }

      const trafficLayer = LayerEngine.getPlugin?.('traffic');
      const drainageLayer = LayerEngine.getPlugin?.('drainage');

      console.log('[Layers] All 4 layer plugins registered');

      // ═══════════════════════════════════════════════════════════
      // STEP 4: Wire up event handlers
      // ═══════════════════════════════════════════════════════════
      const listeners = [];

      // Prediction → Layer update
      const onPredictionComputed = (data) => {
        try {
          predictionLayer?.updatePrediction?.(data.predictions, data.year, data.scenario);
        } catch (e) {
          console.warn('[Prediction Layer] Update failed:', e.message);
        }
      };
      EventBus.on('prediction:computed', onPredictionComputed);
      listeners.push(() => EventBus.off('prediction:computed', onPredictionComputed));

      // Satellite → Layer update
      const onNDVITileLoaded = (data) => {
        try {
          ndviLayer?.updateNDVIData?.(data);
        } catch (e) {
          console.warn('[NDVI Layer] Update failed:', e.message);
        }
      };
      EventBus.on('satellite:tile-loaded', onNDVITileLoaded);
      listeners.push(() => EventBus.off('satellite:tile-loaded', onNDVITileLoaded));

      // Planning → Layer update
      const onPlanningSimulated = (data) => {
        try {
          planningLayer?.updateRecommendations?.(data.buildingType, data);
        } catch (e) {
          console.warn('[Planning Layer] Update failed:', e.message);
        }
      };
      EventBus.on('planning:simulation-complete', onPlanningSimulated);
      listeners.push(() => EventBus.off('planning:simulation-complete', onPlanningSimulated));

      // Build → Layer update
      const syncProceduralPlacements = () => {
        try {
          const placements = buildEngine.getPlacements?.() || [];
          proceduralRenderer.setPlacements(placements);
          map.triggerRepaint?.();
        } catch (e) {
          console.warn('[ProceduralPlacementRenderer] sync failed:', e.message);
        }
      };

      const onBuildConfirmed = (placement) => {
        try {
          buildLayer?.addPlacement?.(placement);
          syncProceduralPlacements();
        } catch (e) {
          console.warn('[Build Layer] Add placement failed:', e.message);
        }
      };
      EventBus.on('build:confirmed', onBuildConfirmed);
      listeners.push(() => EventBus.off('build:confirmed', onBuildConfirmed));

      const onTrafficUpdated = (snapshot) => {
        try {
          trafficLayer?.updateSimulation?.(map, snapshot);
        } catch (e) {
          console.warn('[Traffic Layer] Simulation update failed:', e.message);
        }
      };
      EventBus.on('traffic:updated', onTrafficUpdated);
      listeners.push(() => EventBus.off('traffic:updated', onTrafficUpdated));

      const onDrainageUpdated = (snapshot) => {
        try {
          drainageLayer?.updateSimulation?.(map, snapshot);
        } catch (e) {
          console.warn('[Drainage Layer] Simulation update failed:', e.message);
        }
      };
      EventBus.on('drainage:updated', onDrainageUpdated);
      listeners.push(() => EventBus.off('drainage:updated', onDrainageUpdated));

      // Seed map layer with persisted placements on startup.
      const initialPlacements = buildEngine.getPlacements?.() || [];
      for (const placement of initialPlacements) {
        buildLayer?.addPlacement?.(placement);
      }
      syncProceduralPlacements();
      buildEngine?.refreshImpact?.();

      const onBuildRemoved = (data) => {
        try {
          buildLayer?.removePlacement?.(data.id, data.type);
          syncProceduralPlacements();
        } catch (e) {
          console.warn('[Build Layer] Remove placement failed:', e.message);
        }
      };
      EventBus.on('build:removed', onBuildRemoved);
      listeners.push(() => EventBus.off('build:removed', onBuildRemoved));

      // Build preview
      const onBuildPreview = (placement) => {
        try {
          buildLayer?.showPreview?.(placement);
        } catch (e) {
          console.warn('[Build Layer] Show preview failed:', e.message);
        }
      };
      EventBus.on('build:preview', onBuildPreview);
      listeners.push(() => EventBus.off('build:preview', onBuildPreview));

      // Build preview cleared
      const onBuildPreviewCleared = (payload) => {
        try {
          const previewType = typeof payload === 'string' ? payload : payload?.type;
          buildLayer?.clearPreview?.(previewType);
        } catch (e) {
          console.warn('[Build Layer] Clear preview failed:', e.message);
        }
      };
      EventBus.on('build:preview-cleared', onBuildPreviewCleared);
      listeners.push(() => EventBus.off('build:preview-cleared', onBuildPreviewCleared));

      const onPlacementsVisibilityChanged = (visible) => {
        try {
          buildLayer?.setPlacementsVisibility?.(Boolean(visible));
        } catch (e) {
          console.warn('[Build Layer] Toggle visibility failed:', e.message);
        }
      };
      EventBus.on('build:placements-visibility-changed', onPlacementsVisibilityChanged);
      listeners.push(() => EventBus.off('build:placements-visibility-changed', onPlacementsVisibilityChanged));

      const buildCityAIState = () => {
        const snap = citySimulationEngine.getSnapshot?.() || {};
        const trafficSnapshot = trafficEngine.getTrafficSnapshot?.() || {};
        const drainageSnapshot = drainageEngine.getSnapshot?.() || {};
        return {
          population: snap.population || 0,
          happiness: snap.happiness || 70,
          budget: buildEngine.getBudget?.() || 0,
          demand: snap.demand || {},
          zoning: snap.zoning?.counts || {},
          construction: snap.construction || {},
          economy: snap.economy || {},
          utilities: snap.utilities || {},
          services: snap.services || {},
          density: 45,
          infrastructure: { stress: trafficSnapshot.metrics?.congestion || 0 },
          flood: { risk: 0.3 },
          heat: { index: 68 },
          green: { coverage: 0.3 },
          traffic: {
            ...(trafficSnapshot.metrics || {}),
            edges: trafficSnapshot.graph?.edges || [],
            vehicles: trafficSnapshot.vehicles?.length || 0,
          },
          drainage: {
            ...(drainageSnapshot.metrics || {}),
            suggestions: drainageSnapshot.suggestions || [],
          },
        };
      };

      let lastAiRun = 0;
      const runCityAI = () => {
        const now = Date.now();
        if (now - lastAiRun < 12000) return;
        lastAiRun = now;
        EventBus.emit('assistant:analysis-start');
        aiAssistant?.analyzeCity?.(buildCityAIState()).then((insights) => {
          EventBus.emit('assistant:analysis-complete', { insights });
        }).catch((e) => {
          console.warn('[AI] Analysis failed:', e.message);
        });
      };

      const onCityTick = () => {
        try {
          citySimLayer.updateFromEngine(citySimulationEngine);
          proceduralRenderer.setTime(citySimulationEngine._state?.gameTime ?? 10);
          map.triggerRepaint?.();
          const snap = citySimulationEngine.getSnapshot();
          useMapStore.getState().setCityGame((g) => ({
            ...g,
            running: snap.running,
            speed: snap.speed,
            day: snap.day,
            time: snap.time,
            population: snap.population,
            happiness: snap.happiness,
            demand: snap.demand,
            treasury: buildEngine.getBudget?.() ?? snap.economy?.treasury,
            income: snap.economy?.income,
            expenses: snap.economy?.expenses,
            employment: snap.economy?.employment,
            landValue: snap.economy?.landValue,
            utilities: snap.utilities?.coverage,
            services: snap.services?.coverage,
            construction: snap.construction,
          }));
        } catch (e) {
          console.warn('[City Sim Layer] tick update failed:', e.message);
        }
      };
      EventBus.on('city:tick', onCityTick);
      EventBus.on('zoning:painted', onCityTick);
      EventBus.on('construction:updated', onCityTick);
      EventBus.on('city:tick', runCityAI);
      EventBus.on('zoning:painted', runCityAI);
      listeners.push(() => {
        EventBus.off('city:tick', onCityTick);
        EventBus.off('zoning:painted', onCityTick);
        EventBus.off('construction:updated', onCityTick);
        EventBus.off('city:tick', runCityAI);
        EventBus.off('zoning:painted', runCityAI);
      });

      const onOverlayToggle = ({ services, utilities }) => {
        citySimLayer.setOverlayVisibility({ services, utilities });
      };
      EventBus.on('city:overlay-toggle', onOverlayToggle);
      listeners.push(() => EventBus.off('city:overlay-toggle', onOverlayToggle));

      citySimLayer.updateFromEngine(citySimulationEngine);
      bootstrapCityBuilder({ buildEngine, citySimulationEngine, map });
      runCityAI();

      // Build → AI re-analysis
      const onBuildChanged = () => {
        try {
          runCityAI();
        } catch (e) {
          console.warn('[AI Assistant] Analysis error:', e.message);
        }
      };
      EventBus.on('build:confirmed', onBuildChanged);
      listeners.push(() => EventBus.off('build:confirmed', onBuildChanged));

      // ═══════════════════════════════════════════════════════════
      // STEP 5: Start AI assistant continuous monitoring
      // ═══════════════════════════════════════════════════════════
      const initialTrafficSnapshot = trafficEngine.getTrafficSnapshot?.() || {};
      const initialDrainageSnapshot = drainageEngine.getSnapshot?.() || {};
      const initialCityState = {
        population: 500000,
        density: 45,
        infrastructure: { stress: 0.5 },
        flood: { risk: 0.3 },
        heat: { index: 68 },
        green: { coverage: 0.35 },
        traffic: {
          ...(initialTrafficSnapshot.metrics || {}),
          edges: initialTrafficSnapshot.graph?.edges || [],
        },
        drainage: {
          ...(initialDrainageSnapshot.metrics || {}),
          suggestions: initialDrainageSnapshot.suggestions || [],
        },
      };

      try {
        aiAssistant?.startAnalysis?.(initialCityState, 15000); // Re-analyze every 15s
        console.log('[AI] Continuous analysis started (15s interval)');
      } catch (e) {
        console.warn('[AI Assistant] Failed to start analysis:', e.message);
      }

      // ═══════════════════════════════════════════════════════════
      // STEP 6: Expose for debugging
      // ═══════════════════════════════════════════════════════════
      window.__URBAN_INTELLIGENCE__ = {
        predictionEngine,
        satelliteEngine,
        planningEngine,
        buildEngine,
        aiAssistant,
        trafficEngine,
        drainageEngine,
        citySimulationEngine,
        proceduralRenderer,
        layerRegistry,
        EventBus,
      };

      console.log('[Urban Intelligence] ✅ System fully initialized');
      console.log('[Debug] Access via window.__URBAN_INTELLIGENCE__');

      enginesRef.current = {
        predictionEngine,
        satelliteEngine,
        planningEngine,
        buildEngine,
        aiAssistant,
        trafficEngine,
        drainageEngine,
        citySimulationEngine,
      };

      layersRef.current = {
        predictionLayer,
        ndviLayer,
        planningLayer,
        buildLayer,
        citySimLayer,
      };

      listenersRef.current = listeners;
      
      // Trigger success state after complete initialization
      setInitError(null);
      setIsInitialized(true);
      setIsReady(true);
    } catch (error) {
      console.error('[Urban Intelligence] Initialization failed:', error);
      setInitError(error);
      setIsInitialized(true);
      setIsReady(false);
    }
    })();

    // Cleanup on unmount
    return () => {
      CitySimulationEngine.stop();
      CitySimulationEngine.dispose();
      if (listenersRef.current) {
        listenersRef.current.forEach(cleanup => cleanup());
        console.log('[Urban Intelligence] Cleaned up event listeners');
      }
    };
  }, [mapReady]);

  return {
    engines: enginesRef.current,
    layers: layersRef.current,
    isReady,
    isInitialized,
    initError,
  };
}

// ================================================
// useLayerSync — Syncs Zustand layer toggles to map
// 🔥 PERF: Direct Zustand subscription to avoid React hook rerenders
// 🔥 PERF: Deferred EventBus emit for sync events
// 🔥 PERF: moveend for coverages instead of move
// ================================================
import { useEffect, useRef } from 'react';
import useMapStore from '../store/useMapStore';
import MapEngine from '../engines/MapEngine';
import LayerEngine from '../engines/LayerEngine';
import FacilityEngine from '../engines/FacilityEngine';
import DataEngine from '../engines/DataEngine';
import EnvironmentalLayerEngine from '../engines/EnvironmentalLayerEngine';
import EnvironmentLayerEngine from '../engines/EnvironmentLayerEngine';
import eventBus, { EVENTS } from '../core/EventBus';
import { OPENWEATHER_KEY, TERRAIN_SOURCE_URL } from '../constants/mapConstants';
import FrameController from '../core/FrameController';
import { onStyleSettled, polishPreset } from '../engines/MapVisualPresets';

export default function useLayerSync() {
  const styleRef = useRef(null);
  const isInitialLoad = useRef(true);
  const polishedOnceRef = useRef(false);
  const aqiRefreshTaskRef = useRef(null);
  const aqiDigestRef = useRef('');
  const lastStateRef = useRef({
    layers: null,
    terrainSubLayers: null,
    terrainMode: null,
    year: null,
    mapStyle: null,
    loading: null,
    visualPreset: null,
    displayQuality: null,
    aqiMode: null,
  });

  // ── Layer Toggle Sync + Style Switching (direct subscription)
  useEffect(() => {
    const unsub = useMapStore.subscribe((state) => {
      const map = MapEngine.getMap();
      const prev = lastStateRef.current;
      const nextState = {
        layers: state.layers,
        terrainSubLayers: state.terrainSubLayers,
        terrainMode: state.terrainMode,
        year: state.year,
        mapStyle: state.mapStyle,
        loading: state.loading,
        visualPreset: state.visualPreset,
        displayQuality: state.displayQuality,
        aqiMode: state.aqiMode,
      };

      if (!map || state.loading) {
        lastStateRef.current = nextState;
        return;
      }

      if (isInitialLoad.current) {
        styleRef.current = state.mapStyle;
        isInitialLoad.current = false;
      }

      // First ready frame: apply Reality polish (fog / label density / NCR terrain)
      if (!polishedOnceRef.current && map.isStyleLoaded?.()) {
        polishedOnceRef.current = true;
        requestAnimationFrame(() => onStyleSettled(state.mapStyle || 'default'));
      }

      const hasLayerUpdate =
        state.layers !== prev.layers ||
        state.terrainSubLayers !== prev.terrainSubLayers ||
        state.terrainMode !== prev.terrainMode ||
        state.year !== prev.year;

      if (hasLayerUpdate) {
        LayerEngine.syncAllToggles(map, state.layers);

        const elevationPlugin = LayerEngine.getPlugin('terrainElevation');
        if (elevationPlugin) elevationPlugin.toggleMode(map, state.terrainSubLayers.elevation, state.terrainMode);

        const floodPlugin = LayerEngine.getPlugin('terrainFlood');
        if (floodPlugin && !state.terrainSubLayers.flood) floodPlugin.stopSimulation(map);

        const suitabilityPlugin = LayerEngine.getPlugin('terrainSuitability');
        if (suitabilityPlugin) suitabilityPlugin.toggle(map, state.terrainSubLayers.suitability);

        const heatPlugin = LayerEngine.getPlugin('terrainHeat');
        if (heatPlugin) {
          const gz = new Set(state.greenZones || []);
          heatPlugin.toggle(map, state.terrainSubLayers.heat, state.year, gz, state.layers);
        }

        const greenPlugin = LayerEngine.getPlugin('terrainGreen');
        if (greenPlugin) greenPlugin.toggle(map, state.terrainSubLayers.green);

        const roadPlugin = LayerEngine.getPlugin('terrainRoad');
        if (roadPlugin && !state.terrainSubLayers.road) roadPlugin.clearPath(map);

        syncHillshade(map, state.terrainSubLayers.hillshade);

        eventBus.emitDeferred(EVENTS.LAYERS_SYNCED, null);
      }

      if (state.mapStyle !== prev.mapStyle && styleRef.current !== state.mapStyle) {
        if (!isInitialLoad.current) {
          eventBus.emit(EVENTS.MAP_STYLE_CHANGE, state.mapStyle);

          MapEngine.switchStyle(state.mapStyle, (recoveredMap) => {
            const currentState = useMapStore.getState();
            LayerEngine.recoverAllLayers(recoveredMap, currentState);

            const facilityData = currentState.facilityData || DataEngine.getFacilityData();
            if (facilityData) {
              FacilityEngine.destroy(recoveredMap);
              FacilityEngine.initCoverageCanvas(recoveredMap);
            }

            eventBus.emitDeferred(EVENTS.MAP_STYLE_RECOVERED, state.mapStyle);
            // Cinematic polish after sources remount — visibility/opacity only
            requestAnimationFrame(() => onStyleSettled(state.mapStyle));
          });
        }
        styleRef.current = state.mapStyle;
      } else if (
        state.visualPreset !== prev.visualPreset
        && state.mapStyle === prev.mapStyle
        && prev.visualPreset != null
      ) {
        // Night / Environment atmosphere without tearing basemap
        requestAnimationFrame(() => polishPreset(state.visualPreset || 'reality', state.displayQuality));
      }

      // AQI mode → Environment atmosphere (keep satellite/terrain if user chose them).
      // CRITICAL: commit lastStateRef BEFORE any nested setVisualPreset/setMapStyle.
      // Otherwise Zustand re-enters this subscriber with a stale prev.aqiMode and
      // setVisualPreset loops until "Maximum call stack size exceeded".
      if (state.aqiMode !== prev.aqiMode && prev.aqiMode != null) {
        lastStateRef.current = nextState;
        if (state.aqiMode) {
          const style = state.mapStyle || 'default';
          if (style === 'default' && state.visualPreset !== 'night') {
            if (state.visualPreset !== 'environment') {
              useMapStore.getState().setVisualPreset?.('environment');
            }
            requestAnimationFrame(() => polishPreset('environment', state.displayQuality));
          }
        } else if (state.visualPreset === 'environment') {
          useMapStore.getState().setVisualPreset?.('reality');
          requestAnimationFrame(() => polishPreset('reality', state.displayQuality));
        }
        return;
      }

      lastStateRef.current = nextState;
    });

    return unsub;
  }, []);

  // ── Environmental Layers Refresh (AQI/PM/NO2/O3/CO2) ──
  useEffect(() => {
    let rafId = null;
    let taskId = null;
    let windAnimateTaskId = null;

    const applyUpdate = async (force = false, timeSec = 0) => {
      const state = useMapStore.getState();
      const map = MapEngine.getMap();
      if (!map || state.loading) return;

      const shouldAir = Boolean(state.layers.airQuality);
      const shouldCo2 = Boolean(state.layers.co2Emissions);
      const shouldWind = Boolean(state.layers.windAdvection);
      if (!shouldAir && !shouldCo2 && !shouldWind) return;

      const metric = state.environmentMetric || 'aqi';
      const zoom = map.getZoom?.() ?? 10;
      const anchor = state.activeLocation || { lat: 22.9734, lng: 78.6569 };
      const mapBounds = map.getBounds?.();
      const bounds = mapBounds
        ? {
          north: mapBounds.getNorth?.(),
          south: mapBounds.getSouth?.(),
          east: mapBounds.getEast?.(),
          west: mapBounds.getWest?.(),
        }
        : null;

      try {
        const o2GeoPromise = shouldAir && metric === 'o2'
          ? EnvironmentLayerEngine.getGeoJsonForType('o2', bounds, {
            force,
            zoom,
            year: state.year,
            timeSec,
            lat: anchor.lat,
            lng: anchor.lng,
          })
          : Promise.resolve(EnvironmentalLayerEngine.getEmptyCollection());

        const [airGeo, co2Geo, o2Geo, windGeo] = await Promise.all([
          shouldAir
            ? (
              metric === 'o2'
                ? o2GeoPromise
                : EnvironmentalLayerEngine.getGeoJson(metric, { force, zoom, year: state.year })
            )
            : Promise.resolve(EnvironmentalLayerEngine.getEmptyCollection()),
          shouldCo2
            ? EnvironmentLayerEngine.getGeoJsonForType('co2', bounds, {
              force,
              zoom,
              year: state.year,
              timeSec,
              lat: anchor.lat,
              lng: anchor.lng,
            })
            : Promise.resolve(EnvironmentalLayerEngine.getEmptyCollection()),
          o2GeoPromise,
          shouldWind
            ? EnvironmentLayerEngine.getGeoJsonForType('wind', bounds, {
              lat: anchor.lat,
              lng: anchor.lng,
              zoom,
              timeSec,
              force,
              year: state.year,
            })
            : Promise.resolve(EnvironmentalLayerEngine.getEmptyCollection()),
        ]);

        if (rafId) cancelAnimationFrame(rafId);
        rafId = requestAnimationFrame(() => {
          const airPlugin = LayerEngine.getPlugin('env-air-quality');
          const co2Plugin = LayerEngine.getPlugin('env-co2');
          const windPlugin = LayerEngine.getPlugin('env-wind');
          if (shouldAir && airPlugin) {
            const targetGeo = metric === 'o2' ? o2Geo : airGeo;
            airPlugin.update(map, { geojson: targetGeo, metric });
          }
          if (shouldCo2 && co2Plugin) co2Plugin.update(map, { geojson: co2Geo });
          if (shouldWind && windPlugin) windPlugin.update(map, { geojson: windGeo });
        });
      } catch (_) {
        // Fail silently; layer keeps last known data.
      }
    };

    applyUpdate(true);
    taskId = FrameController.add(() => {
      if (!document.hidden) applyUpdate(false, Math.floor(Date.now() / 1000));
    }, 180000, 'environment-refresh', 'background');

    windAnimateTaskId = FrameController.add(() => {
      const state = useMapStore.getState();
      if (document.hidden || !state.layers.windAdvection) return;
      applyUpdate(false, Math.floor(Date.now() / 1000));
    }, 1400, 'environment-wind-animate', 'idle');

    const unsub = useMapStore.subscribe(
      (s) => ({
        air: s.layers.airQuality,
        co2: s.layers.co2Emissions,
        wind: s.layers.windAdvection,
        metric: s.environmentMetric,
        year: s.year,
        lat: s.activeLocation?.lat,
        lng: s.activeLocation?.lng,
      }),
      () => {
        applyUpdate(true, Math.floor(Date.now() / 1000));
      }
    );

    return () => {
      unsub?.();
      if (rafId) cancelAnimationFrame(rafId);
      if (taskId !== null) FrameController.remove(taskId);
      if (windAnimateTaskId !== null) FrameController.remove(windAnimateTaskId);
    };
  }, []);

  // ── AQI Periodic Refresh (5min) — uses fresh store state inside timer
  useEffect(() => {
    const refreshAQIData = async () => {
      const state = useMapStore.getState();
      if (state.loading || !state.layers.aqi || !OPENWEATHER_KEY) return;

      const map = MapEngine.getMap();
      if (!map || document.hidden) return;

      try {
        const aqiData = await DataEngine.fetchAllCitiesAQI();
        if (aqiData?.features?.length > 0) {
          const plugin = LayerEngine.getPlugin('aqi');
          if (plugin) plugin.update(map, { aqiGeo: aqiData });

          let sum = 0;
          const features = aqiData.features;
          for (let i = 0; i < features.length; i++) {
            sum += (features[i].properties?.aqi ?? 0);
          }
          const nextDigest = features.length * 1000 + sum;

          if (nextDigest !== aqiDigestRef.current) {
            DataEngine.setAqiGeo(aqiData);
            aqiDigestRef.current = nextDigest;
          }
        }
      } catch (_) {}
    };

    refreshAQIData();
    aqiRefreshTaskRef.current = FrameController.add(() => {
      if (!document.hidden) refreshAQIData();
    }, 300000, 'aqi-refresh', 'idle');

    return () => {
      if (aqiRefreshTaskRef.current !== null) {
        FrameController.remove(aqiRefreshTaskRef.current);
        aqiRefreshTaskRef.current = null;
      }
    };
  }, []);

  // ── Facility Coverage Canvas Sync — keep canvas rendering out of React rerenders
  useEffect(() => {
    const map = MapEngine.getMap();
    if (!map) return;

    const facilityData = DataEngine.getFacilityData();
    if (!facilityData) return;

    const renderFn = () => {
      const currentState = useMapStore.getState();
      FacilityEngine.renderCoverage(map, facilityData, currentState.layers, currentState.facilityViewMode);
    };

    renderFn();
    const currentState = useMapStore.getState();
    const shouldAnimate = currentState.layers.hospitals || currentState.layers.policeStations || currentState.layers.fireStations || currentState.layers.schools;
    if (shouldAnimate) {
      FacilityEngine.attachListeners(map, renderFn);
    } else {
      FacilityEngine.detachListeners(map);
      FacilityEngine.renderCoverage(map, facilityData, currentState.layers, 'coverage');
    }

    const unsub = useMapStore.subscribe(() => {
      const state = useMapStore.getState();
      const active = state.layers.hospitals || state.layers.policeStations || state.layers.fireStations || state.layers.schools;
      if (active) {
        FacilityEngine.attachListeners(map, renderFn);
      } else {
        FacilityEngine.detachListeners(map);
        FacilityEngine.renderCoverage(map, facilityData, state.layers, 'coverage');
      }
    });

    return () => {
      if (unsub) unsub();
      FacilityEngine.detachListeners(map);
    };
  }, []);
}

function syncHillshade(map, enabled) {
  if (!map) return;
  if (!TERRAIN_SOURCE_URL) {
    if (enabled) {
      console.warn('[useLayerSync] Hillshade requires a valid MapTiler terrain source; skipping.');
    }
    return;
  }
  try {
    if (!map.getSource('terrain-rgb-dem')) {
      map.addSource('terrain-rgb-dem', {
        type: 'raster-dem',
        url: TERRAIN_SOURCE_URL,
        tileSize: 256,
      });
    }
    if (!map.getLayer('terrain-hillshade')) {
      map.addLayer({
        id: 'terrain-hillshade',
        type: 'hillshade',
        source: 'terrain-rgb-dem',
        paint: {
          'hillshade-exaggeration': 0.55,
          'hillshade-illumination-direction': 325,
        },
        layout: { visibility: enabled ? 'visible' : 'none' },
      });
    } else {
      map.setLayoutProperty('terrain-hillshade', 'visibility', enabled ? 'visible' : 'none');
    }
  } catch (_) {
    // ignore unsupported runtime/style states
  }
}

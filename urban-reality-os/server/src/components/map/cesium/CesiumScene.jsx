import { memo, useEffect, useRef } from 'react';
import {
  Viewer,
  Ion,
  Cartesian2,
  Color,
  JulianDate,
  Math as CesiumMath,
  ScreenSpaceEventHandler,
  ScreenSpaceEventType,
} from 'cesium';
import 'cesium/Build/Cesium/Widgets/widgets.css';

import useMapStore from '../../../store/useMapStore';
import MapEngine from '../../../engines/MapEngine';
import { createLogger } from '../../../core/Logger';
import { GOOGLE_MAPS_3D_KEY } from '../../../constants/mapConstants';
import {
  applyDelhiObliqueView,
  configureCameraController,
  flyToLngLat,
  syncFromMapLibreCamera,
} from './CesiumCamera';
import { loadGooglePhotorealisticTileset, removeTileset } from './CesiumPhotorealistic';
import { syncAqiOverlay, destroyAqiOverlay, pickAqiEntity } from './CesiumAqiOverlay';
import { syncHotspotOverlay, destroyHotspotOverlay } from './CesiumHotspotOverlay';
import { syncPopulationOverlay, destroyPopulationOverlay } from './CesiumPopulationOverlay';
import { syncWindOverlay, destroyWindOverlay } from './CesiumWindOverlay';

const log = createLogger('CesiumScene');

/**
 * Cesium photorealistic digital-twin scene.
 * Mounted beside MapLibre; shown when cesiumActive.
 */
const CesiumScene = memo(function CesiumScene({ active }) {
  const containerRef = useRef(null);
  const viewerRef = useRef(null);
  const tilesetRef = useRef(null);
  const handlerRef = useRef(null);

  const cityFidelity = useMapStore((s) => s.cityFidelity);
  const dayPeriod = useMapStore((s) => s.dayPeriod);
  const twinLayers = useMapStore((s) => s.digitalTwinLayers);
  const surface = useMapStore((s) => s.aqiMapSurface);
  const mapHorizon = useMapStore((s) => s.aqiMapHorizon) || 'current';
  const setDigitalTwinStatus = useMapStore((s) => s.setDigitalTwinStatus);
  const setTwinSelection = useMapStore((s) => s.setTwinSelection);
  const setAqiForecastStationId = useMapStore((s) => s.setAqiForecastStationId);
  const setAqiMode = useMapStore((s) => s.setAqiMode);
  const setNotification = useMapStore((s) => s.setNotification);

  // Create / destroy viewer
  useEffect(() => {
    if (!active || !containerRef.current) return undefined;
    if (viewerRef.current) return undefined;

    let cancelled = false;
    let viewer = null;

    (async () => {
      try {
        // Avoid Ion default token prompts; we use Google tiles + ellipsoid/world terrain
        try { Ion.defaultAccessToken = ''; } catch (_) { /* ignore */ }

        // Do NOT pass skyAtmosphere: true — Cesium treats that as the instance
        // and crashes with "skyAtmosphere.setDynamicLighting is not a function".
        // Omit the option so Viewer constructs a real SkyAtmosphere.
        viewer = new Viewer(containerRef.current, {
          animation: false,
          timeline: false,
          baseLayerPicker: false,
          geocoder: false,
          homeButton: false,
          sceneModePicker: false,
          navigationHelpButton: false,
          fullscreenButton: false,
          infoBox: false,
          selectionIndicator: false,
          terrain: undefined,
          shouldAnimate: true,
        });

        if (cancelled) {
          viewer.destroy();
          return;
        }

        viewerRef.current = viewer;
        viewer.scene.globe.depthTestAgainstTerrain = true;
        viewer.scene.globe.enableLighting = cityFidelity === 'immersive';
        viewer.scene.fog.enabled = true;
        viewer.scene.fog.density = cityFidelity === 'immersive' ? 0.00035 : 0.0002;
        viewer.scene.globe.showGroundAtmosphere = true;
        viewer.scene.highDynamicRange = cityFidelity === 'immersive';
        viewer.shadows = cityFidelity === 'immersive';
        // Guard: never leave a non-object on skyAtmosphere (breaks render loop)
        if (!viewer.scene.skyAtmosphere || typeof viewer.scene.skyAtmosphere.setDynamicLighting !== 'function') {
          try {
            const { SkyAtmosphere } = await import('cesium');
            viewer.scene.skyAtmosphere = new SkyAtmosphere();
          } catch (_) {
            viewer.scene.skyAtmosphere = undefined;
          }
        }
        configureCameraController(viewer, cityFidelity === 'immersive');

        // Ensure credit strip is visible (Google attribution requirement)
        try {
          const bottom = containerRef.current.querySelector('.cesium-viewer-bottom');
          if (bottom) bottom.style.display = 'block';
        } catch (_) { /* ignore */ }

        const maplibre = MapEngine.getMap?.();
        if (maplibre) syncFromMapLibreCamera(viewer, maplibre);
        else applyDelhiObliqueView(viewer);

        const tileResult = await loadGooglePhotorealisticTileset(viewer, {
          apiKey: GOOGLE_MAPS_3D_KEY,
          immersive: cityFidelity === 'immersive',
        });

        if (cancelled) return;

        if (tileResult.status === 'active' && tileResult.tileset) {
          tilesetRef.current = tileResult.tileset;
          setDigitalTwinStatus?.({
            engine: 'cesium',
            buildingSource: 'google_photorealistic_3d_tiles',
            buildingKind: 'photorealistic',
            tilesActive: true,
            terrain: true,
            message: null,
          });
          try {
            await viewer.flyTo(tileResult.tileset, { duration: 0 });
            applyDelhiObliqueView(viewer);
          } catch (_) {
            applyDelhiObliqueView(viewer);
          }
        } else {
          const failMsg = tileResult.error
            || 'Photorealistic 3D unavailable — using standard globe. Switch to Standard for OSM 3D buildings.';
          setDigitalTwinStatus?.({
            engine: 'cesium',
            buildingSource: 'cesium_globe_fallback',
            buildingKind: 'vector',
            tilesActive: false,
            terrain: false,
            message: failMsg,
          });
          setNotification?.(
            tileResult.status === 'no_api_key'
              ? 'Photorealistic 3D unavailable — set VITE_GOOGLE_MAPS_API_KEY. Showing globe fallback.'
              : failMsg,
          );
          applyDelhiObliqueView(viewer);
        }

        // Click picking → twin selection / station
        const handler = new ScreenSpaceEventHandler(viewer.scene.canvas);
        handler.setInputAction((movement) => {
          const hit = pickAqiEntity(viewer, movement.position);
          if (!hit) return;
          setTwinSelection?.({
            lng: hit.longitude,
            lat: hit.latitude,
            stationId: hit.stationId,
            stationName: hit.name,
            aqi: hit.aqi,
            category: hit.category,
            provenance: {
              aqi: hit.provenance,
              building: 'Photorealistic mesh (Google 3D Tiles) when active',
              shading: 'VISUAL EFFECT',
            },
            horizon: mapHorizon,
          });
          if (hit.stationId) {
            setAqiMode?.(true);
            setAqiForecastStationId?.(String(hit.stationId));
          }
        }, ScreenSpaceEventType.LEFT_CLICK);
        handlerRef.current = handler;
      } catch (err) {
        log.error('Cesium viewer init failed', err);
        setDigitalTwinStatus?.({
          engine: 'maplibre',
          tilesActive: false,
          message: 'Cesium failed to start — using MapLibre 3D.',
        });
        useMapStore.getState().setCesiumActive?.(false);
        useMapStore.getState().setCityFidelity?.('standard');
        setNotification?.('Cesium failed — falling back to standard MapLibre 3D.');
      }
    })();

    return () => {
      cancelled = true;
      try { handlerRef.current?.destroy?.(); } catch (_) { /* ignore */ }
      handlerRef.current = null;
      try {
        if (viewerRef.current && tilesetRef.current) {
          removeTileset(viewerRef.current, tilesetRef.current);
        }
      } catch (_) { /* ignore */ }
      tilesetRef.current = null;
      try {
        destroyAqiOverlay(viewerRef.current);
        destroyHotspotOverlay(viewerRef.current);
        destroyPopulationOverlay(viewerRef.current);
        destroyWindOverlay(viewerRef.current);
      } catch (_) { /* ignore */ }
      try { viewerRef.current?.destroy?.(); } catch (_) { /* ignore */ }
      viewerRef.current = null;
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  // Immersive lighting when fidelity changes on live viewer
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !active) return;
    viewer.scene.globe.enableLighting = cityFidelity === 'immersive';
    viewer.shadows = cityFidelity === 'immersive';
    viewer.scene.fog.density = cityFidelity === 'immersive' ? 0.00035 : 0.0002;
    configureCameraController(viewer, cityFidelity === 'immersive');

    // Day period → sun
    const hours = { day: 13.5, sunrise: 6.4, sunset: 18.2, night: 21.5 };
    const h = hours[dayPeriod] ?? 13.5;
    try {
      const now = JulianDate.now();
      const date = JulianDate.toDate(now);
      date.setUTCHours(Math.floor(h), Math.round((h % 1) * 60), 0, 0);
      viewer.clock.currentTime = JulianDate.fromDate(date);
    } catch (_) { /* ignore */ }
  }, [active, cityFidelity, dayPeriod]);

  // Sync AQI / hotspot / population / wind overlays from REAL project data
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !active) return undefined;
    let cancelled = false;

    (async () => {
      const showAqi = twinLayers?.aqi !== false || twinLayers?.forecast !== false;
      const showStations = twinLayers?.aqi !== false;
      await syncAqiOverlay(viewer, surface, {
        horizon: mapHorizon,
        showHeat: showAqi,
        showStations,
      });
      if (cancelled) return;
      await syncHotspotOverlay(viewer, surface, mapHorizon, twinLayers?.hotspots !== false);
      if (cancelled) return;
      await syncPopulationOverlay(
        viewer,
        surface,
        mapHorizon,
        Boolean(twinLayers?.population || twinLayers?.exposure),
      );
      if (cancelled) return;

      // Wind: try to pull vectors from MapLibre env layer store if present
      let vectors = [];
      try {
        const { useEnvironmentLayerStore } = await import('../../../store/EnvironmentLayerStore');
        const st = useEnvironmentLayerStore.getState?.();
        vectors = st?.windVectors || st?.windAdvection?.features?.map((f) => {
          const [lng, lat] = f.geometry?.coordinates || [];
          const p = f.properties || {};
          return {
            longitude: lng,
            latitude: lat,
            u: p.u,
            v: p.v,
            speed: p.speed,
            directionDeg: p.direction,
          };
        }) || [];
      } catch (_) { /* optional */ }

      // Fallback: station weather wind if present on surface stations
      if (!vectors.length && Array.isArray(surface?.stations)) {
        vectors = surface.stations
          .filter((s) => s.weather?.wind_speed != null || s.wind_speed != null)
          .map((s) => ({
            longitude: s.longitude,
            latitude: s.latitude,
            speed: Number(s.weather?.wind_speed ?? s.wind_speed),
            directionDeg: Number(s.weather?.wind_direction ?? s.wind_direction ?? 270),
          }))
          .filter((v) => Number.isFinite(v.speed));
      }

      await syncWindOverlay(viewer, vectors, Boolean(twinLayers?.wind));
    })();

    return () => { cancelled = true; };
  }, [active, surface, mapHorizon, twinLayers, cityFidelity]);

  // Expose fly helpers on window for DigitalTwinEngine bridge (scoped)
  useEffect(() => {
    if (!active) return undefined;
    const api = {
      getViewer: () => viewerRef.current,
      flyTo: (lng, lat, opts) => flyToLngLat(viewerRef.current, lng, lat, opts),
    };
    window.__UR_CESIUM__ = api;
    return () => {
      if (window.__UR_CESIUM__ === api) delete window.__UR_CESIUM__;
    };
  }, [active]);

  return (
    <div
      className={`ur-cesium-root${active ? ' is-active' : ''}`}
      aria-hidden={!active}
    >
      <div ref={containerRef} className="ur-cesium-canvas" />
      <div className="ur-cesium-credit-note">
        Imagery © Google · Photorealistic 3D Tiles · Urban Reality AQI overlays
      </div>
    </div>
  );
});

export default CesiumScene;

// silence unused in some builds
void Color;
void Cartesian2;
void CesiumMath;

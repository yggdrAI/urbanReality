import { memo, useCallback } from 'react';
import useMapStore from '../../store/useMapStore';
import {
  applyCityFidelity,
  applyMapDimension,
  applyDayPeriod,
  flyToHotspot,
  flyToStation,
} from '../../engines/DigitalTwinEngine';
import { HAS_GOOGLE_MAPS_3D_KEY } from '../../constants/mapConstants';
import { buildEnrichedHotspots } from '../../adapters/aqiIntelligence';
import { buildHotspots } from '../../adapters/aqiForecastAdapter';

const FIDELITY = [
  { id: 'standard', label: 'Standard', hint: 'MapLibre OSM 3D' },
  { id: 'realistic', label: 'Realistic', hint: 'Cesium + Google 3D Tiles' },
  { id: 'immersive', label: 'Immersive', hint: 'Atmosphere + shadows' },
];

const PERIODS = [
  { id: 'sunrise', label: 'Dawn' },
  { id: 'day', label: 'Day' },
  { id: 'sunset', label: 'Dusk' },
  { id: 'night', label: 'Night' },
];

const LAYER_KEYS = [
  { key: 'buildings', label: 'Buildings' },
  { key: 'terrain', label: 'Terrain' },
  { key: 'roads', label: 'Roads' },
  { key: 'trees', label: 'Trees' },
  { key: 'aqi', label: 'AQI' },
  { key: 'weather', label: 'Weather' },
  { key: 'hotspots', label: 'Hotspots' },
  { key: 'wind', label: 'Wind' },
  { key: 'population', label: 'Population' },
];

/**
 * Digital twin controls — opened from Menu → CITY → Digital Twin (no floating FAB).
 */
const DigitalTwinPanel = memo(function DigitalTwinPanel() {
  const open = useMapStore((s) => s.digitalTwinPanelOpen);
  const setOpen = useMapStore((s) => s.setDigitalTwinPanelOpen);
  const cityFidelity = useMapStore((s) => s.cityFidelity) || 'standard';
  const mapDimension = useMapStore((s) => s.mapDimension) || '3d';
  const dayPeriod = useMapStore((s) => s.dayPeriod) || 'day';
  const twinLayers = useMapStore((s) => s.digitalTwinLayers);
  const twinStatus = useMapStore((s) => s.digitalTwinStatus);
  const toggleTwinLayer = useMapStore((s) => s.toggleDigitalTwinLayer);
  const setAqiMode = useMapStore((s) => s.setAqiMode);
  const setAqiMapShowHeatmap = useMapStore((s) => s.setAqiMapShowHeatmap);
  const setAqiMapShowStations = useMapStore((s) => s.setAqiMapShowStations);
  const setLayers = useMapStore((s) => s.setLayers);
  const surface = useMapStore((s) => s.aqiMapSurface);
  const aqiMode = useMapStore((s) => s.aqiMode);
  const mapHorizon = useMapStore((s) => s.aqiMapHorizon) || 'current';
  const setStationId = useMapStore((s) => s.setAqiForecastStationId);
  const setNotification = useMapStore((s) => s.setNotification);

  const onFidelity = useCallback(async (id) => {
    const result = await applyCityFidelity(id);
    if (result?.tiles === 'no_api_key') {
      setNotification?.(
        'Photorealistic 3D unavailable — using standard 3D. Set VITE_GOOGLE_MAPS_API_KEY.',
      );
    } else if (result?.tiles === 'active') {
      setNotification?.('Cesium + Google Photorealistic 3D Tiles active.');
    } else if (result?.engine === 'maplibre') {
      setNotification?.('Standard MapLibre 3D (OSM buildings).');
    }
  }, [setNotification]);

  const onLayerToggle = useCallback((key) => {
    toggleTwinLayer?.(key);
    const nextOn = !twinLayers?.[key];
    if (key === 'aqi' || key === 'hotspots' || key === 'population' || key === 'weather') {
      if (!aqiMode && nextOn) setAqiMode?.(true);
      if (key === 'aqi') setAqiMapShowHeatmap?.(nextOn);
      if (key === 'hotspots') setAqiMapShowStations?.(nextOn);
    }
    if (key === 'wind') {
      setLayers?.((prev) => ({ ...prev, windAdvection: nextOn }));
    }
    if (key === 'terrain' && cityFidelity === 'standard') {
      if (nextOn) {
        import('../../engines/MapEngine').then((m) => m.default.addTerrain?.()).catch(() => {});
      } else {
        import('../../engines/MapEngine').then((m) => m.default.removeTerrain?.()).catch(() => {});
      }
    }
    if (key === 'buildings' && cityFidelity === 'standard') {
      import('../../engines/MapEngine').then((m) => {
        const map = m.default.getMap?.();
        if (!map?.getLayer?.('3d-buildings')) return;
        try {
          map.setLayoutProperty('3d-buildings', 'visibility', nextOn ? 'visible' : 'none');
        } catch (_) { /* ignore */ }
      });
    }
  }, [
    toggleTwinLayer, twinLayers, aqiMode, setAqiMode, setAqiMapShowHeatmap,
    setAqiMapShowStations, setLayers, cityFidelity,
  ]);

  const onFlyHotspot = useCallback(() => {
    if (!aqiMode) setAqiMode?.(true);
    const list = surface
      ? (buildEnrichedHotspots(surface, mapHorizon, 1) || buildHotspots(surface, mapHorizon, 1))
      : [];
    const h = list[0];
    if (!h) {
      setNotification?.('No hotspot data yet — enter AQI mode and wait for surface load.');
      return;
    }
    if (h.id) setStationId?.(String(h.id));
    flyToHotspot(h);
  }, [aqiMode, setAqiMode, surface, mapHorizon, setStationId, setNotification]);

  const onFlyStation = useCallback(() => {
    if (!aqiMode) setAqiMode?.(true);
    const stations = surface?.stations || [];
    const s = stations[0];
    if (!s) {
      setNotification?.('No stations loaded yet.');
      return;
    }
    const id = s.station_id || s.id;
    if (id) setStationId?.(String(id));
    flyToStation({
      longitude: s.longitude,
      latitude: s.latitude,
    });
  }, [aqiMode, setAqiMode, surface, setStationId, setNotification]);

  const kindLabel = twinStatus?.buildingKind === 'photorealistic'
    ? 'Photorealistic (Google 3D Tiles)'
    : twinStatus?.engine === 'cesium'
      ? 'Cesium globe fallback'
      : twinStatus?.buildingKind === '2d'
        ? '2D map'
        : 'OSM extrusion (MapLibre)';

  return (
    <div className={`dt-panel${open ? ' is-open' : ''}${aqiMode ? ' is-aqi' : ''}`}>
      {twinStatus?.message ? (
        <div className="dt-status-banner" role="status">
          {twinStatus.message}
        </div>
      ) : null}

      {open && (
        <div className="dt-panel__card aqi-glass" role="dialog" aria-label="Digital twin controls">
          <div className="dt-panel__header">
            <span className="dt-panel__title">Digital Twin</span>
            <button
              type="button"
              className="dt-panel__close"
              aria-label="Close digital twin controls"
              onClick={() => setOpen?.(false)}
            >
              ×
            </button>
          </div>

          <div className="dt-panel__row">
            <span className="dt-panel__label">View</span>
            <div className="dt-panel__seg">
              <button
                type="button"
                className={mapDimension === '2d' ? 'is-on' : ''}
                onClick={() => applyMapDimension('2d')}
              >
                2D
              </button>
              <button
                type="button"
                className={mapDimension === '3d' ? 'is-on' : ''}
                onClick={() => applyMapDimension('3d')}
              >
                3D
              </button>
            </div>
          </div>

          <div className="dt-panel__row">
            <span className="dt-panel__label">Fidelity</span>
            <div className="dt-panel__seg dt-panel__seg--wide">
              {FIDELITY.map((f) => (
                <button
                  key={f.id}
                  type="button"
                  className={cityFidelity === f.id ? 'is-on' : ''}
                  title={f.hint}
                  onClick={() => onFidelity(f.id)}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="dt-panel__row">
            <span className="dt-panel__label">Light</span>
            <div className="dt-panel__seg dt-panel__seg--wide">
              {PERIODS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  className={dayPeriod === p.id ? 'is-on' : ''}
                  onClick={() => applyDayPeriod(p.id)}
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="dt-panel__chips">
            {LAYER_KEYS.map((l) => (
              <button
                key={l.key}
                type="button"
                className={`dt-chip${twinLayers?.[l.key] ? ' is-on' : ''}`}
                onClick={() => onLayerToggle(l.key)}
              >
                {l.label}
              </button>
            ))}
          </div>

          <div className="dt-panel__fly">
            <button type="button" onClick={onFlyHotspot}>Fly hotspot</button>
            <button type="button" onClick={onFlyStation}>Fly station</button>
          </div>

          <div className="dt-panel__status">
            <div><strong>Buildings:</strong> {kindLabel}</div>
            <div>
              <strong>Engine:</strong> {twinStatus?.engine === 'cesium' ? 'CesiumJS' : 'MapLibre'}
            </div>
            <div>
              <strong>Data:</strong>{' '}
              {twinStatus?.tilesActive
                ? 'REAL photoreal mesh (Google) · AQI from Urban Reality APIs'
                : 'REAL OSM / globe · AQI from Urban Reality APIs'}
            </div>
            {!HAS_GOOGLE_MAPS_3D_KEY && (
              <div className="dt-panel__hint">
                Add VITE_GOOGLE_MAPS_API_KEY (Map Tiles API) for photorealistic buildings, trees, and terrain mesh.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
});

export default DigitalTwinPanel;

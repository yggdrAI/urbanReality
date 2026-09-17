/**
 * AQI-mode layer tray — rendered inside the bottom-left Layers FAB panel.
 * Keeps NASA stubble-burning / fire controls out of the crowded bottom-right dock.
 */
import { memo, useEffect } from 'react';
import useMapStore from '../store/useMapStore';

const TOGGLES = [
  {
    id: 'stations',
    label: 'AQI Stations',
    hint: 'CPCB / CAMS markers',
    get: (s) => s.aqiMapShowStations !== false,
    set: (v) => useMapStore.getState().setAqiMapShowStations(v),
  },
  {
    id: 'heatmap',
    label: 'AQI Heatmap',
    hint: 'Predicted surface',
    get: (s) => s.aqiMapShowHeatmap !== false,
    set: (v) => useMapStore.getState().setAqiMapShowHeatmap(v),
  },
  {
    id: 'hex',
    label: 'Hex AQI Surface',
    hint: 'H3 spatial cells · mean AQI',
    get: (s) => !!s.aqiMapShowHexSurface,
    set: (v) => useMapStore.getState().setAqiMapShowHexSurface(v),
  },
  {
    id: 'hex3d',
    label: '3D Hexes',
    hint: 'Extrude hex height by AQI',
    get: (s) => !!s.aqiMapShowHex3d,
    set: (v) => useMapStore.getState().setAqiMapShowHex3d(v),
  },
  {
    id: 'nasaFire',
    label: 'NASA Stubble Burning',
    hint: 'VIIRS fires · potential crop-residue',
    accent: true,
    get: (s) => !!s.aqiMapShowNasaFire,
    set: (v) => useMapStore.getState().setAqiMapShowNasaFire(v),
  },
  {
    id: 'aerosol',
    label: 'Smoke / Aerosol',
    hint: 'NASA AI / AOD proxy',
    get: (s) => !!s.aqiMapShowSmokeAerosol,
    set: (v) => useMapStore.getState().setAqiMapShowSmokeAerosol(v),
  },
  {
    id: 'wind',
    label: 'Wind Transport',
    hint: 'Estimated transport direction',
    get: (s) => !!s.aqiMapShowWindTransport,
    set: (v) => useMapStore.getState().setAqiMapShowWindTransport(v),
  },
  {
    id: 'influence',
    label: 'Fire Influence',
    hint: 'Station-level estimated influence',
    get: (s) => !!s.aqiMapShowFireInfluence,
    set: (v) => useMapStore.getState().setAqiMapShowFireInfluence(v),
  },
];

const AqiLayersPanel = memo(function AqiLayersPanel() {
  useEffect(() => {
    if (typeof window !== 'undefined') {
      window.__UR_MAP_STORE__ = useMapStore;
    }
  }, []);

  const fireCount = useMapStore((s) => s.aqiFireDetectionCount);
  const fireStatus = useMapStore((s) => s.aqiFireLoadStatus);
  const nasaOn = useMapStore((s) => !!s.aqiMapShowNasaFire);
  const stationsOn = useMapStore((s) => s.aqiMapShowStations !== false);
  const heatmapOn = useMapStore((s) => s.aqiMapShowHeatmap !== false);
  const hexOn = useMapStore((s) => !!s.aqiMapShowHexSurface);
  const hex3dOn = useMapStore((s) => !!s.aqiMapShowHex3d);
  const aerosolOn = useMapStore((s) => !!s.aqiMapShowSmokeAerosol);
  const windOn = useMapStore((s) => !!s.aqiMapShowWindTransport);
  const influenceOn = useMapStore((s) => !!s.aqiMapShowFireInfluence);

  const onById = {
    stations: stationsOn,
    heatmap: heatmapOn,
    hex: hexOn,
    hex3d: hex3dOn,
    nasaFire: nasaOn,
    aerosol: aerosolOn,
    wind: windOn,
    influence: influenceOn,
  };

  return (
    <div className="aqi-layers-panel" role="group" aria-label="AQI map layers">
      <div className="aqi-layers-panel__title">AQI · NASA FIRE</div>
      <div className="aqi-layers-panel__list">
        {TOGGLES.map((t) => {
          const on = !!onById[t.id];
          return (
            <button
              key={t.id}
              type="button"
              className={`aqi-layers-panel__row${on ? ' is-on' : ''}${t.accent ? ' is-accent' : ''}`}
              aria-label={t.label}
              aria-pressed={on}
              data-layer-id={t.id}
              onPointerDown={(e) => {
                // Prevent Layers FAB outside-click from treating this as a map click.
                e.stopPropagation();
              }}
              onClick={(e) => {
                e.preventDefault();
                e.stopPropagation();
                document.documentElement.dataset.aqiLastLayer = t.id;
                t.set(!on);
              }}
            >
              <span className="aqi-layers-panel__dot" aria-hidden="true" />
              <span className="aqi-layers-panel__text">
                <span className="aqi-layers-panel__label">{t.label}</span>
                <span className="aqi-layers-panel__hint">{t.hint}</span>
              </span>
            </button>
          );
        })}
      </div>

      {nasaOn && (
        <div className="aqi-layers-panel__legend" aria-label="NASA VIIRS fire legend">
          <div className="aqi-layers-panel__legend-title">NASA VIIRS · Potential Crop-Residue</div>
          <div className="aqi-layers-panel__frp">
            <span><i style={{ background: '#fdba74' }} /> Low FRP</span>
            <span><i style={{ background: '#f97316' }} /> Med</span>
            <span><i style={{ background: '#dc2626' }} /> High</span>
          </div>
          <div className="aqi-layers-panel__status">
            {fireStatus === 'loading' && 'Loading FIRMS detections…'}
            {fireStatus === 'ready' && `${fireCount ?? 0} satellite fire detections`}
            {fireStatus === 'empty' && 'No detections in the current window (try Influence / Wind still)'}
            {fireStatus === 'error' && 'FIRMS unavailable — check API key / network'}
            {(!fireStatus || fireStatus === 'idle') && 'Loading FIRMS detections…'}
          </div>
          <div className="aqi-layers-panel__note">
            Estimated influence — not confirmed stubble burning
          </div>
        </div>
      )}
    </div>
  );
});

export default AqiLayersPanel;

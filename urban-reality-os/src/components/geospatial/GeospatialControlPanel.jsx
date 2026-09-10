import React, { useEffect, useState } from 'react';
import useMapStore from '../../store/useMapStore';
import { DECK_ANALYTICS_LAYERS } from '../../constants/geospatialConstants';
import DeckGLEngine from '../../engines/analytics/DeckGLEngine';
import RoutingEngine from '../../engines/RoutingEngine';
import DrawEngine from '../../engines/DrawEngine';
import GeospatialBootstrap from '../../engines/GeospatialBootstrap';
import { MAP_CONFIG } from '../../constants/mapConstants';
import DrawToolbar from './DrawToolbar';
import SimulationTimeline from './SimulationTimeline';

const ANALYTICS_OPTIONS = [
  { key: DECK_ANALYTICS_LAYERS.SIMULATION_OUTPUT, label: 'Simulation Output' },
  { key: DECK_ANALYTICS_LAYERS.POPULATION_DENSITY, label: 'Population Density' },
  { key: DECK_ANALYTICS_LAYERS.FLOOD_ZONES, label: 'Flood Zones' },
  { key: DECK_ANALYTICS_LAYERS.TRAFFIC_FLOWS, label: 'Traffic Flows' },
  { key: DECK_ANALYTICS_LAYERS.AFFECTED_ROADS, label: 'Affected Roads' },
  { key: DECK_ANALYTICS_LAYERS.CRITICAL_INFRASTRUCTURE, label: 'Critical Infrastructure' },
  { key: DECK_ANALYTICS_LAYERS.EMERGENCY_ROUTES, label: 'Emergency Routes' },
  { key: DECK_ANALYTICS_LAYERS.RISK_HEATMAPS, label: 'Risk Heatmaps' },
  { key: DECK_ANALYTICS_LAYERS.BUILDINGS_3D, label: '3D Buildings' },
];

export default function GeospatialControlPanel() {
  const mapReady = useMapStore((s) => s.mapReady);
  const [open, setOpen] = useState(false);
  const [bootstrapped, setBootstrapped] = useState(false);
  const analyticsLayers = useMapStore((s) => s.geo.analyticsLayers);
  const toggleAnalyticsLayer = useMapStore((s) => s.toggleAnalyticsLayer);
  const contoursEnabled = useMapStore((s) => s.geo.contoursEnabled);
  const setContoursEnabled = useMapStore((s) => s.setContoursEnabled);
  const setDrawnFeatures = useMapStore((s) => s.setDrawnFeatures);
  const setTerrainSample = useMapStore((s) => s.setTerrainSample);
  const setRoutingState = useMapStore((s) => s.setRoutingState);
  const [routeMode, setRouteMode] = useState('normal');

  useEffect(() => {
    if (!open || !mapReady || bootstrapped) return;
    const ok = GeospatialBootstrap.ensureAnalytics(undefined, { analyticsLayers });
    GeospatialBootstrap.ensureDraw(undefined, {
      onChange: (collection) => setDrawnFeatures(collection),
    });
    GeospatialBootstrap.ensureContours(undefined, contoursEnabled);
    GeospatialBootstrap.sampleTerrain().then(setTerrainSample).catch(() => {});
    if (ok) setBootstrapped(true);
  }, [open, mapReady, bootstrapped, analyticsLayers, contoursEnabled, setDrawnFeatures, setTerrainSample]);

  const handleToggleLayer = (key) => {
    if (!GeospatialBootstrap.ensureAnalytics(undefined, { analyticsLayers })) return;
    toggleAnalyticsLayer(key);
    const next = { ...analyticsLayers, [key]: !analyticsLayers[key] };
    DeckGLEngine.setLayerVisibility(next);
  };

  const handleRouteTest = () => {
    if (!GeospatialBootstrap.ensureAnalytics(undefined, { analyticsLayers })) return;
    const [centerLng, centerLat] = MAP_CONFIG.center;
    const result = RoutingEngine.calculateRoute(
      { lng: centerLng - 0.04, lat: centerLat },
      { lng: centerLng + 0.04, lat: centerLat + 0.02 },
      { mode: routeMode },
    );
    setRoutingState({
      activeRoute: result.route,
      alternativeRoutes: result.alternatives,
      mode: routeMode,
    });
    if (result.route) {
      DeckGLEngine.setLayerData(DECK_ANALYTICS_LAYERS.EMERGENCY_ROUTES, {
        type: 'FeatureCollection',
        features: [result.route, ...(result.alternatives || [])],
      });
      DeckGLEngine.setLayerVisibility({ ...analyticsLayers, emergencyRoutes: true });
    }
  };

  return (
    <div style={{
      position: 'fixed',
      top: 14,
      right: 14,
      zIndex: 22,
      display: 'flex',
      flexDirection: 'column',
      alignItems: 'flex-end',
      gap: 8,
      pointerEvents: 'auto',
    }}
    >
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        style={{
          padding: '8px 14px',
          borderRadius: 999,
          border: '1px solid rgba(148,163,184,0.24)',
          background: open ? 'rgba(59,130,246,0.32)' : 'rgba(15,23,42,0.82)',
          color: '#f8fafc',
          cursor: 'pointer',
          fontSize: 12,
          fontWeight: 700,
          backdropFilter: 'blur(12px)',
        }}
      >
        {open ? 'Hide Map Tools' : 'Map Tools'}
      </button>

      {open && (
        <div style={{
          display: 'flex',
          flexDirection: 'column',
          gap: 10,
          width: 'min(380px, calc(100vw - 28px))',
          maxHeight: 'calc(100vh - 80px)',
          overflowY: 'auto',
        }}
        >
          <Panel title="Draw Tools">
            <DrawToolbar onRequireDraw={() => {
              GeospatialBootstrap.ensureDraw(undefined, {
                onChange: (collection) => setDrawnFeatures(collection),
              });
            }}
            />
          </Panel>

          <Panel title="deck.gl Analytics">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {ANALYTICS_OPTIONS.map((option) => (
                <ToggleChip
                  key={option.key}
                  label={option.label}
                  active={!!analyticsLayers[option.key]}
                  onClick={() => handleToggleLayer(option.key)}
                />
              ))}
            </div>
          </Panel>

          <Panel title="Terrain Contours">
            <ToggleChip
              label={contoursEnabled ? 'Contours On' : 'Contours Off'}
              active={contoursEnabled}
              onClick={() => {
                setContoursEnabled(!contoursEnabled);
                GeospatialBootstrap.ensureContours(undefined, !contoursEnabled);
              }}
            />
          </Panel>

          <Panel title="Routing">
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
              {['normal', 'emergency', 'evacuation'].map((mode) => (
                <ToggleChip
                  key={mode}
                  label={mode}
                  active={routeMode === mode}
                  onClick={() => setRouteMode(mode)}
                />
              ))}
            </div>
            <button type="button" onClick={handleRouteTest} style={actionBtnStyle}>
              Calculate test route
            </button>
          </Panel>

          <SimulationTimeline />
        </div>
      )}
    </div>
  );
}

function Panel({ title, children }) {
  return (
    <div style={{
      padding: '12px 14px',
      borderRadius: 14,
      background: 'rgba(15,23,42,0.88)',
      border: '1px solid rgba(148,163,184,0.16)',
      color: '#f8fafc',
      backdropFilter: 'blur(12px)',
    }}
    >
      <div style={{ fontSize: 11, letterSpacing: '0.12em', textTransform: 'uppercase', color: '#94a3b8', marginBottom: 10 }}>
        {title}
      </div>
      {children}
    </div>
  );
}

function ToggleChip({ label, active, onClick }) {
  return (
    <button
      type="button"
      onClick={onClick}
      style={{
        padding: '6px 10px',
        borderRadius: 999,
        border: '1px solid rgba(148,163,184,0.24)',
        background: active ? 'rgba(59,130,246,0.28)' : 'rgba(30,41,59,0.72)',
        color: '#f8fafc',
        cursor: 'pointer',
        fontSize: 12,
      }}
    >
      {label}
    </button>
  );
}

const actionBtnStyle = {
  width: '100%',
  padding: '8px 10px',
  borderRadius: 10,
  border: '1px solid rgba(96,165,250,0.35)',
  background: 'rgba(30,64,175,0.35)',
  color: '#dbeafe',
  cursor: 'pointer',
};

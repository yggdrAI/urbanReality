import { memo, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import useMapStore from '../store/useMapStore';
import EventBus from '../core/EventBus';
import './CityOperatingSystem.css';

const OVERLAYS = [
  { key: 'traffic', label: 'Traffic', signal: 'Mobility stress', color: '#38bdf8' },
  { key: 'floodDepth', label: 'Flood', signal: 'Water exposure', color: '#22d3ee' },
  { key: 'aqi', label: 'AQI', signal: 'Air quality', color: '#f97316' },
  { key: 'heat', label: 'Heat', signal: 'Thermal load', color: '#ef4444', terrain: true },
  { key: 'greenCover', label: 'Green', signal: 'Canopy cover', color: '#22c55e', terrain: true },
  { key: 'hospitals', label: 'Health', signal: 'Response radius', color: '#fb7185' },
];

const AI_ACTIONS = [
  'Best hospital site',
  'Predict 2035 congestion',
  'Reduce pollution 20%',
  'Find flood-safe housing',
];

function deriveCityMetrics({ impactData, demographics, urbanAnalysis, simulationState, year, cityGame }) {
  const simPop = cityGame?.population;
  const population = simPop > 0
    ? simPop
    : (demographics?.population || urbanAnalysis?.population || 1240000);

  const happiness = cityGame?.happiness;
  const treasury = cityGame?.treasury;

  const gdp = treasury != null
    ? Math.max(0.5, treasury / 100000)
    : (impactData?.economicLoss == null
      ? 8.4
      : Math.max(0.8, 10 - Number(impactData.economicLoss || 0) / 100000000));

  const flood = simulationState?.waterLevel
    ? Math.min(96, Math.round(Number(simulationState.waterLevel || 0) * 9))
    : Math.round((impactData?.floodRisk || 0.34) * 100);

  const mobility = Math.max(38, Math.min(98,
    happiness != null
      ? Math.round(happiness * 0.85 + (100 - flood) * 0.1)
      : 82 - Math.round((impactData?.traffic || 0.22) * 38),
  ));

  const livability = happiness != null
    ? happiness
    : Math.max(42, Math.min(99, Math.round(76 + (year - 2024) * 0.32 - flood * 0.08)));

  return {
    population,
    mobility,
    livability,
    flood,
    economy: Math.round(gdp * 10) / 10,
  };
}

const CityOperatingSystem = memo(function CityOperatingSystem({
  appMode,
  layers,
  setLayers,
  mapStyle,
  setMapStyle,
  terrainSubLayers,
  year,
  impactData,
  demographics,
  urbanAnalysis,
  simulationState,
  mapReady,
  onFlyThrough,
  flyThroughActive,
}) {
  const [assistantPrompt, setAssistantPrompt] = useState('Best hospital site');
  const setTerrainSubLayers = useMapStore((s) => s.setTerrainSubLayers);
  const setAppMode = useMapStore((s) => s.setAppMode);
  const setActivePanel = useMapStore((s) => s.setActivePanel);
  const setNotification = useMapStore((s) => s.setNotification);
  const setAqiMode = useMapStore((s) => s.setAqiMode);
  const cityGame = useMapStore((s) => s.cityGame);

  const metrics = useMemo(
    () => deriveCityMetrics({ impactData, demographics, urbanAnalysis, simulationState, year, cityGame }),
    [impactData, demographics, urbanAnalysis, simulationState, year, cityGame],
  );

  if (appMode !== 'simulation') return null;

  const toggleOverlay = (overlay) => {
    if (overlay.terrain) {
      setTerrainSubLayers((prev) => ({ ...prev, [overlay.key]: !prev?.[overlay.key] }));
      if (mapStyle !== 'terrain') setMapStyle('terrain');
      return;
    }
    // AQI rail enters the dedicated forecast workspace (not only the layer toggle).
    if (overlay.key === 'aqi') {
      const next = !layers?.aqi;
      setLayers((prev) => ({ ...prev, aqi: next }));
      setAqiMode(next);
      return;
    }
    setLayers((prev) => ({ ...prev, [overlay.key]: !prev?.[overlay.key] }));
  };

  const runAssistant = (prompt) => {
    setAssistantPrompt(prompt);
    setAppMode('planning');
    setActivePanel(prompt.includes('congestion') ? 'traffic' : prompt.includes('hospital') ? 'facility' : 'terrain');
    setNotification(`AI planning model queued: ${prompt}`);
  };

  return (
    <div className="city-os-shell" aria-label="Urban planning operating system">
      <motion.section
        className="city-os-topbar"
        initial={{ opacity: 0, y: -16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35 }}
      >
        <div className="city-os-brand">
          <span className="city-os-status-dot" />
          <div>
            <strong>Urban Reality OS</strong>
            <span>Digital twin command layer</span>
          </div>
        </div>

        <div className="city-os-metrics">
          <Metric
            label="Population"
            value={metrics.population >= 1000000
              ? `${(metrics.population / 1000000).toFixed(2)}M`
              : metrics.population.toLocaleString()}
          />
          <Metric label="Mobility" value={`${metrics.mobility}%`} tone="blue" />
          <Metric label="Livability" value={`${metrics.livability}%`} tone="green" />
        </div>

        <div className="city-os-camera">
          {['Drone', 'Orbit', 'Street', 'Auto'].map((mode) => (
            <button
              key={mode}
              type="button"
              className={mode === 'Auto' && flyThroughActive ? 'is-active' : ''}
              disabled={!mapReady && mode === 'Auto'}
              onClick={() => {
                if (mode === 'Auto') onFlyThrough?.();
                else {
                  const modeKey = mode.toLowerCase();
                  EventBus.emit('camera:mode', { mode: modeKey });
                  setNotification(`${mode} camera engaged`);
                }
              }}
            >
              {mode}
            </button>
          ))}
        </div>
      </motion.section>

      <motion.aside
        className="city-os-overlay-rail"
        initial={{ opacity: 0, x: -14 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ delay: 0.08, duration: 0.32 }}
      >
        {OVERLAYS.map((overlay) => {
          const active = overlay.terrain ? terrainSubLayers?.[overlay.key] : layers?.[overlay.key];
          return (
            <button
              key={overlay.key}
              type="button"
              className={active ? 'is-active' : ''}
              onClick={() => toggleOverlay(overlay)}
              title={`${overlay.label}: ${overlay.signal}`}
              style={{ '--layer-color': overlay.color }}
            >
              <span className="city-os-layer-swatch" />
              <span>
                <strong>{overlay.label}</strong>
                <small>{overlay.signal}</small>
              </span>
            </button>
          );
        })}
      </motion.aside>

      <motion.section
        className="city-os-ai-card"
        initial={{ opacity: 0, x: 18 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ delay: 0.12, duration: 0.32 }}
      >
        <div className="city-os-section-title">AI Planning Engine</div>
        <h3>{assistantPrompt}</h3>
        <p>
          Recommended action: highlight feasible parcels, simulate network stress, and compare
          capital cost against long-term resilience.
        </p>
        <div className="city-os-confidence">
          <span>Confidence</span>
          <strong>91%</strong>
          <div><i style={{ width: '91%' }} /></div>
        </div>
        <div className="city-os-ai-actions">
          {AI_ACTIONS.map((prompt) => (
            <button
              key={prompt}
              type="button"
              className={assistantPrompt === prompt ? 'is-active' : ''}
              onClick={() => runAssistant(prompt)}
            >
              {prompt}
            </button>
          ))}
        </div>
      </motion.section>
    </div>
  );
});

function Metric({ label, value, tone = 'cyan' }) {
  return (
    <div className={`city-os-metric tone-${tone}`}>
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

export default CityOperatingSystem;

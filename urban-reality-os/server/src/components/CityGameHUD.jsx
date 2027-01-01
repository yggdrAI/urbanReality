import { memo, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import EventBus from '../core/EventBus';
import useMapStore from '../store/useMapStore';
import {
  CommandBus,
  startSimulationCommand,
  pauseSimulationCommand,
} from '../simulation/index.js';
import './CityGameHUD.css';

const SPEEDS = [
  { id: 'paused', label: '⏸', title: 'Pause' },
  { id: 'slow', label: '▶', title: 'Slow' },
  { id: 'normal', label: '▶▶', title: 'Normal' },
  { id: 'fast', label: '▶▶▶', title: 'Fast' },
  { id: 'ultra', label: '⚡', title: 'Ultra' },
];

function DemandBar({ label, value, color }) {
  const pct = Math.round((value || 0) * 100);
  return (
    <div className="city-hud-demand">
      <div className="city-hud-demand-head">
        <span>{label}</span>
        <span>{pct}%</span>
      </div>
      <div className="city-hud-demand-track">
        <motion.div
          className="city-hud-demand-fill"
          style={{ background: color }}
          initial={false}
          animate={{ width: `${pct}%` }}
          transition={{ type: 'spring', stiffness: 120, damping: 18 }}
        />
      </div>
    </div>
  );
}

const CityGameHUD = memo(function CityGameHUD({ cityEngine, appMode }) {
  const [snap, setSnap] = useState(() => cityEngine?.getSnapshot?.() || {});
  const cityGame = useMapStore((s) => s.cityGame);
  const setCityGame = useMapStore((s) => s.setCityGame);
  const setSimulationSpeed = useMapStore((s) => s.setSimulationSpeed);

  useEffect(() => {
    // Re-bind debug handles + interaction deps after HMR / late mount
    import('../simulation/index.js').then((mod) => {
      mod.bootstrapSimulationCore({
        buildEngine: cityEngine?._state?.buildEngine,
        cityEngine,
      });
      mod.SimulationInteraction?.setDeps?.({
        cityEngine,
        buildEngine: cityEngine?._state?.buildEngine,
      });
    }).catch(() => {});
  }, [cityEngine]);

  useEffect(() => {
    if (!cityEngine) return undefined;

    const onTick = (data) => setSnap(data);
    const onDemand = (data) => setSnap((prev) => ({ ...prev, demand: data.demand }));

    EventBus.on('city:tick', onTick);
    EventBus.on('zoning:demand-updated', onDemand);

    setSnap(cityEngine.getSnapshot());

    return () => {
      EventBus.off('city:tick', onTick);
      EventBus.off('zoning:demand-updated', onDemand);
    };
  }, [cityEngine]);

  if (appMode !== 'simulation' || !cityEngine) return null;

  const demand = snap.demand || cityGame.demand;
  const economy = snap.economy || {};
  const timeStr = `${String(Math.floor(snap.time || 8)).padStart(2, '0')}:00`;
  const speed = snap.speed || cityGame.speed || 'normal';

  const setSpeed = (id) => {
    setSimulationSpeed(id);
    if (id === 'paused') {
      CommandBus.dispatch(pauseSimulationCommand(), { cityEngine });
      return;
    }
    CommandBus.dispatch(startSimulationCommand({ speed: id }), { cityEngine });
  };

  const toggleOverlay = (key) => {
    setCityGame((g) => ({ ...g, [key]: !g[key] }));
    EventBus.emit('city:overlay-toggle', {
      services: key === 'showServiceCoverage' ? !cityGame.showServiceCoverage : cityGame.showServiceCoverage,
      utilities: key === 'showUtilityGrid' ? !cityGame.showUtilityGrid : cityGame.showUtilityGrid,
    });
  };

  return (
    <div className="city-hud-shell" aria-label="City simulation HUD">
      <motion.div
        className="city-hud-panel city-hud-time"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
      >
        <div className="city-hud-day">Day {snap.day || 1}</div>
        <div className="city-hud-clock">{timeStr}</div>
        <div className="city-hud-speeds">
          {SPEEDS.map((s) => (
            <button
              key={s.id}
              type="button"
              className={speed === s.id ? 'is-active' : ''}
              title={s.title}
              onClick={() => setSpeed(s.id)}
            >
              {s.label}
            </button>
          ))}
        </div>
      </motion.div>

      <motion.div
        className="city-hud-panel city-hud-economy"
        initial={{ opacity: 0, x: -12 }}
        animate={{ opacity: 1, x: 0 }}
      >
        <div className="city-hud-stat">
          <span>Population</span>
          <strong>{(snap.population || 0).toLocaleString()}</strong>
        </div>
        <div className="city-hud-stat">
          <span>Treasury</span>
          <strong>${(economy.treasury || 0).toLocaleString()}</strong>
        </div>
        <div className="city-hud-stat">
          <span>Happiness</span>
          <strong>{snap.happiness || 72}%</strong>
        </div>
        <div className="city-hud-stat subtle">
          <span>Income / Expense</span>
          <strong>
            +${(economy.income || 0).toLocaleString()} / -${(economy.expenses || 0).toLocaleString()}
          </strong>
        </div>
      </motion.div>

      <motion.div
        className="city-hud-panel city-hud-demand-panel"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.05 }}
      >
        <div className="city-hud-panel-title">RCI Demand</div>
        <DemandBar label="Residential" value={demand.residential} color="#4ade80" />
        <DemandBar label="Commercial" value={demand.commercial} color="#38bdf8" />
        <DemandBar label="Industrial" value={demand.industrial} color="#94a3b8" />
        {(snap.construction?.activeSites || 0) > 0 && (
          <div className="city-hud-construction">
            🏗 {snap.construction.activeSites} building{snap.construction.activeSites > 1 ? 's' : ''} under construction
          </div>
        )}
      </motion.div>

      <div className="city-hud-overlays">
        <button
          type="button"
          className={cityGame.showServiceCoverage ? 'is-active' : ''}
          onClick={() => toggleOverlay('showServiceCoverage')}
        >
          Service coverage
        </button>
        <button
          type="button"
          className={cityGame.showUtilityGrid ? 'is-active' : ''}
          onClick={() => toggleOverlay('showUtilityGrid')}
        >
          Utility grid
        </button>
      </div>
    </div>
  );
});

export default CityGameHUD;

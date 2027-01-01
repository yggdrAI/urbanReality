import ModeSwitcher from './ModeSwitcher.jsx';
import KPIBar from './KPIBar.jsx';
import { useWorldRevision } from './useWorldRevision.js';
import WorldState from '../../simulation/WorldState.js';

function clockLabel(clock) {
  if (!clock) return '—';
  const h = String(Math.floor(clock.hour ?? 0)).padStart(2, '0');
  const m = String(Math.floor(clock.minute ?? 0)).padStart(2, '0');
  return `${clock.year || 2026} · Day ${clock.day || 1} · ${h}:${m}`;
}

function speedLabel(clock, running) {
  if (!running || clock?.paused) return 'Paused';
  const s = Number(clock?.speed) || 1;
  return `${s}×`;
}

export default function CommandBar({ mode, onModeChange }) {
  useWorldRevision();
  const snap = WorldState.getSnapshot();
  const clock = snap.simulation?.clock;
  const running = Boolean(snap.simulation?.running);
  const scenario = snap.scenarioId || 'baseline';

  return (
    <header className="sim-command-bar" role="banner">
      <div className="sim-command-bar__row">
        <div className="os-sim-title">Simulation <small>Illustrative</small></div>
        <ModeSwitcher mode={mode} onChange={onModeChange} />

        <div className="sim-command-bar__meta">
          <span className="sim-chip" title="Active scenario">{scenario}</span>
          <span className="sim-chip sim-chip--mono">{clockLabel(clock)}</span>
          <span className={`sim-chip ${running ? 'is-live' : ''}`}>{speedLabel(clock, running)}</span>
        </div>
      </div>
      <details className="os-metrics"><summary>City metrics</summary><KPIBar /></details>
    </header>
  );
}

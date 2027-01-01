import { useEffect, useState } from 'react';
import ScenarioRegistry from '../../simulation/scenarios/ScenarioRegistry.js';
import FloatingPanel from './FloatingPanel.jsx';

/**
 * Real scenario panel — fork / activate / compare via ScenarioRegistry.
 */
export default function ScenarioPanel({ visible, onClose }) {
  const [list, setList] = useState(() => ScenarioRegistry.list());
  const [activeId, setActiveId] = useState(() => ScenarioRegistry.getActiveId());
  const [compare, setCompare] = useState(null);
  const [msg, setMsg] = useState(null);

  useEffect(() => {
    ScenarioRegistry.ensureBaseline();
    setList(ScenarioRegistry.list());
    setActiveId(ScenarioRegistry.getActiveId());
    return ScenarioRegistry.subscribe(() => {
      setList(ScenarioRegistry.list());
      setActiveId(ScenarioRegistry.getActiveId());
    });
  }, []);

  if (!visible) return null;

  const fork = () => {
    const r = ScenarioRegistry.fork(ScenarioRegistry.getBaselineId(), {
      name: 'Proposed plan',
      description: 'What-if fork from baseline',
    });
    setMsg(r.ok ? `Forked ${r.scenario.id}` : r.error);
    if (r.ok) ScenarioRegistry.activate(r.scenario.id);
  };

  const activate = (id) => {
    const r = ScenarioRegistry.activate(id);
    setMsg(r.ok ? `Active: ${id}` : r.error);
  };

  const runCompare = () => {
    const forks = list.filter((s) => s.id !== 'baseline');
    const other = forks.find((s) => s.id === activeId)?.id || forks[0]?.id;
    if (!other) {
      setCompare({ available: false, error: 'Fork a scenario first', deltas: {} });
      return;
    }
    setCompare(ScenarioRegistry.compare('baseline', other));
  };

  return (
    <div className="sim-scenario-panel">
      <FloatingPanel title="Scenarios" subtitle="Isolated what-if states" size="md" onClose={onClose}>
        <ul className="sim-scenario-list">
          {list.map((s) => (
            <li key={s.id} className={s.id === activeId ? 'is-active' : ''}>
              <button type="button" className="sim-btn sim-btn--ghost" onClick={() => activate(s.id)}>
                <strong>{s.name}</strong>
              </button>
              <span>{s.description || s.id}{s.protected ? ' · protected' : ''}</span>
            </li>
          ))}
        </ul>

        <div className="sim-scenario-actions">
          <button type="button" className="sim-btn sim-btn--primary" onClick={fork}>
            Fork baseline
          </button>
          <button type="button" className="sim-btn" onClick={runCompare}>
            Compare vs baseline
          </button>
          <button
            type="button"
            className="sim-btn"
            onClick={() => ScenarioRegistry.saveActive()}
          >
            Save active
          </button>
        </div>

        {compare && (
          <div className="sim-insp-block">
            <div className="sim-insp-label">
              {compare.available ? `${compare.a?.name} vs ${compare.b?.name}` : 'Comparison'}
            </div>
            {!compare.available && <p className="sim-empty">{compare.error}</p>}
            {compare.available && (
              <table className="sim-cmp-table">
                <thead>
                  <tr>
                    <th>Metric</th>
                    <th>Baseline</th>
                    <th>Other</th>
                    <th>Δ</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(compare.deltas || {}).map(([k, d]) => (
                    <tr key={k}>
                      <td>{k}</td>
                      <td>{d.available ? d.a : '—'}</td>
                      <td>{d.available ? d.b : '—'}</td>
                      <td>{d.available ? d.delta : 'Model unavailable'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        )}

        {msg && <p className="sim-hint">{msg}</p>}
        <p className="sim-empty">
          Baseline is never deleted. Forks inherit a snapshot; edits stay in the active scenario.
        </p>
      </FloatingPanel>
    </div>
  );
}

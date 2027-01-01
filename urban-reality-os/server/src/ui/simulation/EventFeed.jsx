import WorldState from '../../simulation/WorldState.js';
import FloatingPanel from './FloatingPanel.jsx';
import { useWorldEvents } from './useWorldRevision.js';

function formatEvent(ev) {
  const t = ev?.type || 'EVENT';
  const p = ev?.payload || {};
  if (t === 'ASSET_PLACED') return `Asset placed · ${p.type || p.id || ''}`.trim();
  if (t === 'ASSET_REMOVED') return `Asset removed · ${p.id || ''}`.trim();
  if (t === 'ZONE_PAINTED') return `Zone painted · ${p.zoneType || ''}`.trim();
  if (t === 'SIMULATION_STARTED') return 'Simulation started';
  if (t === 'SIMULATION_PAUSED') return 'Simulation paused';
  return t.replace(/_/g, ' ');
}

export default function EventFeed({ visible, onClose }) {
  const events = useWorldEvents();

  if (!visible) return null;

  const recent = [...events].slice(-12).reverse();

  return (
    <div className="sim-event-feed">
      <FloatingPanel title="Events" subtitle="WorldState stream" size="sm" onClose={onClose}>
        {recent.length === 0 ? (
          <p className="sim-empty">No events yet. Place assets or run the simulation.</p>
        ) : (
          <ul className="sim-event-list">
            {recent.map((ev, i) => (
              <li key={`${ev.type}-${ev.at || i}-${i}`}>
                <span className="sim-event-list__time">
                  {ev.at ? new Date(ev.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) : '—'}
                </span>
                <span>{formatEvent(ev)}</span>
              </li>
            ))}
          </ul>
        )}
      </FloatingPanel>
    </div>
  );
}

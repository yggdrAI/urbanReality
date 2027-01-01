import KPIRegistry from '../../simulation/kpi/KPIRegistry.js';
import WorldState from '../../simulation/WorldState.js';
import { useWorldRevision } from './useWorldRevision.js';

function formatBudget(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  if (Math.abs(n) >= 1e7) return `₹${(n / 1e7).toFixed(1)}Cr`;
  if (Math.abs(n) >= 1e5) return `₹${(n / 1e5).toFixed(1)}L`;
  if (Math.abs(n) >= 1e3) return `₹${Math.round(n / 1e3)}K`;
  return `₹${Math.round(n)}`;
}

function formatPop(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${Math.round(n / 1e3)}K`;
  return String(Math.round(n));
}

/**
 * KPI strip — values only from KPIRegistry / WorldState mirrors.
 */
export default function KPIBar() {
  useWorldRevision();

  const population = KPIRegistry.get('population');
  const budget = KPIRegistry.get('budget');
  const assets = KPIRegistry.get('assetCount');
  const day = KPIRegistry.get('simulationDay');
  const city = WorldState.getSnapshot().cityGame || {};
  const demand = city.demand || {};

  const mobility = Number.isFinite(Number(demand.commercial))
    ? `${Math.round(Number(demand.commercial) * 100)}%`
    : null;
  const livability = Number.isFinite(Number(demand.residential))
    ? `${Math.round(Number(demand.residential) * 100)}%`
    : null;

  const cells = [
    {
      label: 'Population',
      value: population.available ? formatPop(population.value) : '—',
      available: population.available,
    },
    {
      label: 'Mobility',
      value: mobility ?? 'Model unavailable',
      available: Boolean(mobility),
    },
    {
      label: 'Livability',
      value: livability ?? 'Model unavailable',
      available: Boolean(livability),
    },
    {
      label: 'Budget',
      value: budget.available ? formatBudget(budget.value) : 'Model unavailable',
      available: budget.available,
    },
    {
      label: 'Assets',
      value: assets.available ? String(assets.value) : '—',
      available: assets.available,
    },
  ];

  return (
    <div className="sim-kpi-bar" aria-label="City KPIs">
      {cells.filter(c=>c.available).map((c) => (
        <div key={c.label} className={`sim-kpi ${c.available ? '' : 'is-muted'}`}>
          <span className="sim-kpi__label">{c.label}</span>
          <span className="sim-kpi__value">{c.value}</span>
        </div>
      ))}
      {cells.some(c=>!c.available)&&<small>Partial model coverage</small>}
      {day.available && (
        <div className="sim-kpi is-muted">
          <span className="sim-kpi__label">Sim day</span>
          <span className="sim-kpi__value">{day.value}</span>
        </div>
      )}
    </div>
  );
}

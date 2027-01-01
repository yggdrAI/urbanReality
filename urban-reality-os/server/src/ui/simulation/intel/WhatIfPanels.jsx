import { useEffect, useMemo, useState } from 'react';
import CommandBus from '../../../simulation/CommandBus.js';
import { enactPolicyCommand, revokePolicyCommand } from '../../../simulation/commands/IntelligenceCommands.js';
import { runWhatIf } from '../../../simulation/intelligence/scenario.js';
import { POLICIES, POLICY_SCOPES } from '../../../simulation/intelligence/policy.js';
import { TIMELINE_YEARS, CLIMATE_TRENDS } from '../../../simulation/intelligence/timeMachine.js';
import { METRICS } from '../../../simulation/intelligence/zoneModel.js';
import { Assumptions, ChainView, DeltaTable, EvidenceList, Field, Stat, UncertaintyNote, ZoneTarget } from './common.jsx';
import { LimitationsDrawer } from './ProofPanels.jsx';
import { fmtCompact, fmtDelta, fmtMetric, fmtNum, scopeZoneIds, deltaTone } from './format.js';

const DRIVERS = {
  population: { label: 'Population', unit: '%', min: -30, max: 60, step: 5, def: 20 },
  jobs: { label: 'Jobs', unit: '%', min: -30, max: 60, step: 5, def: 20 },
  traffic: { label: 'Traffic demand', unit: '%', min: -30, max: 50, step: 5, def: 10 },
  rainfall: { label: 'Design rainfall intensity', unit: '%', min: 0, max: 100, step: 10, def: 30 },
  heat: { label: 'Heat-day air temperature', unit: '°C', min: 0, max: 5, step: 0.5, def: 2 },
  green: { label: 'Green space added (per zone)', unit: 'ha', min: 0, max: 50, step: 5, def: 20 },
};

const HORIZONS = [2026, 2035, 2050];

function driverSpec(driver, v, base) {
  switch (driver) {
    case 'population': return { changes: { populationPct: v } };
    case 'jobs': return { changes: { jobsPct: v } };
    case 'traffic': return { changes: { modifiers: { trafficDemandMult: 1 + v / 100 } } };
    case 'rainfall': return { changes: { modifiers: { rainfallMult: 1 + v / 100 } } };
    case 'heat': return { changes: {}, env: { heatDay: { airTempC: base.env.heatDay.airTempC + v } } };
    case 'green': return { changes: { greenHa: v } };
    default: return { changes: {} };
  }
}

// ── #5 What-If engine ──────────────────────────────────────────────
export function WhatIfPanel({ hub, revision }) {
  const zoneId = hub.overlay.selectedZoneId;
  const [driver, setDriver] = useState('population');
  const [value, setValue] = useState(DRIVERS.population.def);
  const [radius, setRadius] = useState(2);
  const [cityWide, setCityWide] = useState(false);
  const [horizon, setHorizon] = useState(2026);
  const d = DRIVERS[driver];

  const result = useMemo(() => {
    const base = horizon === 2026 ? hub.getModel() : hub.projectModel(horizon);
    const zoneIds = cityWide ? null : scopeZoneIds(zoneId, radius);
    if (!cityWide && !zoneIds.length) return null;
    const spec = driverSpec(driver, value, base);
    const label = `${d.label} ${value >= 0 && d.unit === '%' ? '+' : ''}${value}${d.unit === '%' ? '%' : ` ${d.unit}`}`;
    return runWhatIf(base, { label, zoneIds, recomputeAccess: false, ...spec });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hub, revision, driver, value, radius, cityWide, horizon, cityWide ? null : zoneId]);

  useEffect(() => {
    const top = result?.chain.filter((c) => c.available && Number.isFinite(c.deltaPct)).sort((a, b) => Math.abs(b.deltaPct) - Math.abs(a.deltaPct))[0];
    const metric = top && METRICS[top.key] ? top.key : 'vc';
    hub.setOverlay({ metric, year: horizon === 2026 ? null : horizon });
    return () => hub.setOverlay({ year: null });
  }, [hub, result, horizon]);

  const rows = result
    ? ['population', 'vc', 'aqiPopWeighted', 'waterStress', 'drainagePressure', 'floodExposedPop', 'heatExposedPop', 'emergencyMinutes', 'powerMW']
      .map((k) => {
        const b = result.before[k];
        const a = result.after[k];
        return { key: k, label: METRICS[k]?.label || (k === 'aqiPopWeighted' ? 'AQI (pop-weighted)' : k), before: b, after: a, deltaPct: Number.isFinite(b) && b ? ((a - b) / Math.abs(b)) * 100 : null, higherIsWorse: k !== 'population', fmt: k === 'aqiPopWeighted' ? (v) => fmtNum(v, 0) : undefined };
      })
      .filter((r) => Number.isFinite(r.before))
    : [];

  return (
    <div className="ui-panel">
      <div className="ui-seg" role="radiogroup" aria-label="Projection year">
        {HORIZONS.map((y) => (
          <button key={y} type="button" role="radio" aria-checked={horizon === y} className={`ui-seg__btn${horizon === y ? ' is-active' : ''}`} onClick={() => setHorizon(y)}>
            {y}{y !== 2026 ? ' (proj.)' : ''}
          </button>
        ))}
      </div>
      <ZoneTarget hub={hub} zoneId={cityWide ? null : zoneId} hint={cityWide ? 'Scope: all NCR zones' : 'Click an area on the map, or run NCR-wide.'} />
      <div className="ui-grid2">
        <Field label="Change">
          <select className="ui-input" value={driver} onChange={(e) => { setDriver(e.target.value); setValue(DRIVERS[e.target.value].def); }}>
            {Object.entries(DRIVERS).map(([k, x]) => <option key={k} value={k}>{x.label}</option>)}
          </select>
        </Field>
        <Field label="Scope">
          <select className="ui-input" value={cityWide ? 'all' : radius} onChange={(e) => { const v = e.target.value; setCityWide(v === 'all'); if (v !== 'all') setRadius(Number(v)); }}>
            <option value={0}>Selected zone</option>
            <option value={2}>Zone + 2 km</option>
            <option value={5}>Zone + 5 km</option>
            <option value="all">All NCR</option>
          </select>
        </Field>
      </div>
      <Field label={`${d.label}: ${value > 0 && d.unit === '%' ? '+' : ''}${value} ${d.unit}`}>
        <input type="range" min={d.min} max={d.max} step={d.step} value={value} onChange={(e) => setValue(Number(e.target.value))} />
      </Field>
      {result && (
        <>
          <p className="sim-hint">{result.scope.zoneCount} zones · baseline {horizon}{horizon !== 2026 ? ' (projected — growth + climate trend)' : ''} · runs on a copy, nothing in the simulation changes</p>
          <div className="ui-block">
            <div className="ui-label">Consequence chain</div>
            <ChainView chain={result.chain} />
            <UncertaintyNote topics={['flood', 'traffic', 'population', 'heat', 'aqi']} />
          </div>
          <DeltaTable rows={rows} beforeLabel={`${horizon} base`} afterLabel="Scenario" />
          <EvidenceList items={result.evidence} />
          <Assumptions items={result.provenance.assumptions} />
          <LimitationsDrawer hub={hub} revision={revision} scenario={{
            population: driver === 'population' ? `${value > 0 ? '+' : ''}${value}%` : 'not applied in this run',
            rainfall: driver === 'rainfall' ? `${(1 + value / 100).toFixed(2)}×` : 'zone-model design storm',
          }} />
        </>
      )}
    </div>
  );
}

// ── #14 Policy sandbox ─────────────────────────────────────────────
export function PolicyPanel({ hub, revision }) {
  const [id, setId] = useState('heavy_vehicle_restriction');
  const [scope, setScope] = useState(POLICIES.heavy_vehicle_restriction.defaultScope);
  const [intensity, setIntensity] = useState(1);
  const [compare, setCompare] = useState(false);
  const [msg, setMsg] = useState(null);
  const active = hub.getWorldView().policies;

  const result = useMemo(() => hub.policy({ id, scope, intensity }), [hub, revision, id, scope, intensity]);
  const comparison = useMemo(() => (compare ? hub.comparePolicies(Object.keys(POLICIES).map((p) => ({ id: p }))) : null), [hub, revision, compare]);

  useEffect(() => { hub.setOverlay({ metric: 'aqi' }); }, [hub]);

  const rows = result.metrics.map((m) => {
    const rp = (v) => (Number.isFinite(v) && m.before ? ((v - m.before) / Math.abs(m.before)) * 100 : null);
    const range = (m.range || []).map(rp);
    return {
      key: m.key, label: m.label, before: m.before, after: m.after, deltaPct: m.deltaPct,
      range: range.every(Number.isFinite) && Math.abs(range[1] - range[0]) >= 0.05 ? range : null,
      higherIsWorse: true,
      fmt: (v) => (m.unit === 'people' || m.unit === 'trips/day' || m.unit === 'person-AQI' ? fmtCompact(v) : fmtNum(v, m.unit === 'AQI' ? 0 : 2)),
    };
  });

  const enact = async () => {
    const r = await CommandBus.dispatch(enactPolicyCommand({ policyId: id, scope, intensity, source: 'policySandbox' }));
    setMsg(r.success ? `${POLICIES[id].label} enacted in the simulation (${POLICY_SCOPES[scope].label}). All panels now include it.` : (r.errors || []).map((e) => e.message || e).join(' '));
  };
  const revoke = async (pid) => {
    const r = await CommandBus.dispatch(revokePolicyCommand(pid));
    setMsg(r.success ? 'Policy revoked.' : (r.errors || []).map((e) => e.message || e).join(' '));
  };

  return (
    <div className="ui-panel">
      <div className="ui-grid2">
        <Field label="Policy">
          <select className="ui-input" value={id} onChange={(e) => { setId(e.target.value); setScope(POLICIES[e.target.value].defaultScope); }}>
            {Object.entries(POLICIES).map(([k, p]) => <option key={k} value={k}>{p.label}</option>)}
          </select>
        </Field>
        <Field label="Where">
          <select className="ui-input" value={scope} onChange={(e) => setScope(e.target.value)}>
            {Object.entries(POLICY_SCOPES).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}
          </select>
        </Field>
      </div>
      <Field label={`Enforcement intensity: ${intensity}×`}>
        <input type="range" min="0.25" max="2" step="0.25" value={intensity} onChange={(e) => setIntensity(Number(e.target.value))} />
      </Field>
      <p className="ui-small">{result.basis}</p>
      <DeltaTable rows={rows} beforeLabel="Now" afterLabel="With policy" />
      <p className="sim-hint">Central estimate; brackets show the low–high response band. {result.caveat}</p>
      {active.length > 0 && <p className="sim-hint">Baseline already includes {active.length} enacted polic{active.length > 1 ? 'ies' : 'y'}.</p>}
      <div className="ui-actions">
        <button type="button" className="sim-btn sim-btn--primary" onClick={enact}>Enact in simulation</button>
        <button type="button" className="sim-btn" onClick={() => setCompare(!compare)}>{compare ? 'Hide comparison' : 'Compare all policies'}</button>
      </div>
      {msg && <p className="sim-hint" role="status">{msg}</p>}
      {comparison && (
        <div className="ui-scroll-x">
          <table className="sim-cmp-table ui-compare">
            <thead>
              <tr><th>Metric</th>{comparison.results.map((r) => <th key={r.id} title={r.label}>{r.label.split(' ').slice(0, 2).join(' ')}</th>)}</tr>
            </thead>
            <tbody>
              {comparison.table.filter((t) => ['vc', 'aqiPopWeighted', 'emergencyMinutes', 'heatExposedPop', 'floodExposedPop'].includes(t.key)).map((t) => (
                <tr key={t.key}>
                  <td>{t.label}</td>
                  {t.values.map((v) => <td key={v.policy} className={`ui-tone--${deltaTone(v.deltaPct, true)}`}>{fmtDelta(v.deltaPct)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          <p className="sim-hint">Each policy at its default scope and intensity 1×.</p>
        </div>
      )}
      {active.length > 0 && (
        <div className="ui-block">
          <div className="ui-label">Enacted policies</div>
          <ul className="ui-list">
            {active.map((p) => (
              <li key={p.id} className="ui-row">
                <span>{POLICIES[p.policyId]?.label || p.policyId} <span className="ui-muted">· {POLICY_SCOPES[p.scope]?.label} · {p.intensity}×</span></span>
                <button type="button" className="ui-mini-btn" onClick={() => revoke(p.id)}>Revoke</button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <EvidenceList items={result.evidence} />
    </div>
  );
}

// ── #20 Time machine ───────────────────────────────────────────────
const TIME_METRICS = ['population', 'densityPerKm2', 'vc', 'heatExposedPop', 'floodExposedPop', 'waterStress', 'apparentTempC', 'drainagePressure'];

export function TimeMachinePanel({ hub, revision }) {
  const [metric, setMetric] = useState('densityPerKm2');
  const [yearIdx, setYearIdx] = useState(TIMELINE_YEARS.indexOf(2026));
  const year = TIMELINE_YEARS[yearIdx];
  const series = useMemo(() => hub.timeSeries(metric, TIMELINE_YEARS), [hub, revision, metric]);
  const frame = series.frames[yearIdx];

  useEffect(() => {
    hub.setOverlay({ metric, year: year === 2026 ? null : year });
  }, [hub, metric, year]);
  useEffect(() => () => hub.setOverlay({ year: null }), [hub]);

  const vals = series.city.filter(Number.isFinite);
  const max = Math.max(...vals, 1e-9);
  const min = Math.min(...vals, 0);

  return (
    <div className="ui-panel">
      <Field label="Layer">
        <select className="ui-input" value={metric} onChange={(e) => setMetric(e.target.value)}>
          {TIME_METRICS.map((k) => <option key={k} value={k}>{METRICS[k].label}</option>)}
        </select>
      </Field>
      <div className="ui-timeline">
        <input type="range" min="0" max={TIMELINE_YEARS.length - 1} step="1" value={yearIdx} onChange={(e) => setYearIdx(Number(e.target.value))} aria-label="Year" />
        <div className="ui-timeline__ticks">
          {TIMELINE_YEARS.map((y, i) => (
            <button key={y} type="button" className={`ui-timeline__tick${i === yearIdx ? ' is-active' : ''}`} onClick={() => setYearIdx(i)}>{y}</button>
          ))}
        </div>
      </div>
      <div className={`ui-banner ui-banner--${frame.kind}`}>
        <strong>{year}</strong> · {frame.kind === 'backcast' ? 'Modeled back-cast (not observed history)' : frame.kind === 'baseline' ? 'Baseline (current model)' : 'Projection'}
      </div>
      <div className="ui-spark" aria-label={`${series.label} over time`}>
        {series.city.map((v, i) => (
          <button
            key={TIMELINE_YEARS[i]}
            type="button"
            className={`ui-spark__bar ui-spark__bar--${series.frames[i].kind}${i === yearIdx ? ' is-active' : ''}`}
            style={{ height: `${Number.isFinite(v) ? 12 + 88 * ((v - min) / Math.max(max - min, 1e-9)) : 4}%` }}
            title={`${TIMELINE_YEARS[i]}: ${fmtMetric(metric, v)}`}
            onClick={() => setYearIdx(i)}
          />
        ))}
      </div>
      <div className="ui-metrics">
        <Stat label={`NCR ${series.label}`} value={fmtMetric(metric, series.city[yearIdx])} sub={METRICS[metric].unit} />
        <Stat label="Population" value={fmtCompact(frame.population)} />
        <Stat label="Heat-exposed" value={fmtCompact(frame.heatExposedPop)} />
        <Stat label="Flood-exposed" value={fmtCompact(frame.floodExposedPop)} />
        <Stat label="Heat-day air temp" value={`${fmtNum(frame.airTempC, 1)} °C`} />
        <Stat label="Design storm" value={`${fmtNum(frame.designStormMmHr, 0)} mm/h`} />
      </div>
      <Assumptions items={[...series.provenance.assumptions, `Warming ${CLIMATE_TRENDS.airTempCPerYear.value} °C/yr; extreme rain +${CLIMATE_TRENDS.extremeRainPerDecade.value * 100}%/decade`]} />
    </div>
  );
}

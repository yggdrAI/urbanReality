import { useEffect, useMemo, useState } from 'react';
import ProposalTransaction from '../../../simulation/ai/ProposalTransaction.js';
import { FACILITY_TYPES, DEFAULT_WEIGHTS, CRITERIA_LABELS } from '../../../simulation/intelligence/siteSelection.js';
import { NCR_CITIES } from '../../../simulation/intelligence/referenceData.js';
import { LAND_USES, LAND_USE_LABELS } from '../../../simulation/intelligence/zoneModel.js';
import { GREEN_INTERVENTIONS } from '../../../simulation/intelligence/greenInfra.js';
import { BUDGET_CATEGORIES, OBJECTIVES } from '../../../simulation/intelligence/budget.js';
import { Assumptions, Bar, ChainView, DeltaTable, EvidenceList, Field, Stat, ZoneTarget } from './common.jsx';
import { fmtCompact, fmtDelta, fmtInt, fmtNum, fmtShare, focusMap, focusZone, scopeZoneIds, deltaTone } from './format.js';

// ── #1 Plan the City ───────────────────────────────────────────────
export function SitePlannerPanel({ hub, revision }) {
  const [type, setType] = useState('hospital');
  const [count, setCount] = useState(3);
  const [cityId, setCityId] = useState('');
  const [nearSelected, setNearSelected] = useState(false);
  const [weights, setWeights] = useState(DEFAULT_WEIGHTS);
  const [showWeights, setShowWeights] = useState(false);
  const [openId, setOpenId] = useState(null);
  const [msg, setMsg] = useState(null);
  const zoneId = hub.overlay.selectedZoneId;
  const zone = zoneId ? hub.getModel().byId.get(zoneId) : null;

  const result = useMemo(() => {
    try {
      return hub.planSites({
        type,
        count,
        cityId: cityId || null,
        weights,
        near: nearSelected && zone ? zone.centroid : null,
        radiusKm: 8,
      });
    } catch (e) {
      return { error: e.message, candidates: [] };
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hub, revision, type, count, cityId, weights, nearSelected, nearSelected ? zoneId : null]);

  useEffect(() => {
    hub.setOverlay({ candidates: result.candidates || [], metric: type === 'park' ? 'heatExposedShare' : 'emergencyMinutes' });
  }, [hub, result, type]);

  const propose = (c) => {
    const r = ProposalTransaction.load(hub.siteProposal(result, c));
    setMsg(r.ok ? `${c.label} sent to the approval card — review and Apply to build it.` : r.errors.join(' '));
  };

  return (
    <div className="ui-panel">
      <div className="ui-grid2">
        <Field label="Facility">
          <select className="ui-input" value={type} onChange={(e) => setType(e.target.value)}>
            {Object.entries(FACILITY_TYPES).map(([k, d]) => <option key={k} value={k}>{d.label}</option>)}
          </select>
        </Field>
        <Field label="Candidates">
          <select className="ui-input" value={count} onChange={(e) => setCount(Number(e.target.value))}>
            {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n}</option>)}
          </select>
        </Field>
        <Field label="City">
          <select className="ui-input" value={cityId} onChange={(e) => setCityId(e.target.value)}>
            <option value="">All NCR</option>
            {NCR_CITIES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <label className="ui-check">
          <input type="checkbox" checked={nearSelected} onChange={(e) => setNearSelected(e.target.checked)} disabled={!zone} />
          <span>Within 8 km of {zone ? zone.name : 'selected area'}</span>
        </label>
      </div>

      <button type="button" className="ui-link ui-label" onClick={() => setShowWeights(!showWeights)} aria-expanded={showWeights}>
        {showWeights ? '▾' : '▸'} Criteria weights
      </button>
      {showWeights && (
        <div className="ui-weights">
          {Object.keys(DEFAULT_WEIGHTS).map((k) => (
            <label key={k} className="ui-weight">
              <span>{CRITERIA_LABELS[k]}</span>
              <input type="range" min="0" max="0.4" step="0.02" value={weights[k]} onChange={(e) => setWeights({ ...weights, [k]: Number(e.target.value) })} />
              <span className="ui-num">{Math.round(weights[k] * 100)}</span>
            </label>
          ))}
          <button type="button" className="sim-btn" onClick={() => setWeights(DEFAULT_WEIGHTS)}>Reset weights</button>
        </div>
      )}

      {result.error && <p className="ui-error">{result.error}</p>}
      {!result.error && !result.candidates.length && <p className="sim-empty">No suitable zones for these filters.</p>}
      <p className="sim-hint">{result.evaluated ?? 0} zones evaluated · horizon {result.horizonYear} · {result.def?.catchmentKm} km catchment</p>

      {result.candidates.map((c) => (
        <div key={c.id} className="ui-card">
          <div className="ui-card__head">
            <span className="ui-badge-letter">{c.label.slice(-1)}</span>
            <div className="ui-card__title">
              <strong>{c.zoneName}</strong>
              <span className="ui-muted">{c.cityName}</span>
            </div>
            <span className="ui-score">{Math.round(c.score * 100)}<small>/100</small></span>
          </div>
          <div className="ui-metrics">
            <Stat label="Population covered" value={fmtCompact(c.metrics.populationCoverage)} />
            <Stat label="Unmet need" value={fmtCompact(c.metrics.unmetNeedPopulation)} />
            <Stat label="Reach in target time" value={fmtShare(c.metrics.emergencyAccessibility)} />
            <Stat label="Travel-time cut" value={fmtShare(c.metrics.travelTimeReduction)} />
            <Stat label="Flood risk" value={c.metrics.floodBand} tone={c.metrics.floodBand === 'High' ? 'bad' : c.metrics.floodBand === 'Low' ? 'good' : 'warn'} />
            <Stat label="AQI exposure" value={c.metrics.aqiBand} tone={c.metrics.aqiBand === 'High' ? 'bad' : c.metrics.aqiBand === 'Low' ? 'good' : 'warn'} />
            <Stat label="Land suitability" value={fmtShare(c.metrics.landSuitability)} />
            <Stat label={`Pop. ${result.horizonYear}`} value={fmtCompact(c.metrics.futurePopulation)} />
          </div>
          <p className="ui-small"><span className="ui-tone--good">＋ {c.strengths.join(', ')}</span><br /><span className="ui-tone--bad">− {c.weaknesses.join(', ')}</span></p>
          {openId === c.id && (
            <div className="ui-criteria">
              {Object.entries(c.criteria).map(([k, v]) => (
                <div key={k} className="ui-criteria__row">
                  <span>{CRITERIA_LABELS[k]}</span>
                  <Bar value={v} />
                  <span className="ui-num">{Math.round(v * 100)} × {Math.round((result.weights[k] || 0) * 100)}</span>
                </div>
              ))}
            </div>
          )}
          <div className="ui-actions">
            <button type="button" className="sim-btn" onClick={() => focusMap(c.location.lng, c.location.lat, 13)}>Show</button>
            <button type="button" className="sim-btn" onClick={() => setOpenId(openId === c.id ? null : c.id)}>{openId === c.id ? 'Hide scoring' : 'Why this rank'}</button>
            <button type="button" className="sim-btn sim-btn--primary" onClick={() => propose(c)}>Propose build</button>
          </div>
        </div>
      ))}
      {msg && <p className="sim-hint" role="status">{msg}</p>}
      <EvidenceList items={result.evidence || []} />
      <Assumptions items={result.provenance?.assumptions} />
    </div>
  );
}

// ── #2 Land-use intelligence ───────────────────────────────────────
export function LandUsePanel({ hub, revision }) {
  const zoneId = hub.overlay.selectedZoneId;
  const [to, setTo] = useState('residential');
  const [share, setShare] = useState(0.3);
  const [radius, setRadius] = useState(0);
  const zoneIds = useMemo(() => scopeZoneIds(zoneId, radius), [zoneId, radius, revision]);
  const result = useMemo(() => (zoneIds.length ? hub.landUse({ zoneIds, to, share }) : null), [hub, revision, zoneIds, to, share]);

  return (
    <div className="ui-panel">
      <ZoneTarget hub={hub} zoneId={zoneId} hint="Click an area on the map, then choose a new land use." />
      <div className="ui-grid2">
        <Field label="Becomes">
          <select className="ui-input" value={to} onChange={(e) => setTo(e.target.value)}>
            {LAND_USES.map((u) => <option key={u} value={u}>{LAND_USE_LABELS[u]}</option>)}
          </select>
        </Field>
        <Field label="Scope">
          <select className="ui-input" value={radius} onChange={(e) => setRadius(Number(e.target.value))}>
            <option value={0}>Selected zone</option>
            <option value={1}>+ 1 km</option>
            <option value={2}>+ 2 km</option>
          </select>
        </Field>
      </div>
      <Field label={`Share of area converted: ${Math.round(share * 100)}%`}>
        <input type="range" min="0.05" max="0.8" step="0.05" value={share} onChange={(e) => setShare(Number(e.target.value))} />
      </Field>
      {result && (
        <>
          <div className="ui-block">
            <div className="ui-label">Land use ({fmtInt(result.landUse.before.totalHa)} ha)</div>
            <div className="ui-lu">
              {result.landUse.before.categories.map((c, i) => {
                const a = result.landUse.after.categories[i];
                return (
                  <div key={c.id} className="ui-lu__row">
                    <span className={`ui-lu__swatch ui-lu--${c.id}`} />
                    <span className="ui-lu__label">{c.label}</span>
                    <span className="ui-num">{fmtShare(c.share)}</span>
                    <span className="ui-arrow">→</span>
                    <span className={`ui-num ${Math.abs(a.share - c.share) > 0.004 ? 'ui-strong' : ''}`}>{fmtShare(a.share)}</span>
                  </div>
                );
              })}
            </div>
          </div>
          <div className="ui-block">
            <div className="ui-label">Consequence chain</div>
            <ChainView chain={result.chain} />
          </div>
          <EvidenceList items={result.evidence} />
          <Assumptions items={result.provenance.assumptions} />
        </>
      )}
    </div>
  );
}

// ── #7 Green infrastructure planner ────────────────────────────────
export function GreenInfraPanel({ hub, revision }) {
  const zoneId = hub.overlay.selectedZoneId;
  const [qty, setQty] = useState(() => Object.fromEntries(Object.keys(GREEN_INTERVENTIONS).map((k) => [k, 0])));
  const [placements, setPlacements] = useState([]);
  const suggestions = useMemo(() => hub.greenSites({ limit: 5 }), [hub, revision]);

  useEffect(() => {
    hub.setOverlay({ greenSites: suggestions, metric: 'drainagePressure' });
    return () => hub.setOverlay({ greenSites: [] });
  }, [hub, suggestions]);

  const addToPackage = () => {
    if (!zoneId) return;
    const add = Object.entries(qty).filter(([, q]) => q > 0).map(([type, q]) => ({ type, zoneId, qty: q }));
    if (add.length) setPlacements([...placements, ...add]);
  };
  const result = useMemo(() => (placements.length ? hub.greenInfra(placements) : null), [hub, revision, placements]);
  const o = result?.outcomes;
  const pctOf = (x) => (x && Number.isFinite(x.before) && x.before ? ((x.after - x.before) / Math.abs(x.before)) * 100 : null);
  const model = hub.getModel();

  return (
    <div className="ui-panel">
      <div className="ui-block">
        <div className="ui-label">Highest flood + heat pressure</div>
        <ul className="ui-list">
          {suggestions.map((s) => (
            <li key={s.id}>
              <button type="button" className="ui-link" onClick={() => focusZone(s.id)}>{s.name}</button>
              <span className="ui-muted"> {s.city} · drain {fmtNum(s.drainagePressure, 2)} · UHI {fmtNum(s.uhiC, 1)} °C</span>
            </li>
          ))}
        </ul>
      </div>
      <ZoneTarget hub={hub} zoneId={zoneId} hint="Select a zone (map or list) to place interventions." />
      <table className="sim-cmp-table ui-qty">
        <thead><tr><th>Intervention</th><th>Qty</th><th>₹ Cr</th></tr></thead>
        <tbody>
          {Object.entries(GREEN_INTERVENTIONS).map(([k, d]) => (
            <tr key={k} title={d.basis}>
              <td>{d.label}<div className="ui-muted ui-small">{d.unit}</div></td>
              <td><input className="ui-input ui-input--num" type="number" min="0" step="1" value={qty[k]} onChange={(e) => setQty({ ...qty, [k]: Math.max(0, Number(e.target.value) || 0) })} aria-label={`${d.label} quantity`} /></td>
              <td className="ui-num">{fmtNum(qty[k] * d.costCrPerUnit, 1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="ui-actions">
        <button type="button" className="sim-btn sim-btn--primary" disabled={!zoneId} onClick={addToPackage}>Add to package</button>
        <button type="button" className="sim-btn" onClick={() => setQty(Object.fromEntries(Object.entries(GREEN_INTERVENTIONS).map(([k, d]) => [k, d.defaultQty])))}>Defaults</button>
        {placements.length > 0 && <button type="button" className="sim-btn" onClick={() => setPlacements([])}>Clear package</button>}
      </div>
      {placements.length > 0 && (
        <ul className="ui-list ui-small">
          {placements.map((p, i) => (
            <li key={`${p.type}-${p.zoneId}-${i}`}>{GREEN_INTERVENTIONS[p.type].label} × {p.qty} — {model.byId.get(p.zoneId)?.name}</li>
          ))}
        </ul>
      )}
      {o && (
        <>
          <div className="ui-metrics">
            <Stat label="Package cost" value={`₹${fmtNum(result.costCr, 1)} Cr`} />
            <Stat label="People protected" value={fmtInt(o.peopleProtected)} tone="good" />
            <Stat label="Per ₹ Cr" value={fmtInt(o.peopleProtectedPerCr)} />
          </div>
          <DeltaTable rows={[
            { key: 'floodExposedPop', label: 'Flood-exposed population', before: o.floodExposedPop.before, after: o.floodExposedPop.after, deltaPct: pctOf(o.floodExposedPop), fmt: fmtInt },
            { key: 'drainagePressure', label: 'Drainage pressure', before: o.drainagePressure.before, after: o.drainagePressure.after, deltaPct: pctOf(o.drainagePressure) },
            { key: 'heatExposedPop', label: 'Heat-exposed population', before: o.heatExposedPop.before, after: o.heatExposedPop.after, deltaPct: pctOf(o.heatExposedPop), fmt: fmtInt },
            { key: 'uhiC', label: 'Urban heat island °C', before: o.uhiC.before, after: o.uhiC.after, deltaPct: pctOf(o.uhiC) },
            { key: 'aqi', label: 'AQI (pop-weighted)', before: o.aqiPopWeighted.before, after: o.aqiPopWeighted.after, deltaPct: pctOf(o.aqiPopWeighted) },
          ]} />
          <EvidenceList items={result.evidence} />
          <Assumptions items={Object.values(GREEN_INTERVENTIONS).map((d) => `${d.label}: ₹${d.costCrPerUnit} Cr / ${d.unit} — ${d.basis}`)} />
        </>
      )}
    </div>
  );
}

// ── #13 Budget allocation ──────────────────────────────────────────
export function BudgetPanel({ hub, revision }) {
  const [budgetCr, setBudgetCr] = useState(100);
  const [weights, setWeights] = useState(() => Object.fromEntries(Object.keys(OBJECTIVES).map((k) => [k, 1])));
  const [manual, setManual] = useState(null);
  const [optimal, setOptimal] = useState(null);

  const manualResult = useMemo(() => (manual ? hub.evaluateAllocation(manual, { weights }) : null), [hub, revision, manual, weights]);
  const manualTotal = manual ? Object.values(manual).reduce((a, b) => a + (Number(b) || 0), 0) : 0;

  useEffect(() => {
    if (optimal) hub.setOverlay({ metric: 'floodRisk' });
  }, [hub, optimal]);

  const renderResult = (r, title) => (
    <div className="ui-block">
      <div className="ui-label">{title} — score {fmtNum(r.score * 100, 1)}</div>
      <div className="ui-alloc">
        {r.allocation.filter((a) => a.cr > 0).map((a) => (
          <div key={a.id} className="ui-alloc__row">
            <span>{a.label}</span>
            <Bar value={a.share} />
            <span className="ui-num">₹{a.cr} Cr</span>
          </div>
        ))}
        {r.remainingCr > 0 && <p className="sim-hint">Unallocated ₹{fmtNum(r.remainingCr, 0)} Cr (no package with positive benefit fits).</p>}
      </div>
      <table className="sim-cmp-table">
        <thead><tr><th>Outcome (NCR)</th><th>Δ</th></tr></thead>
        <tbody>
          {r.impacts.map((i) => (
            <tr key={i.key}><td>{i.label}</td><td className={`ui-tone--${deltaTone(i.deltaPct, true)}`}>{fmtDelta(i.deltaPct, 2)}</td></tr>
          ))}
        </tbody>
      </table>
      {r.placements.length > 0 && (
        <details className="ui-details">
          <summary>{r.placements.length} packages placed</summary>
          <ul className="ui-list ui-small">
            {r.placements.map((p, i) => (
              <li key={`${p.category}-${p.zoneId}-${i}`}>
                <button type="button" className="ui-link" onClick={() => focusZone(p.zoneId)}>{p.zoneName}</button> — {BUDGET_CATEGORIES[p.category].label} ₹{p.costCr} Cr
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );

  return (
    <div className="ui-panel">
      <Field label={`Budget: ₹${budgetCr} Cr`}>
        <input type="range" min="20" max="500" step="10" value={budgetCr} onChange={(e) => setBudgetCr(Number(e.target.value))} />
      </Field>
      <div className="ui-block">
        <div className="ui-label">Objective weights</div>
        {Object.entries(OBJECTIVES).map(([k, o]) => (
          <label key={k} className="ui-weight">
            <span>{o.label}</span>
            <input type="range" min="0" max="3" step="0.5" value={weights[k]} onChange={(e) => setWeights({ ...weights, [k]: Number(e.target.value) })} />
            <span className="ui-num">{weights[k]}</span>
          </label>
        ))}
      </div>
      <div className="ui-actions">
        <button type="button" className="sim-btn sim-btn--primary" onClick={() => setOptimal(hub.optimizeBudget({ budgetCr, weights }))}>Optimise allocation</button>
        <button type="button" className="sim-btn" onClick={() => setManual(manual ? null : Object.fromEntries(Object.keys(BUDGET_CATEGORIES).map((k) => [k, 0])))}>
          {manual ? 'Close manual' : 'Try my own split'}
        </button>
      </div>
      {optimal && renderResult(optimal, `Optimised ₹${optimal.budgetCr} Cr`)}
      {manual && (
        <div className="ui-block">
          <div className="ui-label">Manual split (₹{manualTotal} / {budgetCr} Cr)</div>
          {Object.entries(BUDGET_CATEGORIES).map(([k, c]) => (
            <label key={k} className="ui-weight" title={`${c.describe} — ₹${c.packageCr} Cr per package`}>
              <span>{c.label}</span>
              <input type="range" min="0" max={budgetCr} step={c.packageCr} value={manual[k]} onChange={(e) => setManual({ ...manual, [k]: Number(e.target.value) })} />
              <span className="ui-num">₹{manual[k]}</span>
            </label>
          ))}
          {manualTotal > budgetCr && <p className="ui-error">Over budget by ₹{manualTotal - budgetCr} Cr.</p>}
          {manualResult && manualTotal > 0 && renderResult(manualResult, 'Your split')}
        </div>
      )}
      {(optimal || manualResult) && (
        <>
          <EvidenceList items={(optimal || manualResult).evidence} />
          <Assumptions items={(optimal || manualResult).provenance?.assumptions} />
        </>
      )}
    </div>
  );
}

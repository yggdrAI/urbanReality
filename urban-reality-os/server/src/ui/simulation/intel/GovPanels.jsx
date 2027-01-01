import { useEffect, useMemo, useState } from 'react';
import { AUTHORITY_LABEL } from '../../../simulation/intelligence/authority.js';
import { LIFECYCLE, subscribeDecisions, decisionValue } from '../../../simulation/intelligence/decisions.js';
import { IN_PROCESS_SERVICES } from '../../../simulation/intelligence/twinHealth.js';
import { cascadeStepEvidence } from '../../../simulation/intelligence/proof.js';
import { LimitationsDrawer } from './ProofPanels.jsx';
import { Assumptions, Field, UncertaintyNote } from './common.jsx';
import { fmtDelta, fmtNum } from './format.js';

const SLOTS = [
  ['wards', 'Wards'], ['boundary', 'Boundary'], ['roads', 'Roads'], ['drainage', 'Drainage'],
  ['hospitals', 'Hospitals'], ['schools', 'Schools'], ['emergency', 'Emergency assets'],
  ['landuse', 'Land use'], ['stations', 'Stations'], ['rainfall', 'Rainfall observations'],
];

function AuthMark({ authority }) {
  return <span className={`ui-auth ui-auth--${authority}`}>{AUTHORITY_LABEL[authority] || authority}</span>;
}

export function AuthorityPanel({ hub, revision }) {
  const layers = useMemo(() => hub.authorityLayers(), [hub, revision]);
  return (
    <div className="ui-panel">
      <p className="ui-small ui-muted">Screening reference data and authoritative datasets are not interchangeable. A green mark requires an uploaded file that names an agency and an acquisition date.</p>
      {layers.map((l) => (
        <div key={l.id} className="ui-datarow">
          <div className="ui-datarow__head">
            <strong>{l.label}</strong>
            <AuthMark authority={l.authority} />
          </div>
          <dl className="ui-evidence__detail">
            <dt>Agency</dt><dd>{l.agency || '—'}</dd>
            <dt>Acquired</dt><dd>{l.acquired || '—'}</dd>
            <dt>Resolution</dt><dd>{l.resolution || '—'}</dd>
            <dt>Temporal</dt><dd>{l.temporal || '—'}</dd>
            <dt>CRS</dt><dd>{l.crs || '—'}</dd>
            <dt>Completeness</dt><dd>{l.completeness != null ? `${Math.round(l.completeness * 100)}%` : '—'}</dd>
            <dt>Validation</dt><dd>{l.validation || '—'}</dd>
            <dt>Updated</dt><dd>{l.updatedAt ? new Date(l.updatedAt).toLocaleString('en-IN') : '—'}</dd>
            <dt>License</dt><dd>{l.license || '—'}</dd>
          </dl>
          {l.note && <p className="ui-small ui-muted">{l.note}</p>}
        </div>
      ))}
    </div>
  );
}

const DIMS = [
  ['spatial', 'Spatial'], ['infrastructure', 'Infrastructure'], ['environment', 'Environment'],
  ['population', 'Population'], ['administrative', 'Administrative'], ['operational', 'Operational'],
  ['calibration', 'Model calibration'],
];

export function ReadinessPanel({ hub, revision }) {
  const report = useMemo(() => hub.readiness(), [hub, revision]);
  const dims = useMemo(() => hub.dimensions(), [hub, revision]);
  return (
    <div className="ui-panel">
      <div className="ui-card__title"><strong>{hub.region().name}</strong><span className="ui-muted">Region readiness {fmtNum(report.overall * 100, 0)}%</span></div>
      <ul className="ui-facts">
        {DIMS.map(([id, label]) => <li key={id}>{label} <strong>{fmtNum(dims[id] * 100, 0)}%</strong></li>)}
      </ul>
      <p className="ui-small ui-muted">Overall is the mean of the layer groups below. The dimension rows are a second cut of the same layers. Neither number is raised by relabeling screening data.</p>
      {report.groups.map((g) => (
        <div key={g.id} className="ui-block">
          <div className="ui-datarow__head"><span>{g.label}</span><strong>{fmtNum(g.score * 100, 0)}%</strong></div>
          <ul className="ui-list">
            {g.rows.map((r) => (
              <li key={r.id}><AuthMark authority={r.authority} /> {r.label}</li>
            ))}
          </ul>
        </div>
      ))}
      <Assumptions title="How the percentage is computed" items={[report.formula]} />
    </div>
  );
}

export function ImportPanel({ hub }) {
  const [slot, setSlot] = useState('wards');
  const [agency, setAgency] = useState('');
  const [acquired, setAcquired] = useState('');
  const [license, setLicense] = useState('');
  const [text, setText] = useState('');
  const [result, setResult] = useState(null);

  const submit = () => {
    setResult(hub.importLayer(slot, text, { agency, acquired, license }));
  };

  return (
    <div className="ui-panel">
      <p className="ui-small ui-muted">Upload a GeoJSON extract. The file is schema-checked (CRS, geometry, ids) and registered for this session. It does not replace the screening set on disk.</p>
      <Field label="Layer">
        <select className="ui-input" value={slot} onChange={(e) => setSlot(e.target.value)}>
          {SLOTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
        </select>
      </Field>
      <Field label="Source agency">
        <input className="ui-input" value={agency} onChange={(e) => setAgency(e.target.value)} placeholder="Required before a layer can be Authoritative" />
      </Field>
      <Field label="Acquisition date">
        <input className="ui-input" value={acquired} onChange={(e) => setAcquired(e.target.value)} placeholder="YYYY-MM-DD" />
      </Field>
      <Field label="License">
        <input className="ui-input" value={license} onChange={(e) => setLicense(e.target.value)} placeholder="License or terms" />
      </Field>
      <Field label="GeoJSON">
        <textarea className="ui-input" rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder='{"type":"FeatureCollection","features":[]}' />
      </Field>
      <button type="button" className="sim-btn sim-btn--primary" onClick={submit}>Validate and register</button>
      {result && !result.ok && <p className="ui-warnline">{result.errors.join(' ')}</p>}
      {result?.ok && (
        <>
          <p className="ui-small">Registered as <AuthMark authority={result.record.authority} />. {result.record.featureCount} features.</p>
          {result.warnings?.map((w) => <p key={w} className="ui-small ui-muted">{w}</p>)}
        </>
      )}
    </div>
  );
}

function useDecisionTick() {
  const [tick, setTick] = useState(0);
  useEffect(() => subscribeDecisions(() => setTick((n) => n + 1)), []);
  return tick;
}

export function DecisionsPanel({ hub, revision }) {
  const tick = useDecisionTick();
  const rows = useMemo(() => hub.decisions(), [hub, revision, tick]);
  const [open, setOpen] = useState(null);
  const [obs, setObs] = useState({ predicted: '', observed: '', metric: 'outcome', officer: '' });
  const rec = rows.find((r) => r.id === open) || null;

  return (
    <div className="ui-panel">
      <p className="ui-small ui-muted">A record is written when a proposal is approved, or when you file one from the proposal card. No example decisions are preloaded.</p>
      {!rows.length && <p className="sim-empty">No decisions filed yet.</p>}
      {rows.map((r) => (
        <button key={r.id} type="button" className="ui-link" onClick={() => setOpen(r.id)}>
          {r.id} · {r.status} · {r.title}
        </button>
      ))}
      {rec && (
        <div className="ui-block">
          <div className="ui-label">{rec.id} · {rec.stage}</div>
          <p className="ui-small">{rec.question}</p>
          <p className="ui-small ui-muted">{rec.summary}</p>
          <Field label="Lifecycle">
            <select className="ui-input" value={rec.stage} onChange={(e) => hub.setDecisionStage(rec.id, e.target.value)}>
              {LIFECYCLE.map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
          </Field>
          <div className="ui-label">Observed outcome</div>
          <Field label="Metric">
            <input className="ui-input" value={obs.metric} onChange={(e) => setObs({ ...obs, metric: e.target.value })} />
          </Field>
          <div className="ui-grid2">
            <Field label="Predicted">
              <input className="ui-input" value={obs.predicted} onChange={(e) => setObs({ ...obs, predicted: e.target.value })} />
            </Field>
            <Field label="Observed">
              <input className="ui-input" value={obs.observed} onChange={(e) => setObs({ ...obs, observed: e.target.value })} />
            </Field>
          </div>
          <button type="button" className="sim-btn" onClick={() => hub.observeDecision(rec.id, { ...obs, predicted: Number(obs.predicted), observed: Number(obs.observed) })}>Record observation</button>
          {rec.observed && (
            <p className="ui-small">Model error (predicted − observed): {rec.error == null ? '—' : fmtNum(rec.error, 1)}</p>
          )}
        </div>
      )}
    </div>
  );
}

const LEARN_STEPS = ['PREDICTED', 'IMPLEMENTED', 'OBSERVED', 'ERROR', 'MODEL EVALUATION'];

function outcomeProgress(rec) {
  if (!rec) return LEARN_STEPS.map((id) => ({ id, done: false }));
  const implemented = ['IMPLEMENT', 'MONITOR', 'EVALUATE'].includes(rec.stage) || rec.status === 'OBSERVED';
  return [
    { id: 'PREDICTED', done: Boolean((rec.impacts || []).length || rec.observed) },
    { id: 'IMPLEMENTED', done: implemented },
    { id: 'OBSERVED', done: Boolean(rec.observed) },
    { id: 'ERROR', done: rec.error != null },
    { id: 'MODEL EVALUATION', done: false },
  ];
}

export function OutcomesPanel({ hub, revision }) {
  const tick = useDecisionTick();
  const rows = useMemo(() => hub.decisions(), [hub, revision, tick]);
  const [open, setOpen] = useState(null);
  const [obs, setObs] = useState({ predicted: '', observed: '', travelImpact: '', cost: '', observedAt: '', source: '' });
  const [msg, setMsg] = useState(null);
  const rec = rows.find((r) => r.id === open) || null;
  const progress = outcomeProgress(rec);

  const record = () => {
    if (!rec) return;
    const saved = hub.observeDecision(rec.id, {
      metric: 'flood exposure',
      predicted: obs.predicted,
      observed: obs.observed,
      travelImpact: obs.travelImpact,
      cost: obs.cost,
      observedAt: obs.observedAt,
      source: obs.source,
    });
    setMsg(saved?.error == null
      ? 'Observation stored. Model evaluation stays open: weights were not refit.'
      : `Error (predicted − observed): ${fmtNum(saved.error, 1)}. Model evaluation stays open: weights were not refit.`);
  };

  return (
    <div className="ui-panel">
      <div className="ui-label">Intervention observatory</div>
      <p className="ui-small ui-muted">Predicted figures come from the proposal. Observed flood exposure, travel impact, cost, date, and source stay empty until someone records them. Nothing is prefilled.</p>
      <ol className="ui-chain">
        {progress.map((s) => (
          <li key={s.id} className="ui-chain__step">
            <span className="ui-chain__label">{s.done ? '✓' : '○'} {s.id}</span>
            {s.id === 'MODEL EVALUATION' && <span className="ui-chain__why">Recording an error does not refit the model.</span>}
          </li>
        ))}
      </ol>
      {!rows.length && <p className="sim-empty">No intervention has been filed. After one is approved, record the measured outcome here.</p>}
      {rows.map((r) => (
        <button key={r.id} type="button" className="ui-link" onClick={() => setOpen(r.id)}>
          {r.id} · {r.title} · {r.observed ? 'observed' : 'awaiting measurement'}
        </button>
      ))}
      {rec && (
        <div className="ui-block">
          <div className="ui-label">Record outcome · {rec.id}</div>
          <p className="ui-small ui-muted">{rec.title}</p>
          <Field label="Observed flood exposure">
            <input className="ui-input" value={obs.observed} onChange={(e) => setObs({ ...obs, observed: e.target.value })} />
          </Field>
          <Field label="Predicted flood exposure">
            <input className="ui-input" value={obs.predicted} onChange={(e) => setObs({ ...obs, predicted: e.target.value })} />
          </Field>
          <Field label="Observed travel impact">
            <input className="ui-input" value={obs.travelImpact} onChange={(e) => setObs({ ...obs, travelImpact: e.target.value })} />
          </Field>
          <Field label="Observed cost (₹ Cr)">
            <input className="ui-input" value={obs.cost} onChange={(e) => setObs({ ...obs, cost: e.target.value })} />
          </Field>
          <Field label="Observation date">
            <input className="ui-input" value={obs.observedAt} onChange={(e) => setObs({ ...obs, observedAt: e.target.value })} placeholder="YYYY-MM-DD" />
          </Field>
          <Field label="Data source">
            <input className="ui-input" value={obs.source} onChange={(e) => setObs({ ...obs, source: e.target.value })} placeholder="Agency and document" />
          </Field>
          <button type="button" className="sim-btn sim-btn--primary" onClick={record}>Record outcome</button>
          {rec.observed && (
            <p className="ui-small">Stored error (predicted − observed): {rec.error == null ? '—' : fmtNum(rec.error, 1)}. Source: {rec.observed.source || '—'}. Date: {rec.observed.observedAt || '—'}.</p>
          )}
          {rec.observed && (() => {
            const v = decisionValue(rec);
            if (!v) return <p className="ui-small ui-muted">Decision value needs predicted, observed, and cost.</p>;
            return (
              <ul className="ui-facts">
                <li>Decision outcome <strong>{v.outcome}</strong></li>
                <li>Observed per ₹ Cr <strong>{fmtNum(v.observedPerCr, 2)}</strong></li>
                <li>Predicted per ₹ Cr <strong>{fmtNum(v.predictedPerCr, 2)}</strong></li>
                <li>Share of predicted realised <strong>{v.realisedShare == null ? '—' : `${fmtNum(v.realisedShare * 100, 0)}%`}</strong></li>
              </ul>
            );
          })()}
          {msg && <p className="ui-small">{msg}</p>}
        </div>
      )}
    </div>
  );
}

export function StressPanel({ hub, revision }) {
  const [rain, setRain] = useState(80);
  const [pop, setPop] = useState(20);
  const [traffic, setTraffic] = useState(0);
  const [heat, setHeat] = useState(0);
  const [hazard, setHazard] = useState('');
  const [run, setRun] = useState(0);
  const center = hub.overlay.clickedAt;
  const result = useMemo(() => (run ? hub.stress({
    rainfallPct: rain || null,
    populationPct: pop || null,
    trafficPct: traffic || null,
    heatDeltaC: heat || null,
    hazard: hazard || null,
    center,
  }) : null), [hub, revision, run, rain, pop, traffic, heat, hazard, center]);

  return (
    <div className="ui-panel">
      <p className="ui-small ui-muted">Combine climate, demographic, and infrastructure shocks. The result is one zone-model run plus a cascade if you set a hazard and click the map.</p>
      <Field label={`Rainfall ${rain}%`}><input type="range" min="0" max="150" value={rain} onChange={(e) => setRain(Number(e.target.value))} /></Field>
      <Field label={`Population ${pop}%`}><input type="range" min="0" max="40" value={pop} onChange={(e) => setPop(Number(e.target.value))} /></Field>
      <Field label={`Peak traffic ${traffic}%`}><input type="range" min="0" max="40" value={traffic} onChange={(e) => setTraffic(Number(e.target.value))} /></Field>
      <Field label={`Heat +${heat} °C`}><input type="range" min="0" max="4" step="0.5" value={heat} onChange={(e) => setHeat(Number(e.target.value))} /></Field>
      <Field label="Infrastructure failure">
        <select className="ui-input" value={hazard} onChange={(e) => setHazard(e.target.value)}>
          <option value="">None</option>
          <option value="flood">Flood</option>
          <option value="power_outage">Power failure</option>
          <option value="road_closure">Road closure</option>
        </select>
      </Field>
      {hazard && !center && <p className="sim-empty">Click the map to place the failure.</p>}
      <button type="button" className="sim-btn sim-btn--primary" onClick={() => setRun(run + 1)}>Run stress test</button>
      {result && (
        <>
          <p className="ui-small">{result.label}</p>
          {result.whatIf && (
            <ul className="ui-list">
              {result.whatIf.chain.filter((s) => s.available && s.deltaPct != null).slice(0, 8).map((s) => (
                <li key={s.key}>{s.label} {fmtDelta(s.deltaPct)}</li>
              ))}
            </ul>
          )}
          {result.cascade && <p className="ui-small">Cascade affected {result.cascade.affected?.length || 0} assets.</p>}
          <LimitationsDrawer hub={hub} revision={revision} scenario={{ rainfall: `+${rain}%`, population: `+${pop}%` }} />
          <UncertaintyNote topics={['flood', 'traffic', 'population']} />
          <p className="ui-small ui-muted">{result.note}</p>
        </>
      )}
    </div>
  );
}

export function CascadePanel({ hub, revision }) {
  const [rain, setRain] = useState(80);
  const [traffic, setTraffic] = useState(15);
  const [run, setRun] = useState(0);
  const result = useMemo(() => (run ? hub.cityCascade({ rainfallPct: rain, trafficPct: traffic }) : null), [hub, revision, run, rain, traffic]);
  const registry = useMemo(() => hub.causalRegistry(), [hub, revision]);
  return (
    <div className="ui-panel">
      <p className="ui-small ui-muted">Rainfall during peak traffic. Each step shows its evidence status from the causal registry. A link reads Strong only after it is validated against registered events.</p>
      <Field label={`Rainfall +${rain}%`}><input type="range" min="20" max="150" value={rain} onChange={(e) => setRain(Number(e.target.value))} /></Field>
      <Field label={`Traffic +${traffic}%`}><input type="range" min="0" max="40" value={traffic} onChange={(e) => setTraffic(Number(e.target.value))} /></Field>
      <button type="button" className="sim-btn sim-btn--primary" onClick={() => setRun(run + 1)}>Run city cascade</button>
      {result && (
        <ol className="ui-chain">
          {result.steps.map((s) => (
            <li key={s.id} className="ui-chain__step">
              <span className="ui-chain__label">{s.label}</span>
              {s.deltaPct != null && <span className="ui-chain__delta">{fmtDelta(s.deltaPct)}</span>}
              <span className="ui-chain__why">{s.why} · Evidence: {cascadeStepEvidence(s.id, registry).label}</span>
            </li>
          ))}
        </ol>
      )}
      {result && <LimitationsDrawer hub={hub} revision={revision} scenario={{ rainfall: `+${rain}%`, population: 'not applied in this run' }} />}
      {result && <p className="ui-small ui-muted">{result.note}</p>}
    </div>
  );
}

export function MissionPanel({ hub, revision }) {
  const [objective, setObjective] = useState('flood');
  const [target, setTarget] = useState(-30);
  const [budget, setBudget] = useState(100);
  const [run, setRun] = useState(0);
  const result = useMemo(() => (run ? hub.mission({ objective, targetPct: target, budgetCr: budget }) : null), [hub, revision, run, objective, target, budget]);
  return (
    <div className="ui-panel">
      <p className="ui-small ui-muted">The search returns feasible packages. It does not choose one.</p>
      <Field label="Objective">
        <select className="ui-input" value={objective} onChange={(e) => setObjective(e.target.value)}>
          <option value="flood">Reduce flood exposure</option>
          <option value="heat">Reduce heat exposure</option>
          <option value="aqi">Reduce AQI exposure</option>
        </select>
      </Field>
      <Field label={`Target ${target}%`}><input type="range" min="-50" max="-5" value={target} onChange={(e) => setTarget(Number(e.target.value))} /></Field>
      <Field label={`Budget ceiling ₹${budget} Cr`}><input type="range" min="20" max="200" step="5" value={budget} onChange={(e) => setBudget(Number(e.target.value))} /></Field>
      <button type="button" className="sim-btn sim-btn--primary" onClick={() => setRun(run + 1)}>Search scenarios</button>
      {result && (
        <>
          {result.scenarios.map((s) => (
            <div key={s.id} className="ui-block">
              <div className="ui-label">Scenario {s.id} · ₹{fmtNum(s.budgetCr, 0)} Cr · {s.meetsTarget ? 'meets target' : 'short of target'}</div>
              <p className="ui-small">{result.objective} {fmtDelta(s.deltaPct)}</p>
              <p className="ui-small ui-muted">{s.allocation.map((a) => `${a.label} ₹${a.cr} Cr`).join(' · ') || 'No package fit.'}</p>
            </div>
          ))}
          <UncertaintyNote topics={[objective === 'heat' ? 'heat' : objective === 'aqi' ? 'aqi' : 'flood']} />
          <p className="ui-small ui-muted">{result.note}</p>
        </>
      )}
    </div>
  );
}

export function TwinPanel({ hub, revision }) {
  const [external, setExternal] = useState([]);
  useEffect(() => {
    let alive = true;
    hub.probeServices().then((rows) => { if (alive) setExternal(rows); });
    return () => { alive = false; };
  }, [hub, revision]);
  const health = useMemo(() => hub.twinHealth(external), [hub, revision, external]);
  const pct = (v) => (v == null ? '—' : `${fmtNum(v * 100, 0)}%`);
  return (
    <div className="ui-panel">
      <div className="ui-label">Digital twin health</div>
      <p className="ui-small ui-muted">Operational reliability of the twin, not a score for the city.</p>
      <ul className="ui-facts">
        <li>Data freshness <strong>{pct(health.freshness)}</strong></li>
        <li>Spatial completeness <strong>{pct(health.spatial)}</strong></li>
        <li>Temporal completeness <strong>{pct(health.temporal)}</strong></li>
        <li>Model health <strong>{pct(health.modelHealth)}</strong></li>
        <li>API health <strong>{pct(health.apiHealth)}</strong></li>
        <li>Simulation health <strong>{pct(health.simulation)}</strong></li>
      </ul>
      <div className="ui-label">Data gaps</div>
      <ul className="ui-list">{health.gaps.map((g) => <li key={g.id}><AuthMark authority={g.authority} /> {g.label}</li>)}</ul>
      <div className="ui-label">Model gaps</div>
      <ul className="ui-list">{health.modelGaps.map((n) => <li key={n}>{n}</li>)}</ul>
      <Assumptions items={[health.formula]} />
    </div>
  );
}

export function ServicesPanel({ hub, revision }) {
  const [external, setExternal] = useState(null);
  const load = () => hub.probeServices().then(setExternal);
  useEffect(() => { let a = true; hub.probeServices().then((r) => { if (a) setExternal(r); }); return () => { a = false; }; }, [hub, revision]);
  return (
    <div className="ui-panel">
      <div className="ui-label">In-process</div>
      <ul className="ui-list">{IN_PROCESS_SERVICES.map((s) => <li key={s.id}>✓ {s.label}</li>)}</ul>
      <div className="ui-label">External feeds</div>
      {!external && <p className="ui-small ui-muted">Checking…</p>}
      {external?.map((s) => (
        <p key={s.id} className={s.ok ? 'ui-small' : 'ui-warnline'}>{s.ok ? '✓' : '⚠'} {s.label}{s.ok ? '' : ` — ${s.error || 'unavailable'}`}</p>
      ))}
      <button type="button" className="sim-btn" onClick={() => { hub.refreshLive?.(); load(); }}>Reconnect feeds</button>
      <p className="ui-small ui-muted">A failed feed leaves its layers blank or marked delayed. The rest of the twin keeps running.</p>
    </div>
  );
}

export function BriefPanel({ hub, revision }) {
  const tick = useDecisionTick();
  const rows = useMemo(() => hub.decisions(), [hub, revision, tick]);
  const [id, setId] = useState(rows[0]?.id || '');
  const text = id ? hub.brief(id) : '';
  const print = () => {
    const w = window.open('', '_blank', 'noopener');
    if (!w) return;
    w.document.write(`<pre style="font:14px/1.45 ui-monospace,monospace;white-space:pre-wrap;padding:24px">${text.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]))}</pre>`);
    w.document.close();
    w.focus();
    w.print();
  };
  return (
    <div className="ui-panel">
      <p className="ui-small ui-muted">A planning brief is generated from a filed decision. Print it from the browser. It is not an administrative order.</p>
      {!rows.length && <p className="sim-empty">File a decision first.</p>}
      {rows.length > 0 && (
        <>
          <Field label="Decision">
            <select className="ui-input" value={id} onChange={(e) => setId(e.target.value)}>
              {rows.map((r) => <option key={r.id} value={r.id}>{r.id} · {r.title}</option>)}
            </select>
          </Field>
          <pre className="ui-small" style={{ whiteSpace: 'pre-wrap' }}>{text}</pre>
          <button type="button" className="sim-btn sim-btn--primary" onClick={print}>Print planning brief</button>
        </>
      )}
    </div>
  );
}

export function LifecyclePanel({ hub, revision }) {
  const tick = useDecisionTick();
  const rows = useMemo(() => hub.decisions(), [hub, revision, tick]);
  return (
    <div className="ui-panel">
      <p className="ui-small ui-muted">Identify → analyse → simulate → approve → budget → implement → monitor → evaluate. Monitoring is the observation you record; evaluation is the model error.</p>
      {!rows.length && <p className="sim-empty">No projects yet. Approving a proposal opens one.</p>}
      {rows.map((r) => (
        <div key={r.id} className="ui-block">
          <div className="ui-label">{r.title}</div>
          <p className="ui-small">{LIFECYCLE.map((s) => (s === r.stage ? `【${s}】` : s)).join(' → ')}</p>
        </div>
      ))}
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import { AUTHORITY_LABEL } from '../../../simulation/intelligence/authority.js';
import { CLAIM_LABEL } from '../../../simulation/intelligence/provenance.js';
import { REPLAY_HOURS } from '../../../simulation/intelligence/events.js';
import { FLOODED_DEFINITION } from '../../../simulation/intelligence/validation.js';
import { CHANGE_STAGES, MODEL_REGISTRY } from '../../../simulation/intelligence/modelGovernance.js';
import { CAUSAL_STATUS, activeMethod, requirementFor } from '../../../simulation/intelligence/causal.js';
import { DATASET_SPECS, REQUEST_STATUS } from '../../../simulation/intelligence/acquisition.js';
import { Assumptions, Field } from './common.jsx';
import { fitMapTo, fmtInt, fmtNum, hashFile, printText } from './format.js';

function Mark({ kind, value }) {
  return <span className={`ui-${kind} ui-${kind}--${value}`}>{kind === 'auth' ? (AUTHORITY_LABEL[value] || value) : (CLAIM_LABEL[value] || value)}</span>;
}

function hourLabel(h) {
  if (h === 0) return 'T0';
  return h < 0 ? `T−${Math.abs(h)}h` : `T+${h}h`;
}

const pct = (v) => (v == null ? '—' : `${fmtNum(v * 100, 0)}%`);

const DIMS = [
  ['spatial', 'Spatial'],
  ['infrastructure', 'Infrastructure'],
  ['environment', 'Environment'],
  ['population', 'Population'],
  ['administrative', 'Administrative'],
  ['operational', 'Operational'],
  ['calibration', 'Model calibration'],
];

function showOnMap(hub, event, predicted, withObserved) {
  const pts = [];
  const walk = (c) => { if (typeof c[0] === 'number') pts.push(c); else c.forEach(walk); };
  for (const f of event.area?.features || []) walk(f.geometry.coordinates);
  fitMapTo(pts, { padding: { top: 110, bottom: 70, left: 420, right: 60 } });
  hub.setOverlay({
    validation: {
      area: event.area,
      predicted: predicted || null,
      observed: withObserved ? event.observed?.floodExtent || null : null,
    },
  });
}

function EventPicker({ events, value, onChange }) {
  return (
    <Field label="Event">
      <select className="ui-input" value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Select a registered event</option>
        {events.map((e) => <option key={e.id} value={e.id}>{e.id} · {e.name} · {e.occurredAt}</option>)}
      </select>
    </Field>
  );
}

export function LimitationsDrawer({ hub, revision, scenario }) {
  const pack = useMemo(() => hub.assumptions(scenario), [hub, revision, scenario]);
  return (
    <>
      <Assumptions title="Assumptions" items={pack.assumptions} />
      <Assumptions title="Limitations" items={pack.limitations} />
    </>
  );
}

export function FloodSlicePanel({ hub, revision }) {
  const slice = useMemo(() => hub.floodSlice(), [hub, revision]);
  return (
    <div className="ui-panel">
      <div className="ui-label">Flood-response data pack</div>
      <p className={slice.verified ? 'ui-small' : 'ui-warnline'}>{slice.sentence}</p>
      <p className="ui-small ui-muted">The verified sentence appears only when every layer below is Authoritative. Screening data does not count, and this page does not raise region readiness.</p>
      <ol className="ui-chain">
        {slice.steps.map((s) => (
          <li key={s.id} className="ui-chain__step">
            <span className="ui-chain__label">{s.label}</span>
            <Mark kind="auth" value={s.authority} />
            <span className="ui-chain__why">{s.blocksVerified ? `Needed from ${s.agency}.` : `Registered · ${s.source}`}</span>
          </li>
        ))}
      </ol>
      <LimitationsDrawer hub={hub} revision={revision} />
    </div>
  );
}

export function EvidenceChainPanel({ hub, revision }) {
  const chain = useMemo(() => hub.floodEvidence(), [hub, revision]);
  const [open, setOpen] = useState('result');
  const selected = open === 'result' ? chain.result : open === 'model' ? chain.model : chain.inputs.find((i) => i.id === open);
  return (
    <div className="ui-panel">
      <div className="ui-label">Evidence chain</div>
      <p className="ui-small ui-muted">Result, then the model, then each input and its source. Selecting a step shows only what is loaded.</p>
      <ol className="ui-chain">
        <li className="ui-chain__step">
          <button type="button" className="ui-link" onClick={() => setOpen('result')}>{chain.result.label}</button>
          <Mark kind="claim" value={chain.result.claim} />
        </li>
        <li className="ui-chain__step">
          <button type="button" className="ui-link" onClick={() => setOpen('model')}>{chain.model.label}</button>
          <Mark kind="claim" value={chain.model.claim} />
        </li>
        {chain.inputs.map((input) => (
          <li key={input.id} className="ui-chain__step">
            <button type="button" className="ui-link" onClick={() => setOpen(input.id)}>{input.label}</button>
            <Mark kind="claim" value={input.claim} />
            <Mark kind="auth" value={input.authority} />
          </li>
        ))}
      </ol>
      {selected && (
        <div className="ui-block">
          <div className="ui-label">{selected.label}</div>
          <p className="ui-small">{selected.detail || selected.source}</p>
        </div>
      )}
      <p className="ui-small ui-muted">Causal relationships and their evidence are under Proof → Causal.</p>
    </div>
  );
}

const EMPTY_EVENT = {
  name: '', agency: '', occurredAt: '', registeredBy: '', supersedes: '',
  areaGeoJSON: '', rainfallDataset: '', rainfallSeries: '', knownNotes: '',
  observedDataset: '', observedAtHour: '0', floodExtentGeoJSON: '', floodExtentSource: '',
  roadClosures: '', roadClosureSource: '', populationAffected: '', populationSource: '',
  emergencyMinutes: '', trafficDelayPct: '',
  criteria: { iouMin: '', popErrorMaxPct: '', roadRecallMin: '', emergencyErrorMaxMin: '', declaredBy: '' },
};

function TextFile({ label, value, onChange, rows = 3, placeholder }) {
  const load = async (e) => {
    const f = e.target.files?.[0];
    if (f) onChange(await f.text());
  };
  return (
    <Field label={label}>
      <textarea className="ui-input" rows={rows} value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
      <input type="file" accept=".geojson,.json,.csv,.txt" onChange={load} aria-label={`Load ${label} from file`} />
    </Field>
  );
}

export function EventsPanel({ hub, revision }) {
  const events = useMemo(() => hub.events(), [hub, revision]);
  const [form, setForm] = useState(EMPTY_EVENT);
  const [files, setFiles] = useState([]);
  const [result, setResult] = useState(null);
  const [busy, setBusy] = useState(false);
  const [verified, setVerified] = useState({});
  const set = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));
  const setC = (k) => (e) => setForm((f) => ({ ...f, criteria: { ...f.criteria, [k]: e.target.value } }));

  const addFiles = async (e) => {
    const list = [...(e.target.files || [])];
    const hashed = await Promise.all(list.map(async (f) => ({ name: f.name, size: f.size, sha256: await hashFile(f) })));
    setFiles((prev) => [...prev, ...hashed]);
  };
  const submit = async () => {
    setBusy(true);
    const r = await hub.registerEvent({ ...form, sourceFiles: files });
    setBusy(false);
    setResult(r);
    if (r.ok) { setForm(EMPTY_EVENT); setFiles([]); }
  };
  const check = async (id) => {
    const ok = await hub.verifyEvent(id);
    setVerified((v) => ({ ...v, [id]: ok }));
  };

  return (
    <div className="ui-panel">
      <div className="ui-label">Historical events</div>
      <p className="ui-small ui-muted">A registered event is an immutable snapshot with a SHA-256 hash. It cannot be edited; a correction is a new event that names the one it supersedes. Accuracy is never typed in here. Acceptance criteria are declared now, before the model is scored.</p>
      {!events.length && <p className="sim-empty">No event is registered. Calibration and replay stay empty until one is.</p>}
      {events.map((e) => (
        <div key={e.id} className="ui-block">
          <div className="ui-label">{e.id} · {e.name}</div>
          <p className="ui-small">{e.agency} · T0 {e.occurredAt} · {e.rainfall.series.length} rainfall readings · {e.observed.floodExtent ? 'observed extent filed' : 'no observed extent'}{e.supersedes ? ` · supersedes ${e.supersedes}` : ''}</p>
          <p className="ui-small ui-muted">Snapshot {e.hash.slice(0, 16)}… · {e.sourceFiles.length} source files hashed{verified[e.id] != null ? ` · integrity ${verified[e.id] ? 'verified' : 'FAILED'}` : ''}</p>
          <button type="button" className="ui-link" onClick={() => check(e.id)}>Verify snapshot hash</button>
        </div>
      ))}

      <div className="ui-label">Register an event</div>
      <Field label="Event name"><input className="ui-input" value={form.name} onChange={(e) => set('name')(e.target.value)} /></Field>
      <Field label="Reporting agency"><input className="ui-input" value={form.agency} onChange={(e) => set('agency')(e.target.value)} placeholder="Agency that documented the event" /></Field>
      <Field label="Event date / T0"><input className="ui-input" value={form.occurredAt} onChange={(e) => set('occurredAt')(e.target.value)} placeholder="YYYY-MM-DD or YYYY-MM-DDTHH:MM" /></Field>
      <Field label="Registered by"><input className="ui-input" value={form.registeredBy} onChange={(e) => set('registeredBy')(e.target.value)} /></Field>
      <Field label="Supersedes (optional)"><input className="ui-input" value={form.supersedes} onChange={(e) => set('supersedes')(e.target.value)} placeholder="EVENT-0001" /></Field>
      <TextFile label="Geographic area (GeoJSON polygon, EPSG:4326)" value={form.areaGeoJSON} onChange={set('areaGeoJSON')} />
      <Field label="Rainfall dataset"><input className="ui-input" value={form.rainfallDataset} onChange={(e) => set('rainfallDataset')(e.target.value)} placeholder="Station or grid product, agency" /></Field>
      <TextFile label="Rainfall observations (hour,mm/hr per line; hour relative to T0)" value={form.rainfallSeries} onChange={set('rainfallSeries')} placeholder={'-24,0\n-6,12\n0,48'} />
      <TextFile label="What was known (hour|note per line, optional)" value={form.knownNotes} onChange={set('knownNotes')} placeholder="-6|IMD orange alert issued" />
      <Field label="Observed dataset"><input className="ui-input" value={form.observedDataset} onChange={(e) => set('observedDataset')(e.target.value)} /></Field>
      <Field label="Observations taken at">
        <select className="ui-input" value={form.observedAtHour} onChange={(e) => set('observedAtHour')(e.target.value)}>
          {REPLAY_HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}
        </select>
      </Field>
      <TextFile label="Observed flood extent (GeoJSON polygon, optional)" value={form.floodExtentGeoJSON} onChange={set('floodExtentGeoJSON')} />
      <Field label="Flood extent source"><input className="ui-input" value={form.floodExtentSource} onChange={(e) => set('floodExtentSource')(e.target.value)} placeholder="Survey, satellite product, agency" /></Field>
      <Field label="Road closures (one per line or comma-separated)"><textarea className="ui-input" rows={2} value={form.roadClosures} onChange={(e) => set('roadClosures')(e.target.value)} /></Field>
      <Field label="Road closure source"><input className="ui-input" value={form.roadClosureSource} onChange={(e) => set('roadClosureSource')(e.target.value)} /></Field>
      <div className="ui-grid2">
        <Field label="Population affected"><input className="ui-input" value={form.populationAffected} onChange={(e) => set('populationAffected')(e.target.value)} /></Field>
        <Field label="Population source"><input className="ui-input" value={form.populationSource} onChange={(e) => set('populationSource')(e.target.value)} /></Field>
        <Field label="Observed emergency travel (min)"><input className="ui-input" value={form.emergencyMinutes} onChange={(e) => set('emergencyMinutes')(e.target.value)} /></Field>
        <Field label="Observed traffic delay (%)"><input className="ui-input" value={form.trafficDelayPct} onChange={(e) => set('trafficDelayPct')(e.target.value)} /></Field>
      </div>
      <Field label="Source files (hashed, not uploaded)"><input type="file" multiple onChange={addFiles} /></Field>
      {files.length > 0 && <ul className="ui-list">{files.map((f) => <li key={f.sha256}>{f.name} · {fmtInt(f.size)} bytes · {f.sha256.slice(0, 12)}…</li>)}</ul>}
      <div className="ui-label">Acceptance criteria (declared before scoring)</div>
      <div className="ui-grid2">
        <Field label="Flood extent IoU ≥"><input className="ui-input" value={form.criteria.iouMin} onChange={setC('iouMin')} placeholder="0–1" /></Field>
        <Field label="|Population error| ≤ %"><input className="ui-input" value={form.criteria.popErrorMaxPct} onChange={setC('popErrorMaxPct')} /></Field>
        <Field label="Road closure recall ≥"><input className="ui-input" value={form.criteria.roadRecallMin} onChange={setC('roadRecallMin')} placeholder="0–1" /></Field>
        <Field label="|Emergency error| ≤ min"><input className="ui-input" value={form.criteria.emergencyErrorMaxMin} onChange={setC('emergencyErrorMaxMin')} /></Field>
      </div>
      <Field label="Criteria declared by"><input className="ui-input" value={form.criteria.declaredBy} onChange={setC('declaredBy')} /></Field>
      <button type="button" className="sim-btn sim-btn--primary" disabled={busy} onClick={submit}>{busy ? 'Hashing…' : 'Register event snapshot'}</button>
      {result && !result.ok && <ul className="ui-list">{result.errors.map((e) => <li key={e} className="ui-warnline">{e}</li>)}</ul>}
      {result?.ok && <p className="ui-small">Registered {result.event.id} · hash {result.event.hash.slice(0, 16)}…{result.warning ? ` · ${result.warning}` : ''}</p>}
    </div>
  );
}

export function ReplayPanel({ hub, revision }) {
  const events = useMemo(() => hub.events(), [hub, revision]);
  const [id, setId] = useState('');
  const [hour, setHour] = useState(0);
  const event = events.find((e) => e.id === id) || null;
  const pred = useMemo(() => (event ? hub.replayAt(event.id, hour) : null), [hub, revision, event, hour]);
  const corridors = useMemo(() => new Map((hub.getModel().meta.corridors || []).map((c) => [c.id, c.name])), [hub, revision]);
  const rain = event?.rainfall.series.find((r) => r.hour === hour) || null;
  const notes = event?.known.filter((k) => k.hour === hour) || [];
  const o = event?.observed;
  const observedVisible = Boolean(event && hour >= (o?.atHour ?? 0));

  return (
    <div className="ui-panel">
      <div className="ui-label">Event replay</div>
      <p className="ui-small ui-muted">For each hour: what was filed as known, what the current model predicts from that hour’s rainfall only, and what was observed. Nothing is filled in for hours without filings.</p>
      {!events.length && <p className="sim-empty">Register an event under Proof → Events first.</p>}
      <EventPicker events={events} value={id} onChange={setId} />
      <div className="ui-tabs" role="tablist" aria-label="Replay hours">
        {REPLAY_HOURS.map((h) => (
          <button key={h} type="button" role="tab" aria-selected={h === hour} className={`ui-tabs__btn${h === hour ? ' is-active' : ''}`} onClick={() => setHour(h)}>{hourLabel(h)}</button>
        ))}
      </div>
      {event && (
        <>
          <div className="ui-block">
            <div className="ui-label">What was known · {hourLabel(hour)}</div>
            <ul className="ui-list">
              <li>Rainfall: {rain ? `${rain.mmHr} mm/hr (${event.rainfall.dataset})` : 'none filed for this hour'}</li>
              {notes.map((n) => <li key={n.note}>{n.note}</li>)}
              {!notes.length && <li className="ui-muted">Traffic, AQI, and infrastructure status: none filed with this event for this hour.</li>}
            </ul>
          </div>
          <div className="ui-block">
            <div className="ui-label">What UrbanReality predicts · current model</div>
            {!pred?.available && <p className="ui-small ui-muted">{pred?.reason}</p>}
            {pred?.available && (
              <ul className="ui-facts">
                <li>Flooded zones <strong>{pred.floodedZoneIds.length} of {pred.zoneCount}</strong></li>
                <li>Population exposed <strong>{fmtInt(pred.exposedPop)}</strong></li>
                <li>Roads losing capacity <strong>{pred.closedCorridors.map((c) => corridors.get(c) || c).join(', ') || 'none'}</strong></li>
                <li>Traffic v/c change <strong>{pred.trafficDeltaPct == null ? '—' : `${fmtNum(pred.trafficDeltaPct, 1)}%`}</strong></li>
                <li>Emergency travel <strong>{pred.emergencyMinutes == null ? '—' : `${fmtNum(pred.emergencyMinutes, 1)} min`}</strong></li>
              </ul>
            )}
            <p className="ui-small ui-muted">{FLOODED_DEFINITION} This is today’s model replayed, not a forecast issued at the time.</p>
          </div>
          <div className="ui-block">
            <div className="ui-label">What actually happened</div>
            {!observedVisible && <p className="ui-small ui-muted">Observations were filed for {hourLabel(o.atHour)}. Nothing is shown before then.</p>}
            {observedVisible && (
              <ul className="ui-list">
                <li>Flood extent: {o.floodExtent ? `${o.floodExtent.features.length} polygon(s) · ${o.floodExtentSource}` : 'not filed'}</li>
                <li>Road closures: {o.roadClosures.length ? `${o.roadClosures.join(', ')} · ${o.roadClosureSource}` : 'not filed'}</li>
                <li>Population affected: {o.populationAffected != null ? `${fmtInt(o.populationAffected)} · ${o.populationSource}` : 'not filed'}</li>
                <li>Emergency travel: {o.emergencyMinutes != null ? `${o.emergencyMinutes} min` : 'not filed'}</li>
              </ul>
            )}
          </div>
          <button type="button" className="sim-btn" onClick={() => showOnMap(hub, event, pred?.available ? pred.predictedExtent : null, observedVisible)}>Show on map</button>
          <p className="ui-small ui-muted">Map: blue = predicted flooded zones, red = observed extent, purple where they overlap, dashed = event area.</p>
        </>
      )}
    </div>
  );
}

export function ValidationPanel({ hub, revision }) {
  const events = useMemo(() => hub.events(), [hub, revision]);
  const [id, setId] = useState('');
  const [latest, setLatest] = useState(null);
  const [reportId, setReportId] = useState('');
  const [by, setBy] = useState('');
  const [msg, setMsg] = useState(null);
  const event = events.find((e) => e.id === id) || null;
  const evals = useMemo(() => (id ? hub.evaluations(id) : []), [hub, revision, id]);
  const report = reportId ? hub.validationReport(reportId) : '';
  const changes = useMemo(() => hub.modelChanges(), [hub, revision]);
  const [adv, setAdv] = useState({});

  const run = () => {
    const r = hub.evaluateEvent(id);
    setLatest(r);
    setReportId(r.id);
    if (r.predictedExtent) showOnMap(hub, event, r.predictedExtent, true);
  };
  const open = () => {
    const r = hub.openModelChange({ evaluationId: reportId, openedBy: by });
    setMsg(r.ok ? `Opened ${r.change.id}. The model is unchanged.` : r.errors.join(' '));
  };
  const advance = (cid) => {
    const r = hub.advanceModelChange(cid, adv[cid] || {});
    setMsg(r.ok ? `${cid} moved to ${r.change.stage}.` : r.errors.join(' '));
  };

  return (
    <div className="ui-panel">
      <div className="ui-label">Spatial validation</div>
      <p className="ui-small ui-muted">Replays the current model at the event’s observation hour and compares it with the filed observations. “Validated for this event” appears only when every criterion declared at registration is met. Nothing here retrains the model.</p>
      {!events.length && <p className="sim-empty">No registered event. There is nothing to validate against yet.</p>}
      <EventPicker events={events} value={id} onChange={(v) => { setId(v); setLatest(null); setReportId(''); }} />
      {event && <button type="button" className="sim-btn sim-btn--primary" onClick={run}>Run evaluation</button>}
      {latest && (
        <div className="ui-block">
          <div className="ui-label">{latest.id} · {latest.status}</div>
          {latest.spatial && (
            <ul className="ui-facts">
              <li>IoU <strong>{pct(latest.spatial.iou)}</strong></li>
              <li>Precision <strong>{pct(latest.spatial.precision)}</strong></li>
              <li>Recall <strong>{pct(latest.spatial.recall)}</strong></li>
              <li>False positive area <strong>{fmtNum(latest.spatial.falsePositiveKm2, 2)} km²</strong></li>
              <li>False negative area <strong>{fmtNum(latest.spatial.falseNegativeKm2, 2)} km²</strong></li>
            </ul>
          )}
          <ol className="ui-chain">
            {latest.stages.map((s) => (
              <li key={s.id} className="ui-chain__step">
                <span className="ui-chain__label">{s.label}</span>
                <span className="ui-chain__delta">{s.input ? 'input' : !s.observed ? 'not observed' : s.met == null ? 'no criterion' : s.met ? 'met' : 'not met'}</span>
                <span className="ui-chain__why">{s.detail}{s.criterion ? ` · criterion ${s.criterion}` : ''}</span>
              </li>
            ))}
          </ol>
        </div>
      )}
      {evals.length > 0 && (
        <Field label="Evaluation">
          <select className="ui-input" value={reportId} onChange={(e) => setReportId(e.target.value)}>
            <option value="">Select</option>
            {evals.map((e) => <option key={e.id} value={e.id}>{e.id} · {e.status}</option>)}
          </select>
        </Field>
      )}
      {report && (
        <>
          <pre className="ui-small" style={{ whiteSpace: 'pre-wrap' }}>{report}</pre>
          <button type="button" className="sim-btn" onClick={() => printText(report)}>Print validation report</button>
          <div className="ui-label">Model change request</div>
          <p className="ui-small ui-muted">Observed error can open a request. It cannot change the model by itself.</p>
          <Field label="Opened by"><input className="ui-input" value={by} onChange={(e) => setBy(e.target.value)} /></Field>
          <button type="button" className="sim-btn" onClick={open}>Open change request from {reportId}</button>
        </>
      )}
      <div className="ui-label">Models in use</div>
      <ul className="ui-list">{MODEL_REGISTRY.map((m) => <li key={m.id}>{m.label} {m.version} · {m.status}</li>)}</ul>
      {changes.map((c) => {
        const i = CHANGE_STAGES.findIndex((s) => s.id === c.stage);
        const next = CHANGE_STAGES[i + 1];
        return (
          <div key={c.id} className="ui-block">
            <div className="ui-label">{c.id} · {c.modelId} {c.fromVersion} · {c.stage}</div>
            <p className="ui-small">{CHANGE_STAGES.map((s) => (s.id === c.stage ? `【${s.label}】` : s.label)).join(' → ')}</p>
            {next && (
              <>
                <p className="ui-small ui-muted">Next: {next.label} — {next.needs}</p>
                {next.id !== 'PRODUCTION' && (
                  <div className="ui-grid2">
                    <Field label="By"><input className="ui-input" value={adv[c.id]?.by || ''} onChange={(e) => setAdv({ ...adv, [c.id]: { ...adv[c.id], by: e.target.value } })} /></Field>
                    <Field label="Evidence / reference"><input className="ui-input" value={adv[c.id]?.evidence || ''} onChange={(e) => setAdv({ ...adv, [c.id]: { ...adv[c.id], evidence: e.target.value } })} /></Field>
                  </div>
                )}
                <button type="button" className="sim-btn" onClick={() => advance(c.id)}>Advance to {next.label}</button>
              </>
            )}
          </div>
        );
      })}
      {msg && <p className="ui-small">{msg}</p>}
    </div>
  );
}

export function CausalPanel({ hub, revision }) {
  const rows = useMemo(() => hub.causalRegistry(), [hub, revision]);
  const method = activeMethod();
  const [who, setWho] = useState('');
  const [reason, setReason] = useState('');
  const [msg, setMsg] = useState(null);
  const move = (id, target) => {
    const r = hub.transitionCausal(id, target, { by: who, reason });
    setMsg(r.ok ? `${id} → ${target}` : r.errors.join(' '));
  };
  return (
    <div className="ui-panel">
      <div className="ui-label">Causal model registry</div>
      <p className="ui-small ui-muted">{CAUSAL_STATUS.join(' → ')}. A promotion needs a named reviewer and supporting evaluations counted from registered events. Methodology {method.id}.</p>
      <Assumptions title="Methodology" items={[
        `Supported: ${method.supported.minEvents} event(s). ${method.supported.rationale}`,
        `Validated: ${method.validated.minEvents} events across ${method.validated.minDistinctYears} years. ${method.validated.rationale}`,
        method.monitored.rationale,
        method.retired.rationale,
      ]} />
      <div className="ui-grid2">
        <Field label="Reviewer"><input className="ui-input" value={who} onChange={(e) => setWho(e.target.value)} /></Field>
        <Field label="Reason (for retiring)"><input className="ui-input" value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
      {rows.map((r) => {
        const next = CAUSAL_STATUS[CAUSAL_STATUS.indexOf(r.status) + 1];
        return (
          <div key={r.id} className="ui-block">
            <div className="ui-label">{r.id} · {r.status}</div>
            <p className="ui-small">{r.cause} → {r.effect}</p>
            <p className="ui-small ui-muted">{r.mechanism}. Supporting evaluations: {r.evidence.length}. {r.stage ? `Observable as the ${r.stage} stage of an event.` : 'No observable stage linked.'} Last reviewed: {r.reviewedAt ? `${r.reviewedAt.slice(0, 10)} by ${r.reviewer}` : 'not reviewed'}.</p>
            {next && next !== 'RETIRED' && <p className="ui-small ui-muted">To reach {next}: {requirementFor(r, next)}</p>}
            {next && next !== 'RETIRED' && <button type="button" className="ui-link" onClick={() => move(r.id, next)}>Promote to {next}</button>}
            {r.status !== 'RETIRED' && <button type="button" className="ui-link" onClick={() => move(r.id, 'RETIRED')}>Retire</button>}
          </div>
        );
      })}
      {msg && <p className="ui-small">{msg}</p>}
    </div>
  );
}

export function GapsPanel({ hub, revision }) {
  const gaps = useMemo(() => hub.gaps(), [hub, revision]);
  const dims = useMemo(() => hub.dimensions(), [hub, revision]);
  const overall = useMemo(() => hub.readiness().overall, [hub, revision]);
  const [open, setOpen] = useState(null);
  const [req, setReq] = useState({});
  const [letter, setLetter] = useState('');
  const [msg, setMsg] = useState(null);
  const gap = gaps.find((g) => g.id === open) || null;
  const spec = gap ? DATASET_SPECS[gap.id] : null;

  useEffect(() => {
    setLetter('');
    setMsg(null);
  }, [open]);

  const save = () => {
    const r = hub.updateDataRequest(gap.id, { ...gap.request, ...req[gap.id] });
    setMsg(r.ok ? `Saved · ${r.request.status}` : r.errors.join(' '));
  };
  const field = (k) => req[gap.id]?.[k] ?? gap.request[k] ?? '';
  const setField = (k) => (e) => setReq({ ...req, [gap.id]: { ...req[gap.id], [k]: e.target.value } });

  return (
    <div className="ui-panel">
      <div className="ui-label">Data acquisition plan</div>
      <p className="ui-small ui-muted">Region readiness stays {fmtNum(overall * 100, 0)}%. Gaps are ranked by workflows they unblock, not by how much they would move that number. A request closes only when the file is registered as Authoritative.</p>
      <ul className="ui-facts">
        {DIMS.map(([id, label]) => <li key={id}>{label} <strong>{fmtNum(dims[id] * 100, 0)}%</strong></li>)}
        <li>Overall <strong>{fmtNum(overall * 100, 0)}%</strong></li>
      </ul>
      <ol className="ui-chain">
        {gaps.map((g, i) => (
          <li key={g.id} className="ui-chain__step">
            <button type="button" className="ui-link" onClick={() => setOpen(g.id)}>{i + 1}. {g.label}</button>
            <Mark kind="auth" value={g.authority} />
            <span className="ui-chain__why">{g.priority} · unlocks {g.workflows.length} · {g.request.status}</span>
          </li>
        ))}
      </ol>
      {gap && spec && (
        <div className="ui-block">
          <div className="ui-label">{gap.label} data gap</div>
          <ul className="ui-facts">
            <li>Current status <strong>{AUTHORITY_LABEL[gap.authority]}</strong></li>
            <li>Required <strong>{spec.required}</strong></li>
            <li>Recommended authority <strong>{spec.authority}</strong></li>
            <li>Workflows unlocked <strong>{gap.workflows.length}</strong></li>
          </ul>
          <p className="ui-small">Why it matters: {gap.workflows.join(', ')}.</p>
          <p className="ui-small ui-muted">Fields: {spec.fields.join(', ')}. Temporal: {spec.temporal}. Format: {spec.format}.</p>
          <div className="ui-grid2">
            <Field label="Requested from"><input className="ui-input" value={field('requestedFrom')} onChange={setField('requestedFrom')} placeholder={spec.authority} /></Field>
            <Field label="Requested by"><input className="ui-input" value={field('requestedBy')} onChange={setField('requestedBy')} placeholder="Planning Department" /></Field>
            <Field label="Requested date"><input className="ui-input" value={field('requestedAt')} onChange={setField('requestedAt')} placeholder="YYYY-MM-DD" /></Field>
            <Field label="Status">
              <select className="ui-input" value={field('status') || 'NOT REQUESTED'} onChange={setField('status')}>
                {REQUEST_STATUS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
            </Field>
          </div>
          <button type="button" className="sim-btn" onClick={save}>Save request status</button>
          <button type="button" className="sim-btn" onClick={() => setLetter(hub.dataRequestLetter(gap.id))}>Generate data request</button>
          {msg && <p className="ui-small">{msg}</p>}
          {letter && (
            <>
              <pre className="ui-small" style={{ whiteSpace: 'pre-wrap' }}>{letter}</pre>
              <button type="button" className="sim-btn" onClick={() => printText(letter)}>Print data request</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}

export function DeployPanel({ hub, revision }) {
  const rows = useMemo(() => hub.deployment(), [hub, revision]);
  return (
    <div className="ui-panel">
      <div className="ui-label">Government deployment readiness</div>
      <p className="ui-small ui-muted">This is not twin health and not region readiness. A warning means the control is absent in this build.</p>
      <ul className="ui-list">
        {rows.map((r) => (
          <li key={r.id}>{r.ok ? '✓' : '⚠'} {r.label} — {r.note}</li>
        ))}
      </ul>
      <div className="ui-label">Approval thresholds</div>
      <ul className="ui-list">
        <li>No command: nothing reaches CommandBus.</li>
        <li>Low-impact planning command: planner.</li>
        <li>Place, remove, zone paint, or policy: planner review, then commissioner.</li>
        <li>Emergency dispatch: disaster officer. Commissioner does not substitute.</li>
      </ul>
      <p className="ui-small ui-muted">The workspace menu chooses which of those unsigned actions this browser will accept. It does not identify a person. All workspaces cannot dispatch.</p>
    </div>
  );
}

export function ModeBar({ hub, revision }) {
  const mode = useMemo(() => hub.mode(), [hub, revision]);
  const [matches, setMatches] = useState(null);
  const [msg, setMsg] = useState(null);
  const [by, setBy] = useState('');
  useEffect(() => {
    let alive = true;
    if (mode.snapshot) hub.snapshotMatches().then((m) => { if (alive) setMatches(m); });
    return () => { alive = false; };
  }, [hub, revision, mode.snapshot]);
  const change = (next) => {
    const r = hub.setMode(next);
    setMsg(r.ok ? null : r.errors.join(' '));
  };
  const freeze = async () => {
    const s = await hub.freezeSnapshot(by);
    setMsg(`Snapshot frozen · ${s.hash.slice(0, 12)}…`);
  };
  return (
    <div className={`ui-mode ui-mode--${mode.id}`}>
      <div className="ui-mode__head">
        <strong>MODE: {mode.label.toUpperCase()}</strong>
        {mode.id === 'validation' && mode.snapshot && (
          <span> · DATA SNAPSHOT {mode.snapshot.createdAt.slice(0, 10)} · {mode.snapshot.hash.slice(0, 10)}{matches === false ? ' · ⚠ current data differs from the snapshot — refreeze or reload the registered files' : ''}</span>
        )}
      </div>
      <p className="ui-small ui-muted">{mode.note}</p>
      <div className="ui-grid2">
        <Field label="Run mode">
          <select className="ui-input ui-input--sm" value={mode.id} onChange={(e) => change(e.target.value)}>
            <option value="production">Production</option>
            <option value="validation">Validation</option>
            <option value="demonstration">Demonstration</option>
          </select>
        </Field>
        <Field label="Freeze snapshot as">
          <input className="ui-input ui-input--sm" value={by} onChange={(e) => setBy(e.target.value)} placeholder="Name" />
        </Field>
      </div>
      <button type="button" className="ui-link" onClick={freeze}>Freeze data snapshot (layers + events)</button>
      {msg && <p className="ui-small">{msg}</p>}
    </div>
  );
}

export function EnvironmentStatus({ hub, revision }) {
  const [probes, setProbes] = useState(null);
  const live = hub.mode().live;
  useEffect(() => {
    let alive = true;
    if (!live) return undefined;
    hub.probeServices().then((rows) => { if (alive) setProbes(rows); });
    return () => { alive = false; };
  }, [hub, live]);
  const env = useMemo(() => hub.environment(live ? probes : null), [hub, revision, probes, live]);
  const dot = { on: '●', off: '○', down: '○', checking: '…' };
  return (
    <div className={`ui-envstatus ui-envstatus--${env.status === 'DEGRADED' ? 'warn' : 'ok'}`} role={env.status === 'DEGRADED' ? 'alert' : 'status'}>
      <div className="ui-label">Environment data · {env.status}</div>
      <ul className="ui-envstatus__rows">
        {env.rows.map((r) => <li key={r.id} className={`is-${r.state}`}>{dot[r.state]} {r.label} <span>{r.text}</span></li>)}
      </ul>
      <p className="ui-small">{env.impact}</p>
    </div>
  );
}

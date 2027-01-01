import { useState } from 'react';
import UrbanIntelligence from '../../../simulation/intelligence/UrbanIntelligence.js';
import { classifyFreshness, kindLabel } from '../../../simulation/intelligence/provenance.js';
import { METRICS } from '../../../simulation/intelligence/zoneModel.js';
import { UNCERTAINTY } from '../../../simulation/intelligence/authority.js';
import { CLAIM_LABEL } from '../../../simulation/intelligence/provenance.js';
import { LOCALE, deltaTone, fmtDelta, fmtMetric } from './format.js';

const KIND_TONE = { live: 'live', observed: 'ok', forecast: 'ok', reference: 'ref', modeled: 'model', simulated: 'sim', unavailable: 'bad' };

/** Freshness + kind for one provenance record — never claims live for stale data. */
export function DataBadge({ prov, compact = false }) {
  if (!prov) return null;
  const f = classifyFreshness(prov);
  const warn = f.warn && (f.status === 'DELAYED' || f.status === 'STALE' || f.status === 'UNKNOWN');
  const label = warn ? `⚠ ${f.label}` : prov.kind === 'live' ? (f.status === 'LIVE' ? `● LIVE · ${f.label}` : f.label) : kindLabel(prov.kind);
  return (
    <span className={`ui-badge ui-badge--${warn ? 'warn' : KIND_TONE[prov.kind] || 'model'}${compact ? ' ui-badge--compact' : ''}`} title={[prov.source, prov.method, prov.coverage].filter(Boolean).join(' · ')}>
      {label}
    </span>
  );
}

export function ConfidencePill({ level }) {
  if (!level) return null;
  return <span className={`ui-conf ui-conf--${level}`}>{level} confidence</span>;
}

/** Evidence / provenance list with "View on map". */
export function EvidenceList({ items = [], title = 'Evidence & provenance' }) {
  const [open, setOpen] = useState(null);
  if (!items.length) return null;
  return (
    <div className="ui-block">
      <div className="ui-label">{title}</div>
      <ul className="ui-evidence">
        {items.map((e, i) => {
          const key = `${e.id || e.source}-${i}`;
          const layer = e.layer || (e.id === 'zones' || e.id === 'zone-model' ? 'population' : e.id === 'graph' ? 'infrastructure' : null);
          const prov = { kind: e.kind, source: e.source, updatedAt: e.updatedAt, method: e.method, maxAgeMinutes: e.kind === 'live' ? 90 : null };
          return (
            <li key={key} className="ui-evidence__item">
              <div className="ui-evidence__row">
                <button type="button" className="ui-link" onClick={() => setOpen(open === key ? null : key)} aria-expanded={open === key}>
                  {e.label || e.source}
                </button>
                <span className="ui-evidence__meta">
                  {e.claim && <span className={`ui-claim ui-claim--${e.claim}`}>{CLAIM_LABEL[e.claim] || e.claim}</span>}
                  {e.kind && <DataBadge prov={prov} compact />}
                  {layer && (
                    <button type="button" className="ui-mini-btn" onClick={() => UrbanIntelligence.viewLayer(layer)}>
                      View on map
                    </button>
                  )}
                </span>
              </div>
              {open === key && (
                <dl className="ui-evidence__detail">
                  <dt>Source</dt><dd>{e.source}</dd>
                  {e.method && (<><dt>Method</dt><dd>{e.method}</dd></>)}
                  {e.model && (<><dt>Model</dt><dd>{e.model}</dd></>)}
                  {e.confidence && (<><dt>Confidence</dt><dd>{e.confidence}</dd></>)}
                  {e.updatedAt && (<><dt>Updated</dt><dd>{new Date(e.updatedAt).toLocaleString(LOCALE)}</dd></>)}
                  {e.detail && (<><dt>Detail</dt><dd>{e.detail}</dd></>)}
                </dl>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function Assumptions({ items = [], title = 'Assumptions' }) {
  const [open, setOpen] = useState(false);
  if (!items?.length) return null;
  return (
    <div className="ui-block">
      <button type="button" className="ui-link ui-label" onClick={() => setOpen(!open)} aria-expanded={open}>
        {open ? '▾' : '▸'} {title} ({items.length})
      </button>
      {open && <ul className="ui-assumptions">{items.map((a) => <li key={a}>{a}</li>)}</ul>}
    </div>
  );
}

/** Horizontal bar 0..1. */
export function Bar({ value, tone = 'accent', label }) {
  const w = Math.max(0, Math.min(1, Number(value) || 0)) * 100;
  return (
    <span className="ui-bar" title={label}>
      <span className={`ui-bar__fill ui-bar__fill--${tone}`} style={{ width: `${w}%` }} />
    </span>
  );
}

/** Before / after table with signed deltas. rows: [{ key,label,before,after,deltaPct,higherIsWorse,fmt }] */
export function DeltaTable({ rows = [], beforeLabel = 'Before', afterLabel = 'After' }) {
  if (!rows.length) return null;
  return (
    <table className="sim-cmp-table ui-delta">
      <thead>
        <tr><th>Metric</th><th>{beforeLabel}</th><th>{afterLabel}</th><th>Δ</th></tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key || r.label}>
            <td>{r.label}</td>
            <td>{r.fmt ? r.fmt(r.before) : fmtMetric(r.key, r.before)}</td>
            <td>{r.fmt ? r.fmt(r.after) : fmtMetric(r.key, r.after)}</td>
            <td className={`ui-tone--${deltaTone(r.deltaPct, r.higherIsWorse ?? METRICS[r.key]?.higherIsWorse ?? true)}`}>
              {fmtDelta(r.deltaPct)}
              {r.range && <span className="ui-range"> [{fmtDelta(r.range[0])}…{fmtDelta(r.range[1])}]</span>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Consequence chain: Population +20% → Traffic +13% → … */
export function ChainView({ chain = [] }) {
  const steps = chain.filter((c) => c.available && c.deltaPct != null && Math.abs(c.deltaPct) >= 0.05);
  if (!steps.length) return <p className="sim-empty">No material change propagated through the model.</p>;
  return (
    <ol className="ui-chain">
      {steps.map((s) => (
        <li key={s.key} className="ui-chain__step" title={[s.why, s.basis].filter(Boolean).join(' — ')}>
          <span className="ui-chain__label">{s.label}</span>
          <span className={`ui-chain__delta ui-tone--${deltaTone(s.deltaPct, METRICS[s.key]?.higherIsWorse ?? s.key !== 'jobs')}`}>{fmtDelta(s.deltaPct)}</span>
          {s.from?.length > 0 && <span className="ui-chain__why">{s.why}</span>}
        </li>
      ))}
    </ol>
  );
}

export function Stat({ label, value, sub, tone }) {
  return (
    <div className={`ui-stat${tone ? ` ui-stat--${tone}` : ''}`}>
      <div className="ui-stat__label">{label}</div>
      <div className="ui-stat__value">{value}</div>
      {sub && <div className="ui-stat__sub">{sub}</div>}
    </div>
  );
}

export function Field({ label, children }) {
  return (
    <label className="ui-field">
      <span className="ui-field__label">{label}</span>
      {children}
    </label>
  );
}

/** Shows the zone currently selected on the map, or a prompt to click one. */
export function ZoneTarget({ hub, zoneId, hint = 'Click the map to choose an area.' }) {
  const z = zoneId ? hub.getModel().byId.get(zoneId) : null;
  return (
    <div className="ui-target">
      <span className="ui-target__dot" aria-hidden />
      {z ? (
        <span><strong>{z.name}</strong> · {z.cityName} <span className="ui-muted">({z.id})</span></span>
      ) : (
        <span className="ui-muted">{hint}</span>
      )}
    </div>
  );
}

export function UncertaintyNote({ topics = ['flood'] }) {
  const rows = topics.map((id) => UNCERTAINTY[id]).filter(Boolean);
  if (!rows.length) return null;
  return (
    <div className="ui-block">
      <div className="ui-label">What the model does not know</div>
      {rows.map((u) => (
        <p key={u.driver} className="ui-small">
          <strong>{u.confidence} confidence.</strong> {u.driver}. {u.text}
        </p>
      ))}
    </div>
  );
}

export function Level({ level }) {
  const l = String(level || '').toUpperCase();
  return <span className={`ui-level ui-level--${l.toLowerCase()}`}>{l || '—'}</span>;
}

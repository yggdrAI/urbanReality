import { useEffect, useMemo, useState } from 'react';
import { RELATION_CLASS } from '../../../simulation/intelligence/knowledgeGraph.js';
import { NCR_CITIES } from '../../../simulation/intelligence/referenceData.js';
import { LAND_USE_LABELS } from '../../../simulation/intelligence/zoneModel.js';
import { classifyFreshness, formatAge } from '../../../simulation/intelligence/provenance.js';
import { Assumptions, Bar, ConfidencePill, DataBadge, EvidenceList, Field, Level, Stat, ZoneTarget } from './common.jsx';
import { fmtCompact, fmtInt, fmtMetric, fmtNum, fmtShare, focusMap, focusZone } from './format.js';

const ENGINE_TAB = { heat: 'heat', green: 'green', policy: 'policy', plan: 'sites', budget: 'budget', water: 'water' };

function fmtIndicator(ind, v) {
  if (!Number.isFinite(v)) return 'Unavailable';
  if (ind.unit === 'share') return fmtShare(v);
  if (ind.unit === 'AQI' || ind.unit === 'min') return fmtNum(v, ind.unit === 'AQI' ? 0 : 1);
  return fmtNum(v, 2);
}

// ── #9 City health (decomposable) ─────────────────────────────────
export function HealthPanel({ hub, revision }) {
  const [cityId, setCityId] = useState('');
  const [open, setOpen] = useState('environment');
  const health = useMemo(() => hub.health({ cityId: cityId || null }), [hub, revision, cityId]);

  return (
    <div className="ui-panel">
      <Field label="Scope">
        <select className="ui-input" value={cityId} onChange={(e) => setCityId(e.target.value)}>
          <option value="">Delhi NCR</option>
          {NCR_CITIES.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
      </Field>
      <p className="sim-hint">No single composite score. Each domain is the mean of its indicators, each scaled between a stated good and bad bound (100 = at the good bound).</p>
      {health.domains.map((d) => (
        <div key={d.id} className="ui-domain">
          <button type="button" className="ui-domain__head" onClick={() => setOpen(open === d.id ? null : d.id)} aria-expanded={open === d.id}>
            <span className="ui-domain__label">{d.label}</span>
            <Bar value={(d.condition ?? 0) / 100} tone={d.condition >= 66 ? 'good' : d.condition >= 33 ? 'warn' : 'bad'} />
            <span className="ui-num">{d.condition != null ? Math.round(d.condition) : '—'}</span>
            <ConfidencePill level={d.confidence} />
          </button>
          {open === d.id && (
            <table className="sim-cmp-table ui-indicators">
              <thead><tr><th>Indicator</th><th>Value</th><th>Bounds (good → bad)</th><th>Cond.</th></tr></thead>
              <tbody>
                {d.indicators.map((ind) => (
                  <tr key={ind.key}>
                    <td>
                      <button type="button" className="ui-link" onClick={() => hub.viewLayer(ind.layer)} title="View on map">{ind.label}</button>
                      <div><DataBadge prov={ind.provenance} compact /></div>
                    </td>
                    <td className="ui-num">{fmtIndicator(ind, ind.value)}</td>
                    <td className="ui-num ui-muted">{fmtIndicator(ind, ind.good)} → {fmtIndicator(ind, ind.bad)}</td>
                    <td className="ui-num">{ind.condition != null ? Math.round(ind.condition) : '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      ))}
      <p className="sim-hint">{health.method} Hospital-bed access counts only the major hospitals in the reference set, so it understates real capacity.</p>
    </div>
  );
}

// ── #10 Ward intelligence ──────────────────────────────────────────
export function WardPanel({ hub, revision, onNavigate }) {
  const zoneId = hub.overlay.selectedZoneId;
  const ward = useMemo(() => (zoneId ? hub.ward(zoneId) : null), [hub, revision, zoneId]);
  const ranked = useMemo(() => hub.rankWards(null, 8), [hub, revision]);

  if (!ward) {
    return (
      <div className="ui-panel">
        <ZoneTarget hub={hub} zoneId={null} hint="Click any area on the map for its ward brief." />
        <div className="ui-block">
          <div className="ui-label">Highest combined risk</div>
          <ul className="ui-list">
            {ranked.map((r) => (
              <li key={r.id}><button type="button" className="ui-link" onClick={() => focusZone(r.id)}>{r.name}</button><span className="ui-muted"> {r.city} · {fmtCompact(r.population)}</span></li>
            ))}
          </ul>
        </div>
      </div>
    );
  }

  const top = ward.landUse ? Object.entries(ward.landUse).sort((a, b) => b[1] - a[1]).slice(0, 3) : [];
  return (
    <div className="ui-panel">
      <div className="ui-ward__head">
        <div>
          <div className="ui-ward__name">{ward.name}</div>
          <div className="ui-muted">{ward.city} · {fmtNum(ward.areaKm2, 1)} km² · {ward.boundarySource === 'supplied' ? 'official ward' : 'planning-grid cell (ward proxy)'}</div>
        </div>
      </div>
      <div className="ui-metrics">
        <Stat label="Population (modeled)" value={fmtCompact(ward.population)} />
        <Stat label="Density" value={`${fmtInt(ward.density)}/km²`} />
        <Stat label="Jobs" value={fmtCompact(ward.jobs)} />
      </div>
      <p className="ui-small ui-muted">Land use: {top.map(([u, s]) => `${LAND_USE_LABELS[u]} ${fmtShare(s)}`).join(' · ')}</p>
      <div className="ui-block">
        <div className="ui-label">Exposure</div>
        {ward.exposures.map((e) => (
          <div key={e.id} className="ui-exposure">
            <button type="button" className="ui-link ui-exposure__label" onClick={() => hub.viewLayer(e.id === 'emergency' ? 'emergency' : e.id === 'infrastructure' ? 'infrastructure' : e.id)} title="View on map">{e.label}</button>
            <Bar value={e.score ?? 0} tone={e.level === 'HIGH' ? 'bad' : e.level === 'MEDIUM' ? 'warn' : 'good'} />
            <Level level={e.level} />
            <span className="ui-num ui-muted">{fmtMetric(e.metric, e.value)} {e.unit}</span>
          </div>
        ))}
      </div>
      <div className="ui-grid2">
        <div className="ui-block">
          <div className="ui-label">Top risks</div>
          <ol className="ui-list">{ward.topRisks.map((r) => <li key={r.id}>{r.label}</li>)}</ol>
        </div>
        <div className="ui-block">
          <div className="ui-label">Top interventions</div>
          <ol className="ui-list">
            {ward.topInterventions.map((i) => (
              <li key={i.id}>
                <button type="button" className="ui-link" onClick={() => onNavigate?.(ENGINE_TAB[i.engine] || 'whatif')}>{i.label}</button>
                <div className="ui-muted ui-small">for {i.addresses}</div>
              </li>
            ))}
          </ol>
        </div>
      </div>
      <div className="ui-block">
        <div className="ui-label">Facts</div>
        <ul className="ui-facts">
          <li>Nearest hospital <strong>{fmtNum(ward.facts.nearestHospitalKm, 1)} km</strong></li>
          <li>Nearest fire station <strong>{fmtNum(ward.facts.nearestFireKm, 1)} km</strong></li>
          <li>Nearest metro <strong>{fmtNum(ward.facts.nearestMetroKm, 1)} km</strong></li>
          <li>Yamuna <strong>{fmtNum(ward.facts.yamunaKm, 1)} km</strong></li>
          {ward.facts.hotspot && <li>Waterlogging hotspot: <strong>{ward.facts.hotspot}</strong></li>}
          <li>AQI from {ward.facts.aqiStationsUsed ?? 0} stations{ward.facts.aqiNearestStationKm != null ? `, nearest ${fmtNum(ward.facts.aqiNearestStationKm, 1)} km` : ''}</li>
        </ul>
      </div>
      <div className="ui-actions">
        <button type="button" className="sim-btn" onClick={() => onNavigate?.('why')}>Why is this happening?</button>
        <button type="button" className="sim-btn" onClick={() => onNavigate?.('whatif')}>What-if here</button>
      </div>
      <EvidenceList items={ward.evidence} />
    </div>
  );
}

// ── #11 City compare ───────────────────────────────────────────────
export function ComparePanel({ hub, revision }) {
  const [picked, setPicked] = useState(() => NCR_CITIES.map((c) => c.id));
  const cmp = useMemo(() => (picked.length ? hub.compare(picked) : null), [hub, revision, picked]);
  const aqiProv = hub.getModel().provenance().aqi;
  const toggle = (id) => setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id]);
  const fmt = (m, v) => (!Number.isFinite(v) ? '—' : m.fmt === 'pct' ? fmtShare(v) : m.fmt === 'int' ? fmtInt(v) : m.fmt === 'dec1' ? fmtNum(v, 1) : fmtNum(v, 2));

  return (
    <div className="ui-panel">
      <div className="ui-chips">
        {NCR_CITIES.map((c) => (
          <button key={c.id} type="button" className={`sim-chip${picked.includes(c.id) ? ' is-active' : ''}`} aria-pressed={picked.includes(c.id)} onClick={() => toggle(c.id)}>{c.name}</button>
        ))}
      </div>
      {cmp && (
        <>
          {cmp.metrics.map((m) => {
            const vals = m.cities.map((c) => c.value).filter(Number.isFinite);
            const best = vals.length ? (m.higherIsWorse ? Math.min(...vals) : Math.max(...vals)) : null;
            return (
              <div key={m.key} className="ui-block">
                <div className="ui-label">{m.label} <span className="ui-muted">· {m.period}</span>{m.key === 'aqiPopWeighted' && <> <DataBadge prov={aqiProv} compact /></>}</div>
                {m.cities.map((c) => (
                  <div key={c.id} className="ui-cmp-row">
                    <span className="ui-cmp-row__name">{c.name}</span>
                    <Bar value={c.bar} tone={c.value === best ? 'good' : 'accent'} />
                    <span className="ui-num">{fmt(m, c.value)}</span>
                  </div>
                ))}
              </div>
            );
          })}
          <p className="sim-hint">{cmp.note} Green bar = best in this comparison.</p>
          <table className="sim-cmp-table">
            <thead><tr><th>City</th><th>Population (modeled)</th></tr></thead>
            <tbody>{cmp.cities.map((c) => <tr key={c.id}><td>{c.name}</td><td className="ui-num">{fmtCompact(c.population)}</td></tr>)}</tbody>
          </table>
        </>
      )}
    </div>
  );
}

// ── #15 Why is this happening? ─────────────────────────────────────
export function WhyPanel({ hub, revision, onNavigate }) {
  const zoneId = hub.overlay.selectedZoneId;
  const [subject, setSubject] = useState('aqi');
  const [loadedZone, setLoadedZone] = useState(null);
  const loading = subject === 'aqi' && !!zoneId && loadedZone !== zoneId;

  useEffect(() => {
    if (subject !== 'aqi' || !zoneId) return undefined;
    let alive = true;
    Promise.resolve(hub.loadLocalExplain?.(zoneId, 24)).catch(() => null).finally(() => { if (alive) setLoadedZone(zoneId); });
    return () => { alive = false; };
  }, [hub, subject, zoneId]);

  useEffect(() => {
    hub.setOverlay({ metric: subject === 'aqi' ? 'aqi' : subject === 'heat' ? 'uhiC' : 'floodRisk' });
  }, [hub, subject]);

  const ex = useMemo(() => hub.explain(subject, zoneId), [hub, revision, subject, zoneId]);

  return (
    <div className="ui-panel">
      <div className="ui-seg" role="tablist">
        {[['aqi', 'Air quality'], ['heat', 'Heat'], ['flood', 'Flooding']].map(([k, l]) => (
          <button key={k} type="button" role="tab" aria-selected={subject === k} className={`ui-seg__btn${subject === k ? ' is-active' : ''}`} onClick={() => setSubject(k)}>{l}</button>
        ))}
      </div>
      <ZoneTarget hub={hub} zoneId={zoneId} hint={subject === 'aqi' ? 'Showing NCR-wide — click an area for a local explanation.' : 'Click an area to explain it.'} />
      {!ex && <p className="sim-empty">Select an area on the map.</p>}
      {ex && (
        <>
          <div className="ui-why__value">
            <span className="ui-why__num">{subject === 'aqi' ? fmtNum(ex.value, 0) : fmtNum(ex.value, 2)}</span>
            <span className="ui-muted">{ex.unit || (subject === 'aqi' ? `AQI${ex.category ? ` · ${ex.category}` : ''}` : '')}</span>
            {subject === 'aqi' && <DataBadge prov={hub.getModel().provenance().aqi} compact />}
          </div>
          {loading && <p className="sim-hint">Loading the model's local explanation…</p>}
          {ex.contributions?.length > 0 ? (
            <div className="ui-block">
              <div className="ui-label">{ex.percentagesDefensible && ex.contributions.some((c) => c.share != null) ? 'Contribution (%)' : 'Contribution'}</div>
              {(() => {
                const max = Math.max(...ex.contributions.map((c) => Math.abs(c.share ?? c.value ?? 0)), 1e-6);
                return ex.contributions.map((c) => {
                  const v = c.share ?? c.value;
                  return (
                    <div key={c.id} className="ui-diverge">
                      <span className="ui-diverge__label">{c.label}</span>
                      <span className="ui-diverge__track">
                        <span className={`ui-diverge__fill ${v >= 0 ? 'is-pos' : 'is-neg'}`} style={{ width: `${(Math.abs(v) / max) * 50}%`, [v >= 0 ? 'left' : 'right']: '50%' }} />
                      </span>
                      <span className="ui-num">{c.share != null ? `${Math.round(c.share * 100)}%` : `${v >= 0 ? '+' : ''}${fmtNum(v, 2)}`}</span>
                    </div>
                  );
                });
              })()}
            </div>
          ) : (
            <p className="ui-warnline">No defensible attribution for this location. Showing qualitative indicators only, not percentages.</p>
          )}
          {ex.contributionMethod && <p className="sim-hint"><strong>Method:</strong> {ex.contributionMethod}</p>}
          {ex.explainedAt && classifyFreshness({ kind: 'live', updatedAt: ex.explainedAt, maxAgeMinutes: 180 }).warn && (
            <p className="ui-warnline">⚠ Local explanation is from an archived forecast origin ({String(ex.explainedAt).slice(0, 16).replace('T', ' ')}), not the current hour.</p>
          )}
          {ex.topFeatures?.length > 0 && (
            <details className="ui-details">
              <summary>Top model features (AQI points)</summary>
              <ul className="ui-list ui-small">{ex.topFeatures.map((f) => <li key={f.feature}><code>{f.feature}</code> {f.aqi >= 0 ? '+' : ''}{fmtNum(f.aqi, 1)}</li>)}</ul>
            </details>
          )}
          {ex.indicators?.length > 0 && (
            <div className="ui-block">
              <div className="ui-label">Indicators</div>
              <ul className="ui-list">
                {ex.indicators.map((i) => <li key={i.id}><span className={`ui-ind ui-ind--${i.level}`}>{i.level}</span> {i.label} <span className="ui-muted ui-small">— {i.detail}</span></li>)}
              </ul>
            </div>
          )}
          {ex.drivers && (
            <p className="ui-small ui-muted">Yamuna {fmtNum(ex.drivers.yamunaKm, 1)} km · impervious {fmtShare(ex.drivers.impervious)} · runoff {fmtNum(ex.drivers.runoffMmHr, 1)} vs drain {fmtNum(ex.drivers.drainageCapacityMmHr, 1)} mm/h{ex.drivers.hotspot ? ` · hotspot: ${ex.drivers.hotspot}` : ''}</p>
          )}
          {ex.interventions?.length > 0 && (
            <div className="ui-block">
              <div className="ui-label">What would reduce it</div>
              <ul className="ui-list">
                {ex.interventions.map((i) => (
                  <li key={i.id} className="ui-row">
                    <span>{i.label}{Number.isFinite(i.deltaPct) ? <strong className="ui-tone--good"> {i.deltaPct >= 0 ? '+' : ''}{fmtNum(i.deltaPct, 1)}% AQI</strong> : null}</span>
                    <button type="button" className="ui-mini-btn" onClick={() => onNavigate?.(i.engine ? ENGINE_TAB[i.engine] : 'policy')}>Simulate</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <EvidenceList items={ex.evidence || []} />
        </>
      )}
    </div>
  );
}

// ── #17 Model observatory ──────────────────────────────────────────
export function ObservatoryPanel({ hub, revision }) {
  const obs = useMemo(() => hub.observatory(), [hub, revision]);
  const [aqi, ...others] = obs.models;
  const liveStatus = hub.live.status;

  return (
    <div className="ui-panel">
      <div className="ui-card">
        <div className="ui-card__head">
          <div className="ui-card__title"><strong>{aqi.name}</strong><span className="ui-muted">{aqi.family}{aqi.version ? ` ${aqi.version}` : ''}{aqi.features != null ? ` · ${aqi.features} features` : ''}</span></div>
          {aqi.horizons.some((h) => Number.isFinite(h.mae))
            ? <span className="ui-level ui-level--low">HOLD-OUT TESTED</span>
            : <span className="ui-level ui-level--unavailable">METRICS UNAVAILABLE</span>}
        </div>
        <ul className="ui-facts">
          <li>Trained <strong>{aqi.trainedAt ? String(aqi.trainedAt).slice(0, 10) : 'unknown'}</strong></li>
          <li>Data <strong>{aqi.dataRange || 'unknown'}</strong></li>
          <li>Validation <strong>{aqi.validation}</strong></li>
          <li>Live feed <span className={aqi.dataFreshness.warn ? 'ui-tone--bad' : ''}>{aqi.dataFreshness.warn ? '⚠ ' : ''}{aqi.dataFreshness.label}</span></li>
          <li>Batch artifact <span className={aqi.artifactFreshness.warn ? 'ui-tone--bad' : ''}>{aqi.artifactFreshness.label}</span></li>
          {aqi.cpcbStatus && <li>CPCB feed <strong className={aqi.cpcbStatus === 'unavailable' ? 'ui-tone--bad' : ''}>{aqi.cpcbStatus}</strong></li>}
        </ul>
        {aqi.caveat && <p className="ui-warnline">{aqi.caveat}</p>}
        {aqi.horizons.length ? (
          <table className="sim-cmp-table">
            <thead><tr><th>Horizon</th><th>Test MAE</th><th>Persistence</th><th>Skill</th><th>Live MAE</th><th>Drift</th></tr></thead>
            <tbody>
              {aqi.horizons.map((h) => (
                <tr key={h.horizon}>
                  <td>h+{h.horizon}</td>
                  <td className="ui-num">{fmtNum(h.mae, 1)}</td>
                  <td className="ui-num">{fmtNum(h.persistenceMae, 1)}</td>
                  <td className={`ui-num ${h.skillVsPersistence > 0 ? 'ui-tone--good' : 'ui-tone--bad'}`}>{h.skillVsPersistence != null ? fmtShare(h.skillVsPersistence) : '—'}</td>
                  <td className="ui-num">{h.live ? `${fmtNum(h.live.mae, 1)} (n=${h.live.n})` : '—'}</td>
                  <td><span className={`ui-level ui-level--${h.driftLevel === 'HIGH' ? 'high' : h.driftLevel === 'MEDIUM' ? 'medium' : h.driftLevel === 'LOW' ? 'low' : 'unavailable'}`}>{h.driftLevel === 'NOT_ENOUGH_DATA' ? 'n/a' : h.driftLevel}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="sim-empty">{liveStatus === 'loading' ? 'Loading model metrics…' : 'Model metrics unavailable from the AQI API.'}</p>}
        <p className="sim-hint">Skill = 1 − MAE / persistence MAE (positive beats "tomorrow = today"). Live MAE scores forecasts logged in this browser against later observations ({aqi.ledger.scored} scored, {aqi.ledger.pending} pending). Drift needs ≥20 scored forecasts per horizon.</p>
      </div>
      <div className="ui-block">
        <div className="ui-label">Planning models</div>
        <table className="sim-cmp-table">
          <thead><tr><th>Model</th><th>Status</th><th>Needed to validate</th></tr></thead>
          <tbody>
            {others.map((m) => (
              <tr key={m.id} title={m.method}>
                <td>{m.name}<div className="ui-muted ui-small">{m.method}</div></td>
                <td><span className="ui-level ui-level--medium">UNVALIDATED</span></td>
                <td className="ui-small">{m.needs}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── #16 Data status ────────────────────────────────────────────────
export function DataStatusPanel({ hub, revision }) {
  const rows = useMemo(() => hub.dataStatus(), [hub, revision]);
  const live = hub.live;
  const [busy, setBusy] = useState(false);
  const refresh = async () => {
    setBusy(true);
    try { await hub.refreshLive(); } finally { setBusy(false); }
  };
  return (
    <div className="ui-panel">
      <div className="ui-row">
        <span className="ui-small">Live refresh: <strong>{live.status}</strong>{live.lastRefreshAt ? ` · ${formatAge((Date.now() - new Date(live.lastRefreshAt).getTime()) / 60000)} ago` : ''}</span>
        <button type="button" className="ui-mini-btn" disabled={busy} onClick={refresh}>{busy ? 'Refreshing…' : 'Refresh now'}</button>
      </div>
      {live.errors?.length > 0 && <p className="ui-warnline">⚠ {live.errors.slice(-3).join(' · ')}</p>}
      {rows.map((r) => (
        <div key={r.id} className={`ui-datarow${r.warn ? ' is-warn' : ''}`}>
          <div className="ui-datarow__head">
            <strong>{r.title}</strong>
            <span className={`ui-badge ui-badge--${r.freshness?.warn || r.warn ? 'warn' : r.kind === 'live' ? 'live' : 'model'}`}>
              {(r.freshness?.warn ? '⚠ ' : '') + (r.freshness?.label || r.kind)}
            </span>
          </div>
          <div className="ui-small ui-muted">{r.source}</div>
          <div className="ui-small">{[r.coverage, r.completeness != null ? `${Math.round(r.completeness * 100)}% complete` : null, r.model].filter(Boolean).join(' · ')}</div>
          {r.note && <div className="ui-small ui-tone--warn">{r.note}</div>}
          <button type="button" className="ui-mini-btn" onClick={() => hub.viewLayer(r.layer)}>View on map</button>
        </div>
      ))}
      <Assumptions title="What the labels mean" items={[
        'LIVE: observation within the freshness window (AQI: 30 min).',
        'DATA DELAYED: older than the window (AQI > 90 min) — shown with its age, never as live.',
        'DATA STALE: more than 3× the window old.',
        'Modeled / Reference: planning estimates, never presented as observations.',
      ]} />
    </div>
  );
}

/** Knowledge graph — facts projected from the city model, for the selected zone or an asset. */
export function KnowledgePanel({ hub, revision }) {
  const regions = hub.regions();
  const [assetId, setAssetId] = useState('');
  const zoneId = hub.overlay.selectedZoneId;
  const overview = useMemo(() => hub.graphOverview(), [hub, revision]);
  const assets = useMemo(() => [...hub.getGraph().nodes.values()].filter((n) => n.kind === 'asset').sort((a, b) => a.label.localeCompare(b.label)), [hub, revision]);
  const kg = useMemo(() => hub.knowledge(assetId ? { assetId } : { zoneId }), [hub, revision, assetId, zoneId]);

  return (
    <div className="ui-panel">
      <p className="ui-small ui-muted">{overview.regionName} · {overview.cities.length} cities · {fmtInt(overview.zones)} zones · {fmtInt(overview.assets)} assets · {fmtInt(overview.dependencies)} dependencies</p>
      {regions.length > 1 && (
        <Field label="Region">
          <select className="ui-input" value={hub.region().id} onChange={(e) => hub.setRegion(e.target.value)}>
            {regions.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </Field>
      )}
      <Field label="Asset (optional)">
        <select className="ui-input" value={assetId} onChange={(e) => setAssetId(e.target.value)}>
          <option value="">Selected area on the map</option>
          {assets.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </select>
      </Field>
      {!kg.subject && <p className="sim-empty">Click an area on the map, or pick an asset.</p>}
      {kg.subject && (
        <>
          <div className="ui-card__title"><strong>{kg.subject.label}</strong><span className="ui-muted">{kg.subject.city || kg.subject.type}</span></div>
          {Object.entries(RELATION_CLASS).map(([klass, title]) => {
            const rows = kg.facts.filter((f) => f.klass === klass);
            if (!rows.length) return null;
            return (
              <div key={klass} className="ui-block">
                <div className="ui-label">{title}</div>
                <ul className="ui-list">
                  {rows.map((f, i) => (
                    <li key={`${klass}-${i}`}>
                      {f.label}: {f.detail}
                      {Number.isFinite(f.lng) && (
                        <button type="button" className="ui-mini-btn" onClick={() => focusMap(f.lng, f.lat, 14)}>View on map</button>
                      )}
                      {!Number.isFinite(f.lng) && f.layer && (
                        <button type="button" className="ui-mini-btn" onClick={() => hub.viewLayer(f.layer)}>View on map</button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </>
      )}
      <p className="ui-small ui-muted">{overview.note}</p>
    </div>
  );
}

import { useEffect, useMemo, useState } from 'react';
import CommandBus from '../../../simulation/CommandBus.js';
import WorldState from '../../../simulation/WorldState.js';
import ProposalTransaction from '../../../simulation/ai/ProposalTransaction.js';
import { resolveIncidentCommand } from '../../../simulation/commands/IntelligenceCommands.js';
import { INCIDENT_TYPES, incidentToProposal } from '../../../simulation/intelligence/incident.js';
import { WATER_THRESHOLDS } from '../../../simulation/intelligence/water.js';
import { Assumptions, Bar, DeltaTable, EvidenceList, Field, Level, Stat, ZoneTarget } from './common.jsx';
import { fmtCompact, fmtInt, fmtNum, fmtShare, focusMap, focusZone, LEVEL_TONE } from './format.js';

const STATUS_LABEL = { failed: 'Failed', degraded: 'Degraded', at_risk: 'At risk', ok: 'OK' };

/** Network overlay (points + dependency links) from cascade results. */
function cascadeNetwork(graph, affected) {
  const nodes = affected.filter((n) => Number.isFinite(n.lng)).map((n) => ({ id: n.id, lng: n.lng, lat: n.lat, label: n.label, status: n.status, kind: n.kind }));
  const links = [];
  for (const n of affected) {
    for (const r of n.reasons || []) {
      const via = r.via ? graph.nodes.get(r.via) : null;
      if (via && Number.isFinite(via.lng) && Number.isFinite(n.lng)) links.push({ from: [via.lng, via.lat], to: [n.lng, n.lat], status: n.status });
    }
  }
  return { nodes, links };
}

function RiskGraph({ riskGraph }) {
  if (!riskGraph) return null;
  return (
    <div className="ui-riskgraph" role="list" aria-label="Cascading risk graph">
      {riskGraph.layers.map((layer, i) => (
        <div key={layer.map((n) => n.id).join('-')} className="ui-riskgraph__layer" role="listitem">
          {i > 0 && <span className="ui-riskgraph__arrow" aria-hidden>↓</span>}
          <div className="ui-riskgraph__nodes">
            {layer.map((n) => (
              <span key={n.id} className={`ui-riskgraph__node${n.count ? (n.failed ? ' is-failed' : ' is-hit') : ' is-ok'}`}>
                {n.label}
                <small>{n.id === 'population' ? fmtCompact(n.count) : n.id === 'hazard' || n.id === 'flooding' ? '' : `${n.count}${n.failed ? ` (${n.failed} failed)` : ''}`}</small>
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function AffectedList({ affected, graph }) {
  const [openId, setOpenId] = useState(null);
  const levels = [...new Set(affected.map((n) => n.level))].sort((a, b) => a - b);
  return (
    <div className="ui-block">
      {levels.map((lv) => (
        <div key={lv}>
          <div className="ui-label">{lv === 1 ? 'Direct impact' : `Cascade level ${lv}`}</div>
          <ul className="ui-list">
            {affected.filter((n) => n.level === lv).slice(0, 14).map((n) => (
              <li key={n.id}>
                <button type="button" className="ui-link" onClick={() => { setOpenId(openId === n.id ? null : n.id); focusMap(n.lng, n.lat, 13); }}>
                  <span className={`ui-dot ui-dot--${n.status}`} /> {n.label}
                </button>
                <span className="ui-muted"> {STATUS_LABEL[n.status]}{n.critical ? ' · critical' : ''}</span>
                {openId === n.id && (
                  <ul className="ui-reasons">
                    {(n.reasons || []).map((r, i) => (
                      <li key={i}>{r.reason}{r.via ? <> — via <em>{graph.nodes.get(r.via)?.label || r.via}</em></> : null}</li>
                    ))}
                  </ul>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}

// ── #3 / #4 Dependencies + cascading risk ─────────────────────────
const HAZARDS = { flood: 'Flood', extreme_rainfall: 'Extreme rainfall', power_outage: 'Grid outage', fire: 'Major fire', road_closure: 'Road closure' };
const ASSET_TYPES = { hospital: 'Hospitals', substation: 'Substations', water_plant: 'Water plants', sewage_plant: 'Sewage plants', metro: 'Metro', fire_station: 'Fire stations', police: 'Police' };

export function DependencyPanel({ hub, revision }) {
  const [view, setView] = useState('cascade');
  const [hazard, setHazard] = useState('flood');
  const [radius, setRadius] = useState(3);
  const [intensity, setIntensity] = useState(0.8);
  const [assetType, setAssetType] = useState('hospital');
  const [assetId, setAssetId] = useState('');
  const graph = useMemo(() => hub.getGraph(), [hub, revision]);
  const clicked = hub.overlay.clickedAt;
  const center = clicked || null;

  const cascade = useMemo(() => (view === 'cascade' && center ? hub.cascade({ type: hazard, center, radiusKm: radius, intensity }) : null), [hub, revision, view, hazard, radius, intensity, center]);
  const assets = useMemo(() => [...graph.nodes.values()].filter((n) => n.kind === 'asset' && n.type === assetType).sort((a, b) => a.label.localeCompare(b.label)), [graph, assetType]);
  const asset = useMemo(() => (view === 'asset' && assetId ? hub.describeAsset(assetId) : null), [hub, revision, view, assetId]);

  useEffect(() => {
    if (cascade) {
      hub.setOverlay({ network: cascadeNetwork(graph, cascade.affected), incident: { center, radiusKm: radius, severity: 'HIGH', type: hazard }, metric: 'infraLoad' });
    } else if (asset) {
      const n = asset.node;
      const nodes = [{ id: n.id, lng: n.lng, lat: n.lat, label: n.label, status: 'focus' }];
      const links = [];
      for (const u of asset.upstream) if (u.node && Number.isFinite(u.node.lng)) { nodes.push({ id: u.node.id, lng: u.node.lng, lat: u.node.lat, label: u.node.label, status: 'upstream' }); links.push({ from: [u.node.lng, u.node.lat], to: [n.lng, n.lat], status: 'upstream' }); }
      for (const d of asset.downstream) if (d.node && Number.isFinite(d.node.lng)) { nodes.push({ id: d.node.id, lng: d.node.lng, lat: d.node.lat, label: d.node.label, status: 'downstream' }); links.push({ from: [n.lng, n.lat], to: [d.node.lng, d.node.lat], status: 'downstream' }); }
      hub.setOverlay({ network: { nodes, links }, incident: null, metric: 'infraLoad' });
    } else {
      hub.setOverlay({ network: null, incident: null });
    }
  }, [hub, graph, cascade, asset, center, radius, hazard]);
  useEffect(() => () => hub.setOverlay({ network: null, incident: null }), [hub]);

  return (
    <div className="ui-panel">
      <div className="ui-seg" role="tablist">
        <button type="button" role="tab" aria-selected={view === 'cascade'} className={`ui-seg__btn${view === 'cascade' ? ' is-active' : ''}`} onClick={() => setView('cascade')}>Cascade risk</button>
        <button type="button" role="tab" aria-selected={view === 'asset'} className={`ui-seg__btn${view === 'asset' ? ' is-active' : ''}`} onClick={() => setView('asset')}>Asset dependencies</button>
      </div>

      {view === 'cascade' && (
        <>
          <div className="ui-grid2">
            <Field label="Hazard">
              <select className="ui-input" value={hazard} onChange={(e) => setHazard(e.target.value)}>
                {Object.entries(HAZARDS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </Field>
            <Field label={`Radius ${radius} km`}>
              <input type="range" min="0.5" max="10" step="0.5" value={radius} onChange={(e) => setRadius(Number(e.target.value))} />
            </Field>
          </div>
          <Field label={`Intensity ${Math.round(intensity * 100)}%`}>
            <input type="range" min="0.2" max="1" step="0.1" value={intensity} onChange={(e) => setIntensity(Number(e.target.value))} />
          </Field>
          {!center && <p className="sim-empty">Click the map where the hazard hits.</p>}
          {cascade && (
            <>
              <RiskGraph riskGraph={cascade.riskGraph} />
              <div className="ui-metrics">
                <Stat label="Direct failures" value={cascade.summary.directFailures} />
                <Stat label="Cascade failures" value={cascade.summary.cascadeFailures} tone={cascade.summary.cascadeFailures ? 'bad' : undefined} />
                <Stat label="Critical assets hit" value={cascade.summary.criticalAffected} />
                <Stat label="Max depth" value={cascade.summary.maxDepth} />
                <Stat label="Flood-exposed" value={fmtCompact(cascade.population.directlyExposed)} />
                <Stat label="Power loss" value={fmtCompact(cascade.population.powerLoss)} />
                <Stat label="Water disruption" value={fmtCompact(cascade.population.waterLoss)} />
                <Stat label="Hospital access impaired" value={fmtCompact(cascade.population.hospitalAccessImpaired)} />
              </div>
              {cascade.affected.length ? <AffectedList affected={cascade.affected} graph={graph} /> : <p className="sim-empty">No infrastructure affected at this intensity.</p>}
              <EvidenceList items={cascade.evidence} />
              <Assumptions items={cascade.provenance.assumptions} />
            </>
          )}
        </>
      )}

      {view === 'asset' && (
        <>
          <div className="ui-grid2">
            <Field label="Type">
              <select className="ui-input" value={assetType} onChange={(e) => { setAssetType(e.target.value); setAssetId(''); }}>
                {Object.entries(ASSET_TYPES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </select>
            </Field>
            <Field label="Asset">
              <select className="ui-input" value={assetId} onChange={(e) => setAssetId(e.target.value)}>
                <option value="">Choose…</option>
                {assets.map((a) => <option key={a.id} value={a.id}>{a.label}{a.origin === 'simulation' ? ' (sim)' : ''}</option>)}
              </select>
            </Field>
          </div>
          {asset && (
            <>
              <div className="ui-card">
                <div className="ui-card__head">
                  <div className="ui-card__title"><strong>{asset.node.label}</strong><span className="ui-muted">{asset.node.typeLabel}{asset.node.capacity ? ` · ${fmtInt(asset.node.capacity)} ${asset.node.unit}` : ''}</span></div>
                  <button type="button" className="sim-btn" onClick={() => focusMap(asset.node.lng, asset.node.lat, 14)}>Show</button>
                </div>
                <div className="ui-metrics">
                  <Stat label="Population served" value={fmtCompact(asset.populationServed)} />
                  <Stat label="Zones served" value={asset.zonesServed} />
                  <Stat label="Critical" value={asset.node.critical ? 'Yes' : 'No'} />
                </div>
              </div>
              <div className="ui-block">
                <div className="ui-label">Depends on (upstream)</div>
                {asset.upstream.length ? (
                  <ul className="ui-list">{asset.upstream.map((u) => <li key={`${u.type}-${u.to}`}><span className="ui-chip-type">{u.type}</span> {u.node?.label}</li>)}</ul>
                ) : <p className="sim-empty">No modeled upstream dependencies.</p>}
              </div>
              <div className="ui-block">
                <div className="ui-label">Relied on by (downstream)</div>
                {asset.downstream.length ? (
                  <ul className="ui-list">{asset.downstream.slice(0, 20).map((d) => <li key={`${d.type}-${d.from}`}><span className="ui-chip-type">{d.type}</span> {d.node?.label}</li>)}</ul>
                ) : <p className="sim-empty">No assets depend on this one in the model.</p>}
              </div>
              <Assumptions items={ASSET_ASSUMPTIONS} />
            </>
          )}
        </>
      )}
    </div>
  );
}

const ASSET_ASSUMPTIONS = [
  'Nearest-provider topology (real feeder / pipeline data not available).',
  'Hospitals have ~24 h backup power; water plants and metro have dual feeds.',
];

// ── #12 Incident Command ───────────────────────────────────────────
export function IncidentPanel({ hub, revision }) {
  const [type, setType] = useState('flood');
  const [radius, setRadius] = useState(INCIDENT_TYPES.flood.defaultRadiusKm);
  const [intensity, setIntensity] = useState(0.8);
  const [assessment, setAssessment] = useState(null);
  const [selected, setSelected] = useState({});
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  const center = hub.overlay.clickedAt;
  const world = WorldState.getSnapshot();
  const active = (world.incidents || []).filter((i) => i.status === 'ACTIVE');
  const closures = (world.roads || []).filter((r) => r.status === 'CLOSED');
  const graph = useMemo(() => hub.getGraph(), [hub, revision]);

  useEffect(() => {
    if (assessment) {
      hub.setOverlay({
        incident: { id: assessment.id, center: assessment.center, radiusKm: assessment.radiusKm, severity: assessment.severity, type: assessment.type },
        network: cascadeNetwork(graph, assessment.cascade.affected),
        routes: assessment.emergencyRoutes.routes.filter((r) => r.available).slice(0, 3).map((r) => ({ from: assessment.center, to: r.to, label: r.hospital })),
      });
    }
  }, [hub, assessment, graph]);
  useEffect(() => () => hub.setOverlay({ incident: null, network: null, routes: null }), [hub]);

  const assess = () => {
    if (!center) return;
    const a = hub.assessIncident({ type, center, radiusKm: radius, intensity });
    setAssessment(a);
    setSelected(Object.fromEntries(a.recommendations.map((r, i) => [i, r.kind !== 'notify' && r.kind !== 'redirect'])));
    setMsg(null);
  };

  const proposal = () => {
    const recs = assessment.recommendations.filter((_, i) => selected[i]);
    return incidentToProposal({ ...assessment, recommendations: recs });
  };

  const sendForApproval = () => {
    const r = ProposalTransaction.load(proposal());
    setMsg(r.ok ? 'Proposal sent to the approval card. The officer reviews and applies it there.' : r.errors.join(' '));
  };

  const approveNow = async () => {
    setBusy(true);
    const loaded = ProposalTransaction.load(proposal());
    if (!loaded.ok) { setBusy(false); setMsg(loaded.errors.join(' ')); return; }
    const r = await ProposalTransaction.apply({});
    setBusy(false);
    if (r.ok) {
      setMsg(`${assessment.id} declared — ${r.results?.length || 0} commands executed through CommandBus.`);
      setAssessment(null);
    } else {
      setMsg(`Not executed: ${(r.errors || []).join(' ')}`);
    }
  };

  const resolve = async (id) => {
    const r = await CommandBus.dispatch(resolveIncidentCommand(id, 'Resolved by officer'));
    setMsg(r.success ? `${id} resolved; its road closures were reopened.` : (r.errors || []).map((e) => e.message || e).join(' '));
  };

  return (
    <div className="ui-panel">
      <ol className="ui-steps">
        <li className={center ? 'is-done' : 'is-current'}>Locate</li>
        <li className={assessment ? 'is-done' : center ? 'is-current' : ''}>Assess (AI)</li>
        <li className={assessment ? 'is-current' : ''}>Officer approval</li>
        <li>Command</li>
      </ol>
      <div className="ui-grid2">
        <Field label="Incident">
          <select className="ui-input" value={type} onChange={(e) => { setType(e.target.value); setRadius(INCIDENT_TYPES[e.target.value].defaultRadiusKm); }}>
            {Object.entries(INCIDENT_TYPES).map(([k, d]) => <option key={k} value={k}>{d.label}</option>)}
          </select>
        </Field>
        <Field label={`Radius ${radius} km`}>
          <input type="range" min="0.5" max="10" step="0.5" value={radius} onChange={(e) => setRadius(Number(e.target.value))} />
        </Field>
      </div>
      <Field label={`Intensity ${Math.round(intensity * 100)}%`}>
        <input type="range" min="0.2" max="1" step="0.1" value={intensity} onChange={(e) => setIntensity(Number(e.target.value))} />
      </Field>
      <p className="sim-hint">{center ? `Location: ${center.lat.toFixed(4)}, ${center.lng.toFixed(4)} (click map to move)` : 'Click the incident location on the map.'}</p>
      <button type="button" className="sim-btn sim-btn--primary" disabled={!center} onClick={assess}>Assess incident</button>

      {assessment && (
        <div className={`ui-incident ui-incident--${assessment.severity.toLowerCase()}`}>
          <div className="ui-incident__head">
            <span>INCIDENT {assessment.id}</span>
            <Level level={assessment.severity} />
          </div>
          <div className="ui-incident__title">{assessment.title}</div>
          <div className="ui-metrics">
            <Stat label="Affected population" value={fmtInt(assessment.affectedPopulation)} tone={LEVEL_TONE[assessment.severity]} />
            <Stat label="Critical infrastructure" value={assessment.criticalInfrastructure} />
            <Stat label="Blocked roads" value={assessment.blockedRoads} />
            <Stat label="Hospitals affected" value={assessment.hospitalsAffected} />
            <Stat label="Emergency routes" value={`${assessment.emergencyRoutes.available} available`} />
          </div>
          <details className="ui-details">
            <summary>How the affected population is counted</summary>
            <table className="sim-cmp-table">
              <tbody>
                <tr><td>Directly flood / hazard exposed</td><td className="ui-num">{fmtInt(assessment.populationBreakdown.directlyExposed)}</td></tr>
                <tr><td>Power interruption (after grid re-routing)</td><td className="ui-num">{fmtInt(assessment.populationBreakdown.powerLoss)}</td></tr>
                <tr><td>Water supply disruption</td><td className="ui-num">{fmtInt(assessment.populationBreakdown.waterLoss)}</td></tr>
                <tr><td>Hospital access impaired</td><td className="ui-num">{fmtInt(assessment.populationBreakdown.hospitalAccessImpaired)}</td></tr>
              </tbody>
            </table>
            <p className="sim-hint">Headline = directly exposed + larger of power / water loss (overlap not double-counted).</p>
          </details>
          <RiskGraph riskGraph={assessment.cascade.riskGraph} />
          <div className="ui-block">
            <div className="ui-label">Recommended actions (officer selects)</div>
            <ul className="ui-list ui-recs">
              {assessment.recommendations.map((r, i) => {
                const executable = ['close_road', 'evacuation', 'deploy'].includes(r.kind);
                return (
                  <li key={`${r.kind}-${i}`}>
                    <label className="ui-check">
                      <input type="checkbox" checked={!!selected[i]} disabled={!executable} onChange={(e) => setSelected({ ...selected, [i]: e.target.checked })} />
                      <span>{r.label}<span className="ui-muted ui-small"> — {r.detail}{!executable ? ' (advisory)' : ''}</span></span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>
          <div className="ui-actions">
            <button type="button" className="sim-btn" onClick={sendForApproval}>Review in approval card</button>
            <button type="button" className="sim-btn sim-btn--danger" disabled={busy} onClick={approveNow}>{busy ? 'Executing…' : 'Approve & dispatch'}</button>
          </div>
          <EvidenceList items={assessment.cascade.evidence} />
          <Assumptions items={assessment.provenance.assumptions} />
        </div>
      )}
      {msg && <p className="sim-hint" role="status">{msg}</p>}

      <div className="ui-block">
        <div className="ui-label">Active incidents ({active.length})</div>
        {!active.length && <p className="sim-empty">None.</p>}
        {active.map((i) => (
          <div key={i.id} className="ui-card">
            <div className="ui-card__head">
              <div className="ui-card__title"><strong>{i.id}</strong><span className="ui-muted">{i.title}</span></div>
              <Level level={i.severity} />
            </div>
            <p className="ui-small">
              {closures.filter((c) => c.incidentId === i.id).length} roads closed · {(i.evacuationRoutes || []).length} evacuation routes · {(i.deployments || []).reduce((s, d) => s + (d.resources || []).reduce((a, r) => a + (r.qty || 0), 0), 0)} units deployed
            </p>
            <div className="ui-actions">
              <button type="button" className="sim-btn" onClick={() => focusMap(i.center?.lng, i.center?.lat, 13)}>Show</button>
              <button type="button" className="sim-btn" onClick={() => resolve(i.id)}>Resolve</button>
            </div>
          </div>
        ))}
        {closures.length > 0 && <p className="sim-hint">{closures.length} road segment{closures.length > 1 ? 's' : ''} closed — capacity loss feeds back into traffic and emergency-access metrics.</p>}
      </div>
    </div>
  );
}

// ── #6 Heat vulnerability + green space ───────────────────────────
export function HeatPanel({ hub, revision }) {
  const zoneId = hub.overlay.selectedZoneId;
  const [ha, setHa] = useState(20);
  const hv = useMemo(() => hub.heat({ limit: 8 }), [hub, revision]);
  const row = zoneId ? hv.all.find((r) => r.id === zoneId) : null;
  const sim = useMemo(() => (zoneId ? hub.greenSpace({ zoneId, hectares: ha }) : null), [hub, revision, zoneId, ha]);

  useEffect(() => { hub.setOverlay({ metric: 'heatExposedShare' }); }, [hub]);

  const dec = row?.decomposition;
  const decMax = dec ? Math.max(...Object.values(dec).map(Math.abs), 0.01) : 1;
  const h = sim?.heat;

  return (
    <div className="ui-panel">
      <div className="ui-metrics">
        <Stat label="Design heat day" value={`${fmtNum(hv.designDay.airTempC, 1)} °C`} sub={`RH ${Math.round((hv.designDay.rh ?? 0) * 100)}% · wind ${hv.designDay.windMs ?? '—'} m/s`} />
        <Stat label="Heat-exposed (NCR)" value={fmtCompact(hv.city.heatExposedPop)} sub={`of ${fmtCompact(hv.city.population)}`} />
        <Stat label="Mean UHI" value={`${fmtNum(hv.city.uhiC, 2)} °C`} />
      </div>
      <div className="ui-block">
        <div className="ui-label">Most vulnerable areas</div>
        <table className="sim-cmp-table">
          <thead><tr><th>Area</th><th>Feels</th><th>UHI</th><th>Vuln.</th></tr></thead>
          <tbody>
            {hv.top.map((r) => (
              <tr key={r.id} className={r.id === zoneId ? 'is-selected' : ''}>
                <td><button type="button" className="ui-link" onClick={() => focusZone(r.id)}>{r.name}</button><div className="ui-muted ui-small">{r.city}</div></td>
                <td className="ui-num">{fmtNum(r.apparentTempC, 1)}°</td>
                <td className="ui-num">{fmtNum(r.uhiC, 1)}°</td>
                <td><Bar value={r.vulnerability} tone="bad" /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <ZoneTarget hub={hub} zoneId={zoneId} hint="Select an area to see why it is hot and test green space." />
      {row && (
        <div className="ui-block">
          <div className="ui-label">Why it is hot — UHI terms (°C)</div>
          {Object.entries(dec).map(([k, v]) => (
            <div key={k} className="ui-diverge">
              <span className="ui-diverge__label">{{ impervious: 'Paved / impervious', vegetation: 'Vegetation (cooling)', buildingMass: 'Building mass', wind: 'Wind' }[k] || k}</span>
              <span className="ui-diverge__track">
                <span className={`ui-diverge__fill ${v >= 0 ? 'is-pos' : 'is-neg'}`} style={{ width: `${(Math.abs(v) / decMax) * 50}%`, [v >= 0 ? 'left' : 'right']: '50%' }} />
              </span>
              <span className="ui-num">{v >= 0 ? '+' : ''}{fmtNum(v, 2)}</span>
            </div>
          ))}
          <p className="sim-hint">Vulnerability = exposure {fmtShare(row.components.exposure)} × sensitivity {fmtShare(row.components.sensitivity)} × (1 − ½ adaptive capacity {fmtShare(row.components.adaptiveCapacity)}). Additive UHI terms — each is an exact share of the modeled UHI.</p>
        </div>
      )}
      {sim && (
        <div className="ui-block">
          <Field label={`Add green space: +${ha} ha`}>
            <input type="range" min="5" max="100" step="5" value={ha} onChange={(e) => setHa(Number(e.target.value))} />
          </Field>
          <DeltaTable rows={[
            { key: 'uhiC', label: 'Heat-island (pop-weighted °C)', before: h.temperatureExposure.before, after: h.temperatureExposure.after, deltaPct: -h.coolingImpactPct, fmt: (v) => fmtNum(v, 2) },
            { key: 'heatExposedPop', label: 'Population heat-exposed', before: h.populationExposed.before, after: h.populationExposed.after, deltaPct: h.populationExposed.before ? ((h.populationExposed.after - h.populationExposed.before) / h.populationExposed.before) * 100 : null, fmt: fmtInt },
            { key: 'apparentTempC', label: 'Feels-like (target zone °C)', before: h.targetZone.before.apparentTempC, after: h.targetZone.after.apparentTempC, deltaPct: ((h.targetZone.after.apparentTempC - h.targetZone.before.apparentTempC) / h.targetZone.before.apparentTempC) * 100, fmt: (v) => fmtNum(v, 1) },
          ]} />
          <p className="sim-hint">Cooling impact {fmtNum(h.coolingImpactPct, 1)}% across the zone + {h.spilloverZones} neighbours (park cool-island decays over ~1.5 km).</p>
          <EvidenceList items={sim.evidence} />
        </div>
      )}
      <Assumptions items={hv.provenance.assumptions} />
    </div>
  );
}

// ── #8 Urban water twin ────────────────────────────────────────────
export function WaterPanel({ hub, revision }) {
  const snap = useMemo(() => hub.water(), [hub, revision]);
  const proj = useMemo(() => hub.waterProjection({ limit: 10 }), [hub, revision]);
  const [year, setYear] = useState(2035);
  const t = proj.timeline.find((x) => x.year === year) || proj.timeline[proj.timeline.length - 1];

  useEffect(() => { hub.setOverlay({ metric: 'waterStress', year: year === 2026 ? null : year }); }, [hub, year]);
  useEffect(() => () => hub.setOverlay({ year: null }), [hub]);

  return (
    <div className="ui-panel">
      <div className="ui-metrics">
        <Stat label="Demand (NCR)" value={`${fmtInt(snap.totals.demandMLD)} MLD`} />
        <Stat label="Allocated supply" value={`${fmtInt(snap.totals.supplyMLD)} MLD`} />
        <Stat label="Stress now" value={fmtNum(snap.totals.stress, 2)} tone={snap.totals.stress >= WATER_THRESHOLDS.stressed ? 'bad' : 'good'} sub="demand / supply" />
        <Stat label="Sewage" value={`${fmtInt(snap.totals.sewageMLD)} MLD`} />
      </div>
      <div className="ui-seg" role="radiogroup" aria-label="Projection year">
        {proj.timeline.map((x) => (
          <button key={x.year} type="button" role="radio" aria-checked={x.year === year} className={`ui-seg__btn${x.year === year ? ' is-active' : ''}`} onClick={() => setYear(x.year)}>{x.year}</button>
        ))}
      </div>
      <div className="ui-banner ui-banner--projection">
        Projected water stress {t.year}: <strong>{fmtNum(t.stress, 2)}</strong> · {t.stressedZones} zones stressed (≥{WATER_THRESHOLDS.stressed}) · {t.criticalZones} critical (≥{WATER_THRESHOLDS.critical})
      </div>
      <div className="ui-block">
        <div className="ui-label">Which wards become vulnerable first</div>
        {proj.vulnerableFirst.length ? (
          <table className="sim-cmp-table">
            <thead><tr><th>Area</th><th>Now</th><th>Critical by</th></tr></thead>
            <tbody>
              {proj.vulnerableFirst.map((r) => (
                <tr key={r.id}>
                  <td><button type="button" className="ui-link" onClick={() => focusZone(r.id)}>{r.name}</button><div className="ui-muted ui-small">{r.city} · {fmtCompact(r.population)}</div></td>
                  <td className="ui-num">{fmtNum(r.baselineStress, 2)}</td>
                  <td className="ui-num ui-tone--bad">{r.year}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : <p className="sim-empty">No additional zones cross the critical threshold by 2050.</p>}
      </div>
      {proj.alreadyCritical.length > 0 && (
        <details className="ui-details">
          <summary>{proj.alreadyCritical.length}+ zones already critical today</summary>
          <ul className="ui-list ui-small">
            {proj.alreadyCritical.map((r) => <li key={r.id}><button type="button" className="ui-link" onClick={() => focusZone(r.id)}>{r.name}</button> — stress {fmtNum(r.stress, 2)}</li>)}
          </ul>
        </details>
      )}
      <div className="ui-block">
        <div className="ui-label">By city (now)</div>
        <table className="sim-cmp-table">
          <thead><tr><th>City</th><th>Demand</th><th>Supply</th><th>Stress</th></tr></thead>
          <tbody>
            {Object.entries(snap.byCity).map(([id, c]) => (
              <tr key={id}><td>{c.city}</td><td className="ui-num">{fmtInt(c.demandMLD)}</td><td className="ui-num">{fmtInt(c.supplyMLD)}</td><td className={`ui-num ${c.stress >= WATER_THRESHOLDS.stressed ? 'ui-tone--bad' : ''}`}>{fmtNum(c.stress, 2)}</td></tr>
            ))}
          </tbody>
        </table>
      </div>
      <EvidenceList items={proj.evidence} />
      <Assumptions items={proj.provenance.assumptions} />
    </div>
  );
}
/**
 * Knowledge graph for AI reasoning (#P2).
 *
 * Every node and edge is a projection of the city model or the dependency graph.
 * The graph does not add facts, percentages, or an external ontology.
 */
import { describeAsset, DEPENDENCY_TYPES } from './dependencyGraph.js';
import { DATA_KINDS, makeProvenance } from './provenance.js';
import { INTERVENTIONS_BY_RISK, RISK_DIMENSIONS, levelFromScore } from './insight.js';

export const GRAPH_NOTE = 'Relations are classified. Structural links and exposures restate the model. Modeled dependencies use the screening graph. Causal steps are hypotheses, not observations.';

export const RELATION_CLASS = Object.freeze({
  structural: 'Structural relationship',
  exposure: 'Exposure relationship',
  modeled_dependency: 'Modeled dependency',
  causal_hypothesis: 'Causal hypothesis',
});

const KLASS_BY_REL = {
  located_in: 'structural',
  served_by: 'structural',
  serves: 'structural',
  supports: 'structural',
  exposed_to: 'exposure',
  depends_on: 'modeled_dependency',
  mitigated_by: 'causal_hypothesis',
  causes: 'causal_hypothesis',
};

export const GRAPH_PROVENANCE = makeProvenance({
  source: 'Urban knowledge graph v1',
  kind: DATA_KINDS.MODELED,
  method: 'Projects zones, assets, dependencies and exposures already computed by the city model',
  layer: 'infrastructure',
  note: GRAPH_NOTE,
});

function fact(rel, label, detail, extra = {}) {
  return { rel, label, detail, klass: extra.klass || KLASS_BY_REL[rel] || 'structural', ...extra };
}

export function graphOverview(model, depGraph) {
  const assets = [...depGraph.nodes.values()].filter((n) => n.kind === 'asset');
  return {
    regionId: model.meta.regionId,
    regionName: model.meta.regionName,
    cities: model.meta.cities || [],
    zones: model.zones.length,
    assets: assets.length,
    dependencies: depGraph.edges.length,
    note: GRAPH_NOTE,
    provenance: GRAPH_PROVENANCE,
  };
}

/** Facts about one zone or one asset, for the workspace and the AI. */
export function reason(model, depGraph, { zoneId = null, assetId = null } = {}) {
  const facts = [];
  if (assetId) {
    const d = describeAsset(depGraph, assetId);
    if (!d) return { subject: null, facts, note: GRAPH_NOTE, provenance: GRAPH_PROVENANCE };
    const n = d.node;
    const zone = n.zoneId ? model.byId.get(n.zoneId) : null;
    facts.push(fact('located_in', 'Located in', zone ? `${zone.name} · ${zone.cityName}` : 'unassigned zone', { zoneId: zone?.id, layer: 'infrastructure' }));
    for (const u of d.upstream) {
      const via = u.node?.label || u.to;
      facts.push(fact('depends_on', `Depends on ${DEPENDENCY_TYPES[u.type] || u.type}`, via, { assetId: u.to, layer: 'infrastructure' }));
    }
    for (const down of d.downstream.slice(0, 8)) {
      facts.push(fact('supports', 'Supports', down.node?.label || down.from, { assetId: down.from, layer: 'infrastructure' }));
    }
    facts.push(fact('serves', 'Population served', `${Math.round(d.populationServed).toLocaleString('en-IN')} across ${d.zonesServed} zones`, { layer: 'population' }));
    return {
      subject: { kind: 'asset', id: n.id, label: n.label, type: n.typeLabel },
      facts,
      note: GRAPH_NOTE,
      provenance: GRAPH_PROVENANCE,
    };
  }

  const z = zoneId ? model.byId.get(zoneId) : null;
  if (!z) return { subject: null, facts, note: GRAPH_NOTE, provenance: GRAPH_PROVENANCE };
  const m = model.metrics(z.id);
  facts.push(fact('located_in', 'Located in', z.cityName, { layer: 'population' }));
  const providers = depGraph.popEdges.filter((p) => p.zoneId === z.id);
  for (const p of providers) {
    const node = depGraph.nodes.get(p.providerId);
    if (!node) continue;
    facts.push(fact('served_by', `Served by ${node.typeLabel || p.type}`, `${node.label} · ${p.km.toFixed(1)} km`, { assetId: node.id, lng: node.lng, lat: node.lat, layer: 'infrastructure' }));
  }
  const ranked = RISK_DIMENSIONS
    .map((r) => ({ ...r, score: r.score(m), level: levelFromScore(r.score(m)) }))
    .filter((r) => r.score != null)
    .sort((a, b) => b.score - a.score);
  for (const r of ranked) {
    facts.push(fact('exposed_to', `${r.label} exposure`, r.level, { layer: r.id, level: r.level }));
  }
  const seen = new Set();
  for (const r of ranked.slice(0, 3)) {
    const iv = (INTERVENTIONS_BY_RISK[r.id] || []).find((i) => !seen.has(i.id));
    if (!iv) continue;
    seen.add(iv.id);
    facts.push(fact('mitigated_by', `${r.label} mitigated by`, iv.label, { layer: r.id }));
  }
  facts.push(fact('causes', 'Rainfall → runoff → drainage → flood probability', 'Hypothesis inside the zone model. Drainage capacity is screening-grade, so this is not an observed causal chain.', { klass: 'causal_hypothesis', layer: 'flood' }));
  return {
    subject: { kind: 'zone', id: z.id, label: z.name, city: z.cityName },
    facts,
    note: GRAPH_NOTE,
    provenance: GRAPH_PROVENANCE,
  };
}

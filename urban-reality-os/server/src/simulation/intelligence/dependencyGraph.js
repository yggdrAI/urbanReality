/**
 * Infrastructure dependency mapping (#3) + Critical Infrastructure Risk Graph (#4).
 *
 * Nodes: hospitals, substations, water/sewage plants, metro, fire, police, road corridor
 * segments, local drainage, and population (zones). Edges point from a dependent asset to
 * what it relies on (power, water, road access, drainage). A hazard fails nodes directly;
 * failures then cascade to dependents with type-specific rules.
 */
import { haversineKm, pointPolylineKm, nearest, clamp } from './geo.js';
import { CORRIDORS, INFRA_TYPE_LABELS } from './referenceData.js';
import { DATA_KINDS, makeProvenance, evidence } from './provenance.js';

export const DEPENDENCY_TYPES = {
  power: 'Electricity',
  water: 'Water supply',
  road: 'Road access',
  drainage: 'Drainage',
  service: 'Service to population',
};

export const STATUS = Object.freeze({ OK: 'ok', AT_RISK: 'at_risk', DEGRADED: 'degraded', FAILED: 'failed' });

const STATUS_RANK = { ok: 0, at_risk: 1, degraded: 2, failed: 3 };

/** Reference set holds only major 220 kV nodes; beyond this radius a zone's supply is not attributed to one. */
export const SUBSTATION_SERVICE_KM = 5;
/** Meshed 220 kV network: share of downstream load that N-1 switching can re-route after one node fails. */
export const GRID_REDUNDANCY = 0.5;

export const GRAPH_PROVENANCE = makeProvenance({
  source: 'Dependency graph v1 (nearest-provider topology)',
  kind: DATA_KINDS.MODELED,
  method: 'Each asset depends on its nearest substation, treatment plant, arterial segment and local drainage; population served by nearest provider',
  assumptions: [
    'Real feeder / pipeline topology not available — nearest-provider is a screening approximation.',
    'Hospitals assumed to have ~24 h backup power (degraded, not failed, on grid loss).',
    'Substation switchyards fail when local flood depth proxy exceeds threshold.',
    `Only zones within ${SUBSTATION_SERVICE_KM} km of a reference 220 kV substation are attributed to it; a failed node interrupts ${Math.round((1 - GRID_REDUNDANCY) * 100)}% of that load (meshed grid, N-1 re-routing).`,
    'Water plants and metro receiving substations have dual feeds: upstream grid loss degrades rather than stops them unless the site itself floods.',
    'Incident headline population = directly flood-exposed + the larger of power-loss and water-loss populations (overlap not double-counted).',
  ],
  layer: 'infrastructure',
});

function roadSegments(corridors = CORRIDORS) {
  const segs = [];
  for (const c of corridors) {
    for (let i = 1; i < c.line.length; i++) {
      const a = c.line[i - 1];
      const b = c.line[i];
      segs.push({
        id: `${c.id}#${i}`,
        corridorId: c.id,
        name: `${c.name} · seg ${i}`,
        lanes: c.lanes,
        a,
        b,
        mid: { lat: (a.lat + b.lat) / 2, lng: (a.lng + b.lng) / 2 },
      });
    }
  }
  return segs;
}

/**
 * @param {import('./CityModel.js').CityModel} model
 */
export function buildDependencyGraph(model) {
  const nodes = new Map();
  const edges = [];
  const segs = roadSegments(model.meta?.corridors);

  const add = (n) => nodes.set(n.id, { status: STATUS.OK, reasons: [], ...n });
  for (const f of model.facilities) {
    const zone = model.zoneAt(f.lng, f.lat);
    add({
      id: f.id,
      kind: 'asset',
      type: f.type,
      label: f.name,
      typeLabel: INFRA_TYPE_LABELS[f.type] || f.type,
      lat: f.lat,
      lng: f.lng,
      zoneId: zone?.id || null,
      critical: !!f.critical,
      capacity: f.capacity,
      unit: f.unit,
      origin: f.origin || 'reference',
      populationServed: 0,
    });
  }
  for (const s of segs) {
    add({ id: s.id, kind: 'road', type: 'road', label: s.name, typeLabel: 'Arterial road', lat: s.mid.lat, lng: s.mid.lng, corridorId: s.corridorId, a: s.a, b: s.b, lanes: s.lanes, critical: true });
  }
  const drainageNodes = new Set();
  const drainageFor = (zoneId) => {
    if (!zoneId) return null;
    const id = `drain_${zoneId}`;
    if (!drainageNodes.has(id)) {
      const z = model.byId.get(zoneId);
      drainageNodes.add(id);
      add({ id, kind: 'drainage', type: 'drainage', label: `Local drainage · ${z?.name || zoneId}`, typeLabel: 'Drainage', lat: z?.centroid.lat, lng: z?.centroid.lng, zoneId, critical: false });
    }
    return id;
  };

  const assets = [...nodes.values()].filter((n) => n.kind === 'asset');
  const ofType = (t) => assets.filter((n) => n.type === t);
  const subs = ofType('substation');
  const wtps = ofType('water_plant');
  const nearestSeg = (p) => {
    let best = null;
    let bestKm = Infinity;
    for (const s of segs) {
      const d = pointPolylineKm(p, [s.a, s.b]);
      if (d < bestKm) {
        bestKm = d;
        best = s;
      }
    }
    return { seg: best, km: bestKm };
  };
  const link = (from, to, type, extra = {}) => { if (from && to) edges.push({ from, to, type, ...extra }); };

  for (const n of assets) {
    const needsPower = ['hospital', 'water_plant', 'sewage_plant', 'metro', 'fire_station', 'police'].includes(n.type);
    const needsWater = ['hospital'].includes(n.type);
    const needsRoad = ['hospital', 'fire_station', 'police', 'metro', 'substation', 'water_plant'].includes(n.type);
    if (needsPower) link(n.id, nearest(n, subs).item?.id, 'power');
    if (needsWater) link(n.id, nearest(n, wtps).item?.id, 'water');
    if (needsRoad) {
      const r = nearestSeg(n);
      if (r.seg && r.km < 4) link(n.id, r.seg.id, 'road', { km: r.km });
    }
    link(n.id, drainageFor(n.zoneId), 'drainage');
  }

  // Population (zones) served by nearest providers.
  const serviceTypes = ['hospital', 'substation', 'water_plant', 'metro', 'fire_station'];
  const popEdges = [];
  for (const z of model.zones) {
    const m = model.metrics(z.id);
    for (const t of serviceTypes) {
      const pool = ofType(t);
      if (!pool.length) continue;
      const { item, km } = nearest(z.centroid, pool);
      if (!item) continue;
      if (t === 'metro' && km > 3) continue;
      if (t === 'substation' && km > SUBSTATION_SERVICE_KM) continue;
      item.populationServed += m.population;
      popEdges.push({ zoneId: z.id, providerId: item.id, type: t, population: m.population, km });
    }
  }

  const dependents = new Map();
  for (const e of edges) {
    if (!dependents.has(e.to)) dependents.set(e.to, []);
    dependents.get(e.to).push(e);
  }
  return { nodes, edges, popEdges, dependents, segments: segs, builtAt: new Date().toISOString() };
}

/** Upstream dependencies for one asset (what it relies on) and downstream dependents. */
export function describeAsset(graph, id) {
  const node = graph.nodes.get(id);
  if (!node) return null;
  const upstream = graph.edges.filter((e) => e.from === id).map((e) => ({ ...e, node: graph.nodes.get(e.to) }));
  const downstream = (graph.dependents.get(id) || []).map((e) => ({ ...e, node: graph.nodes.get(e.from) }));
  const zonesServed = graph.popEdges.filter((p) => p.providerId === id);
  return {
    node,
    upstream,
    downstream,
    populationServed: zonesServed.reduce((s, p) => s + p.population, 0),
    zonesServed: zonesServed.length,
  };
}

/**
 * Hazard footprint → direct failures.
 * hazard: { type: 'flood'|'extreme_rainfall'|'fire'|'road_closure'|'power_outage', center, radiusKm, intensity(0..1), rainfallMult }
 */
function directImpacts(model, graph, hazard) {
  const hits = [];
  const center = hazard.center;
  const radius = hazard.radiusKm ?? 3;
  const intensity = clamp(hazard.intensity ?? 0.7);
  const floodLike = hazard.type === 'flood' || hazard.type === 'extreme_rainfall';
  const rainMult = hazard.rainfallMult ?? (hazard.type === 'extreme_rainfall' ? 2.2 : 1.6);

  const zoneFlood = new Map();
  if (floodLike) {
    for (const z of model.zones) {
      const d = center ? haversineKm(center, z.centroid) : 0;
      if (center && d > radius) continue;
      const m = model.metrics(z.id);
      const storm = (model.env.designStormMmHr || 50) * rainMult * intensity;
      const C = 0.15 + 0.75 * m.impervious;
      const excess = Math.max(0, C * storm - m.drainageCapacityMmHr);
      const depthProxy = excess * (0.5 + z.floodSusceptibility) * (center ? 1 - 0.5 * (d / radius) : 1);
      zoneFlood.set(z.id, depthProxy);
    }
  }

  for (const n of graph.nodes.values()) {
    if (n.lat == null) continue;
    const d = center ? haversineKm(center, n) : 0;
    if (floodLike) {
      const depth = n.kind === 'road'
        ? Math.max(zoneFlood.get(model.zoneAt(n.lng, n.lat)?.id) || 0, zoneFlood.get(model.zoneAt(n.a.lng, n.a.lat)?.id) || 0, zoneFlood.get(model.zoneAt(n.b.lng, n.b.lat)?.id) || 0)
        : zoneFlood.get(n.zoneId) || 0;
      if (!depth) continue;
      if (n.kind === 'drainage') {
        if (depth > 8) hits.push({ id: n.id, status: STATUS.FAILED, reason: `Drainage overwhelmed (ponding proxy ${depth.toFixed(0)} mm)` });
        else if (depth > 3) hits.push({ id: n.id, status: STATUS.DEGRADED, reason: 'Drainage surcharged' });
      } else if (n.kind === 'road') {
        if (depth > 15) hits.push({ id: n.id, status: STATUS.FAILED, reason: `Waterlogged carriageway (~${depth.toFixed(0)} mm proxy)` });
        else if (depth > 6) hits.push({ id: n.id, status: STATUS.DEGRADED, reason: 'Partial waterlogging — reduced capacity' });
      } else if (n.type === 'substation') {
        if (depth > 18) hits.push({ id: n.id, status: STATUS.FAILED, reason: 'Switchyard flooded — protective shutdown' });
        else if (depth > 8) hits.push({ id: n.id, status: STATUS.AT_RISK, reason: 'Flood water approaching switchyard' });
      } else if (['water_plant', 'sewage_plant', 'metro'].includes(n.type)) {
        if (depth > 22) hits.push({ id: n.id, status: STATUS.FAILED, reason: 'Site flooded' });
        else if (depth > 10) hits.push({ id: n.id, status: STATUS.DEGRADED, reason: 'Operations impaired by flooding' });
      } else if (depth > 12) {
        hits.push({ id: n.id, status: STATUS.DEGRADED, reason: 'Ground-floor flooding / access impaired' });
      }
    } else if (center && d <= radius) {
      if (hazard.type === 'fire') {
        const s = d < radius * 0.4 ? STATUS.FAILED : STATUS.DEGRADED;
        if (n.kind === 'road') hits.push({ id: n.id, status: s, reason: 'Road closed — fire perimeter' });
        else if (n.kind === 'asset') hits.push({ id: n.id, status: s === STATUS.FAILED ? STATUS.FAILED : STATUS.AT_RISK, reason: 'Within fire perimeter' });
      } else if (hazard.type === 'road_closure' && n.kind === 'road') {
        hits.push({ id: n.id, status: STATUS.FAILED, reason: 'Road closure' });
      } else if (hazard.type === 'power_outage' && n.type === 'substation') {
        hits.push({ id: n.id, status: STATUS.FAILED, reason: 'Grid outage' });
      }
    }
  }
  return { hits, zoneFlood };
}

/** Propagation rules: dependency type + provider status → dependent status. */
function propagate(depNode, edgeType, providerStatus) {
  if (providerStatus === STATUS.OK || providerStatus === STATUS.AT_RISK) return null;
  const failed = providerStatus === STATUS.FAILED;
  switch (edgeType) {
    case 'power':
      if (depNode.type === 'hospital') return { status: STATUS.DEGRADED, reason: 'Grid power lost — on backup generators (~24 h)' };
      if (depNode.type === 'metro') return { status: STATUS.DEGRADED, reason: failed ? 'Grid feed lost — traction on alternate feed, reduced service' : 'Traction supply unstable' };
      if (depNode.type === 'water_plant') return { status: STATUS.DEGRADED, reason: failed ? 'Grid feed lost — pumping on alternate feed / reduced output' : 'Pumping power unstable' };
      if (depNode.type === 'sewage_plant') return { status: STATUS.FAILED, reason: 'Aeration/pumps stopped — untreated discharge risk' };
      return { status: STATUS.DEGRADED, reason: 'Grid power lost' };
    case 'water':
      return { status: STATUS.DEGRADED, reason: 'Treated water supply interrupted' };
    case 'road':
      if (depNode.type === 'hospital') return { status: failed ? STATUS.DEGRADED : STATUS.AT_RISK, reason: 'Primary ambulance access road impaired' };
      if (depNode.type === 'fire_station') return { status: failed ? STATUS.DEGRADED : STATUS.AT_RISK, reason: 'Response route impaired' };
      return { status: STATUS.AT_RISK, reason: 'Access road impaired' };
    case 'drainage':
      return failed ? { status: STATUS.AT_RISK, reason: 'Local drainage failed — site flooding risk' } : null;
    default:
      return null;
  }
}

/**
 * Run a cascading-failure analysis.
 * @returns {{ nodes, affected, levels, riskGraph, population, summary }}
 */
export function runCascade(model, graph, hazard) {
  const status = new Map();
  const reasons = new Map();
  const depth = new Map();
  const setStatus = (id, s, reason, level, via = null) => {
    const prev = status.get(id) || STATUS.OK;
    if (STATUS_RANK[s] <= STATUS_RANK[prev]) return false;
    status.set(id, s);
    reasons.set(id, [...(reasons.get(id) || []), { reason, via, level }]);
    depth.set(id, Math.min(depth.get(id) ?? level, level));
    return true;
  };

  const { hits, zoneFlood } = directImpacts(model, graph, hazard);
  const queue = [];
  for (const h of hits) {
    if (setStatus(h.id, h.status, h.reason, 1)) queue.push(h.id);
  }
  while (queue.length) {
    const id = queue.shift();
    const s = status.get(id);
    for (const e of graph.dependents.get(id) || []) {
      const dep = graph.nodes.get(e.from);
      const res = propagate(dep, e.type, s);
      if (!res) continue;
      if (setStatus(dep.id, res.status, res.reason, (depth.get(id) || 1) + 1, id)) queue.push(dep.id);
    }
  }

  // Population impacts through service edges.
  const popImpact = { powerLoss: 0, waterLoss: 0, hospitalAccessImpaired: 0, directlyExposed: 0, transitLoss: 0 };
  const affectedZones = new Set();
  for (const pe of graph.popEdges) {
    const s = status.get(pe.providerId);
    if (!s || s === STATUS.OK || s === STATUS.AT_RISK) continue;
    affectedZones.add(pe.zoneId);
    if (pe.type === 'substation' && s === STATUS.FAILED) popImpact.powerLoss += pe.population * (1 - GRID_REDUNDANCY);
    if (pe.type === 'water_plant') popImpact.waterLoss += pe.population * (s === STATUS.FAILED ? 1 : 0.5);
    if (pe.type === 'hospital') popImpact.hospitalAccessImpaired += pe.population;
    if (pe.type === 'metro') popImpact.transitLoss += pe.population;
  }
  for (const z of model.zones) {
    const d = zoneFlood.get(z.id) || 0;
    const inRadius = hazard.center && haversineKm(hazard.center, z.centroid) <= (hazard.radiusKm ?? 3);
    if (d > 5 || (!zoneFlood.size && inRadius)) {
      popImpact.directlyExposed += model.metrics(z.id).population * (zoneFlood.size ? clamp(d / 30) : clamp(hazard.intensity ?? 0.7));
      affectedZones.add(z.id);
    }
  }

  const affected = [...status.entries()]
    .filter(([, s]) => s !== STATUS.OK)
    .map(([id, s]) => ({ ...graph.nodes.get(id), status: s, reasons: reasons.get(id), level: depth.get(id) }))
    .sort((a, b) => a.level - b.level || STATUS_RANK[b.status] - STATUS_RANK[a.status]);

  const count = (pred) => affected.filter(pred).length;
  const riskGraph = buildRiskGraph(hazard, affected, popImpact);

  return {
    hazard,
    affected,
    affectedZoneIds: [...affectedZones],
    population: popImpact,
    summary: {
      directFailures: count((n) => n.level === 1),
      cascadeFailures: count((n) => n.level > 1),
      criticalAffected: count((n) => n.critical && n.status !== STATUS.AT_RISK),
      roadsBlocked: count((n) => n.kind === 'road' && n.status === STATUS.FAILED),
      roadsImpaired: count((n) => n.kind === 'road' && n.status === STATUS.DEGRADED),
      hospitalsAffected: count((n) => n.type === 'hospital'),
      substationsFailed: count((n) => n.type === 'substation' && n.status === STATUS.FAILED),
      waterPlantsAffected: count((n) => n.type === 'water_plant'),
      maxDepth: Math.max(0, ...affected.map((n) => n.level)),
    },
    riskGraph,
    provenance: GRAPH_PROVENANCE,
    evidence: [evidence('graph', 'Dependency topology', GRAPH_PROVENANCE), evidence('zones', 'Zone flood model', model.provenance().zones)],
  };
}

const HAZARD_LABELS = {
  flood: 'FLOODING',
  extreme_rainfall: 'EXTREME RAINFALL',
  fire: 'FIRE',
  road_closure: 'ROAD CLOSURE',
  power_outage: 'POWER OUTAGE',
};

/** Layered category DAG: hazard → primary systems → secondary services → population. */
export function buildRiskGraph(hazard, affected, popImpact) {
  const byType = (pred) => affected.filter(pred);
  const cnt = (arr) => ({ count: arr.length, failed: arr.filter((n) => n.status === STATUS.FAILED).length });
  const layers = [];
  layers.push([{ id: 'hazard', label: HAZARD_LABELS[hazard.type] || String(hazard.type).toUpperCase(), count: 1, failed: 1 }]);
  if (hazard.type === 'extreme_rainfall') layers.push([{ id: 'flooding', label: 'FLOODING', count: 1, failed: 1 }]);
  layers.push([
    { id: 'road', label: 'Roads', ...cnt(byType((n) => n.kind === 'road')) },
    { id: 'power', label: 'Power', ...cnt(byType((n) => n.type === 'substation')) },
    { id: 'drainage', label: 'Drainage', ...cnt(byType((n) => n.kind === 'drainage')) },
  ]);
  layers.push([
    { id: 'hospital', label: 'Hospitals', ...cnt(byType((n) => n.type === 'hospital')) },
    { id: 'water', label: 'Water', ...cnt(byType((n) => n.type === 'water_plant' || n.type === 'sewage_plant')) },
    { id: 'transit', label: 'Metro', ...cnt(byType((n) => n.type === 'metro')) },
    { id: 'emergency', label: 'Fire/Police', ...cnt(byType((n) => n.type === 'fire_station' || n.type === 'police')) },
  ]);
  layers.push([{ id: 'population', label: 'Population', count: Math.round(popImpact.directlyExposed + popImpact.powerLoss + popImpact.waterLoss), failed: 0 }]);
  const links = [];
  const ids = layers.map((l) => l.map((n) => n.id));
  for (let i = 1; i < ids.length; i++) {
    for (const from of ids[i - 1]) for (const to of ids[i]) links.push({ from, to });
  }
  return { layers, links };
}

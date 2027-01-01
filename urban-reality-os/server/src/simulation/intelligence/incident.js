/**
 * Urban Incident Command Mode (#12).
 *
 * Assess → recommend → AI proposal → officer approval → CommandBus
 * (DeclareIncident, CloseRoad, OpenEvacuationRoute, DeployResources).
 */
import { haversineKm, clamp, nearest } from './geo.js';
import { runCascade, STATUS } from './dependencyGraph.js';
import { DATA_KINDS, makeProvenance } from './provenance.js';

export const INCIDENT_TYPES = {
  flood: { label: 'Urban flood', hazard: 'flood', defaultRadiusKm: 3, resources: ['pump', 'ambulance', 'ndrf_team'] },
  extreme_rainfall: { label: 'Extreme rainfall', hazard: 'extreme_rainfall', defaultRadiusKm: 6, resources: ['pump', 'ambulance'] },
  fire: { label: 'Major fire', hazard: 'fire', defaultRadiusKm: 0.8, resources: ['fire_tender', 'ambulance'] },
  road_closure: { label: 'Major road closure', hazard: 'road_closure', defaultRadiusKm: 1, resources: ['traffic_police'] },
  power_outage: { label: 'Grid outage', hazard: 'power_outage', defaultRadiusKm: 5, resources: ['mobile_generator'] },
};

const RESOURCE_LABELS = {
  pump: 'Dewatering pumps',
  ambulance: 'Ambulances',
  ndrf_team: 'NDRF / rescue teams',
  fire_tender: 'Fire tenders',
  traffic_police: 'Traffic police units',
  mobile_generator: 'Mobile generator sets',
};

let _seq = 0;
export function nextIncidentId() {
  _seq += 1;
  return `INC-${new Date().getFullYear()}-${String(Date.now()).slice(-5)}${_seq}`;
}

function severityFrom(summary, affectedPop) {
  const score = clamp(affectedPop / 150000) * 0.5 + clamp(summary.criticalAffected / 12) * 0.3 + clamp(summary.roadsBlocked / 10) * 0.2;
  if (score > 0.6) return 'CRITICAL';
  if (score > 0.35) return 'HIGH';
  if (score > 0.15) return 'MEDIUM';
  return 'LOW';
}

/**
 * @param {import('./CityModel.js').CityModel} model
 * @param {object} graph  dependency graph
 * @param {{ type, center:{lng,lat}, radiusKm?, intensity?, title? }} input
 */
export function assessIncident(model, graph, input) {
  const def = INCIDENT_TYPES[input.type] || INCIDENT_TYPES.flood;
  const radiusKm = input.radiusKm ?? def.defaultRadiusKm;
  const hazard = { type: def.hazard, center: input.center, radiusKm, intensity: input.intensity ?? 0.8 };
  const cascade = runCascade(model, graph, hazard);
  const pop = cascade.population;
  const affectedPopulation = Math.round(pop.directlyExposed + Math.max(pop.powerLoss, pop.waterLoss));
  const populationBreakdown = {
    directlyExposed: Math.round(pop.directlyExposed),
    powerLoss: Math.round(pop.powerLoss),
    waterLoss: Math.round(pop.waterLoss),
    hospitalAccessImpaired: Math.round(pop.hospitalAccessImpaired),
    transitLoss: Math.round(pop.transitLoss),
  };

  const blocked = cascade.affected.filter((n) => n.kind === 'road' && n.status === STATUS.FAILED);
  const impaired = cascade.affected.filter((n) => n.kind === 'road' && n.status === STATUS.DEGRADED);
  const affectedHospitals = cascade.affected.filter((n) => n.type === 'hospital');
  const blockedIds = new Set(blocked.map((b) => b.id));

  // Emergency routes: unaffected hospitals within 15 km reachable without crossing blocked segments.
  const hospitals = [...graph.nodes.values()].filter((n) => n.type === 'hospital' && !cascade.affected.some((a) => a.id === n.id));
  const routes = hospitals
    .map((h) => ({ h, km: haversineKm(input.center, h) }))
    .filter((r) => r.km <= 15 && r.km > radiusKm * 0.6)
    .sort((a, b) => a.km - b.km)
    .slice(0, 8)
    .map(({ h, km }) => {
      const via = graph.edges.find((e) => e.from === h.id && e.type === 'road');
      const viaBlocked = via && blockedIds.has(via.to);
      return {
        hospitalId: h.id,
        hospital: h.label,
        km,
        etaMin: (km * 1.3) / 22 * 60 + 3,
        via: via ? graph.nodes.get(via.to)?.label : 'local streets',
        available: !viaBlocked,
        to: { lng: h.lng, lat: h.lat },
      };
    });
  const availableRoutes = routes.filter((r) => r.available);

  // Resource staging from nearest stations.
  const fire = [...graph.nodes.values()].filter((n) => n.type === 'fire_station' && !cascade.affected.some((a) => a.id === n.id && a.status === STATUS.FAILED));
  const staging = nearest(input.center, fire).item;
  const scale = Math.max(1, Math.round(affectedPopulation / 20000));
  const resources = def.resources.map((r) => ({
    type: r,
    label: RESOURCE_LABELS[r] || r,
    qty: r === 'ambulance' ? Math.min(40, 2 + scale * 2) : r === 'pump' ? Math.min(60, 4 + scale * 3) : Math.min(20, 1 + scale),
    fromId: staging?.id || null,
    from: staging?.label || 'Nearest depot',
  }));

  const severity = severityFrom(cascade.summary, affectedPopulation);
  const recommendations = [];
  for (const r of blocked.slice(0, 4)) {
    recommendations.push({ kind: 'close_road', label: `Close ${r.label}`, detail: r.reasons?.[0]?.reason || 'Blocked', roadId: r.id, corridorId: r.corridorId });
  }
  if (impaired.length) {
    recommendations.push({ kind: 'redirect', label: `Redirect traffic away from ${impaired.length} impaired segment${impaired.length > 1 ? 's' : ''}`, detail: impaired.slice(0, 3).map((r) => r.label).join('; ') });
  }
  if (availableRoutes[0]) {
    recommendations.push({ kind: 'evacuation', label: `Open evacuation / ambulance route to ${availableRoutes[0].hospital}`, detail: `${availableRoutes[0].km.toFixed(1)} km via ${availableRoutes[0].via}`, route: availableRoutes[0] });
  }
  recommendations.push({ kind: 'deploy', label: `Deploy ${resources.map((r) => `${r.qty} ${r.label.toLowerCase()}`).join(', ')}`, detail: `Stage from ${resources[0]?.from}`, resources });
  if (affectedHospitals.length) {
    recommendations.push({ kind: 'notify', label: `Alert ${affectedHospitals.length} hospital${affectedHospitals.length > 1 ? 's' : ''} — backup power / surge`, detail: affectedHospitals.map((h) => h.label).slice(0, 3).join(', ') });
  }

  const id = input.id || nextIncidentId();
  return {
    id,
    title: input.title || `${def.label} near ${model.zoneAt(input.center.lng, input.center.lat)?.name || 'selected location'}`,
    type: input.type,
    typeLabel: def.label,
    center: input.center,
    radiusKm,
    severity,
    affectedPopulation,
    populationBreakdown,
    criticalInfrastructure: cascade.summary.criticalAffected,
    blockedRoads: blocked.length,
    impairedRoads: impaired.length,
    hospitalsAffected: affectedHospitals.length,
    emergencyRoutes: { available: availableRoutes.length, total: routes.length, routes },
    resources,
    recommendations,
    cascade,
    provenance: makeProvenance({
      source: 'Incident assessment v1 (dependency cascade + zone model)',
      kind: DATA_KINDS.MODELED,
      method: 'Hazard footprint → direct failures → dependency propagation → population service loss',
      assumptions: cascade.provenance.assumptions,
      layer: 'incident',
    }),
    assessedAt: new Date().toISOString(),
  };
}

/** Convert an assessment into an approvable AI proposal (validated by schemas.js). */
export function incidentToProposal(a) {
  const incident = {
    id: a.id,
    title: a.title,
    type: a.type,
    severity: a.severity,
    center: a.center,
    radiusKm: a.radiusKm,
    affectedPopulation: a.affectedPopulation,
    criticalInfrastructure: a.criticalInfrastructure,
    hospitalsAffected: a.hospitalsAffected,
  };
  const actions = [{ commandType: 'DeclareIncident', label: `Declare ${a.id} (${a.severity})`, payload: { incident } }];
  for (const r of a.recommendations) {
    if (r.kind === 'close_road') {
      actions.push({ commandType: 'CloseRoad', label: r.label, payload: { incidentId: a.id, roadId: r.roadId, corridorId: r.corridorId, reason: r.detail } });
    } else if (r.kind === 'evacuation') {
      actions.push({ commandType: 'OpenEvacuationRoute', label: r.label, payload: { incidentId: a.id, route: { from: a.center, to: r.route.to, hospitalId: r.route.hospitalId, hospital: r.route.hospital, via: r.route.via, km: r.route.km } } });
    } else if (r.kind === 'deploy') {
      actions.push({ commandType: 'DeployResources', label: r.label, payload: { incidentId: a.id, resources: r.resources } });
    }
  }
  return {
    proposalId: `prop_inc_${a.id}`,
    intent: { type: 'INCIDENT_RESPONSE' },
    title: `INCIDENT ${a.id} · ${a.severity}`,
    description: `${a.title}. Affected population ~${a.affectedPopulation.toLocaleString()} (flood-exposed ${a.populationBreakdown.directlyExposed.toLocaleString()}, power loss ${a.populationBreakdown.powerLoss.toLocaleString()}, water disruption ${a.populationBreakdown.waterLoss.toLocaleString()}), ${a.criticalInfrastructure} critical assets, ${a.blockedRoads} blocked road segments, ${a.hospitalsAffected} hospitals affected, ${a.emergencyRoutes.available} emergency routes available.`,
    actions,
    assumptions: a.provenance.assumptions,
    evidence: a.cascade.evidence,
    expectedImpacts: [
      { metric: 'Affected population', value: a.affectedPopulation, available: true, label: a.affectedPopulation.toLocaleString() },
      { metric: 'Critical infrastructure', value: a.criticalInfrastructure, available: true, label: String(a.criticalInfrastructure) },
      { metric: 'Blocked roads', value: a.blockedRoads, available: true, label: String(a.blockedRoads) },
      { metric: 'Hospitals affected', value: a.hospitalsAffected, available: true, label: String(a.hospitalsAffected) },
      { metric: 'Emergency routes', value: a.emergencyRoutes.available, available: true, label: `${a.emergencyRoutes.available} available` },
    ],
    warnings: ['Modeled assessment — confirm with field reports before closing roads.'],
    uncertainty: 'Nearest-provider topology and schematic roads; flood depth is a proxy.',
    requiresApproval: true,
    status: 'READY',
    createdAt: new Date().toISOString(),
    audit: { provider: 'IncidentEngine', toolsUsed: ['assessIncident', 'runCascade'] },
  };
}

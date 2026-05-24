/**
 * Special vehicle dispatch — ambulances, fire trucks, freight, buses, police.
 * Integrated into TrafficSimulationEngine.
 */

const VEHICLE_PROFILES = {
  car: { speed: 13, max: 120, color: '#60a5fa', radius: 2.4 },
  freight: { speed: 7, max: 35, color: '#f97316', radius: 3.8 },
  bus: { speed: 9, max: 25, color: '#a78bfa', radius: 3.2 },
  ambulance: { speed: 16, max: 12, color: '#f43f5e', radius: 3.4, emergency: true },
  fire: { speed: 14, max: 10, color: '#ef4444', radius: 3.6, emergency: true },
  police: { speed: 15, max: 15, color: '#3b82f6', radius: 3.0, emergency: true },
  taxi: { speed: 12, max: 40, color: '#facc15', radius: 2.6 },
  bicycle: { speed: 4, max: 30, color: '#22c55e', radius: 1.8 },
};

const DISPATCH_FROM_BUILDING = {
  hospital: { kind: 'ambulance', interval: 14, burst: 1 },
  firestation: { kind: 'fire', interval: 18, burst: 1 },
  policestation: { kind: 'police', interval: 12, burst: 1 },
  industrial: { kind: 'freight', interval: 6, burst: 2 },
  bushub: { kind: 'bus', interval: 8, burst: 1 },
  metro: { kind: 'bus', interval: 10, burst: 1 },
  commercial: { kind: 'taxi', interval: 9, burst: 1 },
  residential: { kind: 'car', interval: 11, burst: 1 },
};

export function syncDispatchers(placements = []) {
  const dispatchers = [];
  for (const p of placements) {
    const cfg = DISPATCH_FROM_BUILDING[p.type];
    if (!cfg) continue;
    const loc = p.location || (p.cells?.[0] ? { lng: p.cells[0].x * 0.001, lat: p.cells[0].y * 0.001 } : null);
    if (!loc) continue;
    dispatchers.push({
      id: p.id,
      kind: cfg.kind,
      position: { lng: loc.lng ?? loc.x * 0.001, lat: loc.lat ?? loc.y * 0.001 },
      interval: cfg.interval,
      burst: cfg.burst,
      cooldown: Math.random() * cfg.interval,
    });
  }
  return dispatchers;
}

export function tickSpecialSpawns({
  dt,
  dispatchers,
  vehicles,
  maxVehicles,
  graph,
  findClosestNode,
  findPath,
  randomDestinationNode,
}) {
  if (vehicles.size >= maxVehicles || graph.nodes.size < 2) return;

  for (const d of dispatchers) {
    d.cooldown -= dt;
    if (d.cooldown > 0) continue;
    d.cooldown = d.interval * (0.7 + Math.random() * 0.6);

    const profile = VEHICLE_PROFILES[d.kind] || VEHICLE_PROFILES.car;
    const kindCount = Array.from(vehicles.values()).filter((v) => v.kind === d.kind).length;
    if (kindCount >= profile.max) continue;

    for (let b = 0; b < d.burst && vehicles.size < maxVehicles; b += 1) {
      const startNode = findClosestNode(d.position);
      if (!startNode) continue;
      const targetNode = randomDestinationNode(startNode);
      const route = findPath(startNode, targetNode);
      if (!route?.length) continue;

      const id = `sv-${d.kind}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const start = graph.nodes.get(startNode)?.position;
      vehicles.set(id, {
        id,
        kind: d.kind,
        speed: profile.speed,
        emergency: Boolean(profile.emergency),
        route,
        routeIndex: 0,
        edgeProgress: 0,
        currentNode: startNode,
        targetNode,
        lng: start?.lng || 0,
        lat: start?.lat || 0,
        heading: 0,
        dispatchFrom: d.id,
      });
    }
  }
}

export function getVehicleStyle(kind) {
  return VEHICLE_PROFILES[kind] || VEHICLE_PROFILES.car;
}

export { VEHICLE_PROFILES };

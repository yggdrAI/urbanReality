function distanceToSegment(position, a, b) {
  const abx = b.x - a.x;
  const abz = b.z - a.z;
  const apx = position.x - a.x;
  const apz = position.z - a.z;
  const lenSq = Math.max(1e-12, (abx * abx) + (abz * abz));
  const t = Math.max(0, Math.min(1, ((apx * abx) + (apz * abz)) / lenSq));
  const projX = a.x + (abx * t);
  const projZ = a.z + (abz * t);
  const dx = position.x - projX;
  const dz = position.z - projZ;
  return Math.sqrt((dx * dx) + (dz * dz));
}

export function buildGraph(roadSegments = []) {
  const nodes = [];
  const edges = [];

  for (const seg of roadSegments) {
    if (!Array.isArray(seg?.points) || seg.points.length < 2) continue;
    for (let i = 0; i < seg.points.length - 1; i++) {
      const a = seg.points[i];
      const b = seg.points[i + 1];
      nodes.push(a, b);
      edges.push({ from: a, to: b, type: seg.type || 'road' });
    }
  }

  return { nodes, edges };
}

export function generateMissingRoads(buildings = [], graph = { nodes: [], edges: [] }, threshold = 0.02) {
  const suggestions = [];
  const nodes = Array.isArray(graph?.nodes) ? graph.nodes : [];

  for (const building of buildings) {
    if (!building?.position || nodes.length === 0) continue;

    let closestNode = null;
    let minDist = Number.POSITIVE_INFINITY;

    for (const node of nodes) {
      const dx = (building.position.x ?? 0) - (node.x ?? 0);
      const dz = (building.position.z ?? 0) - (node.z ?? 0);
      const dist = Math.sqrt((dx * dx) + (dz * dz));
      if (dist < minDist) {
        minDist = dist;
        closestNode = node;
      }
    }

    if (closestNode && minDist > threshold) {
      suggestions.push({
        from: building.position,
        to: closestNode,
        reason: 'missing-connectivity',
      });
    }
  }

  return suggestions;
}

export function autoGenerateRoadGrid(center, size = 0.06, step = 0.01) {
  const roads = [];
  for (let x = -size; x <= size; x += step) {
    roads.push({
      start: { x: center.x + x, z: center.z - size },
      end: { x: center.x + x, z: center.z + size },
    });
  }
  for (let z = -size; z <= size; z += step) {
    roads.push({
      start: { x: center.x - size, z: center.z + z },
      end: { x: center.x + size, z: center.z + z },
    });
  }
  return roads;
}

export function assignZone(position, roads = []) {
  let minDist = Number.POSITIVE_INFINITY;

  for (const road of roads) {
    if (!Array.isArray(road?.points) || road.points.length < 2) continue;
    for (let i = 0; i < road.points.length - 1; i++) {
      const dist = distanceToSegment(position, road.points[i], road.points[i + 1]);
      minDist = Math.min(minDist, dist);
    }
  }

  if (minDist < 0.005) return 'commercial';
  if (minDist < 0.015) return 'residential';
  return 'industrial';
}

export function planCity(center, existingRoads = []) {
  const newRoads = autoGenerateRoadGrid(center);
  const roads = [...existingRoads, ...newRoads.map((road) => ({
    points: [
      { x: road.start.x, z: road.start.z },
      { x: road.end.x, z: road.end.z },
    ],
  }))];

  const buildings = [];
  for (const road of newRoads) {
    const mid = {
      x: (road.start.x + road.end.x) / 2,
      z: (road.start.z + road.end.z) / 2,
    };
    const zone = assignZone(mid, roads);
    buildings.push({
      position: mid,
      type: zone,
    });
  }

  return {
    roads: newRoads,
    buildings,
  };
}

export function suggestTrafficAdaptiveRoads(trafficEdges = [], maxSuggestions = 6) {
  const suggestions = [];
  const edges = Array.isArray(trafficEdges) ? trafficEdges : [];

  const hotspots = edges
    .filter((edge) => (edge?.trafficLoad || 0) > 0.72 && Array.isArray(edge?.source) && Array.isArray(edge?.target))
    .sort((a, b) => (b.trafficLoad || 0) - (a.trafficLoad || 0))
    .slice(0, Math.max(1, maxSuggestions));

  for (const edge of hotspots) {
    const sx = Number(edge.source[0]) || 0;
    const sz = Number(edge.source[1]) || 0;
    const tx = Number(edge.target[0]) || 0;
    const tz = Number(edge.target[1]) || 0;

    const dx = tx - sx;
    const dz = tz - sz;
    const len = Math.sqrt((dx * dx) + (dz * dz)) || 1;
    const nx = -dz / len;
    const nz = dx / len;
    const offset = 0.004;

    suggestions.push({
      start: { x: sx + (nx * offset), z: sz + (nz * offset) },
      end: { x: tx + (nx * offset), z: tz + (nz * offset) },
      reason: 'congestion-relief-parallel-corridor',
      sourceEdgeId: edge.id,
      load: edge.trafficLoad || 0,
    });
  }

  return suggestions;
}

export function planCityWithTraffic(center, existingRoads = [], trafficEdges = [], zoneHints = {}) {
  const base = planCity(center, existingRoads);
  const adaptiveRoads = suggestTrafficAdaptiveRoads(trafficEdges, 5);
  const roads = [...base.roads, ...adaptiveRoads.map((road) => ({
    start: { x: road.start.x, z: road.start.z },
    end: { x: road.end.x, z: road.end.z },
  }))];

  const commercialBoost = Number(zoneHints?.commercialDemand) || 0;
  const buildings = base.buildings.map((building) => {
    if (commercialBoost > 0.6 && building.type === 'residential') {
      return { ...building, type: 'commercial' };
    }
    return building;
  });

  return {
    roads,
    buildings,
    adaptiveRoads,
  };
}

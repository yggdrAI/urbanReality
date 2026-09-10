import TrafficSimulationEngine from './TrafficSimulationEngine';
import EventBus from '../core/EventBus';
import { ROUTING_MODES } from '../constants/geospatialConstants';

function buildGraph(snapshot) {
  const nodes = new Map((snapshot?.nodes || []).map((n) => [n.id, n]));
  const edges = new Map((snapshot?.edges || []).map((e) => [e.id, e]));
  const adjacency = new Map();
  for (const edge of edges.values()) {
    if (!adjacency.has(edge.from)) adjacency.set(edge.from, new Set());
    adjacency.get(edge.from).add(edge.id);
  }
  return { nodes, edges, adjacency };
}

function edgeToCoordinates(graph, edgeIds = []) {
  const coords = [];
  for (const edgeId of edgeIds) {
    const edge = graph.edges.get(edgeId);
    if (!edge) continue;
    const from = graph.nodes.get(edge.from);
    const to = graph.nodes.get(edge.to);
    if (!from || !to) continue;
    if (coords.length === 0) coords.push([from.position.lng, from.position.lat]);
    coords.push([to.position.lng, to.position.lat]);
  }
  return coords;
}

function distanceMeters(a, b) {
  const lat1 = ((a.lat || 0) * Math.PI) / 180;
  const lat2 = ((b.lat || 0) * Math.PI) / 180;
  const dLat = (((b.lat || 0) - (a.lat || 0)) * Math.PI) / 180;
  const dLng = (((b.lng || 0) - (a.lng || 0)) * Math.PI) / 180;
  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = (sinLat * sinLat) + (Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng);
  return 6371000 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

class RoutingEngine {
  constructor() {
    this._penalizedEdgeIds = new Set();
    this._scenarioBlockedEdgeIds = new Set();
  }

  initialize() {
    EventBus.on('traffic:rerouted', ({ blockedEdgeIds = [] } = {}) => {
      this._scenarioBlockedEdgeIds = new Set(blockedEdgeIds);
    });
    return this;
  }

  setPenalizedEdges(edgeIds = []) {
    this._penalizedEdgeIds = new Set(edgeIds);
  }

  setScenarioBlockedEdges(edgeIds = []) {
    this._scenarioBlockedEdgeIds = new Set(edgeIds);
    TrafficSimulationEngine.applyBlockedEdges(edgeIds);
  }

  calculateRoute(from, to, options = {}) {
    const mode = options.mode || ROUTING_MODES.NORMAL;
    const graph = buildGraph(TrafficSimulationEngine.getRoadGraph());
    const startNode = TrafficSimulationEngine.findClosestNode(from);
    const endNode = TrafficSimulationEngine.findClosestNode(to);
    const avoidBlocked = options.avoidBlocked !== false;

    const primary = this._findPath(graph, startNode, endNode, { mode, avoidBlocked });
    const alternatives = [];

    const blockedForAlt = new Set(primary.edgeIds);
    for (let i = 0; i < 2; i += 1) {
      const alt = this._findPath(graph, startNode, endNode, {
        mode,
        avoidBlocked,
        extraBlocked: blockedForAlt,
      });
      if (!alt.edgeIds.length) break;
      alternatives.push(alt);
      alt.edgeIds.forEach((id) => blockedForAlt.add(id));
    }

    return {
      mode,
      route: this._toRouteFeature(primary.edgeIds, graph, {
        mode,
        kind: 'primary',
      }),
      alternatives: alternatives.map((alt, idx) => this._toRouteFeature(alt.edgeIds, graph, {
        mode,
        kind: 'alternative',
        rank: idx + 1,
      })),
      metrics: {
        distanceMeters: primary.distanceMeters,
        edgeCount: primary.edgeIds.length,
        blockedEdgesAvoided: Array.from(this._scenarioBlockedEdgeIds),
        penalizedEdges: Array.from(this._penalizedEdgeIds),
      },
    };
  }

  _findPath(graph, startNode, endNode, { mode = ROUTING_MODES.NORMAL, avoidBlocked = true, extraBlocked = new Set() } = {}) {
    if (!startNode || !endNode || !graph.nodes.has(startNode) || !graph.nodes.has(endNode)) {
      return { edgeIds: [], distanceMeters: 0 };
    }

    const open = new Set([startNode]);
    const cameFromNode = new Map();
    const cameFromEdge = new Map();
    const g = new Map();
    const f = new Map();

    g.set(startNode, 0);
    f.set(startNode, this._heuristic(graph, startNode, endNode));

    while (open.size > 0) {
      let current = null;
      let bestF = Number.POSITIVE_INFINITY;
      for (const node of open) {
        const value = f.get(node) ?? Number.POSITIVE_INFINITY;
        if (value < bestF) {
          bestF = value;
          current = node;
        }
      }
      if (!current) break;
      if (current === endNode) {
        const edgeIds = this._reconstructPath(cameFromNode, cameFromEdge, current, startNode);
        const distanceMetersValue = edgeIds.reduce((sum, edgeId) => sum + (graph.edges.get(edgeId)?.length || 0), 0);
        return { edgeIds, distanceMeters: distanceMetersValue };
      }

      open.delete(current);
      const outgoing = graph.adjacency.get(current);
      if (!outgoing) continue;

      for (const edgeId of outgoing) {
        const edge = graph.edges.get(edgeId);
        if (!edge) continue;
        if (avoidBlocked && (this._scenarioBlockedEdgeIds.has(edgeId) || extraBlocked.has(edgeId))) continue;

        const loadPenalty = 1 + (edge.trafficLoad || 0) * (mode === ROUTING_MODES.NORMAL ? 0.9 : 0.35);
        const floodPenalty = this._penalizedEdgeIds.has(edgeId) ? 2.5 : 1;
        const evacuationPenalty = mode === ROUTING_MODES.EVACUATION ? 0.85 : 1;
        const tentative = (g.get(current) ?? Number.POSITIVE_INFINITY)
          + edge.length * loadPenalty * floodPenalty * evacuationPenalty;

        const neighbor = edge.to;
        if (tentative < (g.get(neighbor) ?? Number.POSITIVE_INFINITY)) {
          cameFromNode.set(neighbor, current);
          cameFromEdge.set(neighbor, edgeId);
          g.set(neighbor, tentative);
          f.set(neighbor, tentative + this._heuristic(graph, neighbor, endNode));
          open.add(neighbor);
        }
      }
    }

    return { edgeIds: [], distanceMeters: 0 };
  }

  _reconstructPath(cameFromNode, cameFromEdge, current, startNode) {
    const path = [];
    let walk = current;
    while (walk && walk !== startNode) {
      const edgeId = cameFromEdge.get(walk);
      if (!edgeId) return [];
      path.unshift(edgeId);
      walk = cameFromNode.get(walk);
    }
    return path;
  }

  _heuristic(graph, nodeA, nodeB) {
    const a = graph.nodes.get(nodeA);
    const b = graph.nodes.get(nodeB);
    if (!a || !b) return 1;
    return distanceMeters(a.position, b.position);
  }

  _toRouteFeature(edgeIds, graph, properties = {}) {
    return {
      type: 'Feature',
      geometry: { type: 'LineString', coordinates: edgeToCoordinates(graph, edgeIds) },
      properties: { ...properties, edgeIds },
    };
  }
}

export default new RoutingEngine();

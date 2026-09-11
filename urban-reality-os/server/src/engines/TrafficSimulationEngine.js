import EventBus from '../core/EventBus';
import { createLogger } from '../core/Logger';
import runtimePerfMonitor from '../core/RuntimePerfMonitor';
import { syncDispatchers, tickSpecialSpawns } from './city/SpecialVehicleSystem';

const log = createLogger('TrafficSimulationEngine');

const NODE_SNAP = 1e-5;
const MAX_VEHICLES = 180;
const EARTH_RADIUS_M = 6371000;

function clamp01(v) {
  return Math.max(0, Math.min(1, Number(v) || 0));
}

function distanceMeters(a, b) {
  const lat1 = ((a.lat || 0) * Math.PI) / 180;
  const lat2 = ((b.lat || 0) * Math.PI) / 180;
  const dLat = (((b.lat || 0) - (a.lat || 0)) * Math.PI) / 180;
  const dLng = (((b.lng || 0) - (a.lng || 0)) * Math.PI) / 180;

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);
  const h = (sinLat * sinLat) + (Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng);
  const c = 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
  return EARTH_RADIUS_M * c;
}

function nodeKey(pos) {
  const qLng = Math.round((Number(pos?.lng) || 0) / NODE_SNAP) * NODE_SNAP;
  const qLat = Math.round((Number(pos?.lat) || 0) / NODE_SNAP) * NODE_SNAP;
  return `${qLng.toFixed(5)}:${qLat.toFixed(5)}`;
}

function edgeKey(fromId, toId) {
  return `${fromId}->${toId}`;
}

function makeSpatialKey(lng, lat, bucket = 0.01) {
  return `${Math.floor(lng / bucket)}:${Math.floor(lat / bucket)}`;
}

class TrafficSimulationEngine {
  constructor() {
    this._graph = {
      nodes: new Map(),
      edges: new Map(),
      adjacency: new Map(),
      indexByNodeKey: new Map(),
      placementEdges: new Map(),
    };

    this._state = {
      vehicles: new Map(),
      zoneSpawners: [],
      dispatchers: [],
      spatialBuckets: new Map(),
      changedEdges: new Set(),
      lastUpdateTs: 0,
      lastMetricsTs: 0,
      map: null,
      buildEngine: null,
      running: false,
      initialized: false,
      frameHandle: 0,
      mapEdgeIds: new Set(),
      lastMapSyncTs: 0,
      mapSyncIntervalMs: 30000,
      maxMapSegments: 1200,
      lastMapSignature: null,
      blockedEdgeIds: new Set(),
      simAccumulator: 0,
      simStepSeconds: 1 / 20,
    };

    this._offHandlers = [];
  }

  initialize({ map = null, buildEngine = null } = {}) {
    if (this._state.initialized) {
      if (map) this._state.map = map;
      if (buildEngine) this._state.buildEngine = buildEngine;
      return this;
    }

    this._state.map = map;
    this._state.buildEngine = buildEngine;

    const placements = buildEngine?.getPlacements?.() || [];
    this._rebuildGraphFromPlacements(placements);
    this._syncMapRoadGraph();
    this._seedZoneSpawners(placements);

    const onBuildConfirmed = (placement) => {
      if (placement?.type === 'road') {
        this._upsertRoadPlacement(placement);
        this._syncMapRoadGraph();
        this._rerouteAffectedVehicles(this._state.changedEdges, 'build-confirmed');
      }
      this._syncSpawnersFromBuild();
    };

    const onBuildRemoved = (placement) => {
      if (placement?.type === 'road') {
        this._removeRoadPlacement(placement);
        this._syncMapRoadGraph();
        this._rerouteAffectedVehicles(this._state.changedEdges, 'build-removed');
      }
    };

    const onBuildHydrated = (payload) => {
      const hydrated = payload?.placements || [];
      this._rebuildGraphFromPlacements(hydrated);
      this._syncMapRoadGraph();
      this._seedZoneSpawners(hydrated);
      this._rerouteAffectedVehicles(new Set(this._graph.edges.keys()), 'build-hydrated');
    };

    const onDrainageRoadStatus = (payload) => {
      const nextBlocked = new Set(payload?.blockedEdgeIds || []);
      this._state.blockedEdgeIds = nextBlocked;
      this._rerouteAffectedVehicles(nextBlocked, 'drainage-blocked');
    };

    EventBus.on('build:confirmed', onBuildConfirmed);
    EventBus.on('build:removed', onBuildRemoved);
    EventBus.on('build:hydrated', onBuildHydrated);
    EventBus.on('drainage:road-status', onDrainageRoadStatus);

    this._offHandlers = [
      () => EventBus.off('build:confirmed', onBuildConfirmed),
      () => EventBus.off('build:removed', onBuildRemoved),
      () => EventBus.off('build:hydrated', onBuildHydrated),
      () => EventBus.off('drainage:road-status', onDrainageRoadStatus),
    ];

    this._state.initialized = true;
    this.start();
    log.info('Traffic simulation initialized');
    return this;
  }

  start() {
    if (this._state.running) return;
    this._state.running = true;
    this._state.lastUpdateTs = performance.now();
    this._state.simAccumulator = 0;

    const tick = (ts) => {
      if (!this._state.running) return;
      const dt = Math.min(0.08, Math.max(0.004, (ts - this._state.lastUpdateTs) / 1000));
      this._state.lastUpdateTs = ts;

      const fps = Number(runtimePerfMonitor.getSnapshot?.()?.fps || 60);
      const targetHz = fps < 35 ? 12 : fps < 48 ? 16 : 22;
      this._state.simStepSeconds = 1 / targetHz;

      this._state.simAccumulator = Math.min(
        this._state.simStepSeconds * 3,
        this._state.simAccumulator + dt,
      );

      let substeps = 0;
      while (this._state.simAccumulator >= this._state.simStepSeconds && substeps < 3) {
        this._update(this._state.simStepSeconds);
        this._state.simAccumulator -= this._state.simStepSeconds;
        substeps += 1;
      }

      this._state.frameHandle = requestAnimationFrame(tick);
    };

    this._state.frameHandle = requestAnimationFrame(tick);
  }

  stop() {
    this._state.running = false;
    if (this._state.frameHandle) {
      cancelAnimationFrame(this._state.frameHandle);
      this._state.frameHandle = 0;
    }
  }

  destroy() {
    this.stop();
    this._offHandlers.forEach((off) => off?.());
    this._offHandlers = [];
    this._graph.nodes.clear();
    this._graph.edges.clear();
    this._graph.adjacency.clear();
    this._graph.indexByNodeKey.clear();
    this._graph.placementEdges.clear();
    this._state.vehicles.clear();
    this._state.zoneSpawners = [];
    this._state.spatialBuckets.clear();
    this._state.changedEdges.clear();
    this._state.mapEdgeIds.clear();
    this._state.initialized = false;
  }

  getRoadGraph() {
    return {
      nodes: Array.from(this._graph.nodes.values()),
      edges: Array.from(this._graph.edges.values()),
    };
  }

  getTrafficSnapshot() {
    const edges = Array.from(this._graph.edges.values());
    const vehicles = Array.from(this._state.vehicles.values());

    let totalLoad = 0;
    let totalSpeed = 0;

    const edgesWithTraffic = edges.map((edge) => {
      const load = clamp01(edge.trafficLoad || 0);
      totalLoad += load;
      totalSpeed += Number(edge.avgSpeed || edge.speedLimit || 0);
      return {
        ...edge,
        trafficLoad: load,
      };
    });

    const congestion = edgesWithTraffic.length ? totalLoad / edgesWithTraffic.length : 0;
    const averageSpeed = edgesWithTraffic.length ? totalSpeed / edgesWithTraffic.length : 0;
    const now = performance.now();
    const syncAgeMs = this._state.lastMapSyncTs > 0 ? now - this._state.lastMapSyncTs : Number.POSITIVE_INFINITY;
    const mapEdges = this._state.mapEdgeIds.size;
    const customEdges = Math.max(0, edgesWithTraffic.length - mapEdges);

    let healthStatus = 'good';
    let healthMessage = 'Live map + build graph synchronized';

    if (!this._state.map) {
      healthStatus = 'error';
      healthMessage = 'Map unavailable for road sync';
    } else if (edgesWithTraffic.length === 0) {
      healthStatus = 'error';
      healthMessage = 'No road edges available';
    } else if (!Number.isFinite(syncAgeMs) || syncAgeMs > (this._state.mapSyncIntervalMs * 2.5)) {
      healthStatus = 'warn';
      healthMessage = 'Road sync stale';
    } else if (mapEdges === 0) {
      healthStatus = 'warn';
      healthMessage = 'Using build roads only (no map roads)';
    }

    return {
      graph: {
        nodes: Array.from(this._graph.nodes.values()),
        edges: edgesWithTraffic,
      },
      vehicles,
      metrics: {
        congestion,
        averageSpeed,
        averageSpeedKph: averageSpeed * 3.6,
        vehicleDensity: edgesWithTraffic.length ? vehicles.length / edgesWithTraffic.length : 0,
        dataHealth: {
          status: healthStatus,
          message: healthMessage,
          syncAgeMs: Number.isFinite(syncAgeMs) ? syncAgeMs : null,
          mapEdges,
          customEdges,
        },
        blockedEdges: this._state.blockedEdgeIds.size,
        blockedEdgeIds: Array.from(this._state.blockedEdgeIds),
      },
    };
  }

  _update(dt) {
    if (this._graph.edges.size === 0 || this._graph.nodes.size < 2) {
      if (this._state.vehicles.size > 0) this._state.vehicles.clear();
      return;
    }

    const now = performance.now();
    if ((now - this._state.lastMapSyncTs) > this._state.mapSyncIntervalMs) {
      this._state.lastMapSyncTs = now;
      this._syncMapRoadGraph();
    }

    this._spawnVehiclesByZone(dt);
    this._spawnBackgroundTraffic(dt);
    tickSpecialSpawns({
      dt,
      dispatchers: this._state.dispatchers,
      vehicles: this._state.vehicles,
      maxVehicles: MAX_VEHICLES,
      graph: this._graph,
      findClosestNode: (pos) => this._findClosestNode(pos),
      findPath: (a, b) => this._findPath(a, b),
      randomDestinationNode: (n) => this._randomDestinationNode(n),
    });
    this._moveVehicles(dt);
    this._refreshEdgeTrafficMetrics(dt);

    if (now - this._state.lastMetricsTs > 450) {
      this._state.lastMetricsTs = now;
      EventBus.emit('traffic:updated', this.getTrafficSnapshot());
    }
  }

  _rebuildGraphFromPlacements(placements = []) {
    this._graph.nodes.clear();
    this._graph.edges.clear();
    this._graph.adjacency.clear();
    this._graph.indexByNodeKey.clear();
    this._graph.placementEdges.clear();
    this._state.changedEdges.clear();

    for (const placement of placements) {
      if (placement?.type !== 'road') continue;
      this._upsertRoadPlacement(placement);
    }
  }

  _ensureNode(pos) {
    const key = nodeKey(pos);
    const existingId = this._graph.indexByNodeKey.get(key);
    if (existingId && this._graph.nodes.has(existingId)) {
      return existingId;
    }

    const id = `node-${this._graph.nodes.size + 1}`;
    const node = { id, position: { lng: pos.lng, lat: pos.lat } };
    this._graph.nodes.set(id, node);
    this._graph.indexByNodeKey.set(key, id);
    if (!this._graph.adjacency.has(id)) this._graph.adjacency.set(id, new Set());
    return id;
  }

  _registerEdge(edge) {
    this._graph.edges.set(edge.id, edge);
    if (!this._graph.adjacency.has(edge.from)) this._graph.adjacency.set(edge.from, new Set());
    this._graph.adjacency.get(edge.from).add(edge.id);
    this._state.changedEdges.add(edge.id);
  }

  _addBidirectionalEdge({ fromNode, toNode, type = 'local', placementId = null, edgeIdPrefix = '' }) {
    if (!fromNode || !toNode || fromNode.id === toNode.id) return [];

    const segLengthMeters = distanceMeters(fromNode.position, toNode.position);
    if (!Number.isFinite(segLengthMeters) || segLengthMeters < 0.5) return [];

    const isArterial = String(type).includes('arterial') || String(type).includes('primary') || String(type).includes('trunk') || String(type).includes('motorway');
    const speedLimit = isArterial ? 14 : 9; // m/s

    const forwardId = `${edgeIdPrefix}${edgeKey(fromNode.id, toNode.id)}`;
    const reverseId = `${edgeIdPrefix}${edgeKey(toNode.id, fromNode.id)}`;

    const forward = {
      id: forwardId,
      from: fromNode.id,
      to: toNode.id,
      length: segLengthMeters,
      type,
      placementId,
      speedLimit,
      trafficLoad: this._graph.edges.get(forwardId)?.trafficLoad || 0,
      density: this._graph.edges.get(forwardId)?.density || 0,
      avgSpeed: this._graph.edges.get(forwardId)?.avgSpeed || speedLimit,
      source: [fromNode.position.lng, fromNode.position.lat],
      target: [toNode.position.lng, toNode.position.lat],
    };

    const reverse = {
      ...forward,
      id: reverseId,
      from: toNode.id,
      to: fromNode.id,
      trafficLoad: this._graph.edges.get(reverseId)?.trafficLoad || 0,
      density: this._graph.edges.get(reverseId)?.density || 0,
      avgSpeed: this._graph.edges.get(reverseId)?.avgSpeed || speedLimit,
      source: [toNode.position.lng, toNode.position.lat],
      target: [fromNode.position.lng, fromNode.position.lat],
    };

    this._registerEdge(forward);
    this._registerEdge(reverse);
    return [forwardId, reverseId];
  }

  _upsertRoadPlacement(placement) {
    if (!placement?.id) return;

    this._removeRoadPlacement(placement);

    const coords = this._roadPlacementToPath(placement);
    if (coords.length < 2) return;

    const edgeIds = [];
    for (let i = 0; i < coords.length - 1; i++) {
      const a = coords[i];
      const b = coords[i + 1];
      const from = this._ensureNode(a);
      const to = this._ensureNode(b);
      if (from === to) continue;

      const fromNode = this._graph.nodes.get(from);
      const toNode = this._graph.nodes.get(to);
      const ids = this._addBidirectionalEdge({
        fromNode,
        toNode,
        type: placement.roadMeta?.snapMode === 'road' ? 'arterial' : 'local',
        placementId: placement.id,
      });
      if (ids.length) edgeIds.push(...ids);
    }

    this._graph.placementEdges.set(placement.id, edgeIds);
  }

  _removeRoadPlacement(placement) {
    const placementId = placement?.id;
    if (!placementId) return;
    const edgeIds = this._graph.placementEdges.get(placementId) || [];

    for (const id of edgeIds) {
      const edge = this._graph.edges.get(id);
      if (!edge) continue;
      const set = this._graph.adjacency.get(edge.from);
      if (set) set.delete(id);
      this._graph.edges.delete(id);
      this._state.changedEdges.add(id);
    }

    this._graph.placementEdges.delete(placementId);
  }

  _roadPlacementToPath(placement) {
    if (Array.isArray(placement?.cells) && placement.cells.length > 1) {
      return placement.cells.map((cell) => ({
        lng: (cell.x + 0.5) * 0.001,
        lat: (cell.y + 0.5) * 0.001,
      }));
    }

    if (placement?.roadMeta?.start && placement?.roadMeta?.end) {
      return [
        { lng: placement.roadMeta.start.lng, lat: placement.roadMeta.start.lat },
        { lng: placement.roadMeta.end.lng, lat: placement.roadMeta.end.lat },
      ];
    }

    if (placement?.start && placement?.end) {
      return [
        { lng: placement.start.lng, lat: placement.start.lat },
        { lng: placement.end.lng, lat: placement.end.lat },
      ];
    }

    if (placement?.location) {
      return [{ lng: placement.location.lng, lat: placement.location.lat }];
    }

    return [];
  }

  _syncMapRoadGraph() {
    const manager = this._state.buildEngine;
    const map = this._state.map;
    if (!manager?.getRoadNetwork || !map) return;

    const roadNetwork = manager.getRoadNetwork(map);
    const segments = Array.isArray(roadNetwork?.segments) ? roadNetwork.segments : [];
    if (!segments.length) {
      return;
    }

    const maxSegments = Math.max(200, Number(this._state.maxMapSegments) || 1200);
    const stride = Math.max(1, Math.ceil(segments.length / maxSegments));
    const sampled = [];
    for (let i = 0; i < segments.length; i += stride) {
      const seg = segments[i];
      if (seg?.start && seg?.end) sampled.push(seg);
      if (sampled.length >= maxSegments) break;
    }

    const signatureParts = [`count:${sampled.length}`, `stride:${stride}`];
    const sampleWindow = Math.min(20, sampled.length);
    for (let i = 0; i < sampleWindow; i++) {
      const seg = sampled[i];
      signatureParts.push(
        `${Number(seg.start.lng).toFixed(4)}:${Number(seg.start.lat).toFixed(4)}:${Number(seg.end.lng).toFixed(4)}:${Number(seg.end.lat).toFixed(4)}:${seg.hierarchy || seg.type || 'arterial'}`,
      );
    }
    const nextSignature = signatureParts.join('|');
    if (nextSignature === this._state.lastMapSignature) {
      return;
    }

    // Remove previous map-derived edges so the graph reflects latest map geometry.
    for (const edgeId of this._state.mapEdgeIds) {
      const edge = this._graph.edges.get(edgeId);
      if (!edge) continue;
      const set = this._graph.adjacency.get(edge.from);
      if (set) set.delete(edgeId);
      this._graph.edges.delete(edgeId);
      this._state.changedEdges.add(edgeId);
    }
    this._state.mapEdgeIds.clear();

    for (let i = 0; i < sampled.length; i++) {
      const seg = sampled[i];
      if (!seg?.start || !seg?.end) continue;

      const fromId = this._ensureNode(seg.start);
      const toId = this._ensureNode(seg.end);
      const fromNode = this._graph.nodes.get(fromId);
      const toNode = this._graph.nodes.get(toId);

      const ids = this._addBidirectionalEdge({
        fromNode,
        toNode,
        type: seg.hierarchy || seg.type || 'arterial',
        placementId: null,
        edgeIdPrefix: `map-${i * stride}-`,
      });
      ids.forEach((id) => this._state.mapEdgeIds.add(id));
    }

    this._state.lastMapSignature = nextSignature;
  }

  _rerouteAffectedVehicles(changedEdgeIds = new Set(), reason = 'update') {
    if (!changedEdgeIds || changedEdgeIds.size === 0) return;

    const touchedNodes = new Set();
    for (const edgeId of changedEdgeIds) {
      const edge = this._graph.edges.get(edgeId);
      if (!edge) continue;
      touchedNodes.add(edge.from);
      touchedNodes.add(edge.to);
    }

    for (const vehicle of this._state.vehicles.values()) {
      const isAffected = vehicle.route.some((edgeId) => changedEdgeIds.has(edgeId))
        || touchedNodes.has(vehicle.currentNode)
        || touchedNodes.has(vehicle.targetNode);
      if (!isAffected) continue;

      const reroute = this._findPath(vehicle.currentNode, vehicle.targetNode);
      if (!reroute || reroute.length === 0) continue;
      vehicle.route = reroute;
      vehicle.routeIndex = 0;
      vehicle.edgeProgress = 0;
    }

    EventBus.emit('traffic:rerouted', {
      reason,
      edgeIds: Array.from(changedEdgeIds),
      blockedEdgeIds: Array.from(this._state.blockedEdgeIds || []),
    });

    this._state.changedEdges.clear();
  }

  _findPath(startNode, endNode) {
    if (!startNode || !endNode || !this._graph.nodes.has(startNode) || !this._graph.nodes.has(endNode)) {
      return [];
    }
    if (startNode === endNode) return [];

    const open = new Set([startNode]);
    const cameFromNode = new Map();
    const cameFromEdge = new Map();
    const g = new Map();
    const f = new Map();

    g.set(startNode, 0);
    f.set(startNode, this._heuristic(startNode, endNode));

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
        return this._reconstructPath(cameFromNode, cameFromEdge, current, startNode);
      }

      open.delete(current);

      const outgoing = this._graph.adjacency.get(current);
      if (!outgoing) continue;

      for (const edgeId of outgoing) {
        const edge = this._graph.edges.get(edgeId);
        if (!edge) continue;
        if (this._state.blockedEdgeIds.has(edgeId)) continue;

        const neighbor = edge.to;
        const loadPenalty = 1 + clamp01(edge.trafficLoad || 0) * 0.9;
        const tentative = (g.get(current) ?? Number.POSITIVE_INFINITY) + edge.length * loadPenalty;

        if (tentative < (g.get(neighbor) ?? Number.POSITIVE_INFINITY)) {
          cameFromNode.set(neighbor, current);
          cameFromEdge.set(neighbor, edgeId);
          g.set(neighbor, tentative);
          f.set(neighbor, tentative + this._heuristic(neighbor, endNode));
          open.add(neighbor);
        }
      }
    }

    return [];
  }

  _heuristic(nodeA, nodeB) {
    const a = this._graph.nodes.get(nodeA);
    const b = this._graph.nodes.get(nodeB);
    if (!a || !b) return 1;
    return distanceMeters(a.position, b.position);
  }

  _reconstructPath(cameFromNode, cameFromEdge, current, startNode) {
    const path = [];
    let walk = current;
    while (walk !== startNode) {
      const edgeId = cameFromEdge.get(walk);
      if (!edgeId) return [];
      path.unshift(edgeId);
      walk = cameFromNode.get(walk);
      if (!walk) return [];
    }
    return path;
  }

  _syncSpawnersFromBuild() {
    const placements = this._state.buildEngine?.getPlacements?.() || [];
    this._seedZoneSpawners(placements);
  }

  _seedZoneSpawners(placements = []) {
    const next = [];
    for (const item of placements) {
      if (!item || item.type === 'road') continue;
      const loc = item.location || item.position;
      if (!loc || !Number.isFinite(loc.lng) || !Number.isFinite(loc.lat)) continue;

      const zoneType = String(item.zoneType || item.type || 'residential').toLowerCase();
      const spawnRate = zoneType.includes('commercial')
        ? 0.16
        : zoneType.includes('industrial')
          ? 0.12
          : 0.09;

      next.push({
        id: item.id,
        position: { lng: loc.lng, lat: loc.lat },
        zoneType,
        spawnRate,
        heavyRatio: zoneType.includes('industrial') ? 0.45 : 0.12,
      });
    }
    this._state.zoneSpawners = next;
    this._state.dispatchers = syncDispatchers(placements);
  }

  _spawnVehiclesByZone(dt) {
    if (this._state.vehicles.size >= MAX_VEHICLES) return;
    if (this._graph.nodes.size < 2 || this._graph.edges.size < 2) return;

    const nodeIds = Array.from(this._graph.nodes.keys());

    for (const spawner of this._state.zoneSpawners) {
      const spawnChance = spawner.spawnRate * dt;
      if (Math.random() > spawnChance) continue;
      if (this._state.vehicles.size >= MAX_VEHICLES) break;

      const startNode = this._findClosestNode(spawner.position) || nodeIds[Math.floor(Math.random() * nodeIds.length)];
      let targetNode = nodeIds[Math.floor(Math.random() * nodeIds.length)];
      if (targetNode === startNode && nodeIds.length > 1) {
        targetNode = nodeIds[(nodeIds.indexOf(startNode) + 1) % nodeIds.length];
      }

      const route = this._findPath(startNode, targetNode);
      if (!route || route.length === 0) continue;

      const isFreight = Math.random() < spawner.heavyRatio;
      const vehicleId = `veh-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      this._state.vehicles.set(vehicleId, {
        id: vehicleId,
        kind: isFreight ? 'freight' : 'car',
        speed: isFreight ? 8 : 13,
        route,
        routeIndex: 0,
        edgeProgress: 0,
        currentNode: startNode,
        targetNode,
        lng: this._graph.nodes.get(startNode)?.position?.lng || 0,
        lat: this._graph.nodes.get(startNode)?.position?.lat || 0,
        heading: 0,
      });
    }
  }

  _spawnBackgroundTraffic(dt) {
    if (this._state.vehicles.size >= MAX_VEHICLES) return;
    if (this._graph.nodes.size < 2 || this._graph.edges.size < 4) return;

    // Low baseline flow so telemetry remains representative even before zoning build-out.
    if (Math.random() > (0.12 * dt)) return;

    const nodeIds = Array.from(this._graph.nodes.keys());
    const startNode = nodeIds[Math.floor(Math.random() * nodeIds.length)];
    const targetNode = this._randomDestinationNode(startNode);
    const route = this._findPath(startNode, targetNode);
    if (!route || route.length === 0) return;

    const vehicleId = `veh-bg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    this._state.vehicles.set(vehicleId, {
      id: vehicleId,
      kind: 'car',
      speed: 11,
      route,
      routeIndex: 0,
      edgeProgress: 0,
      currentNode: startNode,
      targetNode,
      lng: this._graph.nodes.get(startNode)?.position?.lng || 0,
      lat: this._graph.nodes.get(startNode)?.position?.lat || 0,
      heading: 0,
    });
  }

  _findClosestNode(position) {
    let bestId = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const node of this._graph.nodes.values()) {
      const d = distanceMeters(position, node.position);
      if (d < bestDist) {
        bestDist = d;
        bestId = node.id;
      }
    }
    return bestId;
  }

  _moveVehicles(dt) {
    this._state.spatialBuckets.clear();

    for (const vehicle of this._state.vehicles.values()) {
      const edgeId = vehicle.route[vehicle.routeIndex];
      const edge = this._graph.edges.get(edgeId);

      if (!edge) {
        const reroute = this._findPath(vehicle.currentNode, vehicle.targetNode);
        if (!reroute || reroute.length === 0) {
          this._state.vehicles.delete(vehicle.id);
          continue;
        }
        vehicle.route = reroute;
        vehicle.routeIndex = 0;
        vehicle.edgeProgress = 0;
        continue;
      }

      if (this._state.blockedEdgeIds.has(edgeId)) {
        const reroute = this._findPath(vehicle.currentNode, vehicle.targetNode);
        if (!reroute || reroute.length === 0) {
          this._state.vehicles.delete(vehicle.id);
          continue;
        }
        vehicle.route = reroute;
        vehicle.routeIndex = 0;
        vehicle.edgeProgress = 0;
        continue;
      }

      const from = this._graph.nodes.get(edge.from);
      const to = this._graph.nodes.get(edge.to);
      if (!from || !to || edge.length <= 0.5) {
        this._state.vehicles.delete(vehicle.id);
        continue;
      }

      const congestionFactor = vehicle.emergency ? 0.25 : 0.55;
      const congestionPenalty = 1 - (clamp01(edge.trafficLoad || 0) * congestionFactor);
      const flowSpeed = Math.max(1.2, vehicle.speed * congestionPenalty);
      vehicle.edgeProgress += (flowSpeed * dt) / edge.length;

      if (vehicle.edgeProgress >= 1) {
        vehicle.currentNode = edge.to;
        vehicle.routeIndex += 1;
        vehicle.edgeProgress = 0;

        if (vehicle.routeIndex >= vehicle.route.length) {
          const nextTarget = this._randomDestinationNode(edge.to);
          const nextRoute = this._findPath(edge.to, nextTarget);
          if (!nextRoute || nextRoute.length === 0) {
            this._state.vehicles.delete(vehicle.id);
            continue;
          }
          vehicle.targetNode = nextTarget;
          vehicle.route = nextRoute;
          vehicle.routeIndex = 0;
        }
      }

      const t = clamp01(vehicle.edgeProgress);
      vehicle.lng = from.position.lng + ((to.position.lng - from.position.lng) * t);
      vehicle.lat = from.position.lat + ((to.position.lat - from.position.lat) * t);
      vehicle.heading = Math.atan2(to.position.lat - from.position.lat, to.position.lng - from.position.lng);

      const key = makeSpatialKey(vehicle.lng, vehicle.lat, 0.01);
      if (!this._state.spatialBuckets.has(key)) this._state.spatialBuckets.set(key, []);
      this._state.spatialBuckets.get(key).push(vehicle.id);
    }
  }

  _randomDestinationNode(excludingNode) {
    const ids = Array.from(this._graph.nodes.keys()).filter((id) => id !== excludingNode);
    if (ids.length === 0) return excludingNode;
    return ids[Math.floor(Math.random() * ids.length)];
  }

  _refreshEdgeTrafficMetrics(dt) {
    const counts = new Map();

    for (const vehicle of this._state.vehicles.values()) {
      const edgeId = vehicle.route[vehicle.routeIndex];
      if (!edgeId || !this._graph.edges.has(edgeId)) continue;
      counts.set(edgeId, (counts.get(edgeId) || 0) + 1);
    }

    for (const edge of this._graph.edges.values()) {
      const count = counts.get(edge.id) || 0;
      const density = edge.length > 0 ? count / Math.max(0.08, edge.length / 1000) : count;
      const load = clamp01(density / 24);

      const smooth = Math.min(1, dt * 4.5);
      edge.density = (edge.density || 0) + (density - (edge.density || 0)) * smooth;
      edge.trafficLoad = (edge.trafficLoad || 0) + (load - (edge.trafficLoad || 0)) * smooth;
      edge.avgSpeed = edge.speedLimit * (1 - clamp01(edge.trafficLoad) * 0.6);
    }
  }
}

export default new TrafficSimulationEngine();

import EventBus from '../core/EventBus';
import { terrainEngine } from './TerrainEngine';
import runtimePerfMonitor from '../core/RuntimePerfMonitor';

const GRID_SIZE = 36;
const FLOW_RATE = 0.22;
const DRAIN_RATE = 0.18;
const OVERFLOW_DEPTH = 0.28;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function lerp(a, b, t) {
  return a + ((b - a) * t);
}

function hashCell(x, y) {
  return `${x}:${y}`;
}

function dist2(a, b) {
  const dx = a.lng - b.lng;
  const dy = a.lat - b.lat;
  return (dx * dx) + (dy * dy);
}

function sampleArray(items, maxCount) {
  if (!Array.isArray(items) || items.length <= maxCount) return items || [];
  const stride = Math.max(1, Math.ceil(items.length / maxCount));
  const sampled = [];
  for (let i = 0; i < items.length; i += stride) {
    sampled.push(items[i]);
    if (sampled.length >= maxCount) break;
  }
  return sampled;
}

class DrainageEngine {
  constructor() {
    this._state = {
      initialized: false,
      running: false,
      raf: 0,
      lastTs: 0,
      map: null,
      buildEngine: null,
      trafficEngine: null,
      getCityState: null,
      grid: [],
      bounds: null,
      cellsX: GRID_SIZE,
      cellsY: GRID_SIZE,
      stepLng: 0,
      stepLat: 0,
      drains: [],
      sewerNodes: [],
      roads: [],
      blockageEdgeIds: new Set(),
      lastEmitTs: 0,
      lastRebuildTs: 0,
      simAccumulator: 0,
      simStepSeconds: 1 / 12,
    };

    this._offHandlers = [];
  }

  initialize({ map = null, buildEngine = null, trafficEngine = null, getCityState = null } = {}) {
    if (this._state.initialized) {
      this._state.map = map || this._state.map;
      this._state.buildEngine = buildEngine || this._state.buildEngine;
      this._state.trafficEngine = trafficEngine || this._state.trafficEngine;
      this._state.getCityState = getCityState || this._state.getCityState;
      return this;
    }

    this._state.map = map;
    this._state.buildEngine = buildEngine;
    this._state.trafficEngine = trafficEngine;
    this._state.getCityState = getCityState;

    this._rebuildNetwork();
    this._seedGrid();

    const onBuildChanged = () => {
      this._rebuildNetwork();
      this._seedGrid();
    };

    EventBus.on('build:confirmed', onBuildChanged);
    EventBus.on('build:removed', onBuildChanged);
    EventBus.on('build:hydrated', onBuildChanged);

    this._offHandlers = [
      () => EventBus.off('build:confirmed', onBuildChanged),
      () => EventBus.off('build:removed', onBuildChanged),
      () => EventBus.off('build:hydrated', onBuildChanged),
    ];

    this._state.initialized = true;
    this.start();
    return this;
  }

  start() {
    if (this._state.running) return;
    this._state.running = true;
    this._state.lastTs = performance.now();
    this._state.simAccumulator = 0;

    const tick = (ts) => {
      if (!this._state.running) return;
      const dt = Math.min(0.2, Math.max(0.004, (ts - this._state.lastTs) / 1000));
      this._state.lastTs = ts;

      const fps = Number(runtimePerfMonitor.getSnapshot?.()?.fps || 60);
      const targetHz = fps < 35 ? 8 : fps < 48 ? 10 : 14;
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

      this._state.raf = requestAnimationFrame(tick);
    };

    this._state.raf = requestAnimationFrame(tick);
  }

  stop() {
    this._state.running = false;
    if (this._state.raf) cancelAnimationFrame(this._state.raf);
    this._state.raf = 0;
  }

  destroy() {
    this.stop();
    this._offHandlers.forEach((off) => off?.());
    this._offHandlers = [];
    this._state.grid = [];
    this._state.drains = [];
    this._state.sewerNodes = [];
    this._state.roads = [];
    this._state.blockageEdgeIds.clear();
    this._state.initialized = false;
  }

  getSnapshot() {
    const cells = this._state.grid;
    const maxDepth = cells.reduce((max, c) => Math.max(max, c.waterDepth), 0);
    const flooded = cells.filter((c) => c.waterDepth > OVERFLOW_DEPTH * 0.8);
    const avgDepth = cells.length ? cells.reduce((s, c) => s + c.waterDepth, 0) / cells.length : 0;

    const riskFeatures = cells.map((cell) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [cell.lng, cell.lat] },
      properties: {
        id: cell.id,
        depth: cell.waterDepth,
        risk: clamp(cell.waterDepth / Math.max(OVERFLOW_DEPTH, 1e-6), 0, 1),
        flowX: cell.flowDir.x,
        flowY: cell.flowDir.y,
        drainCapacity: cell.drainCapacity,
      },
    }));

    const overflowFeatures = flooded.map((cell) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [cell.lng, cell.lat] },
      properties: {
        id: `overflow-${cell.id}`,
        depth: cell.waterDepth,
      },
    }));

    const drainLineFeatures = this._state.roads.map((road, idx) => ({
      type: 'Feature',
      geometry: {
        type: 'LineString',
        coordinates: [road.source, road.target],
      },
      properties: {
        id: road.id || `drain-line-${idx}`,
        capacity: road.capacity,
      },
    }));

    const nodeFeatures = this._state.sewerNodes.map((node) => ({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [node.position.lng, node.position.lat] },
      properties: {
        id: node.id,
        type: node.type,
        capacity: node.capacity,
      },
    }));

    const metrics = {
      maxDepth,
      avgDepth,
      floodedCellCount: flooded.length,
      floodRisk: clamp((flooded.length / Math.max(1, cells.length)) * 1.8 + (maxDepth / Math.max(OVERFLOW_DEPTH, 1e-6)) * 0.25, 0, 1),
      drainCoverage: clamp(this._state.drains.length / Math.max(1, this._state.roads.length), 0, 1),
      blockedEdges: this._state.blockageEdgeIds.size,
    };

    const suggestions = this._buildSuggestions(metrics, flooded);

    return {
      metrics,
      riskPoints: { type: 'FeatureCollection', features: riskFeatures },
      overflowPoints: { type: 'FeatureCollection', features: overflowFeatures },
      drains: { type: 'FeatureCollection', features: drainLineFeatures },
      nodes: { type: 'FeatureCollection', features: nodeFeatures },
      suggestions,
      blockageEdgeIds: Array.from(this._state.blockageEdgeIds),
    };
  }

  _update(dt) {
    if (!this._state.grid.length) {
      this._seedGrid();
      if (!this._state.grid.length) return;
    }

    if ((performance.now() - this._state.lastRebuildTs) > 10000) {
      this._rebuildNetwork();
      this._state.lastRebuildTs = performance.now();
    }

    const rainfall = this._getRainfallIntensityMmPerHr();
    this._injectRainfall(rainfall, dt);
    this._routeSurfaceFlow(dt);
    this._applyDrainage(dt);
    this._applyOverflowBlockages();

    const now = performance.now();
    if ((now - this._state.lastEmitTs) > 650) {
      this._state.lastEmitTs = now;
      const snapshot = this.getSnapshot();
      EventBus.emit('drainage:updated', snapshot);
      EventBus.emit('drainage:road-status', {
        blockedEdgeIds: snapshot.blockageEdgeIds,
        floodRisk: snapshot.metrics.floodRisk,
      });
    }
  }

  _seedGrid() {
    const map = this._state.map;
    if (!map?.getBounds) return;

    const bounds = map.getBounds();
    if (!bounds) return;

    const west = bounds.getWest();
    const east = bounds.getEast();
    const south = bounds.getSouth();
    const north = bounds.getNorth();

    this._state.bounds = { west, east, south, north };
    this._state.grid = [];

    const stepLng = (east - west) / this._state.cellsX;
    const stepLat = (north - south) / this._state.cellsY;
    this._state.stepLng = stepLng;
    this._state.stepLat = stepLat;

    for (let x = 0; x < this._state.cellsX; x++) {
      for (let y = 0; y < this._state.cellsY; y++) {
        const lng = west + ((x + 0.5) * stepLng);
        const lat = south + ((y + 0.5) * stepLat);

        const terrain = terrainEngine.getTerrainMetrics(map, { lng, lat }, {
          builtDensity: 0.55,
          year: this._state.getCityState?.()?.year || 2026,
        });

        const infiltration = this._estimateInfiltration({ lng, lat }, terrain);

        this._state.grid.push({
          id: hashCell(x, y),
          x,
          y,
          lng,
          lat,
          elevation: terrain.elevation || 0,
          slope: terrain.slope || 0,
          drainCapacity: 0.12,
          infiltration,
          waterDepth: 0,
          flowDir: { x: 0, y: 0 },
        });
      }
    }

    this._applyDrainCapacityFromNetwork();
  }

  _rebuildNetwork() {
    const trafficGraph = this._state.trafficEngine?.getRoadGraph?.();
    const buildPlacements = this._state.buildEngine?.getPlacements?.() || [];

    const edges = Array.isArray(trafficGraph?.edges) ? trafficGraph.edges : [];
    const nodes = Array.isArray(trafficGraph?.nodes) ? trafficGraph.nodes : [];

    this._state.roads = edges.map((edge) => ({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      capacity: String(edge.type || '').includes('arterial') ? 1.4 : 1.0,
    }));

    this._state.drains = this._state.roads.map((road, idx) => ({
      id: `drain-${idx}`,
      source: road.source,
      target: road.target,
      capacity: road.capacity,
    }));

    const roadNodeMap = new Map();
    for (const node of nodes) {
      if (!node?.id || !node?.position) continue;
      roadNodeMap.set(node.id, {
        id: `sewer-${node.id}`,
        position: { lng: node.position.lng, lat: node.position.lat },
        capacity: 1.4,
        type: 'collection',
      });
    }

    const buildingNodes = [];
    for (const placement of buildPlacements) {
      if (!placement || placement.type === 'road') continue;
      const loc = placement.location || placement.position;
      if (!loc) continue;
      buildingNodes.push({
        id: `bld-${placement.id}`,
        position: { lng: loc.lng, lat: loc.lat },
        capacity: 0.65,
        type: 'building-connection',
      });
    }

    this._state.sewerNodes = [...roadNodeMap.values(), ...buildingNodes];

    this._applyDrainCapacityFromNetwork();
  }

  _applyDrainCapacityFromNetwork() {
    if (!this._state.grid.length) return;
    const drains = sampleArray(this._state.drains, 300);
    const nodes = sampleArray(this._state.sewerNodes, 240);

    for (const cell of this._state.grid) {
      let nearestDrainDist = Number.POSITIVE_INFINITY;
      for (const drain of drains) {
        const mid = {
          lng: (drain.source[0] + drain.target[0]) / 2,
          lat: (drain.source[1] + drain.target[1]) / 2,
        };
        const d = dist2(cell, mid);
        if (d < nearestDrainDist) nearestDrainDist = d;
      }

      let nearestNodeDist = Number.POSITIVE_INFINITY;
      for (const node of nodes) {
        const d = dist2(cell, node.position);
        if (d < nearestNodeDist) nearestNodeDist = d;
      }

      const drainBoost = Number.isFinite(nearestDrainDist) ? clamp(0.45 - (Math.sqrt(nearestDrainDist) * 240), 0, 0.45) : 0;
      const nodeBoost = Number.isFinite(nearestNodeDist) ? clamp(0.3 - (Math.sqrt(nearestNodeDist) * 180), 0, 0.3) : 0;
      cell.drainCapacity = clamp(0.08 + drainBoost + nodeBoost, 0.08, 0.95);
    }
  }

  _nearestCell(lng, lat) {
    const { bounds, stepLng, stepLat, cellsX, cellsY, grid } = this._state;
    if (!bounds || !grid.length || !stepLng || !stepLat) return null;

    const x = clamp(Math.floor((lng - bounds.west) / stepLng), 0, cellsX - 1);
    const y = clamp(Math.floor((lat - bounds.south) / stepLat), 0, cellsY - 1);
    return grid[(x * cellsY) + y] || null;
  }

  _estimateInfiltration(position, terrain) {
    const state = this._state.getCityState?.() || {};
    const greenZones = Array.isArray(state.greenZones) ? state.greenZones : [];

    const key = `${Math.round(position.lng * 1000)},${Math.round(position.lat * 1000)}`;
    const isGreen = greenZones.includes(key);
    const base = isGreen ? 0.42 : 0.16;

    const slopePenalty = clamp((terrain?.slope || 0) * 0.2, 0, 0.18);
    const terrainBonus = clamp((terrain?.drainage || 0) * 0.16, 0, 0.16);

    return clamp(base + terrainBonus - slopePenalty, 0.04, 0.62);
  }

  _getRainfallIntensityMmPerHr() {
    const state = this._state.getCityState?.() || {};
    const activeLocation = state.activeLocation || {};
    const sim = state.simulationState || {};

    const baseRain = Number(activeLocation?.rainfall ?? activeLocation?.rainfallMm ?? 0) || 0;
    const stress = Number(sim?.outputs?.riskLevels?.flood || 0) || 0;
    return clamp(baseRain + (stress * 0.18), 0, 120);
  }

  _injectRainfall(rainfallMmPerHr, dt) {
    const rainPerSecond = rainfallMmPerHr / 3600;
    for (const cell of this._state.grid) {
      const infiltrationLoss = rainPerSecond * cell.infiltration * 0.85;
      const net = Math.max(0, rainPerSecond - infiltrationLoss);
      cell.waterDepth = Math.max(0, cell.waterDepth + (net * dt * 0.02));
    }
  }

  _routeSurfaceFlow(dt) {
    const { cellsX, cellsY } = this._state;
    const grid = this._state.grid;
    if (!grid.length) return;

    const nextDepth = new Map();
    for (const cell of grid) nextDepth.set(cell.id, cell.waterDepth);

    const getCell = (x, y) => {
      if (x < 0 || y < 0 || x >= cellsX || y >= cellsY) return null;
      return grid[(x * cellsY) + y] || null;
    };

    for (const cell of grid) {
      const neighbors = [
        getCell(cell.x + 1, cell.y),
        getCell(cell.x - 1, cell.y),
        getCell(cell.x, cell.y + 1),
        getCell(cell.x, cell.y - 1),
      ].filter(Boolean);

      if (!neighbors.length) continue;

      let target = null;
      let lowestHead = cell.elevation + cell.waterDepth;

      for (const n of neighbors) {
        const head = n.elevation + n.waterDepth;
        if (head < lowestHead) {
          lowestHead = head;
          target = n;
        }
      }

      if (!target) {
        cell.flowDir = { x: 0, y: 0 };
        continue;
      }

      const headDiff = (cell.elevation + cell.waterDepth) - (target.elevation + target.waterDepth);
      const moved = clamp(headDiff * FLOW_RATE * dt, 0, cell.waterDepth * 0.55);
      if (moved <= 0) continue;

      nextDepth.set(cell.id, Math.max(0, (nextDepth.get(cell.id) || 0) - moved));
      nextDepth.set(target.id, (nextDepth.get(target.id) || 0) + moved);
      cell.flowDir = { x: target.lng - cell.lng, y: target.lat - cell.lat };
    }

    for (const cell of grid) {
      cell.waterDepth = Math.max(0, nextDepth.get(cell.id) || 0);
    }
  }

  _applyDrainage(dt) {
    for (const cell of this._state.grid) {
      const drained = clamp(cell.drainCapacity * DRAIN_RATE * dt, 0, cell.waterDepth * 0.8);
      cell.waterDepth = Math.max(0, cell.waterDepth - drained);
    }
  }

  _applyOverflowBlockages() {
    const blockedEdgeIds = new Set();
    if (!this._state.roads.length || !this._state.grid.length) {
      this._state.blockageEdgeIds = blockedEdgeIds;
      return;
    }

    for (const road of this._state.roads) {
      const midLng = (road.source[0] + road.target[0]) / 2;
      const midLat = (road.source[1] + road.target[1]) / 2;
      const cell = this._nearestCell(midLng, midLat);
      if (!cell) continue;
      if (cell.waterDepth > OVERFLOW_DEPTH) {
        blockedEdgeIds.add(road.id);
      }
    }

    this._state.blockageEdgeIds = blockedEdgeIds;
  }

  _buildSuggestions(metrics, floodedCells) {
    const suggestions = [];

    if (metrics.floodRisk > 0.6) {
      suggestions.push({
        type: 'capacity',
        priority: 95,
        text: 'Increase drain trunk capacity along low-elevation corridors and add overflow bypass lines.',
      });
    }

    if (metrics.blockedEdges > 0) {
      suggestions.push({
        type: 'traffic-resilience',
        priority: 88,
        text: 'Flooding is impacting traffic edges. Add roadside drains and raise road shoulders in affected segments.',
      });
    }

    if (floodedCells.length > 20) {
      suggestions.push({
        type: 'green-infra',
        priority: 82,
        text: 'High runoff accumulation detected. Add retention basins, permeable paving, and rain gardens in hotspots.',
      });
    }

    if (suggestions.length === 0) {
      suggestions.push({
        type: 'maintain',
        priority: 60,
        text: 'Drainage network stable. Continue predictive monitoring and periodic blockage simulation.',
      });
    }

    return suggestions;
  }
}

export default new DrainageEngine();

import SnapEngine, { lngLatFromVec, vecFromLngLat } from './SnapEngine';
import { getAlignment, placeBuildingNearRoad } from './AlignEngine';
import {
  buildGraph,
  generateMissingRoads,
  planCity as planCityAI,
  planCityWithTraffic as planCityWithTrafficAI,
} from './CityPlannerAI';

const DEFAULT_BOUNDS = {
  west: 60,
  east: 100,
  south: 5,
  north: 38,
};

const CURSOR_ROAD_LAYER_PRIORITY = ['road', 'road-primary', 'road-secondary'];

export function computePlacement(mousePos, snapResult, gridSize = 0.001) {
  if (snapResult?.point) {
    const { rotation } = getAlignment(snapResult);
    return {
      position: {
        x: Number(snapResult.point.x) || 0,
        z: Number(snapResult.point.z) || 0,
      },
      rotation,
      mode: 'snapped',
    };
  }

  const x = Number(mousePos?.x) || 0;
  const z = Number(mousePos?.z) || 0;
  const safeGrid = Math.max(1e-6, Number(gridSize) || 0.001);
  return {
    position: {
      x: Math.round(x / safeGrid) * safeGrid,
      z: Math.round(z / safeGrid) * safeGrid,
    },
    rotation: 0,
    mode: 'free',
  };
}

export default class PlacementEngine {
  constructor(options = {}) {
    this.gridSize = options.gridSize || 0.001;
    this.worldBounds = options.worldBounds || { ...DEFAULT_BOUNDS };
    this._placements = new Map();
    this._occupiedCells = new Map();
    this._roadNetworkCache = {
      map: null,
      updatedAt: 0,
      roadLayerIds: [],
      restrictedLayerIds: [],
      nodes: [],
      edges: [],
      segments: [],
      spatialBuckets: new Map(),
      bucketSize: 0.01,
    };
    this._cursorRoadQueryCache = {
      ts: 0,
      key: '',
      result: null,
    };
    // Increase snap engine search radius to make placement feel more "magnetic"
    // — improves road/feature snapping similar to City Skylines style placement.
    this._snapEngine = new SnapEngine([], this.gridSize * 16);
  }

  setWorldBounds(bounds) {
    this.worldBounds = { ...this.worldBounds, ...bounds };
  }

  clear() {
    this._placements.clear();
    this._occupiedCells.clear();
  }

  getPlacements() {
    return Array.from(this._placements.values());
  }

  snapToGrid(location) {
    if (!location || !Number.isFinite(location.lng) || !Number.isFinite(location.lat)) {
      console.warn('[PlacementEngine] Invalid location for snapToGrid:', location);
      return { lng: 0, lat: 0, elevation: 0 };
    }
    return {
      lng: Math.round(location.lng / this.gridSize) * this.gridSize,
      lat: Math.round(location.lat / this.gridSize) * this.gridSize,
      elevation: Number.isFinite(location.elevation) ? location.elevation : 0,
    };
  }

  locationToCell(location) {
    const snapped = this.snapToGrid(location);
    return {
      x: Math.round(snapped.lng / this.gridSize),
      y: Math.round(snapped.lat / this.gridSize),
    };
  }

  cellToLocation(cell) {
    if (!cell || !Number.isFinite(cell.x) || !Number.isFinite(cell.y)) {
      console.warn('[PlacementEngine] Invalid cell for cellToLocation:', cell);
      return { lng: 0, lat: 0, elevation: 0 };
    }
    return {
      lng: cell.x * this.gridSize,
      lat: cell.y * this.gridSize,
      elevation: 0,
    };
  }

  _isInBounds(position) {
    const { west, east, south, north } = this.worldBounds;
    return position.lng >= west && position.lng <= east && position.lat >= south && position.lat <= north;
  }

  _isInMapBounds(position, map) {
    if (!map?.getBounds) return true;
    const bounds = map.getBounds();
    if (!bounds) return true;

    const west = bounds.getWest?.();
    const east = bounds.getEast?.();
    const south = bounds.getSouth?.();
    const north = bounds.getNorth?.();
    if (![west, east, south, north].every(Number.isFinite)) return true;

    const pad = this.gridSize * 2;
    return position.lng >= (west - pad)
      && position.lng <= (east + pad)
      && position.lat >= (south - pad)
      && position.lat <= (north + pad);
  }

  _cellKey(x, y) {
    return `${x}:${y}`;
  }

  _getFootprintCells(cell, footprint = [1, 1], rotation = 0) {
    const normalized = ((rotation % 360) + 360) % 360;
    const swapAxes = normalized === 90 || normalized === 270;
    const width = swapAxes ? footprint[1] : footprint[0];
    const height = swapAxes ? footprint[0] : footprint[1];

    const cells = [];
    for (let dx = 0; dx < width; dx++) {
      for (let dy = 0; dy < height; dy++) {
        cells.push({ x: cell.x + dx, y: cell.y + dy });
      }
    }
    return cells;
  }

  _cellsToPosition(cells) {
    if (!cells.length) return null;
    const first = cells[0];
    return this.cellToLocation(first);
  }

  _collectRoadNodes() {
    const nodes = [];
    for (const placement of this._placements.values()) {
      if (placement.type !== 'road') continue;
      if (placement.roadMeta?.startCell && placement.roadMeta?.endCell) {
        nodes.push({ ...placement.roadMeta.startCell });
        nodes.push({ ...placement.roadMeta.endCell });
      } else if (placement.cells?.length) {
        nodes.push({ ...placement.cells[0] });
        nodes.push({ ...placement.cells[placement.cells.length - 1] });
      }
    }
    return nodes;
  }

  _nearestRoadNode(cell, maxCellDistance = 2) {
    const nodes = this._collectRoadNodes();
    let best = null;
    let bestDist = Number.POSITIVE_INFINITY;
    for (const node of nodes) {
      const dist = Math.abs(node.x - cell.x) + Math.abs(node.y - cell.y);
      if (dist < bestDist) {
        bestDist = dist;
        best = node;
      }
    }
    if (!best || bestDist > maxCellDistance) return null;
    return best;
  }

  _getLayerIdsByKeywords(map, keywords = [], allowedTypes = null) {
    const styleLayers = map?.getStyle?.()?.layers;
    if (!Array.isArray(styleLayers)) return [];

    return styleLayers
      .filter((layer) => {
        if (!layer?.id) return false;
        if (allowedTypes && !allowedTypes.includes(layer.type)) return false;
        const idText = String(layer.id || '').toLowerCase();
        const sourceLayerText = String(layer['source-layer'] || '').toLowerCase();
        const full = `${idText} ${sourceLayerText}`;
        return keywords.some((kw) => full.includes(kw));
      })
      .map((layer) => layer.id);
  }

  _refreshRoadNetworkCache(map) {
    if (!map?.queryRenderedFeatures) return this._roadNetworkCache;

    const now = Date.now();
    const cache = this._roadNetworkCache;
    if (cache.map === map && now - cache.updatedAt < 1200 && cache.segments.length > 0) {
      return cache;
    }

    const roadLayerIds = this._getLayerIdsByKeywords(
      map,
      ['road', 'street', 'highway', 'motorway', 'trunk', 'transport'],
      ['line'],
    );

    const restrictedLayerIds = this._getLayerIdsByKeywords(
      map,
      ['rail', 'railway', 'water', 'river', 'lake', 'building', 'airport', 'runway', 'restricted'],
      ['line', 'fill', 'fill-extrusion'],
    );

    const nodes = [];
    const edges = [];
    const segments = [];
    const spatialBuckets = new Map();
    const bucketSize = cache.bucketSize || 0.01;

    let features = [];
    try {
      features = roadLayerIds.length > 0
        ? map.queryRenderedFeatures(undefined, { layers: roadLayerIds })
        : [];
    } catch (_) {
      features = [];
    }

    const pushToBucket = (segment, index) => {
      const minLng = Math.min(segment.start.lng, segment.end.lng);
      const maxLng = Math.max(segment.start.lng, segment.end.lng);
      const minLat = Math.min(segment.start.lat, segment.end.lat);
      const maxLat = Math.max(segment.start.lat, segment.end.lat);

      const minX = Math.floor(minLng / bucketSize);
      const maxX = Math.floor(maxLng / bucketSize);
      const minY = Math.floor(minLat / bucketSize);
      const maxY = Math.floor(maxLat / bucketSize);

      for (let bx = minX; bx <= maxX; bx++) {
        for (let by = minY; by <= maxY; by++) {
          const key = `${bx}:${by}`;
          if (!spatialBuckets.has(key)) spatialBuckets.set(key, []);
          spatialBuckets.get(key).push(index);
        }
      }
    };

    const addLine = (coordinates, meta) => {
      if (!Array.isArray(coordinates) || coordinates.length < 2) return;

      for (let i = 0; i < coordinates.length - 1; i++) {
        const a = coordinates[i];
        const b = coordinates[i + 1];
        if (!Array.isArray(a) || !Array.isArray(b) || a.length < 2 || b.length < 2) continue;

        const start = { lng: Number(a[0]), lat: Number(a[1]) };
        const end = { lng: Number(b[0]), lat: Number(b[1]) };
        if (![start.lng, start.lat, end.lng, end.lat].every(Number.isFinite)) continue;

        nodes.push({ x: start.lng, z: start.lat });
        nodes.push({ x: end.lng, z: end.lat });
        edges.push({ start, end, type: meta.type || 'road' });

        const segment = {
          start,
          end,
          type: meta.type || 'road',
          hierarchy: meta.hierarchy || 'secondary',
          lineId: meta.lineId,
          lineCoords: coordinates,
          segIndex: i,
          layerId: meta.layerId,
        };
        segments.push(segment);
        pushToBucket(segment, segments.length - 1);
      }
    };

    for (let featureIndex = 0; featureIndex < features.length; featureIndex++) {
      const feature = features[featureIndex];
      const geometry = feature?.geometry;
      if (!geometry) continue;

      const props = feature.properties || {};
      const hierarchy = String(props.class || props.road_class || props.kind || props.type || 'secondary').toLowerCase();
      const lineType = String(props.type || props.class || 'road').toLowerCase();
      const lineIdRoot = String(feature.id || `${featureIndex}`);
      const layerId = String(feature.layer?.id || 'road-layer');

      if (geometry.type === 'LineString') {
        addLine(geometry.coordinates, {
          type: lineType,
          hierarchy,
          lineId: `${lineIdRoot}:0`,
          layerId,
        });
      } else if (geometry.type === 'MultiLineString') {
        geometry.coordinates.forEach((line, lineIdx) => {
          addLine(line, {
            type: lineType,
            hierarchy,
            lineId: `${lineIdRoot}:${lineIdx}`,
            layerId,
          });
        });
      }
    }

    this._roadNetworkCache = {
      map,
      updatedAt: now,
      roadLayerIds,
      restrictedLayerIds,
      nodes,
      edges,
      segments,
      spatialBuckets,
      bucketSize,
    };

    return this._roadNetworkCache;
  }

  _getAvailablePreferredRoadLayers(map) {
    const styleLayers = map?.getStyle?.()?.layers;
    if (!Array.isArray(styleLayers)) return [];
    const ids = new Set(styleLayers.map((layer) => layer?.id).filter(Boolean));
    return CURSOR_ROAD_LAYER_PRIORITY.filter((id) => ids.has(id));
  }

  _getRoadFeaturesAtPoint(position, map, fallbackLayerIds = []) {
    if (!map?.queryRenderedFeatures || !map?.project) return [];

    let point = null;
    try {
      point = map.project([position.lng, position.lat]);
    } catch (_) {
      point = null;
    }
    if (!point) return [];

    const now = Date.now();
    const cacheKey = `${Math.round(point.x / 3)}:${Math.round(point.y / 3)}`;
    if (
      this._cursorRoadQueryCache.key === cacheKey
      && (now - this._cursorRoadQueryCache.ts) < 40
    ) {
      return this._cursorRoadQueryCache.result || [];
    }

    const preferredLayers = this._getAvailablePreferredRoadLayers(map);
    let features = [];

    // Mandatory first pass: explicit road layer lookup.
    if (preferredLayers.length > 0) {
      try {
        features = map.queryRenderedFeatures(point, { layers: preferredLayers }) || [];
      } catch (_) {
        features = [];
      }
    }

    if (!features.length && fallbackLayerIds.length > 0) {
      try {
        features = map.queryRenderedFeatures(point, { layers: fallbackLayerIds }) || [];
      } catch (_) {
        features = [];
      }
    }

    this._cursorRoadQueryCache = {
      ts: now,
      key: cacheKey,
      result: features,
    };

    return features;
  }

  _projectPointOnSegment(point, segment) {
    const vx = segment.end.lng - segment.start.lng;
    const vy = segment.end.lat - segment.start.lat;
    const wx = point.lng - segment.start.lng;
    const wy = point.lat - segment.start.lat;

    const lenSq = vx * vx + vy * vy;
    const safeLenSq = lenSq <= 1e-14 ? 1e-14 : lenSq;
    const tRaw = (wx * vx + wy * vy) / safeLenSq;
    const t = Math.max(0, Math.min(1, tRaw));

    const projected = {
      lng: segment.start.lng + vx * t,
      lat: segment.start.lat + vy * t,
      elevation: 0,
    };

    const dx = point.lng - projected.lng;
    const dy = point.lat - projected.lat;
    const distance = Math.sqrt(dx * dx + dy * dy);

    const dirLen = Math.sqrt(vx * vx + vy * vy) || 1;
    const direction = { x: vx / dirLen, z: vy / dirLen };

    return { projected, distance, t, direction };
  }

  _findClosestRoadSegment(position, map, maxDistance = this.gridSize * 8) {
    const cache = this._refreshRoadNetworkCache(map);
    if (!cache?.segments?.length) return null;

    // Dedicated snap engine pass for robust nearest-segment projection.
    const snapSegments = cache.segments.map((segment, idx) => ({
      id: idx,
      type: segment.type,
      points: [vecFromLngLat(segment.start), vecFromLngLat(segment.end)],
    }));
    this._snapEngine.setSegments(snapSegments);
    this._snapEngine.snapThreshold = maxDistance;

    const snap = this._snapEngine.findSnap(vecFromLngLat(position));
    if (snap) {
      const segment = cache.segments[snap.segmentId];
      if (segment) {
        const alignment = getAlignment({ a: snap.a, b: snap.b });
        return {
          segment,
          distance: snap.distance,
          projected: lngLatFromVec(snap.point),
          t: null,
          direction: alignment.direction,
        };
      }
    }

    // First pass: query roads directly at cursor/map point for immediate map-aware snapping.
    if (map?.queryRenderedFeatures && map?.project) {
      const roadFeaturesAtPoint = this._getRoadFeaturesAtPoint(position, map, cache.roadLayerIds || []);

      let bestAtPoint = null;
      let bestAtPointDistance = Number.POSITIVE_INFINITY;

      const visitLine = (coordinates, meta) => {
        if (!Array.isArray(coordinates) || coordinates.length < 2) return;
        for (let i = 0; i < coordinates.length - 1; i++) {
          const a = coordinates[i];
          const b = coordinates[i + 1];
          if (!Array.isArray(a) || !Array.isArray(b) || a.length < 2 || b.length < 2) continue;

          const segment = {
            start: { lng: Number(a[0]), lat: Number(a[1]) },
            end: { lng: Number(b[0]), lat: Number(b[1]) },
            type: meta.type,
            hierarchy: meta.hierarchy,
            lineId: meta.lineId,
            lineCoords: coordinates,
            segIndex: i,
            layerId: meta.layerId,
          };

          if (![segment.start.lng, segment.start.lat, segment.end.lng, segment.end.lat].every(Number.isFinite)) continue;

          const projected = this._projectPointOnSegment(position, segment);
          if (projected.distance < bestAtPointDistance) {
            bestAtPointDistance = projected.distance;
            bestAtPoint = {
              segment,
              distance: projected.distance,
              projected: projected.projected,
              t: projected.t,
              direction: projected.direction,
            };
          }
        }
      };

      for (let featureIndex = 0; featureIndex < roadFeaturesAtPoint.length; featureIndex++) {
        const feature = roadFeaturesAtPoint[featureIndex];
        const geometry = feature?.geometry;
        if (!geometry) continue;

        const props = feature.properties || {};
        const hierarchy = String(props.class || props.road_class || props.kind || props.type || 'secondary').toLowerCase();
        const lineType = String(props.type || props.class || 'road').toLowerCase();
        const lineIdRoot = String(feature.id || `point-${featureIndex}`);
        const layerId = String(feature.layer?.id || 'road-layer');

        if (geometry.type === 'LineString') {
          visitLine(geometry.coordinates, {
            type: lineType,
            hierarchy,
            lineId: `${lineIdRoot}:0`,
            layerId,
          });
        } else if (geometry.type === 'MultiLineString') {
          geometry.coordinates.forEach((line, lineIdx) => {
            visitLine(line, {
              type: lineType,
              hierarchy,
              lineId: `${lineIdRoot}:${lineIdx}`,
              layerId,
            });
          });
        }
      }

      if (bestAtPoint && bestAtPoint.distance <= maxDistance) {
        return bestAtPoint;
      }
    }

    const bucketSize = cache.bucketSize || 0.01;
    const bx = Math.floor(position.lng / bucketSize);
    const by = Math.floor(position.lat / bucketSize);

    let candidateIndices = [];
    const radiusBuckets = 2;
    for (let ox = -radiusBuckets; ox <= radiusBuckets; ox++) {
      for (let oy = -radiusBuckets; oy <= radiusBuckets; oy++) {
        const key = `${bx + ox}:${by + oy}`;
        const indices = cache.spatialBuckets.get(key);
        if (indices?.length) candidateIndices.push(...indices);
      }
    }

    if (!candidateIndices.length) {
      candidateIndices = cache.segments.map((_, idx) => idx);
    }

    let best = null;
    let bestDistance = Number.POSITIVE_INFINITY;
    for (const idx of candidateIndices) {
      const segment = cache.segments[idx];
      if (!segment) continue;
      const projected = this._projectPointOnSegment(position, segment);
      if (projected.distance < bestDistance) {
        bestDistance = projected.distance;
        best = {
          segment,
          distance: projected.distance,
          projected: projected.projected,
          t: projected.t,
          direction: projected.direction,
        };
      }
    }

    if (!best || best.distance > maxDistance) return null;
    return best;
  }

  getRoadNetwork(map = null) {
    const cache = this._refreshRoadNetworkCache(map);
    return {
      nodes: cache.nodes || [],
      edges: cache.edges || [],
      segments: cache.segments || [],
    };
  }

  suggestMissingRoads(buildings = [], map = null) {
    const cache = this._refreshRoadNetworkCache(map);
    const roadSegments = (cache.segments || []).map((segment) => ({
      points: [
        { x: segment.start.lng, z: segment.start.lat },
        { x: segment.end.lng, z: segment.end.lat },
      ],
      type: segment.type,
    }));

    const graph = buildGraph(roadSegments);
    const buildingPoints = (buildings || []).map((item) => ({
      position: {
        x: item?.position?.lng ?? item?.position?.x ?? item?.location?.lng ?? 0,
        z: item?.position?.lat ?? item?.position?.z ?? item?.location?.lat ?? 0,
      },
    }));

    return generateMissingRoads(buildingPoints, graph, this.gridSize * 20);
  }

  planCityLayout(center, map = null) {
    const cache = this._refreshRoadNetworkCache(map);
    const existingRoads = (cache.segments || []).map((segment) => ({
      points: [
        { x: segment.start.lng, z: segment.start.lat },
        { x: segment.end.lng, z: segment.end.lat },
      ],
      type: segment.type,
    }));

    const seed = {
      x: center?.lng ?? center?.x ?? 0,
      z: center?.lat ?? center?.z ?? 0,
    };

    return planCityAI(seed, existingRoads);
  }

  planCityLayoutWithTraffic(center, traffic = null, map = null, zoneHints = {}) {
    const cache = this._refreshRoadNetworkCache(map);
    const existingRoads = (cache.segments || []).map((segment) => ({
      points: [
        { x: segment.start.lng, z: segment.start.lat },
        { x: segment.end.lng, z: segment.end.lat },
      ],
      type: segment.type,
    }));

    const seed = {
      x: center?.lng ?? center?.x ?? 0,
      z: center?.lat ?? center?.z ?? 0,
    };

    const trafficEdges = Array.isArray(traffic?.graph?.edges)
      ? traffic.graph.edges
      : Array.isArray(traffic?.edges)
        ? traffic.edges
        : [];

    return planCityWithTrafficAI(seed, existingRoads, trafficEdges, zoneHints);
  }

  _buildCellsFromPolyline(polyline = []) {
    if (!Array.isArray(polyline) || polyline.length === 0) return [];

    const result = [];
    const seen = new Set();

    const pushCell = (cell) => {
      const key = this._cellKey(cell.x, cell.y);
      if (seen.has(key)) return;
      seen.add(key);
      result.push(cell);
    };

    const rasterLine = (aCell, bCell) => {
      let x0 = aCell.x;
      let y0 = aCell.y;
      const x1 = bCell.x;
      const y1 = bCell.y;

      const dx = Math.abs(x1 - x0);
      const dy = Math.abs(y1 - y0);
      const sx = x0 < x1 ? 1 : -1;
      const sy = y0 < y1 ? 1 : -1;
      let err = dx - dy;

      while (true) {
        pushCell({ x: x0, y: y0 });
        if (x0 === x1 && y0 === y1) break;
        const e2 = 2 * err;
        if (e2 > -dy) {
          err -= dy;
          x0 += sx;
        }
        if (e2 < dx) {
          err += dx;
          y0 += sy;
        }
      }
    };

    for (let i = 0; i < polyline.length - 1; i++) {
      const a = polyline[i];
      const b = polyline[i + 1];
      if (!a || !b) continue;
      const aCell = this.locationToCell(a);
      const bCell = this.locationToCell(b);
      rasterLine(aCell, bCell);
    }

    if (result.length === 0) {
      pushCell(this.locationToCell(polyline[0]));
    }

    return result;
  }

  _polylineBetweenSnapPoints(startSnap, endSnap) {
    if (!startSnap || !endSnap) return null;
    if (!startSnap.segment || !endSnap.segment) return null;
    if (startSnap.segment.lineId !== endSnap.segment.lineId) return null;

    const coords = startSnap.segment.lineCoords;
    if (!Array.isArray(coords) || coords.length < 2) return null;

    const startIdx = startSnap.segment.segIndex;
    const endIdx = endSnap.segment.segIndex;

    const forward = startIdx <= endIdx;
    const result = [startSnap.projected];

    if (forward) {
      for (let idx = startIdx + 1; idx <= endIdx; idx++) {
        const node = coords[idx];
        if (Array.isArray(node) && node.length >= 2) {
          result.push({ lng: Number(node[0]), lat: Number(node[1]), elevation: 0 });
        }
      }
    } else {
      for (let idx = startIdx; idx > endIdx; idx--) {
        const node = coords[idx];
        if (Array.isArray(node) && node.length >= 2) {
          result.push({ lng: Number(node[0]), lat: Number(node[1]), elevation: 0 });
        }
      }
    }

    result.push(endSnap.projected);
    return result;
  }

  _checkRestrictedLayers(cells, map) {
    if (!map?.queryRenderedFeatures || !map?.project) return null;

    const cache = this._refreshRoadNetworkCache(map);
    if (!cache?.restrictedLayerIds?.length) return null;

    const sampleStep = Math.max(1, Math.floor(cells.length / 24));
    for (let i = 0; i < cells.length; i += sampleStep) {
      const cell = cells[i];
      const loc = this.cellToLocation(cell);
      let point = null;
      try {
        point = map.project([loc.lng, loc.lat]);
      } catch (_) {
        point = null;
      }
      if (!point) continue;

      let hits = [];
      try {
        hits = map.queryRenderedFeatures(point, { layers: cache.restrictedLayerIds }) || [];
      } catch (_) {
        hits = [];
      }
      if (!hits.length) continue;

      const text = hits
        .map((hit) => `${hit?.layer?.id || ''} ${hit?.layer?.['source-layer'] || ''}`.toLowerCase())
        .join(' ');

      if (text.includes('rail')) {
        return { reason: 'INVALID_RAILWAY_CROSSING', contextMessage: 'Invalid: Railway Crossing' };
      }
      if (text.includes('water') || text.includes('river') || text.includes('lake')) {
        return { reason: 'INVALID_WATER_CROSSING', contextMessage: 'Invalid: Water Crossing' };
      }
      // Building overlap is already handled by placement collision checks.
      // Avoid invalidating all roads due to dense basemap building layers.
      return { reason: 'RESTRICTED_ZONE', contextMessage: 'Invalid: Restricted Zone' };
    }

    return null;
  }

  _buildRoadCells(startCell, endCell, axisLock = null) {
    const dx = endCell.x - startCell.x;
    const dy = endCell.y - startCell.y;

    const axis = axisLock || (Math.abs(dx) >= Math.abs(dy) ? 'x' : 'y');
    const normalizedEnd = { ...endCell };
    if (axis === 'x') {
      normalizedEnd.y = startCell.y;
    } else {
      normalizedEnd.x = startCell.x;
    }

    const cells = [];
    if (axis === 'x') {
      const step = normalizedEnd.x >= startCell.x ? 1 : -1;
      for (let x = startCell.x; step > 0 ? x <= normalizedEnd.x : x >= normalizedEnd.x; x += step) {
        cells.push({ x, y: startCell.y });
      }
    } else {
      const step = normalizedEnd.y >= startCell.y ? 1 : -1;
      for (let y = startCell.y; step > 0 ? y <= normalizedEnd.y : y >= normalizedEnd.y; y += step) {
        cells.push({ x: startCell.x, y });
      }
    }

    return {
      axis,
      cells,
      normalizedEnd,
      lengthTiles: cells.length,
    };
  }

  _getCollisionDetails(cells, placementId = null) {
    const collisions = [];
    for (const cell of cells) {
      const ownerId = this._occupiedCells.get(this._cellKey(cell.x, cell.y));
      if (!ownerId || ownerId === placementId) continue;
      const ownerPlacement = this._placements.get(ownerId);
      collisions.push({
        cell,
        ownerId,
        ownerType: ownerPlacement?.type || 'unknown',
      });
    }
    return collisions;
  }

  validateRoadPlacement({
    startLocation,
    endLocation,
    axisLock = null,
    placementId = null,
    map = null,
    snapToRoads = true,
  }) {
    const safeAxisLock = axisLock === 'x' || axisLock === 'y' ? axisLock : null;

    const rawStartCell = this.locationToCell(startLocation);
    const rawEndCell = this.locationToCell(endLocation);
    const snappedStartPos = this.snapToGrid(startLocation);
    const snappedEndPos = this.snapToGrid(endLocation);

    let startCell = rawStartCell;
    let endCell = rawEndCell;
    let startPos = this.cellToLocation(startCell);
    let endPos = this.cellToLocation(endCell);
    let contextMessage = 'Creating New Road Segment';
    let snapMode = 'free';
    let hierarchy = null;
    let isCurved = false;

    if (snapToRoads) {
      const snappedStart = this._nearestRoadNode(rawStartCell);
      const snappedEnd = this._nearestRoadNode(rawEndCell);
      if (snappedStart) startCell = snappedStart;
      if (snappedEnd) endCell = snappedEnd;
    }

    const startRoadSnap = map ? this._findClosestRoadSegment(snappedStartPos, map, this.gridSize * 10) : null;
    const endRoadSnap = map ? this._findClosestRoadSegment(snappedEndPos, map, this.gridSize * 10) : null;

    if (startRoadSnap) {
      startPos = startRoadSnap.projected;
      startCell = this.locationToCell(startPos);
      snapMode = 'road';
      hierarchy = startRoadSnap.segment.hierarchy;
    }
    if (endRoadSnap) {
      endPos = endRoadSnap.projected;
      endCell = this.locationToCell(endPos);
      snapMode = 'road';
      hierarchy = endRoadSnap.segment.hierarchy || hierarchy;
    }

    let line = this._buildRoadCells(startCell, endCell, safeAxisLock);
    if (map && (startRoadSnap || endRoadSnap)) {
      const curvedPolyline = this._polylineBetweenSnapPoints(startRoadSnap, endRoadSnap);
      const polyline = curvedPolyline || [startPos, endPos];
      const polyCells = this._buildCellsFromPolyline(polyline);
      if (polyCells.length > 0) {
        line = {
          axis: curvedPolyline ? 'curve' : (safeAxisLock || line.axis),
          cells: polyCells,
          normalizedEnd: polyCells[polyCells.length - 1],
          lengthTiles: polyCells.length,
          direction: endRoadSnap?.direction || startRoadSnap?.direction || null,
        };
        isCurved = Boolean(curvedPolyline && curvedPolyline.length > 2);
      }

      if (hierarchy?.includes('primary') || hierarchy?.includes('motorway') || hierarchy?.includes('trunk')) {
        contextMessage = 'Snapped to Main Road';
      } else {
        contextMessage = 'Snapped to Secondary Road';
      }
    }

    const outOfBounds = line.cells.some((cell) => {
      const pos = this.cellToLocation(cell);
      return !this._isInBounds(pos) || !this._isInMapBounds(pos, map);
    });

    if (outOfBounds) {
      return {
        valid: false,
        reason: 'OUT_OF_BOUNDS',
        axis: line.axis,
        cells: line.cells,
        startCell,
        endCell: line.normalizedEnd,
        start: startPos,
        end: endPos,
        snapped: startPos,
        lengthTiles: line.lengthTiles,
        contextMessage,
        snapMode,
        isCurved,
      };
    }

    const restricted = this._checkRestrictedLayers(line.cells, map);
    if (restricted) {
      return {
        valid: false,
        reason: restricted.reason,
        axis: line.axis,
        cells: line.cells,
        startCell,
        endCell: line.normalizedEnd,
        start: startPos,
        end: endPos,
        snapped: startPos,
        lengthTiles: line.lengthTiles,
        contextMessage: restricted.contextMessage,
        snapMode,
        isCurved,
      };
    }

    const allCollisions = this._getCollisionDetails(line.cells, placementId);
    const endpoints = new Set([
      this._cellKey(line.cells[0].x, line.cells[0].y),
      this._cellKey(line.cells[line.cells.length - 1].x, line.cells[line.cells.length - 1].y),
    ]);

    const blocking = allCollisions.filter((collision) => {
      if (collision.ownerType !== 'road') return true;
      return !endpoints.has(this._cellKey(collision.cell.x, collision.cell.y));
    });

    if (blocking.length > 0) {
      return {
        valid: false,
        reason: 'COLLISION',
        axis: line.axis,
        cells: line.cells,
        collisions: blocking,
        startCell,
        endCell: line.normalizedEnd,
        start: startPos,
        end: endPos,
        snapped: startPos,
        lengthTiles: line.lengthTiles,
        contextMessage,
        snapMode,
        isCurved,
      };
    }

    const edgeKeys = new Set([
      this._cellKey(line.cells[0].x, line.cells[0].y),
      this._cellKey(line.cells[line.cells.length - 1].x, line.cells[line.cells.length - 1].y),
    ]);
    const roadIntersections = allCollisions.filter((collision) => collision.ownerType === 'road' && edgeKeys.has(this._cellKey(collision.cell.x, collision.cell.y)));

    return {
      valid: true,
      reason: null,
      axis: line.axis,
      cells: line.cells,
      startCell,
      endCell: line.normalizedEnd,
      start: startPos,
      end: endPos,
      snapped: startPos,
      lengthTiles: line.lengthTiles,
      direction: line.direction || endRoadSnap?.direction || startRoadSnap?.direction || null,
      snapMode,
      isCurved,
      intersections: roadIntersections,
      contextMessage: roadIntersections.length > 0
        ? 'Connected at Intersection'
        : contextMessage,
      roadNetwork: {
        nodes: this._roadNetworkCache.nodes,
        edges: this._roadNetworkCache.edges,
      },
    };
  }

  validatePlacement({ position, footprint = [1, 1], rotation = 0, placementId = null, map = null }) {
    const originalSnapped = this.snapToGrid(position);
    const roadSnap = map ? this._findClosestRoadSegment(originalSnapped, map, this.gridSize * 10) : null;

    let snapped = originalSnapped;
    let resolvedRotation = rotation;
    let contextMessage = 'Creating New Building Segment';
    let snapMode = 'free';

    if (roadSnap) {
      const offsetDistance = this.gridSize * Math.max(1.5, (footprint[1] || 1) * 0.8);
      const nearRoad = placeBuildingNearRoad(
        {
          a: {
            x: roadSnap.segment?.start?.lng,
            z: roadSnap.segment?.start?.lat,
          },
          b: {
            x: roadSnap.segment?.end?.lng,
            z: roadSnap.segment?.end?.lat,
          },
          point: {
            x: roadSnap.projected?.lng,
            z: roadSnap.projected?.lat,
          },
        },
        offsetDistance,
        { x: originalSnapped.lng, z: originalSnapped.lat },
      );

      const roadAlignedPos = nearRoad?.position || {
        x: roadSnap.projected.lng,
        z: roadSnap.projected.lat,
      };

      snapped = this.snapToGrid({
        lng: roadAlignedPos.x,
        lat: roadAlignedPos.z,
        elevation: 0,
      });

      const rotationDegrees = ((nearRoad?.rotation || 0) * 180) / Math.PI;
      const facingAngle = rotationDegrees + 180;
      resolvedRotation = Math.round(facingAngle / 90) * 90;
      contextMessage = roadSnap.segment?.hierarchy?.includes('primary')
        ? 'Snapped to Main Road'
        : 'Aligning to street';
      snapMode = 'road';
    }

    const baseCell = this.locationToCell(snapped);
    const cells = this._getFootprintCells(baseCell, footprint, resolvedRotation);

    const outOfBounds = cells.some((cell) => {
      const pos = this.cellToLocation(cell);
      return !this._isInBounds(pos) || !this._isInMapBounds(pos, map);
    });

    if (outOfBounds) {
      return {
        valid: false,
        reason: 'OUT_OF_BOUNDS',
        snapped,
        cells,
        rotation: resolvedRotation,
        contextMessage,
        snapMode,
      };
    }

    const collisionDetails = this._getCollisionDetails(cells, placementId);
    if (collisionDetails.length > 0) {
      return {
        valid: false,
        reason: 'COLLISION',
        snapped,
        cells,
        collisions: collisionDetails,
        invalidCells: collisionDetails.map((item) => item.cell),
        rotation: resolvedRotation,
        contextMessage: 'Too close to building',
        snapMode,
      };
    }

    // Proximity check to avoid tight adjacency while still keeping exact tile collisions.
    const nearBuilding = cells.some((cell) => {
      for (let ox = -1; ox <= 1; ox++) {
        for (let oy = -1; oy <= 1; oy++) {
          if (ox === 0 && oy === 0) continue;
          const ownerId = this._occupiedCells.get(this._cellKey(cell.x + ox, cell.y + oy));
          if (!ownerId || ownerId === placementId) continue;
          const owner = this._placements.get(ownerId);
          if (owner?.type === 'road') continue;
          return true;
        }
      }
      return false;
    });

    if (nearBuilding) {
      const invalidCells = cells.filter((cell) => {
        for (let ox = -1; ox <= 1; ox++) {
          for (let oy = -1; oy <= 1; oy++) {
            if (ox === 0 && oy === 0) continue;
            const ownerId = this._occupiedCells.get(this._cellKey(cell.x + ox, cell.y + oy));
            if (!ownerId || ownerId === placementId) continue;
            const owner = this._placements.get(ownerId);
            if (owner?.type === 'road') continue;
            return true;
          }
        }
        return false;
      });

      return {
        valid: false,
        reason: 'TOO_CLOSE_TO_BUILDING',
        snapped,
        cells,
        invalidCells,
        rotation: resolvedRotation,
        contextMessage: 'Too close to building',
        snapMode,
      };
    }

    if (map?.queryTerrainElevation) {
      const centerHeight = map.queryTerrainElevation([snapped.lng, snapped.lat], { exaggerated: false });
      if (typeof centerHeight === 'number' && Math.abs(centerHeight) > 9000) {
        return {
          valid: false,
          reason: 'INVALID_TERRAIN',
          snapped,
          cells,
          rotation: resolvedRotation,
          contextMessage,
          snapMode,
        };
      }
    }

    return {
      valid: true,
      reason: null,
      snapped,
      cells,
      center: this._cellsToPosition(cells),
      rotation: resolvedRotation,
      contextMessage,
      snapMode,
    };
  }

  addPlacement(placement) {
    this._placements.set(placement.id, placement);
    for (const cell of placement.cells || []) {
      this._occupiedCells.set(this._cellKey(cell.x, cell.y), placement.id);
    }
  }

  removePlacement(placementId) {
    const existing = this._placements.get(placementId);
    if (!existing) return null;

    this._placements.delete(placementId);
    for (const cell of existing.cells || []) {
      this._occupiedCells.delete(this._cellKey(cell.x, cell.y));
    }
    return existing;
  }

  hydrate(placements = []) {
    this.clear();
    placements.forEach((placement) => this.addPlacement(placement));
  }
}

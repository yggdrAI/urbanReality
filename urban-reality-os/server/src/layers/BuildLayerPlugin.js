import maplibregl from 'maplibre-gl';
import BaseLayerPlugin from './BaseLayerPlugin';
import { getBuildingByType, resolveBuildingType } from '../core/building/BuildingRegistry';

const SOURCE_PLACEMENTS = 'placements';
const SOURCE_PREVIEW = 'preview';

const BUILDING_HEIGHTS = {
  residential: 28,
  commercial: 85,
  mixeduse: 62,
  industrial: 38,
  hospital: 45,
  school: 32,
  metro: 18,
  bushub: 12,
  solarplant: 8,
  greenery: 6,
  drainage: 4,
  powerplant: 28,
  waterplant: 16,
  policestation: 22,
  firestation: 18,
  windfarm: 35,
};

function squareFromLocation(location, footprint = [1, 1], cellSize = 0.001) {
  const [w, h] = footprint;
  const snappedX = Math.round(location.lng / cellSize);
  const snappedY = Math.round(location.lat / cellSize);
  const west = snappedX * cellSize;
  const south = snappedY * cellSize;
  const east = west + (w * cellSize);
  const north = south + (h * cellSize);

  return [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ];
}

function polygonFromCells(cells = [], cellSize = 0.001) {
  if (!cells.length) return null;
  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;

  for (const cell of cells) {
    if (cell.x < minX) minX = cell.x;
    if (cell.x > maxX) maxX = cell.x;
    if (cell.y < minY) minY = cell.y;
    if (cell.y > maxY) maxY = cell.y;
  }

  const west = minX * cellSize;
  const east = (maxX + 1) * cellSize;
  const south = minY * cellSize;
  const north = (maxY + 1) * cellSize;

  return [
    [west, south],
    [east, south],
    [east, north],
    [west, north],
    [west, south],
  ];
}

function squaresFromRoadCells(cells = [], cellSize = 0.001) {
  return cells.map((cell) => {
    const west = cell.x * cellSize;
    const east = (cell.x + 1) * cellSize;
    const south = cell.y * cellSize;
    const north = (cell.y + 1) * cellSize;
    return [
      [west, south],
      [east, south],
      [east, north],
      [west, north],
      [west, south],
    ];
  });
}

function featuresFromExactCells(cells = [], placement = {}, isPreview = false) {
  if (!Array.isArray(cells) || cells.length === 0) return [];

  const color = isPreview
    ? (placement.isValid ? '#34D399' : '#EF4444')
    : (placement.color || '#7DD3FC');

  return cells.map((cell, idx) => {
    const west = cell.x * 0.001;
    const east = (cell.x + 1) * 0.001;
    const south = cell.y * 0.001;
    const north = (cell.y + 1) * 0.001;
    const ring = [
      [west, south],
      [east, south],
      [east, north],
      [west, north],
      [west, south],
    ];

    return {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [ring],
      },
      properties: {
        id: `${placement.id || 'preview'}-cell-${idx}`,
        type: placement.type,
        name: placement.name || placement.type,
        cost: placement.cost || 0,
        color,
        outline: '#F8FAFC',
        previewColor: color,
        isValid: Boolean(placement.isValid),
        isPreview,
        snapMode: placement.snapMode || 'grid',
        dragState: placement.dragState || (isPreview ? 'preview' : 'placed'),
        // Stronger ghost scale for tactile feel (valid vs invalid)
        ghostScale: isPreview ? (placement.isValid ? 2.0 : 1.4) : 0,
        // Raise base and height slightly to make ghost geometry pop above map
        previewBase: isPreview ? 0.28 : 0,
        previewHeight: isPreview ? 1.4 : 0,
      },
    };
  });
}

function roadStripsFromCells(cells = [], axis = 'x', cellSize = 0.001, widthRatio = 0.42) {
  if (!Array.isArray(cells) || cells.length === 0) return [];

  const clampedWidthRatio = Math.max(0.2, Math.min(0.9, Number(widthRatio) || 0.42));
  const laneHalf = (cellSize * clampedWidthRatio) / 2;
  const laneCenter = cellSize / 2;

  return cells.map((cell) => {
    const westCell = cell.x * cellSize;
    const eastCell = (cell.x + 1) * cellSize;
    const southCell = cell.y * cellSize;
    const northCell = (cell.y + 1) * cellSize;

    if (axis === 'y') {
      const centerX = westCell + laneCenter;
      const west = centerX - laneHalf;
      const east = centerX + laneHalf;
      return [
        [west, southCell],
        [east, southCell],
        [east, northCell],
        [west, northCell],
        [west, southCell],
      ];
    }

    const centerY = southCell + laneCenter;
    const south = centerY - laneHalf;
    const north = centerY + laneHalf;
    return [
      [westCell, south],
      [eastCell, south],
      [eastCell, north],
      [westCell, north],
      [westCell, south],
    ];
  });
}

function roadCellsFromPlacement(placement, cellSize = 0.001) {
  if (Array.isArray(placement?.cells) && placement.cells.length > 0) {
    return placement.cells;
  }

  const startCellFromMeta = placement?.roadMeta?.startCell;
  const endCellFromMeta = placement?.roadMeta?.endCell;

  const startCell = startCellFromMeta || (placement?.start
    ? { x: Math.floor(placement.start.lng / cellSize), y: Math.floor(placement.start.lat / cellSize) }
    : null);
  const endCell = endCellFromMeta || (placement?.end
    ? { x: Math.floor(placement.end.lng / cellSize), y: Math.floor(placement.end.lat / cellSize) }
    : null);

  if (!startCell || !endCell) return [];

  const axis = placement?.roadMeta?.axis || placement?.axis || (Math.abs(endCell.x - startCell.x) >= Math.abs(endCell.y - startCell.y) ? 'x' : 'y');
  const cells = [];

  if (axis === 'y') {
    const step = endCell.y >= startCell.y ? 1 : -1;
    for (let y = startCell.y; step > 0 ? y <= endCell.y : y >= endCell.y; y += step) {
      cells.push({ x: startCell.x, y });
    }
    return cells;
  }

  const step = endCell.x >= startCell.x ? 1 : -1;
  for (let x = startCell.x; step > 0 ? x <= endCell.x : x >= endCell.x; x += step) {
    cells.push({ x, y: startCell.y });
  }
  return cells;
}

export default class BuildLayerPlugin extends BaseLayerPlugin {
  constructor() {
    super('build', 'Build Mode');
    this.opacity = 0.72;
    this._map = null;
    this._placements = new Map();
    this._popup = null;
    this._boundClick = null;
    this._boundEnter = null;
    this._boundLeave = null;
    this._previewData = { type: 'FeatureCollection', features: [] };
  }

  init(map) {
    if (!map || this.isInitialized()) return;
    
    // ✅ Early guard: prevent double-init by checking for existing layer.
    if (map.getLayer?.(this.layerId('placements-fill'))) {
      this._setInitialized(true);
      return;
    }
    
    this._map = map;

    this._addSource(map, this.sourceId(SOURCE_PLACEMENTS), {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });

    this._addSource(map, this.sourceId(SOURCE_PREVIEW), {
      type: 'geojson',
      data: { type: 'FeatureCollection', features: [] },
    });

    this._addLayer(map, {
      id: this.layerId('placements-fill'),
      type: 'fill',
      source: this.sourceId(SOURCE_PLACEMENTS),
      paint: {
        'fill-color': ['coalesce', ['get', 'color'], '#8B5CF6'],
        'fill-opacity': this.opacity,
      },
      layout: { visibility: 'visible' },
    });

    this._addLayer(map, {
      id: this.layerId('placements-extrusion'),
      type: 'fill-extrusion',
      source: this.sourceId(SOURCE_PLACEMENTS),
      filter: ['!=', ['get', 'type'], 'road'],
      paint: {
        'fill-extrusion-color': ['coalesce', ['get', 'color'], '#8B5CF6'],
        'fill-extrusion-height': ['coalesce', ['get', 'buildingHeight'], 12],
        'fill-extrusion-base': 0,
        'fill-extrusion-opacity': 0.88,
      },
      layout: { visibility: 'visible' },
    });

    this._addLayer(map, {
      id: this.layerId('placements-outline'),
      type: 'line',
      source: this.sourceId(SOURCE_PLACEMENTS),
      paint: {
        'line-color': ['coalesce', ['get', 'outline'], '#E2E8F0'],
        'line-width': 1.2,
        'line-opacity': 0.92,
      },
      layout: { visibility: 'visible' },
    });

    this._addLayer(map, {
      id: this.layerId('preview-fill'),
      type: 'fill',
      source: this.sourceId(SOURCE_PREVIEW),
      paint: {
        'fill-color': ['coalesce', ['get', 'previewColor'], '#22C55E'],
        'fill-opacity': ['case', ['boolean', ['get', 'isValid'], true], 0.08, 0.045],
      },
    });

    this._addLayer(map, {
      id: this.layerId('preview-elevated'),
      type: 'fill-extrusion',
      source: this.sourceId(SOURCE_PREVIEW),
      paint: {
        'fill-extrusion-color': ['coalesce', ['get', 'previewColor'], '#22C55E'],
        'fill-extrusion-base': ['coalesce', ['get', 'previewBase'], 0.28],
        'fill-extrusion-height': ['coalesce', ['get', 'previewHeight'], 1.4],
        // Make ghost extrusion more visible for tactile feedback
        'fill-extrusion-opacity': 0.62,
      },
    });

    this._addLayer(map, {
      id: this.layerId('preview-glow'),
      type: 'line',
      source: this.sourceId(SOURCE_PREVIEW),
      paint: {
        'line-color': ['coalesce', ['get', 'previewColor'], '#22C55E'],
        'line-width': ['interpolate', ['linear'], ['coalesce', ['get', 'ghostScale'], 1], 1, 8, 2, 18],
        'line-opacity': ['case', ['boolean', ['get', 'isValid'], true], 0.36, 0.12],
        'line-blur': 2.6,
      },
    });

    this._addLayer(map, {
      id: this.layerId('preview-outline'),
      type: 'line',
      source: this.sourceId(SOURCE_PREVIEW),
      paint: {
        'line-color': ['coalesce', ['get', 'previewColor'], '#22C55E'],
        'line-width': ['case', ['boolean', ['get', 'isValid'], true], 4.4, 3.0],
        'line-opacity': ['case', ['boolean', ['get', 'isValid'], true], 0.98, 0.9],
      },
    });

    this._boundClick = (e) => this._showPlacementInfo(e.features?.[0]);
    this._boundEnter = () => {
      if (this._map) this._map.getCanvas().style.cursor = 'pointer';
    };
    this._boundLeave = () => {
      if (this._map) this._map.getCanvas().style.cursor = '';
    };

    // ✅ Safe listener attachment with cleanup semantics.
    try {
      map.on('click', this.layerId('placements-fill'), this._boundClick);
      map.on('mouseenter', this.layerId('placements-fill'), this._boundEnter);
      map.on('mouseleave', this.layerId('placements-fill'), this._boundLeave);
    } catch (e) {
      console.warn('[BuildLayerPlugin] Event attachment failed:', e.message);
    }

    this._setInitialized(true);
  }

  addPlacement(placement) {
    if (!placement?.id) return;
    this._placements.set(placement.id, placement);
    this._syncPlacementsSource();
  }

  removePlacement(placementId) {
    if (!placementId) return;
    this._placements.delete(placementId);
    this._syncPlacementsSource();
  }

  showPreview(preview) {
    if (!this._map || !preview) return;
    const source = this._map.getSource(this.sourceId(SOURCE_PREVIEW));
    if (!source) return;

    const previewFeatures = this._placementToFeatures(preview, true);

    // Clear previous preview before rendering the next to avoid stale geometry.
    this._previewData.features.splice(0, this._previewData.features.length);
    source.setData(this._previewData);

    // Reuse a single preview instance and update feature list in-place.
    this._previewData.features.push(...previewFeatures);
    source.setData(this._previewData);
    this._map.triggerRepaint?.();
  }

  clearPreview() {
    if (!this._map) return;
    const source = this._map.getSource(this.sourceId(SOURCE_PREVIEW));
    if (!source) return;
    this._previewData.features.splice(0, this._previewData.features.length);
    source.setData(this._previewData);
    this._map.triggerRepaint?.();
  }

  setOpacity(opacity) {
    this.opacity = Math.max(0, Math.min(1, Number(opacity) || this.opacity));
    if (!this._map || !this._map.getLayer(this.layerId('placements-fill'))) return;
    this._map.setPaintProperty(this.layerId('placements-fill'), 'fill-opacity', this.opacity);
  }

  setPlacementsVisibility(visible) {
    if (!this._map) return;
    const vis = visible ? 'visible' : 'none';
    const placementLayerIds = [
      this.layerId('placements-fill'),
      this.layerId('placements-outline'),
    ];

    for (const layerId of placementLayerIds) {
      if (this._map.getLayer(layerId)) {
        this._map.setLayoutProperty(layerId, 'visibility', vis);
      }
    }
  }

  _syncPlacementsSource() {
    if (!this._map) return;
    const source = this._map.getSource(this.sourceId(SOURCE_PLACEMENTS));
    if (!source) return;

    const features = [];
    for (const placement of this._placements.values()) {
      const nextFeatures = this._placementToFeatures(placement, false);
      if (nextFeatures.length) features.push(...nextFeatures);
    }

    source.setData({
      type: 'FeatureCollection',
      features,
    });
  }

  _placementToFeature(placement, isPreview) {
    const resolvedType = resolveBuildingType(placement.type) || placement.type;
    const building = getBuildingByType(resolvedType);
    const fallbackFootprint = placement.footprint || [1, 1];
    const footprint = building?.footprint || fallbackFootprint;

    const ringFromCells = polygonFromCells(placement.cells, 0.001);
    const ring = ringFromCells || squareFromLocation(placement.location || placement.position, footprint, 0.001);
    if (!ring || !Array.isArray(ring)) return null;

    const validColor = isPreview
      ? (placement.isValid ? '#34D399' : '#EF4444')
      : (building?.color || placement.color || '#7DD3FC');

    return {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [ring],
      },
      properties: {
        id: placement.id,
        type: resolvedType,
        name: placement.name || building?.name || resolvedType,
        cost: placement.cost || building?.cost || 0,
        color: building?.color || placement.color || '#7DD3FC',
        outline: '#F8FAFC',
        previewColor: validColor,
        isValid: Boolean(placement.isValid),
        isPreview,
        snapMode: placement.snapMode || 'grid',
        dragState: placement.dragState || (isPreview ? 'preview' : 'placed'),
        ghostScale: isPreview
          ? (resolvedType === 'road'
            ? 1.8
            : (placement.isValid ? 1.45 : 1.25))
          : 0,
        previewBase: isPreview ? 0.24 : 0,
        previewHeight: isPreview
          ? (resolvedType === 'road'
            ? Math.max(0.9, (placement.lengthTiles || 1) * 0.18)
            : Math.max(1.2, (BUILDING_HEIGHTS[resolvedType] || 12) * 0.18))
          : 0,
        buildingHeight: BUILDING_HEIGHTS[resolvedType] || 12,
      },
    };
  }

  _placementToFeatures(placement, isPreview) {
    const resolvedType = resolveBuildingType(placement.type) || placement.type;

    if (isPreview && resolvedType !== 'road') {
      const invalidCells = Array.isArray(placement.invalidCells) ? placement.invalidCells : [];
      if (!placement.isValid && invalidCells.length > 0) {
        return featuresFromExactCells(invalidCells, placement, true);
      }
    }

    if (resolvedType === 'road') {
      const cells = roadCellsFromPlacement(placement, 0.001);
      if (!cells.length) {
        const fallback = this._placementToFeature(placement, isPreview);
        return fallback ? [fallback] : [];
      }

      const axis = placement?.roadMeta?.axis || placement?.axis || (placement?.rotation === 90 ? 'y' : 'x');
      const isCurved = Boolean(placement?.roadMeta?.isCurved) || axis === 'curve';
      const rings = isCurved
        ? squaresFromRoadCells(cells, 0.001)
        : roadStripsFromCells(cells, axis, 0.001, 0.42);
      return rings.map((ring, idx) => {
        const base = this._placementToFeature(placement, isPreview);
        if (!base) return null;
        return {
          ...base,
          geometry: {
            type: 'Polygon',
            coordinates: [ring],
          },
          properties: {
            ...base.properties,
            id: `${placement.id}-tile-${idx}`,
            parentId: placement.id,
            outline: '#D1D5DB',
            color: isPreview ? base.properties.previewColor : '#5b6777',
            previewBase: isPreview ? 0.55 : 0,
            previewHeight: isPreview ? Math.max(1.2, (placement.lengthTiles || 1) * 0.14) : 0,
            ghostScale: isPreview ? 1.85 : 0,
            axis,
            tileIndex: idx,
          },
        };
      }).filter(Boolean);
    }

    const single = this._placementToFeature(placement, isPreview);
    return single ? [single] : [];
  }

  _showPlacementInfo(feature) {
    if (!this._map || !feature?.properties) return;
    const { name, type, cost } = feature.properties;

    if (this._popup) {
      this._popup.remove();
      this._popup = null;
    }

    const html = [
      '<div style="font-size:12px;padding:8px;">',
      `<strong>${name || type}</strong><br/>`,
      `Type: ${type}<br/>`,
      `Cost: $${Number(cost || 0).toLocaleString()}`,
      '</div>',
    ].join('');

    this._popup = new maplibregl.Popup({ closeButton: false, closeOnMove: true })
      .setLngLat(feature.geometry?.coordinates?.[0]?.[0] || [0, 0])
      .setHTML(html)
      .addTo(this._map);
  }

  destroy(map) {
    if (!map) return;

    if (this._boundClick) map.off('click', this.layerId('placements-fill'), this._boundClick);
    if (this._boundEnter) map.off('mouseenter', this.layerId('placements-fill'), this._boundEnter);
    if (this._boundLeave) map.off('mouseleave', this.layerId('placements-fill'), this._boundLeave);

    if (this._popup) {
      this._popup.remove();
      this._popup = null;
    }

    super.destroy(map);
    this._placements.clear();
    this._previewData.features.splice(0, this._previewData.features.length);
    this._map = null;
    this._boundClick = null;
    this._boundEnter = null;
    this._boundLeave = null;
  }
}

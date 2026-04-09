import maplibregl from 'maplibre-gl';
import BaseLayerPlugin from './BaseLayerPlugin';
import { getBuildingByType, resolveBuildingType } from '../core/building/BuildingRegistry';

const SOURCE_PLACEMENTS = 'placements';
const SOURCE_PREVIEW = 'preview';

function squareFromLocation(location, footprint = [1, 1], cellSize = 0.001) {
  const [w, h] = footprint;
  const halfW = (w * cellSize) / 2;
  const halfH = (h * cellSize) / 2;
  const lng = location.lng;
  const lat = location.lat;

  return [
    [lng - halfW, lat - halfH],
    [lng + halfW, lat - halfH],
    [lng + halfW, lat + halfH],
    [lng - halfW, lat + halfH],
    [lng - halfW, lat - halfH],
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
  }

  init(map) {
    if (!map || this.isInitialized()) return;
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
      id: this.layerId('placements-outline'),
      type: 'line',
      source: this.sourceId(SOURCE_PLACEMENTS),
      paint: {
        'line-color': ['coalesce', ['get', 'outline'], '#E2E8F0'],
        'line-width': 1.3,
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
        'fill-opacity': ['case', ['boolean', ['get', 'isValid'], true], 0.34, 0.24],
      },
    });

    this._addLayer(map, {
      id: this.layerId('preview-outline'),
      type: 'line',
      source: this.sourceId(SOURCE_PREVIEW),
      paint: {
        'line-color': ['coalesce', ['get', 'previewColor'], '#22C55E'],
        'line-width': 2,
      },
    });

    this._boundClick = (e) => this._showPlacementInfo(e.features?.[0]);
    this._boundEnter = () => {
      if (this._map) this._map.getCanvas().style.cursor = 'pointer';
    };
    this._boundLeave = () => {
      if (this._map) this._map.getCanvas().style.cursor = '';
    };

    map.on('click', this.layerId('placements-fill'), this._boundClick);
    map.on('mouseenter', this.layerId('placements-fill'), this._boundEnter);
    map.on('mouseleave', this.layerId('placements-fill'), this._boundLeave);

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

    const feature = this._placementToFeature(preview, true);
    source.setData({
      type: 'FeatureCollection',
      features: feature ? [feature] : [],
    });
  }

  clearPreview() {
    if (!this._map) return;
    const source = this._map.getSource(this.sourceId(SOURCE_PREVIEW));
    if (!source) return;
    source.setData({ type: 'FeatureCollection', features: [] });
  }

  setOpacity(opacity) {
    this.opacity = Math.max(0, Math.min(1, Number(opacity) || this.opacity));
    if (!this._map || !this._map.getLayer(this.layerId('placements-fill'))) return;
    this._map.setPaintProperty(this.layerId('placements-fill'), 'fill-opacity', this.opacity);
  }

  _syncPlacementsSource() {
    if (!this._map) return;
    const source = this._map.getSource(this.sourceId(SOURCE_PLACEMENTS));
    if (!source) return;

    const features = [];
    for (const placement of this._placements.values()) {
      const feature = this._placementToFeature(placement, false);
      if (feature) features.push(feature);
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
      },
    };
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
    this._map = null;
    this._boundClick = null;
    this._boundEnter = null;
    this._boundLeave = null;
  }
}
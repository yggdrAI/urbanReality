/**
 * Dedicated deck.gl overlay for AQI H3 hex surface.
 * Uses MapboxOverlay (works with MapLibre 5.x) — does not replace MapEngine.
 *
 * Kept separate from the mock analytics DeckGLEngine so AQI mode cannot
 * break or depend on geospatial analytics scaffolding.
 */
import { MapboxOverlay } from '@deck.gl/mapbox';
import { PolygonLayer } from '@deck.gl/layers';
import { createLogger } from '../../core/Logger';

const log = createLogger('AqiH3DeckOverlay');

const LAYER_ID = 'aqi-h3-surface';
/** Keep hexes under station circles when that MapLibre layer exists. */
const BEFORE_STATIONS = 'ncr-aqi-surface-circles';

function buildHexLayer({
  cells,
  visible,
  extruded,
  selectedH3,
  hoveredH3,
  onHover,
  onClick,
  beforeId,
}) {
  const data = Array.isArray(cells) ? cells : [];
  return new PolygonLayer({
    id: LAYER_ID,
    data,
    visible: !!visible && data.length > 0,
    pickable: true,
    stroked: true,
    filled: true,
    extruded: !!extruded,
    wireframe: false,
    opacity: 0.92,
    lineWidthMinPixels: 1,
    lineWidthMaxPixels: 1.5,
    beforeId: beforeId || undefined,
    getPolygon: (d) => d.polygon,
    getFillColor: (d) => {
      const base = d.color || [148, 163, 184, 158];
      if (d.h3Index === selectedH3) return [base[0], base[1], base[2], 220];
      if (d.h3Index === hoveredH3) return [base[0], base[1], base[2], 200];
      return base;
    },
    getLineColor: (d) => {
      if (d.h3Index === selectedH3) return [248, 250, 252, 200];
      return [15, 23, 42, 90];
    },
    getElevation: (d) => (extruded ? (d.elevation || 0) : 0),
    elevationScale: 1,
    material: {
      ambient: 0.45,
      diffuse: 0.65,
      shininess: 12,
      specularColor: [40, 40, 40],
    },
    updateTriggers: {
      getFillColor: [selectedH3, hoveredH3],
      getLineColor: [selectedH3],
      getElevation: [extruded],
    },
    transitions: {
      getElevation: 450,
      getFillColor: 280,
    },
    parameters: {
      depthTest: !!extruded,
    },
    onHover: (info, event) => {
      onHover?.(info, event);
    },
    onClick: (info, event) => {
      onClick?.(info, event);
    },
  });
}

class AqiH3DeckOverlay {
  constructor() {
    this._map = null;
    this._overlay = null;
    this._initialized = false;
    this._failed = false;
    this._props = {
      cells: [],
      visible: false,
      extruded: false,
      selectedH3: null,
      hoveredH3: null,
      onHover: null,
      onClick: null,
    };
  }

  /**
   * Attach overlay to the live MapLibre map (idempotent per map instance).
   * @param {import('maplibre-gl').Map} map
   */
  initialize(map) {
    if (this._failed) return this;
    if (!map) return this;
    if (this._map === map && this._overlay) return this;

    this.clear(false);
    this._map = map;

    try {
      // Interleaved keeps hexes in the MapLibre stack (under stations when beforeId set).
      this._overlay = new MapboxOverlay({
        interleaved: true,
        layers: [],
      });
      map.addControl(this._overlay);
      this._initialized = true;
      this._sync();
      log.info('AQI H3 deck overlay ready');
    } catch (err) {
      // Fallback: overlaid canvas (still non-fatal for MapLibre AQI).
      try {
        this._overlay = new MapboxOverlay({
          interleaved: false,
          layers: [],
        });
        map.addControl(this._overlay);
        this._initialized = true;
        this._failed = false;
        this._sync();
        log.warn('AQI H3 deck overlay using non-interleaved fallback', err);
      } catch (err2) {
        this._failed = true;
        this._overlay = null;
        this._initialized = false;
        log.warn('AQI H3 deck overlay failed — MapLibre AQI layers still usable', err2);
      }
    }
    return this;
  }

  /**
   * Update layer data / visibility without recreating MapLibre.
   * @param {Partial<typeof this._props>} next
   */
  setProps(next = {}) {
    this._props = { ...this._props, ...next };
    this._sync();
  }

  _resolveBeforeId() {
    try {
      if (this._map?.getLayer?.(BEFORE_STATIONS)) return BEFORE_STATIONS;
    } catch {
      /* style mid-reload */
    }
    return null;
  }

  _sync() {
    if (!this._overlay || this._failed) return;
    try {
      this._overlay.setProps({
        layers: [
          buildHexLayer({
            ...this._props,
            beforeId: this._resolveBeforeId(),
          }),
        ],
      });
    } catch (err) {
      log.warn('Failed to sync H3 deck layers', err);
    }
  }

  /**
   * Hide layers; optionally remove control.
   * Prefer hide-only during React cleanup to avoid MapLibre WebGL corruption.
   * @param {boolean} [removeControl=false]
   */
  clear(removeControl = false) {
    if (this._overlay) {
      try {
        this._overlay.setProps({ layers: [] });
      } catch {
        /* ignore */
      }
      if (removeControl && this._map) {
        try {
          this._map.removeControl(this._overlay);
        } catch {
          /* ignore */
        }
        this._overlay = null;
        this._initialized = false;
      }
    }
    if (removeControl) {
      this._map = null;
    }
  }

  isReady() {
    return this._initialized && !this._failed && !!this._overlay;
  }

  hasFailed() {
    return this._failed;
  }
}

export default new AqiH3DeckOverlay();

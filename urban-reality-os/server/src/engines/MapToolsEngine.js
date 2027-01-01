/**
 * MapToolsEngine — planning tools that sit on top of the MapLibre map.
 *
 *  - Draw & measure (Terra Draw): distance, area, rectangle, circle, freehand,
 *    point, select/edit. Live lengths and areas are drawn as map labels and
 *    reported to subscribers.
 *  - Contour lines generated on the fly from free terrain tiles (maplibre-contour,
 *    decoded in a web worker so panning stays smooth).
 *  - Image export of the current view and GeoJSON export of drawn features.
 *
 * Every heavy dependency is imported lazily the first time a tool is used, so
 * the initial bundle and the first frame are unaffected.
 */
import maplibregl from 'maplibre-gl';
import MapEngine from './MapEngine';
import { createLogger } from '../core/Logger';
import { measureFeature, formatLength, formatArea } from '../utils/measure';

export { measureFeature, formatLength, formatArea };

const log = createLogger('MapToolsEngine');

const LABEL_SOURCE = 'ur-measure-labels';
const LABEL_LAYER = 'ur-measure-labels';
const CONTOUR_SOURCE = 'ur-contours';
const CONTOUR_LINE = 'ur-contour-lines';
const CONTOUR_LABEL = 'ur-contour-labels';
const FONT = ['Open Sans Regular'];
const ACCENT = '#22d3ee';

/* ── Engine ────────────────────────────────────────────────────────────── */
class MapToolsEngine {
  constructor() {
    this._draw = null;
    this._drawMap = null;
    this._loading = null;
    this._mode = null;
    this._listeners = new Set();
    this._labelRaf = 0;
    this._contours = { enabled: false, demSource: null, lib: null };
    this._onStyleLoad = () => this._restoreAfterStyleChange();
  }

  /* subscribers get { mode, features:[{id, measure}] } */
  subscribe(fn) {
    this._listeners.add(fn);
    fn(this.getState());
    return () => this._listeners.delete(fn);
  }

  getState() {
    const features = this._draw ? this._draw.getSnapshot() : [];
    return {
      mode: this._mode,
      ready: !!this._draw,
      features: features
        .filter((f) => f.properties?.mode !== 'select')
        .map((f) => ({ id: f.id, type: f.geometry?.type, measure: measureFeature(f) })),
    };
  }

  _emit() {
    const state = this.getState();
    this._listeners.forEach((fn) => { try { fn(state); } catch { /* ignore */ } });
  }

  async _ensureDraw() {
    const map = MapEngine.getMap();
    if (!map) return null;
    if (this._draw && this._drawMap === map) return this._draw;
    if (this._loading) return this._loading;
    this._loading = (async () => {
      const [td, adapterMod] = await Promise.all([import('terra-draw'), import('terra-draw-maplibre-gl-adapter')]);
      const {
        TerraDraw, TerraDrawSelectMode, TerraDrawLineStringMode, TerraDrawPolygonMode,
        TerraDrawRectangleMode, TerraDrawCircleMode, TerraDrawFreehandMode, TerraDrawPointMode,
      } = td;
      const style = {
        fillColor: ACCENT, fillOpacity: 0.14, outlineColor: ACCENT, outlineWidth: 2,
        lineStringColor: ACCENT, lineStringWidth: 3,
        pointColor: '#ffffff', pointOutlineColor: ACCENT, pointWidth: 5, pointOutlineWidth: 2,
        closingPointColor: '#ffffff', closingPointOutlineColor: ACCENT, closingPointWidth: 5,
        coordinatePointColor: '#ffffff', coordinatePointOutlineColor: ACCENT, coordinatePointWidth: 4,
      };
      const editable = { feature: { draggable: true, coordinates: { midpoints: true, draggable: true, deletable: true } } };
      this._draw = new TerraDraw({
        adapter: new adapterMod.TerraDrawMapLibreGLAdapter({ map }),
        modes: [
          new TerraDrawSelectMode({
            flags: { linestring: editable, polygon: editable, rectangle: { feature: { draggable: true } }, circle: { feature: { draggable: true } }, freehand: { feature: { draggable: true } }, point: { feature: { draggable: true } } },
          }),
          new TerraDrawLineStringMode({ styles: style }),
          new TerraDrawPolygonMode({ styles: style }),
          new TerraDrawRectangleMode({ styles: style }),
          new TerraDrawCircleMode({ styles: style }),
          new TerraDrawFreehandMode({ styles: style }),
          new TerraDrawPointMode({ styles: style }),
        ],
      });
      this._draw.start();
      this._drawMap = map;
      // Measurements update at most once per frame, however fast the pointer moves.
      this._draw.on('change', () => this._scheduleLabels());
      this._draw.on('finish', () => this._scheduleLabels());
      map.off('style.load', this._onStyleLoad);
      map.on('style.load', this._onStyleLoad);
      this._loading = null;
      return this._draw;
    })().catch((err) => {
      this._loading = null;
      log.warn('Draw tools failed to load', err);
      return null;
    });
    return this._loading;
  }

  /** mode: 'linestring' | 'polygon' | 'rectangle' | 'circle' | 'freehand' | 'point' | 'select' | null */
  async setMode(mode) {
    if (!mode) {
      if (this._draw) { try { this._draw.setMode('select'); } catch { /* ignore */ } }
      this._mode = null;
      this._emit();
      return;
    }
    const draw = await this._ensureDraw();
    if (!draw) return;
    try { draw.setMode(mode); this._mode = mode; } catch (err) { log.warn('setMode failed', err); }
    this._emit();
  }

  removeSelected() {
    if (!this._draw) return;
    const selected = this._draw.getSnapshot().filter((f) => f.properties?.selected).map((f) => f.id);
    if (selected.length) this._draw.removeFeatures(selected);
    this._scheduleLabels();
  }

  clear() {
    if (!this._draw) return;
    this._draw.clear();
    this._scheduleLabels();
  }

  toGeoJSON() {
    const features = (this._draw?.getSnapshot() || [])
      .filter((f) => !f.properties?.currentlyDrawing)
      .map((f) => {
        const m = measureFeature(f);
        const props = { mode: f.properties?.mode };
        if (m?.length) props.length_m = Math.round(m.length * 10) / 10;
        if (m?.area) { props.area_m2 = Math.round(m.area); props.perimeter_m = Math.round(m.perimeter); }
        return { type: 'Feature', geometry: f.geometry, properties: props };
      });
    return { type: 'FeatureCollection', features };
  }

  downloadGeoJSON() {
    const data = this.toGeoJSON();
    if (!data.features.length) return false;
    download(new Blob([JSON.stringify(data, null, 2)], { type: 'application/geo+json' }), `urban-reality-drawing-${stamp()}.geojson`);
    return true;
  }

  _scheduleLabels() {
    if (this._labelRaf) return;
    this._labelRaf = requestAnimationFrame(() => {
      this._labelRaf = 0;
      this._renderLabels();
      this._emit();
    });
  }

  _renderLabels() {
    const map = this._drawMap;
    if (!map || !map.style) return;
    const features = (this._draw?.getSnapshot() || [])
      .map((f) => ({ f, m: measureFeature(f) }))
      .filter(({ f, m }) => m && m.kind !== 'point' && (m.length > 0 || m.area > 0) && f.properties?.mode !== 'select')
      .map(({ m }) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: m.at }, properties: { label: m.label } }));
    const data = { type: 'FeatureCollection', features };
    try {
      const src = map.getSource(LABEL_SOURCE);
      if (src) { src.setData(data); return; }
      map.addSource(LABEL_SOURCE, { type: 'geojson', data });
      map.addLayer({
        id: LABEL_LAYER,
        type: 'symbol',
        source: LABEL_SOURCE,
        layout: {
          'text-field': ['get', 'label'], 'text-font': FONT, 'text-size': 12.5,
          'text-offset': [0, -1.2], 'text-anchor': 'bottom', 'text-allow-overlap': true, 'text-ignore-placement': true,
        },
        paint: { 'text-color': '#ffffff', 'text-halo-color': 'rgba(4,10,20,.9)', 'text-halo-width': 1.6 },
      });
    } catch (err) {
      log.debug?.('label layer', err);
    }
  }

  /* ── Contours ─────────────────────────────────────────────────────── */
  async setContours(enabled) {
    this._contours.enabled = !!enabled;
    const map = MapEngine.getMap();
    if (!map) return;
    if (!enabled) {
      for (const id of [CONTOUR_LINE, CONTOUR_LABEL]) {
        try { if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', 'none'); } catch { /* ignore */ }
      }
      return;
    }
    try {
      await this._addContours(map);
    } catch (err) {
      log.warn('Contours failed to load', err);
    }
  }

  isContoursOn() { return this._contours.enabled; }

  async _addContours(map) {
    if (!this._contours.demSource) {
      const mod = await import('maplibre-contour');
      const mlcontour = mod.default || mod;
      const demSource = new mlcontour.DemSource({
        url: 'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png',
        encoding: 'terrarium',
        maxzoom: 13,
        worker: true, // decode and trace lines off the main thread
        cacheSize: 100,
      });
      demSource.setupMaplibre(maplibregl);
      this._contours.demSource = demSource;
    }
    if (!map.style) return;
    const { demSource } = this._contours;
    if (!map.getSource(CONTOUR_SOURCE)) {
      map.addSource(CONTOUR_SOURCE, {
        type: 'vector',
        tiles: [demSource.contourProtocolUrl({
          multiplier: 1,
          // Delhi NCR is flat, so close-in intervals are fine-grained.
          thresholds: { 10: [50, 250], 11: [25, 100], 12: [10, 50], 13: [5, 25], 14: [2, 10], 15: [1, 5] },
          elevationKey: 'ele', levelKey: 'level', contourLayer: 'contours',
        })],
        maxzoom: 15,
      });
    }
    const before = map.getLayer('building-flat') ? 'building-flat' : undefined;
    if (!map.getLayer(CONTOUR_LINE)) {
      map.addLayer({
        id: CONTOUR_LINE, type: 'line', source: CONTOUR_SOURCE, 'source-layer': 'contours',
        paint: {
          'line-color': ['match', ['get', 'level'], 1, 'rgba(255,214,140,.55)', 'rgba(255,214,140,.22)'],
          'line-width': ['match', ['get', 'level'], 1, 1.1, 0.6],
        },
      }, before);
    }
    if (!map.getLayer(CONTOUR_LABEL)) {
      map.addLayer({
        id: CONTOUR_LABEL, type: 'symbol', source: CONTOUR_SOURCE, 'source-layer': 'contours',
        filter: ['>', ['get', 'level'], 0],
        layout: { 'symbol-placement': 'line', 'text-size': 10, 'text-field': ['concat', ['number-format', ['get', 'ele'], {}], ' m'], 'text-font': FONT },
        paint: { 'text-color': 'rgba(255,224,170,.9)', 'text-halo-color': 'rgba(4,10,20,.85)', 'text-halo-width': 1.2 },
      });
    }
    for (const id of [CONTOUR_LINE, CONTOUR_LABEL]) map.setLayoutProperty(id, 'visibility', 'visible');
    map.off('style.load', this._onStyleLoad);
    map.on('style.load', this._onStyleLoad);
  }

  _restoreAfterStyleChange() {
    const map = MapEngine.getMap();
    if (!map) return;
    if (this._contours.enabled) this._addContours(map).catch(() => {});
    if (this._draw) this._scheduleLabels();
  }

  /* ── Export ───────────────────────────────────────────────────────── */
  /** Saves the current view as a PNG. Reads the canvas inside MapLibre's own
   *  render callback, so preserveDrawingBuffer stays off (faster rendering). */
  exportImage() {
    const map = MapEngine.getMap();
    if (!map) return Promise.resolve(false);
    return new Promise((resolve) => {
      map.once('render', () => {
        try {
          map.getCanvas().toBlob((blob) => {
            if (!blob) { resolve(false); return; }
            download(blob, `urban-reality-${stamp()}.png`);
            resolve(true);
          }, 'image/png');
        } catch (err) {
          log.warn('Image export failed (a map source may not allow it)', err);
          resolve(false);
        }
      });
      map.triggerRepaint();
    });
  }
}

function stamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}`;
}
function download(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = name; a.rel = 'noopener';
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

export default new MapToolsEngine();

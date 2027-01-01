import { useEffect, useMemo, useRef, useState } from 'react';
import MapEngine from '../../../engines/MapEngine.js';
import WorldState from '../../../simulation/WorldState.js';
import useMapStore from '../../../store/useMapStore.js';
import { METRICS, metricProvenance } from '../../../simulation/intelligence/zoneModel.js';
import { CORRIDORS } from '../../../simulation/intelligence/referenceData.js';
import { circleRing, pointInGeometry } from '../../../simulation/intelligence/geo.js';
import FloatingPanel from '../FloatingPanel.jsx';
import useIntel from './useIntel.js';
import { DataBadge } from './common.jsx';
import { fmtInt, fmtMetric, fmtNum } from './format.js';

const P = 'ur-intel';
const SRC = {
  zones: `${P}-zones`,
  candidates: `${P}-candidates`,
  links: `${P}-links`,
  nodes: `${P}-nodes`,
  areas: `${P}-areas`,
  routes: `${P}-routes`,
  closures: `${P}-closures`,
  points: `${P}-points`,
  valArea: `${P}-val-area`,
  valPred: `${P}-val-pred`,
  valObs: `${P}-val-obs`,
};
const EMPTY = { type: 'FeatureCollection', features: [] };
const RAMP_BAD = ['#1a9850', '#fee08b', '#d73027'];
const RAMP_GOOD = ['#d73027', '#fee08b', '#1a9850'];
const STATUS_COLOR = ['match', ['get', 'status'],
  'failed', '#ef4444', 'degraded', '#f59e0b', 'at_risk', '#fde047',
  'focus', '#38bdf8', 'upstream', '#a78bfa', 'downstream', '#34d399', '#94a3b8'];

function quantile(sorted, q) {
  if (!sorted.length) return 0;
  const i = Math.min(sorted.length - 1, Math.max(0, Math.round(q * (sorted.length - 1))));
  return sorted[i];
}

/** Robust colour stops (5th/50th/95th percentile) so one outlier does not flatten the map. */
function rampStops(values, higherIsWorse = true) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  let lo = quantile(v, 0.05);
  let mid = quantile(v, 0.5);
  let hi = quantile(v, 0.95);
  if (!(mid > lo)) mid = lo + 1e-6;
  if (!(hi > mid)) hi = mid + 1e-6;
  const c = higherIsWorse ? RAMP_BAD : RAMP_GOOD;
  return { lo, mid, hi, colors: c };
}

function fc(features) {
  return { type: 'FeatureCollection', features };
}

function lineFeature(coords, props = {}) {
  return { type: 'Feature', geometry: { type: 'LineString', coordinates: coords }, properties: props };
}

function pointFeature(lng, lat, props = {}) {
  return { type: 'Feature', geometry: { type: 'Point', coordinates: [lng, lat] }, properties: props };
}

function closureLine(roadId, corridorId) {
  const [cid, seg] = String(roadId).split('#');
  const c = CORRIDORS.find((k) => k.id === (corridorId || cid));
  if (!c) return null;
  const i = Number(seg);
  const pts = Number.isInteger(i) && i >= 1 && i < c.line.length ? [c.line[i - 1], c.line[i]] : c.line;
  return pts.map((p) => [p.lng, p.lat]);
}

function ensureLayers(map) {
  for (const id of Object.values(SRC)) {
    if (!map.getSource(id)) map.addSource(id, { type: 'geojson', data: EMPTY });
  }
  const below = map.getLayer('3d-buildings') ? '3d-buildings' : undefined;
  const add = (layer, before) => { if (!map.getLayer(layer.id)) map.addLayer(layer, before); };
  add({ id: `${P}-zones-fill`, type: 'fill', source: SRC.zones, paint: { 'fill-color': '#000', 'fill-opacity': 0 } }, below);
  add({ id: `${P}-zones-line`, type: 'line', source: SRC.zones, paint: { 'line-color': 'rgba(226,232,240,0.18)', 'line-width': 0.4 } }, below);
  add({ id: `${P}-zones-selected`, type: 'line', source: SRC.zones, filter: ['==', ['get', 'selected'], true], paint: { 'line-color': '#38bdf8', 'line-width': 3 } });
  add({ id: `${P}-areas-fill`, type: 'fill', source: SRC.areas, paint: { 'fill-color': ['coalesce', ['get', 'color'], '#ef4444'], 'fill-opacity': 0.14 } });
  add({ id: `${P}-areas-line`, type: 'line', source: SRC.areas, paint: { 'line-color': ['coalesce', ['get', 'color'], '#ef4444'], 'line-width': 2, 'line-dasharray': [2, 1.5] } });
  add({ id: `${P}-val-pred`, type: 'fill', source: SRC.valPred, paint: { 'fill-color': '#3b82f6', 'fill-opacity': 0.35 } });
  add({ id: `${P}-val-obs`, type: 'fill', source: SRC.valObs, paint: { 'fill-color': '#ef4444', 'fill-opacity': 0.35 } });
  add({ id: `${P}-val-obs-line`, type: 'line', source: SRC.valObs, paint: { 'line-color': '#ef4444', 'line-width': 1.5 } });
  add({ id: `${P}-val-area`, type: 'line', source: SRC.valArea, paint: { 'line-color': '#f8fafc', 'line-width': 2, 'line-dasharray': [2, 2] } });
  add({ id: `${P}-closures`, type: 'line', source: SRC.closures, paint: { 'line-color': '#ef4444', 'line-width': 5, 'line-opacity': 0.9 } });
  add({ id: `${P}-routes`, type: 'line', source: SRC.routes, paint: { 'line-color': '#34d399', 'line-width': 3, 'line-dasharray': [1.5, 1] } });
  add({ id: `${P}-links`, type: 'line', source: SRC.links, paint: { 'line-color': STATUS_COLOR, 'line-width': 1.6, 'line-opacity': 0.75 } });
  add({ id: `${P}-nodes`, type: 'circle', source: SRC.nodes, paint: { 'circle-radius': ['case', ['==', ['get', 'status'], 'focus'], 9, 6], 'circle-color': STATUS_COLOR, 'circle-stroke-color': '#0b1220', 'circle-stroke-width': 1.5 } });
  add({ id: `${P}-points`, type: 'circle', source: SRC.points, paint: { 'circle-radius': ['case', ['==', ['get', 'kind'], 'click'], 6, 8], 'circle-color': ['match', ['get', 'kind'], 'green', '#22c55e', 'click', '#f8fafc', '#38bdf8'], 'circle-opacity': 0.85, 'circle-stroke-color': '#0b1220', 'circle-stroke-width': 1.5 } });
  add({ id: `${P}-candidates`, type: 'circle', source: SRC.candidates, paint: { 'circle-radius': 13, 'circle-color': '#a5b4fc', 'circle-stroke-color': '#0b1220', 'circle-stroke-width': 2 } });
  add({ id: `${P}-candidates-label`, type: 'symbol', source: SRC.candidates, layout: { 'text-field': ['get', 'letter'], 'text-size': 13, 'text-allow-overlap': true, 'text-font': ['Open Sans Bold', 'Arial Unicode MS Bold'] }, paint: { 'text-color': '#0b1220' } });
}

function setVisible(map, visible) {
  const v = visible ? 'visible' : 'none';
  for (const l of map.getStyle()?.layers || []) {
    if (l.id.startsWith(`${P}-`)) map.setLayoutProperty(l.id, 'visibility', v);
  }
}

/** Point-in-polygon fallback when the 3D layer is hidden (high zoom / flat pitch). */
function buildingAt(map, e) {
  let features = [];
  try {
    if (map.getLayer('3d-buildings') && map.getLayoutProperty('3d-buildings', 'visibility') !== 'none') {
      features = map.queryRenderedFeatures(e.point, { layers: ['3d-buildings'] });
    }
  } catch { features = []; }
  if (features.length) return features[0];
  if (map.getZoom() < 15 || !map.getSource('openmaptiles')) return null;
  try {
    const p = { lng: e.lngLat.lng, lat: e.lngLat.lat };
    return map.querySourceFeatures('openmaptiles', { sourceLayer: 'building' })
      .find((f) => (f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon') && pointInGeometry(p, f.geometry)) || null;
  } catch {
    return null;
  }
}

export default function IntelMapOverlay({ active }) {
  const mapReady = useMapStore((s) => s.mapReady);
  useEffect(() => {
    const map = MapEngine.getMap?.();
    if (!map || !mapReady || active) return;
    try { setVisible(map, false); } catch { /* layers not added yet */ }
  }, [active, mapReady]);
  return active ? <ActiveOverlay mapReady={mapReady} /> : null;
}

function ActiveOverlay({ mapReady }) {
  const { hub, revision, modelRev } = useIntel({ start: true });
  const [building, setBuilding] = useState(null);
  const [styleTick, setStyleTick] = useState(0);
  const ov = hub.overlay;
  const clickModeRef = useRef(ov.clickMode);
  useEffect(() => { clickModeRef.current = ov.clickMode; }, [ov.clickMode]);

  const model = useMemo(() => (ov.year ? hub.projectModel(ov.year) : hub.getModel()), [hub, modelRev, ov.year]); // eslint-disable-line react-hooks/exhaustive-deps
  const metric = ov.metric || 'aqi';
  const zonesGeo = useMemo(() => model.toGeoJSON(metric, { selectedId: ov.selectedZoneId }), [model, metric, ov.selectedZoneId]);
  const ramp = useMemo(() => rampStops(zonesGeo.features.map((f) => f.properties.value), METRICS[metric]?.higherIsWorse ?? true), [zonesGeo, metric]);

  const worldKey = revision;
  const persistent = useMemo(() => {
    const s = WorldState.getSnapshot();
    const incidents = (s.incidents || []).filter((i) => i.status === 'ACTIVE' && i.center);
    const closures = (s.roads || []).filter((r) => r.status === 'CLOSED').map((r) => closureLine(r.roadId, r.corridorId)).filter(Boolean);
    const routes = incidents.flatMap((i) => (i.evacuationRoutes || []).map((r) => r.route || r)).filter((r) => r?.from && r?.to);
    return { incidents, closures, routes };
  }, [worldKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-add layers after a basemap style swap.
  useEffect(() => {
    const map = MapEngine.getMap?.();
    if (!map || !mapReady) return undefined;
    const onStyle = () => setStyleTick((t) => t + 1);
    map.on('style.load', onStyle);
    return () => map.off('style.load', onStyle);
  }, [mapReady]);

  useEffect(() => {
    const map = MapEngine.getMap?.();
    if (!map || !mapReady) return;
    try {
      ensureLayers(map);
      setVisible(map, ov.visible);

      map.getSource(SRC.zones).setData(zonesGeo);
      map.setPaintProperty(`${P}-zones-fill`, 'fill-color', ['case', ['==', ['get', 'hasValue'], true],
        ['interpolate', ['linear'], ['get', 'value'], ramp.lo, ramp.colors[0], ramp.mid, ramp.colors[1], ramp.hi, ramp.colors[2]],
        'rgba(0,0,0,0)']);
      map.setPaintProperty(`${P}-zones-fill`, 'fill-opacity', ['case', ['==', ['get', 'hasValue'], true], 0.38, 0]);

      map.getSource(SRC.candidates).setData(fc((ov.candidates || []).map((c) => pointFeature(c.location.lng, c.location.lat, { letter: c.label.slice(-1), id: c.id }))));

      const net = ov.network || { nodes: [], links: [] };
      map.getSource(SRC.nodes).setData(fc(net.nodes.map((n) => pointFeature(n.lng, n.lat, { id: n.id, status: n.status, label: n.label }))));
      map.getSource(SRC.links).setData(fc(net.links.map((l) => lineFeature([l.from, l.to], { status: l.status }))));

      const areas = [];
      if (ov.incident?.center) {
        areas.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [circleRing(ov.incident.center, ov.incident.radiusKm || 1).map((p) => [p.lng, p.lat])] }, properties: { color: '#f97316' } });
      }
      for (const i of persistent.incidents) {
        areas.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [circleRing(i.center, i.radiusKm || 1).map((p) => [p.lng, p.lat])] }, properties: { color: '#ef4444', id: i.id } });
      }
      map.getSource(SRC.areas).setData(fc(areas));
      map.getSource(SRC.closures).setData(fc(persistent.closures.map((c) => lineFeature(c))));
      const routes = [...persistent.routes, ...(ov.routes || [])].map((r) => lineFeature([[r.from.lng, r.from.lat], [r.to.lng, r.to.lat]], { label: r.label || r.hospital || '' }));
      map.getSource(SRC.routes).setData(fc(routes));

      const pts = (ov.greenSites || []).map((g) => {
        const z = model.byId.get(g.id);
        return z ? pointFeature(z.centroid.lng, z.centroid.lat, { kind: 'green', label: g.name }) : null;
      }).filter(Boolean);
      if (ov.clickedAt) pts.push(pointFeature(ov.clickedAt.lng, ov.clickedAt.lat, { kind: 'click' }));
      map.getSource(SRC.points).setData(fc(pts));

      map.getSource(SRC.valArea).setData(ov.validation?.area || EMPTY);
      map.getSource(SRC.valPred).setData(ov.validation?.predicted || EMPTY);
      map.getSource(SRC.valObs).setData(ov.validation?.observed || EMPTY);
    } catch {
      /* style switching — styleTick effect retries */
    }
  }, [mapReady, ov, zonesGeo, ramp, model, persistent, styleTick]);

  useEffect(() => {
    const map = MapEngine.getMap?.();
    if (!map || !mapReady) return undefined;
    const onClick = (e) => {
      const { lng, lat } = e.lngLat;
      const z = hub.zoneAt(lng, lat);
      if (clickModeRef.current === 'point') hub.setOverlay({ clickedAt: { lng, lat } });
      if (z) hub.selectZone(z.id);
      const f = buildingAt(map, e);
      if (f) {
        setBuilding(hub.inspectBuilding({ id: f.id, properties: f.properties, geometry: f.geometry, lngLat: { lng, lat } }));
      } else {
        setBuilding(null);
      }
    };
    map.on('click', onClick);
    return () => map.off('click', onClick);
  }, [hub, mapReady]);

  const def = METRICS[metric] || { label: metric, unit: '' };
  const prov = metric === 'aqi' ? model.provenance().aqi : metricProvenance(metric);
  const noAqi = metric === 'aqi' && !zonesGeo.features.some((f) => f.properties.hasValue);

  return (
    <>
      {ov.visible && (
        <div className="ui-legend" aria-label="Map legend">
          <div className="ui-legend__title">
            {def.label}
            {ov.year && <span className="ui-legend__year"> · {ov.year} {ov.year < 2026 ? 'back-cast' : 'projection'}</span>}
          </div>
          {noAqi ? (
            <div className="ui-legend__warn">⚠ No AQI observations loaded — zones left blank rather than estimated.</div>
          ) : (
            <>
              <div className="ui-legend__ramp" style={{ background: `linear-gradient(90deg, ${ramp.colors.join(', ')})` }} />
              <div className="ui-legend__scale">
                <span>{fmtMetric(metric, ramp.lo)}</span>
                <span>{fmtMetric(metric, ramp.mid)}</span>
                <span>{fmtMetric(metric, ramp.hi)}</span>
              </div>
            </>
          )}
          <div className="ui-legend__foot">
            <span className="ui-muted">{def.unit} · 5th–95th pct</span>
            <DataBadge prov={prov} compact />
          </div>
          {(ov.candidates?.length > 0 || ov.network || ov.incident || persistent.closures.length > 0 || ov.validation) && (
            <div className="ui-legend__keys">
              {ov.validation && <><span><i className="ui-key" style={{ background: '#3b82f6' }} /> Predicted flooded</span><span><i className="ui-key" style={{ background: '#ef4444' }} /> Observed extent</span><span><i className="ui-key" style={{ background: '#a855f7' }} /> Overlap</span></>}
              {ov.candidates?.length > 0 && <span><i className="ui-key ui-key--cand" /> Candidate site</span>}
              {ov.network && <><span><i className="ui-key ui-key--failed" /> Failed</span><span><i className="ui-key ui-key--degraded" /> Degraded</span></>}
              {(ov.incident || persistent.incidents.length > 0) && <span><i className="ui-key ui-key--incident" /> Incident area</span>}
              {persistent.closures.length > 0 && <span><i className="ui-key ui-key--closed" /> Closed road</span>}
              {(persistent.routes.length > 0 || ov.routes?.length > 0) && <span><i className="ui-key ui-key--route" /> Evacuation route (schematic)</span>}
            </div>
          )}
        </div>
      )}
      {building && (
        <div className="ui-building-wrap">
          <FloatingPanel title="Building" subtitle={building.use} size="md" onClose={() => setBuilding(null)} aria-label="Building inspector">
            <div className="ui-metrics">
              <div className="ui-stat"><div className="ui-stat__label">Height</div><div className="ui-stat__value">{building.heightM != null ? `${fmtNum(building.heightM, 0)} m` : 'Unknown'}</div></div>
              <div className="ui-stat"><div className="ui-stat__label">Floors</div><div className="ui-stat__value">{building.floors ?? '—'}</div></div>
              <div className="ui-stat"><div className="ui-stat__label">Footprint</div><div className="ui-stat__value">{building.footprintM2 ? `${fmtInt(building.footprintM2)} m²` : '—'}</div></div>
              <div className="ui-stat"><div className="ui-stat__label">Occupants (est.)</div><div className="ui-stat__value">{building.populationEstimate != null ? fmtInt(building.populationEstimate) : '—'}</div></div>
            </div>
            {building.exposure && (
              <div className="ui-block">
                <div className="ui-label">Exposure ({building.zone?.name})</div>
                <ul className="ui-facts">
                  <li>Flood <strong className={`ui-lvl-${building.exposure.flood.toLowerCase()}`}>{building.exposure.flood}</strong></li>
                  <li>Heat <strong className={`ui-lvl-${building.exposure.heat.toLowerCase()}`}>{building.exposure.heat}</strong></li>
                  <li>AQI <strong className={`ui-lvl-${building.exposure.aqi.toLowerCase()}`}>{building.exposure.aqi}</strong>{Number.isFinite(building.exposure.aqiValue) ? ` (${Math.round(building.exposure.aqiValue)})` : ''}</li>
                  {building.distanceToYamunaKm != null && <li>Yamuna <strong>{fmtNum(building.distanceToYamunaKm, 1)} km</strong></li>}
                </ul>
              </div>
            )}
            <div className="ui-block">
              <div className="ui-label">Nearby services</div>
              <ul className="ui-facts">
                {[['hospital', 'Hospital'], ['fireStation', 'Fire station'], ['metro', 'Metro'], ['police', 'Police']].map(([k, l]) => (
                  <li key={k}>{l}: {building.nearby[k] ? <><strong>{building.nearby[k].name}</strong> · {fmtNum(building.nearby[k].km, 1)} km</> : <span className="ui-muted">none in reference set</span>}</li>
                ))}
              </ul>
            </div>
            <p className="sim-hint">{building.provenance.method}. {building.provenance.assumptions.join(' ')}</p>
          </FloatingPanel>
        </div>
      )}
    </>
  );
}

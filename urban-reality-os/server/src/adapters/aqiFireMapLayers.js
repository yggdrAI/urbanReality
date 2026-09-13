/**
 * MapLibre GeoJSON layers for NASA FIRMS fire impact (AQI mode).
 * Uses clustered circle layers — not thousands of React markers.
 */

export const FIRE_SOURCE = 'nasa-firms-fires';
export const FIRE_CLUSTER = 'nasa-firms-clusters';
export const FIRE_CLUSTER_COUNT = 'nasa-firms-cluster-count';
export const FIRE_POINTS = 'nasa-firms-points';
export const AEROSOL_SOURCE = 'nasa-aerosol-points';
export const AEROSOL_LAYER = 'nasa-aerosol-circles';
export const TRANSPORT_SOURCE = 'nasa-fire-transport';
export const TRANSPORT_LAYER = 'nasa-fire-transport-lines';
export const INFLUENCE_SOURCE = 'nasa-fire-influence-stations';
export const INFLUENCE_LAYER = 'nasa-fire-influence-circles';

const EMPTY_FC = { type: 'FeatureCollection', features: [] };

export function ensureFireLayers(map) {
  if (!map?.getStyle?.()) return;

  if (!map.getSource(FIRE_SOURCE)) {
    map.addSource(FIRE_SOURCE, {
      type: 'geojson',
      data: EMPTY_FC,
      cluster: true,
      clusterMaxZoom: 10,
      clusterRadius: 42,
    });
  }
  if (!map.getLayer(FIRE_CLUSTER)) {
    map.addLayer({
      id: FIRE_CLUSTER,
      type: 'circle',
      source: FIRE_SOURCE,
      filter: ['has', 'point_count'],
      paint: {
        'circle-color': '#f97316',
        'circle-radius': ['step', ['get', 'point_count'], 14, 20, 18, 50, 24],
        'circle-opacity': 0.72,
        'circle-stroke-width': 1.5,
        'circle-stroke-color': '#7c2d12',
      },
    });
  }
  if (!map.getLayer(FIRE_CLUSTER_COUNT)) {
    map.addLayer({
      id: FIRE_CLUSTER_COUNT,
      type: 'symbol',
      source: FIRE_SOURCE,
      filter: ['has', 'point_count'],
      layout: {
        'text-field': '{point_count_abbreviated}',
        'text-size': 11,
        'text-font': ['Open Sans Bold', 'Arial Unicode MS Bold'],
      },
      paint: {
        'text-color': '#fff7ed',
      },
    });
  }
  if (!map.getLayer(FIRE_POINTS)) {
    map.addLayer({
      id: FIRE_POINTS,
      type: 'circle',
      source: FIRE_SOURCE,
      filter: ['!', ['has', 'point_count']],
      paint: {
        // Size by FRP — visually distinct from AQI station markers (diamond-ish via color)
        'circle-radius': [
          'interpolate', ['linear'], ['coalesce', ['get', 'frp'], 0],
          0, 3.5,
          5, 5,
          20, 7.5,
          50, 10,
          100, 13,
        ],
        'circle-color': [
          'match', ['get', 'confidence_band'],
          'low', '#fdba74',
          'medium', '#f97316',
          'high', '#dc2626',
          '#fb923c',
        ],
        'circle-stroke-width': 1.5,
        'circle-stroke-color': '#431407',
        'circle-opacity': 0.92,
      },
    });
  }

  if (!map.getSource(AEROSOL_SOURCE)) {
    map.addSource(AEROSOL_SOURCE, { type: 'geojson', data: EMPTY_FC });
  }
  if (!map.getLayer(AEROSOL_LAYER)) {
    map.addLayer({
      id: AEROSOL_LAYER,
      type: 'circle',
      source: AEROSOL_SOURCE,
      paint: {
        'circle-radius': [
          'interpolate', ['linear'], ['zoom'],
          7, 18, 11, 36, 14, 52,
        ],
        'circle-color': [
          'match', ['get', 'aerosol_category'],
          'low', 'rgba(125,211,252,0.25)',
          'moderate', 'rgba(251,191,36,0.28)',
          'high', 'rgba(248,113,113,0.32)',
          'rgba(148,163,184,0.2)',
        ],
        'circle-stroke-width': 1,
        'circle-stroke-color': 'rgba(148,163,184,0.55)',
      },
    });
  }

  if (!map.getSource(TRANSPORT_SOURCE)) {
    map.addSource(TRANSPORT_SOURCE, { type: 'geojson', data: EMPTY_FC });
  }
  if (!map.getLayer(TRANSPORT_LAYER)) {
    map.addLayer({
      id: TRANSPORT_LAYER,
      type: 'line',
      source: TRANSPORT_SOURCE,
      paint: {
        'line-color': [
          'match', ['get', 'kind'],
          'wind_transport', '#38bdf8',
          '#fb923c',
        ],
        'line-width': [
          'match', ['get', 'kind'],
          'wind_transport', 2.5,
          ['interpolate', ['linear'], ['coalesce', ['get', 'transport_weight'], 0], 0, 0.8, 0.5, 2.2],
        ],
        'line-opacity': 0.75,
        'line-dasharray': [2, 1.2],
      },
    });
  }

  if (!map.getSource(INFLUENCE_SOURCE)) {
    map.addSource(INFLUENCE_SOURCE, { type: 'geojson', data: EMPTY_FC });
  }
  if (!map.getLayer(INFLUENCE_LAYER)) {
    map.addLayer({
      id: INFLUENCE_LAYER,
      type: 'circle',
      source: INFLUENCE_SOURCE,
      paint: {
        'circle-radius': [
          'interpolate', ['linear'], ['coalesce', ['get', 'fire_influence_score'], 0],
          0, 6, 2, 9, 8, 13, 20, 16,
        ],
        'circle-color': [
          'match', ['get', 'fire_influence_level'],
          'LOW', '#64748b',
          'MODERATE', '#f59e0b',
          'HIGH', '#ef4444',
          '#64748b',
        ],
        'circle-opacity': 0.35,
        'circle-stroke-width': 2,
        'circle-stroke-color': [
          'match', ['get', 'fire_influence_level'],
          'HIGH', '#fecaca',
          'MODERATE', '#fde68a',
          '#94a3b8',
        ],
      },
    });
  }
}

export function setLayerVisibility(map, layerId, visible) {
  if (!map?.getLayer?.(layerId)) return;
  try {
    map.setLayoutProperty(layerId, 'visibility', visible ? 'visible' : 'none');
  } catch {
    /* style reload */
  }
}

export function paintFireDetections(map, geojson, { showFire }) {
  if (!map?.getSource?.(FIRE_SOURCE)) return;
  try {
    map.getSource(FIRE_SOURCE).setData(geojson || EMPTY_FC);
  } catch {
    /* */
  }
  setLayerVisibility(map, FIRE_CLUSTER, showFire);
  setLayerVisibility(map, FIRE_CLUSTER_COUNT, showFire);
  setLayerVisibility(map, FIRE_POINTS, showFire);
}

export function paintAerosol(map, stationInfluence, { showAerosol }) {
  if (!map?.getSource?.(AEROSOL_SOURCE)) return;
  const features = [];
  const list = Array.isArray(stationInfluence) ? stationInfluence : stationInfluence ? [stationInfluence] : [];
  for (const s of list) {
    if (s?.latitude == null || s?.longitude == null) continue;
    if (s.aerosol_index == null && s.aerosol_optical_depth_proxy == null) continue;
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [s.longitude, s.latitude] },
      properties: {
        station_id: s.station_id,
        aerosol_index: s.aerosol_index,
        aerosol_optical_depth_proxy: s.aerosol_optical_depth_proxy,
        aerosol_category: s.aerosol_category || 'unavailable',
        aerosol_source: s.aerosol_source,
      },
    });
  }
  try {
    map.getSource(AEROSOL_SOURCE).setData({ type: 'FeatureCollection', features });
  } catch {
    /* */
  }
  setLayerVisibility(map, AEROSOL_LAYER, showAerosol);
}

export function paintTransport(map, stationInfluence, { showTransport, showInfluence }) {
  if (!map?.getSource?.(TRANSPORT_SOURCE)) return;
  const fc = stationInfluence?.transport_geojson || EMPTY_FC;
  try {
    map.getSource(TRANSPORT_SOURCE).setData(fc);
  } catch {
    /* */
  }
  setLayerVisibility(map, TRANSPORT_LAYER, !!(showTransport || showInfluence));
}

export function paintInfluenceStations(map, stations, { showInfluence }) {
  if (!map?.getSource?.(INFLUENCE_SOURCE)) return;
  const features = (stations || []).map((s) => ({
    type: 'Feature',
    geometry: { type: 'Point', coordinates: [s.longitude, s.latitude] },
    properties: {
      station_id: s.station_id,
      fire_influence_score: s.fire_influence_score,
      fire_influence_level: s.fire_influence_level,
      fire_count_upwind: s.fire_count_upwind,
    },
  }));
  try {
    map.getSource(INFLUENCE_SOURCE).setData({ type: 'FeatureCollection', features });
  } catch {
    /* */
  }
  setLayerVisibility(map, INFLUENCE_LAYER, showInfluence);
}

export function formatFirePopupHtml(props) {
  const label = props.label || (
    props.classification === 'potential_crop_residue_burning'
      ? 'Potential Crop-Residue Burning'
      : 'Satellite Fire Detection'
  );
  const ts = props.acquisitionTime
    ? new Date(props.acquisitionTime).toLocaleString()
    : '—';
  const frp = props.frp != null ? Number(props.frp).toFixed(1) : '—';
  const conf = props.confidence != null
    ? `${Math.round(Number(props.confidence) * 100)}% (${props.confidence_band || 'n/a'})`
    : (props.confidence_band || '—');
  return `
    <div class="aqi-fire-popup">
      <div class="aqi-fire-popup-kicker">NASA VIIRS FIRE</div>
      <div class="aqi-fire-popup-title">${label}</div>
      <div class="aqi-fire-popup-row"><span>Detected</span><strong>${ts}</strong></div>
      <div class="aqi-fire-popup-row"><span>Satellite</span><strong>${props.satellite || '—'}</strong></div>
      <div class="aqi-fire-popup-row"><span>FRP</span><strong>${frp} MW</strong></div>
      <div class="aqi-fire-popup-row"><span>Confidence</span><strong>${conf}</strong></div>
      <div class="aqi-fire-popup-row"><span>Source</span><strong>NASA FIRMS</strong></div>
      <div class="aqi-fire-popup-note">Satellite thermal anomaly — not confirmed stubble burning.</div>
    </div>
  `;
}

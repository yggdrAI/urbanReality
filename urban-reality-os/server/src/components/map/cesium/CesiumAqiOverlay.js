/**
 * AQI spatial overlay for Cesium — REAL station observations / MODELLED forecasts.
 * Translucent heat ellipses so photoreal buildings remain visible.
 */
import {
  Color,
  Cartesian3,
  Math as CesiumMath,
  HeightReference,
  VerticalOrigin,
  HorizontalOrigin,
  LabelStyle,
  NearFarScalar,
} from 'cesium';
import {
  aqiAtHorizon,
  categoryAtHorizon,
  categoryColorFromAqi,
  categoryNameFromAqi,
  safeAqiNumber,
} from '../../../adapters/aqiForecastAdapter';

const DATA_SOURCE_NAME = 'ur-aqi-overlay';

function cssToCesiumColor(css, alpha = 0.45) {
  try {
    const c = Color.fromCssColorString(css || '#64748b');
    return c.withAlpha(alpha);
  } catch (_) {
    return Color.GRAY.withAlpha(alpha);
  }
}

function clearDataSource(viewer) {
  if (!viewer?.dataSources) return;
  const existing = viewer.dataSources.getByName(DATA_SOURCE_NAME);
  for (const ds of existing || []) {
    try { viewer.dataSources.remove(ds, true); } catch (_) { /* ignore */ }
  }
}

/**
 * Inverse-distance heat discs + station markers from NCR surface.
 * @param {import('cesium').Viewer} viewer
 * @param {object|null} surface
 * @param {{ horizon?: string|number, showHeat?: boolean, showStations?: boolean, forecastMode?: boolean }} opts
 */
export async function syncAqiOverlay(viewer, surface, opts = {}) {
  if (!viewer) return null;
  clearDataSource(viewer);
  const {
    horizon = 'current',
    showHeat = true,
    showStations = true,
  } = opts;

  const stations = Array.isArray(surface?.stations) ? surface.stations : [];
  if (!stations.length || (!showHeat && !showStations)) return null;

  const Cesium = await import('cesium');
  const ds = new Cesium.CustomDataSource(DATA_SOURCE_NAME);
  await viewer.dataSources.add(ds);

  const provenance = horizon === 'current'
    ? 'REAL OBSERVATION (station surface)'
    : 'MODEL PREDICTION (LightGBM forecast)';

  for (const s of stations) {
    const lng = Number(s.longitude);
    const lat = Number(s.latitude);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;
    const aqi = aqiAtHorizon(s, horizon);
    if (aqi == null) continue;
    const css = categoryColorFromAqi(aqi) || '#64748b';
    const cat = categoryAtHorizon(s, horizon) || categoryNameFromAqi(aqi) || '—';
    const id = s.station_id || s.id;

    if (showHeat) {
      // Soft spatial halo — DERIVED visualization from station point (not a physical plume)
      const radiusM = Math.min(3500, Math.max(700, aqi * 6));
      ds.entities.add({
        id: `aqi-heat-${id}`,
        position: Cartesian3.fromDegrees(lng, lat),
        ellipse: {
          semiMajorAxis: radiusM,
          semiMinorAxis: radiusM,
          material: cssToCesiumColor(css, 0.22),
          height: 0,
          heightReference: HeightReference.CLAMP_TO_GROUND,
          outline: false,
        },
        properties: {
          kind: 'aqi_heat',
          provenance: 'DERIVED SPATIAL ESTIMATE (station-centered halo)',
          stationId: id,
          aqi,
        },
      });
    }

    if (showStations) {
      ds.entities.add({
        id: `aqi-station-${id}`,
        position: Cartesian3.fromDegrees(lng, lat, 40),
        point: {
          pixelSize: 11,
          color: cssToCesiumColor(css, 0.95),
          outlineColor: Color.WHITE.withAlpha(0.85),
          outlineWidth: 2,
          heightReference: HeightReference.RELATIVE_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          scaleByDistance: new NearFarScalar(500, 1.3, 12000, 0.55),
        },
        label: {
          text: `${Math.round(aqi)}`,
          font: '700 12px Segoe UI, sans-serif',
          fillColor: Color.WHITE,
          outlineColor: Color.BLACK.withAlpha(0.75),
          outlineWidth: 3,
          style: LabelStyle.FILL_AND_OUTLINE,
          verticalOrigin: VerticalOrigin.BOTTOM,
          horizontalOrigin: HorizontalOrigin.CENTER,
          pixelOffset: new Cesium.Cartesian2(0, -14),
          heightReference: HeightReference.RELATIVE_TO_GROUND,
          disableDepthTestDistance: Number.POSITIVE_INFINITY,
          showBackground: true,
          backgroundColor: Color.fromCssColorString('#0b1220').withAlpha(0.55),
          backgroundPadding: new Cesium.Cartesian2(6, 4),
          scaleByDistance: new NearFarScalar(800, 1, 14000, 0.4),
        },
        properties: {
          kind: 'aqi_station',
          provenance,
          stationId: id,
          name: s.name,
          aqi,
          category: cat,
          latitude: lat,
          longitude: lng,
        },
      });
    }
  }

  return ds;
}

export function destroyAqiOverlay(viewer) {
  clearDataSource(viewer);
}

export function pickAqiEntity(viewer, windowPosition) {
  if (!viewer || !windowPosition) return null;
  const picked = viewer.scene.pick(windowPosition);
  const entity = picked?.id;
  if (!entity?.properties) return null;
  const kind = entity.properties.kind?.getValue?.() || entity.properties.kind;
  if (kind !== 'aqi_station' && kind !== 'aqi_heat') return null;
  const get = (k) => {
    const p = entity.properties[k];
    return p?.getValue ? p.getValue() : p;
  };
  return {
    kind,
    stationId: get('stationId'),
    name: get('name'),
    aqi: safeAqiNumber(get('aqi')),
    category: get('category'),
    provenance: get('provenance'),
    latitude: get('latitude'),
    longitude: get('longitude'),
  };
}

void CesiumMath;

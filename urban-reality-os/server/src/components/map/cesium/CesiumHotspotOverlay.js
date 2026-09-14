/**
 * Hotspot overlays — REAL ranked stations from surface / enriched hotspots.
 */
import {
  Color,
  Cartesian3,
  HeightReference,
  VerticalOrigin,
  LabelStyle,
  NearFarScalar,
  Cartesian2,
} from 'cesium';
import { categoryColorFromAqi, safeAqiNumber } from '../../../adapters/aqiForecastAdapter';
import { buildEnrichedHotspots } from '../../../adapters/aqiIntelligence';
import { buildHotspots } from '../../../adapters/aqiForecastAdapter';

const DS = 'ur-hotspot-overlay';

function clear(viewer) {
  if (!viewer?.dataSources) return;
  for (const ds of viewer.dataSources.getByName(DS) || []) {
    try { viewer.dataSources.remove(ds, true); } catch (_) { /* ignore */ }
  }
}

export async function syncHotspotOverlay(viewer, surface, horizon = 'current', enabled = true) {
  clear(viewer);
  if (!viewer || !enabled || !surface) return null;
  const Cesium = await import('cesium');
  const list = buildEnrichedHotspots(surface, horizon, 8) || buildHotspots(surface, horizon, 8);
  if (!list.length) return null;

  const ds = new Cesium.CustomDataSource(DS);
  await viewer.dataSources.add(ds);

  list.forEach((h, i) => {
    const lng = Number(h.longitude ?? h.lng);
    const lat = Number(h.latitude ?? h.lat);
    const aqi = safeAqiNumber(h.aqi);
    if (!Number.isFinite(lng) || !Number.isFinite(lat) || aqi == null) return;
    const css = categoryColorFromAqi(aqi) || '#ef4444';
    let color;
    try { color = Color.fromCssColorString(css).withAlpha(0.9); }
    catch { color = Color.ORANGE; }

    ds.entities.add({
      id: `hotspot-${h.id || i}`,
      position: Cartesian3.fromDegrees(lng, lat, 60),
      ellipse: {
        semiMajorAxis: 450,
        semiMinorAxis: 450,
        material: color.withAlpha(0.28),
        outline: true,
        outlineColor: color,
        outlineWidth: 2,
        heightReference: HeightReference.CLAMP_TO_GROUND,
      },
      point: {
        pixelSize: 14,
        color,
        outlineColor: Color.WHITE,
        outlineWidth: 2,
        heightReference: HeightReference.RELATIVE_TO_GROUND,
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        scaleByDistance: new NearFarScalar(400, 1.4, 10000, 0.5),
      },
      label: {
        text: `#${i + 1} ${Math.round(aqi)}`,
        font: '700 11px Segoe UI, sans-serif',
        fillColor: Color.WHITE,
        outlineColor: Color.BLACK,
        outlineWidth: 3,
        style: LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: VerticalOrigin.BOTTOM,
        pixelOffset: new Cartesian2(0, -18),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        showBackground: true,
        backgroundColor: Color.fromCssColorString('#1c0a0a').withAlpha(0.65),
        backgroundPadding: new Cartesian2(6, 3),
      },
      properties: {
        kind: 'hotspot',
        provenance: horizon === 'current'
          ? 'REAL OBSERVATION (ranked hotspot)'
          : 'MODEL PREDICTION (ranked forecast hotspot)',
        stationId: h.id,
        name: h.name,
        aqi,
        category: h.category,
        severity: h.severity || null,
        trendPct: h.trendPct ?? null,
        latitude: lat,
        longitude: lng,
      },
    });
  });

  return ds;
}

export function destroyHotspotOverlay(viewer) {
  clear(viewer);
}

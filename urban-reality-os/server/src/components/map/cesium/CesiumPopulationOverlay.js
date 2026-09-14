/**
 * Population exposure markers — ESTIMATED from project exposure builder (not census polygons).
 */
import {
  Color,
  Cartesian3,
  HeightReference,
  VerticalOrigin,
  LabelStyle,
  Cartesian2,
} from 'cesium';
import { buildPopulationExposureEstimate } from '../../../adapters/aqiIntelligence';
import { buildHotspots, categoryColorFromAqi } from '../../../adapters/aqiForecastAdapter';

const DS = 'ur-population-overlay';

function clear(viewer) {
  if (!viewer?.dataSources) return;
  for (const ds of viewer.dataSources.getByName(DS) || []) {
    try { viewer.dataSources.remove(ds, true); } catch (_) { /* ignore */ }
  }
}

export async function syncPopulationOverlay(viewer, surface, horizon = 'current', enabled = true) {
  clear(viewer);
  if (!viewer || !enabled || !surface) return null;

  const exposure = buildPopulationExposureEstimate(surface, horizon);
  const hotspots = buildHotspots(surface, horizon, 5);
  if (!exposure?.available && !hotspots.length) return null;

  const Cesium = await import('cesium');
  const ds = new Cesium.CustomDataSource(DS);
  await viewer.dataSources.add(ds);

  const note = exposure?.note || 'High AQI + population exposure (estimated city share).';
  const bands = Array.isArray(exposure?.bands) ? exposure.bands : [];

  hotspots.forEach((h, i) => {
    const lng = Number(h.longitude);
    const lat = Number(h.latitude);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;
    const band = bands[Math.min(i, Math.max(0, bands.length - 1))];
    const share = band?.stationSharePct != null ? `${Math.round(band.stationSharePct)}%` : null;
    const pop = band?.people != null ? Math.round(band.people).toLocaleString() : null;
    const css = categoryColorFromAqi(h.aqi) || '#f59e0b';
    let color;
    try { color = Color.fromCssColorString(css).withAlpha(0.85); }
    catch { color = Color.GOLD; }

    ds.entities.add({
      id: `pop-${h.id || i}`,
      position: Cartesian3.fromDegrees(lng, lat, 80),
      ellipse: {
        semiMajorAxis: 900,
        semiMinorAxis: 900,
        material: color.withAlpha(0.18),
        heightReference: HeightReference.CLAMP_TO_GROUND,
      },
      label: {
        text: pop
          ? `Exposed ~${pop}${share ? ` (${share})` : ''}`
          : 'High AQI + population exposure',
        font: '600 11px Segoe UI, sans-serif',
        fillColor: Color.WHITE,
        outlineColor: Color.BLACK,
        outlineWidth: 2,
        style: LabelStyle.FILL_AND_OUTLINE,
        verticalOrigin: VerticalOrigin.TOP,
        pixelOffset: new Cartesian2(0, 16),
        disableDepthTestDistance: Number.POSITIVE_INFINITY,
        showBackground: true,
        backgroundColor: Color.fromCssColorString('#0f172a').withAlpha(0.7),
        backgroundPadding: new Cartesian2(8, 4),
      },
      properties: {
        kind: 'population',
        provenance: 'DERIVED / ESTIMATED (city population × station-band share)',
        note,
        stationId: h.id,
        name: h.name,
      },
    });
  });

  return ds;
}

export function destroyPopulationOverlay(viewer) {
  clear(viewer);
}

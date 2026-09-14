/**
 * Wind particles — only when REAL wind vectors exist (env advection / station weather).
 * Does not invent dispersion physics.
 */
import {
  Color,
  Cartesian3,
  PolylineGlowMaterialProperty,
  HeightReference,
} from 'cesium';

const DS = 'ur-wind-overlay';

function clear(viewer) {
  if (!viewer?.dataSources) return;
  for (const ds of viewer.dataSources.getByName(DS) || []) {
    try { viewer.dataSources.remove(ds, true); } catch (_) { /* ignore */ }
  }
}

/**
 * @param {import('cesium').Viewer} viewer
 * @param {Array<{ longitude:number, latitude:number, u?:number, v?:number, speed?:number, directionDeg?:number }>} vectors
 * @param {boolean} enabled
 */
export async function syncWindOverlay(viewer, vectors, enabled = true) {
  clear(viewer);
  if (!viewer || !enabled || !Array.isArray(vectors) || !vectors.length) return null;

  const Cesium = await import('cesium');
  const ds = new Cesium.CustomDataSource(DS);
  await viewer.dataSources.add(ds);

  const limited = vectors.slice(0, 120);
  for (let i = 0; i < limited.length; i += 1) {
    const w = limited[i];
    const lng = Number(w.longitude ?? w.lng);
    const lat = Number(w.latitude ?? w.lat);
    if (!Number.isFinite(lng) || !Number.isFinite(lat)) continue;

    let dir = Number(w.directionDeg);
    let speed = Number(w.speed);
    if ((!Number.isFinite(dir) || !Number.isFinite(speed)) && Number.isFinite(w.u) && Number.isFinite(w.v)) {
      speed = Math.hypot(w.u, w.v);
      dir = (Math.atan2(w.u, w.v) * 180) / Math.PI;
    }
    if (!Number.isFinite(dir) || !Number.isFinite(speed) || speed < 0.2) continue;

    const len = Math.min(0.04, 0.008 + speed * 0.004); // degrees
    const rad = (dir * Math.PI) / 180;
    const dLng = Math.sin(rad) * len;
    const dLat = Math.cos(rad) * len;

    ds.entities.add({
      id: `wind-${i}`,
      polyline: {
        positions: Cartesian3.fromDegreesArrayHeights([
          lng, lat, 30,
          lng + dLng, lat + dLat, 30,
        ]),
        width: 2,
        material: new PolylineGlowMaterialProperty({
          glowPower: 0.2,
          color: Color.fromCssColorString('#38bdf8').withAlpha(0.65),
        }),
        clampToGround: false,
      },
      properties: {
        kind: 'wind',
        provenance: 'REAL / MODELLED meteorology vector (no invented dispersion)',
        speed,
        directionDeg: dir,
      },
    });
  }

  return ds;
}

export function destroyWindOverlay(viewer) {
  clear(viewer);
}

void HeightReference;

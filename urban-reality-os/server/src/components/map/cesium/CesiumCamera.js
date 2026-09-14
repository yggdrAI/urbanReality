/**
 * Cesium camera helpers — smooth orbit / fly-to for Delhi digital twin.
 */
import {
  Math as CesiumMath,
  Cartesian3,
  HeadingPitchRange,
} from 'cesium';
import { DELHI_CESIUM_CAMERA } from '../../../constants/mapConstants';

export function applyDelhiObliqueView(viewer, cam = DELHI_CESIUM_CAMERA) {
  if (!viewer?.camera) return;
  viewer.camera.setView({
    destination: Cartesian3.fromDegrees(cam.longitude, cam.latitude, cam.height),
    orientation: {
      heading: CesiumMath.toRadians(cam.headingDeg ?? 25),
      pitch: CesiumMath.toRadians(cam.pitchDeg ?? -32),
      roll: 0,
    },
  });
}

export function configureCameraController(viewer, immersive = false) {
  if (!viewer?.scene?.screenSpaceCameraController) return;
  const ctrl = viewer.scene.screenSpaceCameraController;
  ctrl.minimumZoomDistance = immersive ? 80 : 120;
  ctrl.maximumZoomDistance = immersive ? 45000 : 65000;
  ctrl.enableCollisionDetection = true;
  ctrl.inertiaSpin = 0.85;
  ctrl.inertiaTranslate = 0.85;
  ctrl.inertiaZoom = 0.75;
}

/**
 * @param {import('cesium').Viewer} viewer
 * @param {number} lng
 * @param {number} lat
 * @param {{ height?: number, duration?: number, heading?: number, pitch?: number }} [opts]
 */
export function flyToLngLat(viewer, lng, lat, opts = {}) {
  if (!viewer?.camera || !Number.isFinite(lng) || !Number.isFinite(lat)) return Promise.resolve();
  const height = opts.height ?? 900;
  const duration = opts.duration ?? 2.2;
  return viewer.camera.flyTo({
    destination: Cartesian3.fromDegrees(lng, lat, height),
    orientation: {
      heading: CesiumMath.toRadians(opts.heading ?? 20),
      pitch: CesiumMath.toRadians(opts.pitch ?? -40),
      roll: 0,
    },
    duration,
  });
}

export function flyToEntity(viewer, entity, opts = {}) {
  if (!viewer || !entity) return Promise.resolve();
  return viewer.flyTo(entity, {
    duration: opts.duration ?? 2,
    offset: new HeadingPitchRange(
      CesiumMath.toRadians(opts.heading ?? 20),
      CesiumMath.toRadians(opts.pitch ?? -40),
      opts.range ?? 1200,
    ),
  });
}

export function syncFromMapLibreCamera(viewer, maplibreMap) {
  if (!viewer?.camera || !maplibreMap?.getCenter) return;
  try {
    const c = maplibreMap.getCenter();
    const zoom = maplibreMap.getZoom?.() ?? 12;
    // Rough zoom → height mapping for Delhi
    const height = Math.max(200, Math.min(20000, 40000 / (2 ** Math.max(0, zoom - 10))));
    const bearing = maplibreMap.getBearing?.() ?? 0;
    const pitch = maplibreMap.getPitch?.() ?? 55;
    viewer.camera.setView({
      destination: Cartesian3.fromDegrees(c.lng, c.lat, height),
      orientation: {
        heading: CesiumMath.toRadians(bearing),
        pitch: CesiumMath.toRadians(-(Math.max(15, pitch) * 0.65)),
        roll: 0,
      },
    });
  } catch (_) { /* ignore */ }
}

export function readCameraState(viewer) {
  if (!viewer?.camera) return null;
  try {
    const cart = viewer.camera.positionCartographic;
    return {
      longitude: CesiumMath.toDegrees(cart.longitude),
      latitude: CesiumMath.toDegrees(cart.latitude),
      height: cart.height,
      heading: CesiumMath.toDegrees(viewer.camera.heading),
      pitch: CesiumMath.toDegrees(viewer.camera.pitch),
    };
  } catch (_) {
    return null;
  }
}

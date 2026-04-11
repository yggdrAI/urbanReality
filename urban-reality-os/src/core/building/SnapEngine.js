import * as THREE from 'three';

export default class SnapEngine {
  constructor(roadSegments = [], snapThreshold = 0.01) {
    this.roadSegments = Array.isArray(roadSegments) ? roadSegments : [];
    this.snapThreshold = Math.max(0, Number(snapThreshold) || 0.01);
  }

  setSegments(roadSegments = []) {
    this.roadSegments = Array.isArray(roadSegments) ? roadSegments : [];
  }

  findSnap(mousePos) {
    if (!mousePos) return null;

    let closest = null;
    let minDist = Number.POSITIVE_INFINITY;

    for (const seg of this.roadSegments) {
      if (!Array.isArray(seg?.points) || seg.points.length < 2) continue;

      for (let i = 0; i < seg.points.length - 1; i++) {
        const a = seg.points[i];
        const b = seg.points[i + 1];
        if (!a || !b) continue;

        const proj = this.project(mousePos, a, b);
        const dist = proj.distanceTo(mousePos);

        if (dist < minDist && dist < this.snapThreshold) {
          minDist = dist;
          closest = {
            segmentId: seg.id,
            a,
            b,
            point: proj,
            distance: dist,
          };
        }
      }
    }

    return closest;
  }

  project(p, a, b) {
    const ab = b.clone().sub(a);
    const lenSq = Math.max(1e-12, ab.lengthSq());
    const tRaw = p.clone().sub(a).dot(ab) / lenSq;
    const t = Math.max(0, Math.min(1, tRaw));
    return a.clone().add(ab.multiplyScalar(t));
  }
}

export function vecFromLngLat(lngLat) {
  return new THREE.Vector3(Number(lngLat?.lng) || 0, 0, Number(lngLat?.lat) || 0);
}

export function lngLatFromVec(vec) {
  return {
    lng: Number(vec?.x) || 0,
    lat: Number(vec?.z) || 0,
    elevation: 0,
  };
}

export function getAlignment(segment) {
  if (!segment?.a || !segment?.b) {
    return {
      direction: { x: 1, z: 0 },
      rotation: 0,
    };
  }

  const dx = (segment.b.x ?? 0) - (segment.a.x ?? 0);
  const dz = (segment.b.z ?? 0) - (segment.a.z ?? 0);
  const length = Math.sqrt(dx * dx + dz * dz) || 1;

  const direction = {
    x: dx / length,
    z: dz / length,
  };

  const rotation = Math.atan2(direction.z, direction.x);

  return {
    direction,
    rotation,
  };
}

export function placeBuildingNearRoad(roadSnap, offset = 0.002, preferPosition = null) {
  if (!roadSnap?.a || !roadSnap?.b || !roadSnap?.point) {
    return null;
  }

  const { direction, rotation } = getAlignment({ a: roadSnap.a, b: roadSnap.b });
  const normal = {
    x: -direction.z,
    z: direction.x,
  };

  const point = {
    x: Number(roadSnap.point.x) || 0,
    z: Number(roadSnap.point.z) || 0,
  };

  let side = 1;
  if (preferPosition && Number.isFinite(preferPosition.x) && Number.isFinite(preferPosition.z)) {
    const toCursor = {
      x: preferPosition.x - point.x,
      z: preferPosition.z - point.z,
    };
    side = ((toCursor.x * normal.x) + (toCursor.z * normal.z)) >= 0 ? 1 : -1;
  }

  return {
    position: {
      x: point.x + (normal.x * offset * side),
      z: point.z + (normal.z * offset * side),
    },
    rotation,
    direction,
    normal,
    side,
  };
}

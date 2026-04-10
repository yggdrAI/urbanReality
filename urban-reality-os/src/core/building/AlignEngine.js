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

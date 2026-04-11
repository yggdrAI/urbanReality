import { useEffect, useState } from 'react';

function getViewportSize(map) {
  const canvas = map?.getCanvas?.();
  if (canvas) {
    return {
      width: canvas.clientWidth || canvas.width || 0,
      height: canvas.clientHeight || canvas.height || 0,
    };
  }

  const container = map?.getContainer?.();
  if (container) {
    return {
      width: container.clientWidth || container.offsetWidth || 0,
      height: container.clientHeight || container.offsetHeight || 0,
    };
  }

  return { width: 0, height: 0 };
}

export default function useProjectedOverlayPosition(map, lngLat, options = {}) {
  const [position, setPosition] = useState(null);
  const offsetX = Number.isFinite(options.offsetX) ? options.offsetX : 12;
  const offsetY = Number.isFinite(options.offsetY) ? options.offsetY : -12;
  const margin = Number.isFinite(options.margin) ? options.margin : 12;

  useEffect(() => {
    if (!map || !lngLat || !Number.isFinite(lngLat.lng) || !Number.isFinite(lngLat.lat)) {
      setPosition(null);
      return undefined;
    }

    let frameId = null;

    const updatePosition = () => {
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
      }

      frameId = requestAnimationFrame(() => {
        frameId = null;
        if (!map?.project || typeof map.project !== 'function') {
          setPosition(null);
          return;
        }

        try {
          const projected = map.project([lngLat.lng, lngLat.lat]);
          const { width, height } = getViewportSize(map);
          if (!width || !height) {
            setPosition(null);
            return;
          }

          if (
            projected.x < 0 ||
            projected.y < 0 ||
            projected.x > width ||
            projected.y > height
          ) {
            setPosition(null);
            return;
          }

          setPosition({
            x: Math.max(margin, Math.min(width - margin, projected.x + offsetX)),
            y: Math.max(margin, Math.min(height - margin, projected.y + offsetY)),
          });
        } catch {
          setPosition(null);
        }
      });
    };

    const events = ['move', 'zoom', 'rotate', 'pitch', 'resize'];
    updatePosition();
    events.forEach((eventName) => {
      if (typeof map.on === 'function') {
        map.on(eventName, updatePosition);
      }
    });

    return () => {
      events.forEach((eventName) => {
        if (typeof map.off === 'function') {
          map.off(eventName, updatePosition);
        }
      });
      if (frameId !== null) {
        cancelAnimationFrame(frameId);
      }
    };
  }, [map, lngLat?.lng, lngLat?.lat, offsetX, offsetY, margin]);

  return position;
}

import { useEffect, useRef } from 'react';
import MapEngine from '../../engines/MapEngine';
import useMapStore from '../../store/useMapStore';

export default function PlacementPreview({ buildEngine, isPlacing, selectedBuilding }) {
  const setNotification = useMapStore((s) => s.setNotification);
  const clickLockRef = useRef(false);

  useEffect(() => {
    const map = MapEngine.getMap();
    if (!map || !buildEngine || !isPlacing || !selectedBuilding) return undefined;

    const canvas = map.getCanvas();
    const previousCursor = canvas.style.cursor;
    canvas.style.cursor = 'crosshair';

    const onMouseMove = (event) => {
      buildEngine.previewPlacement({
        type: selectedBuilding,
        location: {
          lng: event.lngLat.lng,
          lat: event.lngLat.lat,
          elevation: 0,
        },
        map,
      });
    };

    const onMapClick = (event) => {
      if (event?.originalEvent?.button && event.originalEvent.button !== 0) return;
      if (clickLockRef.current) return;
      clickLockRef.current = true;

      try {
        buildEngine.confirmPlacement(map);
      } catch (error) {
        setNotification(error?.message || 'Invalid placement');
      } finally {
        window.setTimeout(() => {
          clickLockRef.current = false;
        }, 120);
      }
    };

    map.on('mousemove', onMouseMove);
    map.on('click', onMapClick);

    return () => {
      canvas.style.cursor = previousCursor;
      map.off('mousemove', onMouseMove);
      map.off('click', onMapClick);
    };
  }, [buildEngine, isPlacing, selectedBuilding, setNotification]);

  useEffect(() => {
    if (!buildEngine) return undefined;

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        buildEngine.cancelPreview();
        setNotification('Placement cancelled');
      }

      if (event.key.toLowerCase() === 'r') {
        buildEngine.rotateSelected?.();
      }

      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        buildEngine.undo?.();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [buildEngine, setNotification]);

  return null;
}

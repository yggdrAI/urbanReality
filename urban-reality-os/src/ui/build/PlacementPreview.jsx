import { useEffect, useRef } from 'react';
import MapEngine from '../../engines/MapEngine';
import useMapStore from '../../store/useMapStore';

export default function PlacementPreview({ buildEngine, isPlacing, selectedBuilding }) {
  const setNotification = useMapStore((s) => s.setNotification);
  const mapReady = useMapStore((s) => s.mapReady);
  const clickLockRef = useRef(false);
  const frameRef = useRef(0);
  const latestMoveEventRef = useRef(null);
  const lastPreviewTsRef = useRef(0);

  useEffect(() => {
    const map = MapEngine.getMap();
    if (!mapReady || !map || !buildEngine || !isPlacing || !selectedBuilding) return undefined;

    const canvas = map.getCanvas();
    const previousCursor = canvas.style.cursor;
    canvas.style.cursor = 'crosshair';

    const shouldRestoreDragPan = Boolean(map.dragPan?.isEnabled?.());
    const shouldRestoreScrollZoom = Boolean(map.scrollZoom?.isEnabled?.());
    map.dragPan?.disable?.();
    map.scrollZoom?.disable?.();

    const flushPreview = (ts) => {
      frameRef.current = 0;
      if (!latestMoveEventRef.current) return;
      if (ts - lastPreviewTsRef.current < 16) {
        frameRef.current = requestAnimationFrame(flushPreview);
        return;
      }

      const event = latestMoveEventRef.current;
      lastPreviewTsRef.current = ts;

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

    const onMouseMove = (event) => {
      latestMoveEventRef.current = event;
      if (!frameRef.current) {
        frameRef.current = requestAnimationFrame(flushPreview);
      }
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
        }, 220);
      }
    };

    map.on('mousemove', onMouseMove);
    map.on('click', onMapClick);

    return () => {
      canvas.style.cursor = previousCursor;
      map.off('mousemove', onMouseMove);
      map.off('click', onMapClick);
      if (frameRef.current) {
        cancelAnimationFrame(frameRef.current);
        frameRef.current = 0;
      }
      latestMoveEventRef.current = null;

      if (shouldRestoreDragPan) map.dragPan?.enable?.();
      if (shouldRestoreScrollZoom) map.scrollZoom?.enable?.();
    };
  }, [buildEngine, isPlacing, mapReady, selectedBuilding, setNotification]);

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

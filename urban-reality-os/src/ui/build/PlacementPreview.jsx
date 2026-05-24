import { useEffect, useRef } from 'react';
import MapEngine from '../../engines/MapEngine';
import useMapStore from '../../store/useMapStore';
import CitySimulationEngine from '../../engines/city/CitySimulationEngine';
import EventBus from '../../core/EventBus';
import { getBuildingByType } from '../../core/building/BuildingRegistry';

export default function PlacementPreview({ buildEngine, isPlacing, selectedBuilding }) {
  const setNotification = useMapStore((s) => s.setNotification);
  const mapReady = useMapStore((s) => s.mapReady);

  const mapRef = useRef(null);
  const buildEngineRef = useRef(buildEngine);
  const selectedBuildingRef = useRef(selectedBuilding);
  const isPlacingRef = useRef(isPlacing);

  const clickLockRef = useRef(false);
  const loopRef = useRef(0);
  const latestPointerRef = useRef(null);
  const pointerMoveRafRef = useRef(0);
  const listenersAttachedRef = useRef(false);
  const zonePaintDraggingRef = useRef(false);
  const shiftHeldRef = useRef(false);
  const lastPaintCellRef = useRef('');

  const paintZoneAt = (pointer, erase = false) => {
    const type = selectedBuildingRef.current;
    const def = getBuildingByType(type);
    if (!def?.isZoneBrush || !pointer) return;

    const density = useMapStore.getState().cityGame?.zoningDensity || 'medium';
    const radius = useMapStore.getState().cityGame?.zoningBrushRadius ?? 1;

    if (erase) {
      CitySimulationEngine.eraseZone(pointer, radius);
      return;
    }
    CitySimulationEngine.paintZone(pointer, def.zoneType, density, radius);
  };

  // Strict placement state machine that persists across re-renders.
  const roadStateRef = useRef({
    mode: 'idle', // idle | placing-road
    roadStart: null,
    roadEnd: null,
    axisLock: null,
    isDragging: false,
  });

  const resetRoadState = () => {
    roadStateRef.current = {
      mode: 'idle',
      roadStart: null,
      roadEnd: null,
      axisLock: null,
      isDragging: false,
    };
  };

  const snapPointerToGrid = (pointer) => {
    if (!pointer) return null;
    const manager = buildEngineRef.current;
    if (manager?.snapToGrid) {
      return manager.snapToGrid(pointer);
    }
    return pointer;
  };

  useEffect(() => {
    buildEngineRef.current = buildEngine;
  }, [buildEngine]);

  useEffect(() => {
    selectedBuildingRef.current = selectedBuilding;
    if (selectedBuilding !== 'road') {
      resetRoadState();
    }
  }, [selectedBuilding]);

  useEffect(() => {
    isPlacingRef.current = isPlacing;
    if (!isPlacing) {
      resetRoadState();
    }
  }, [isPlacing]);

  const raycastPointerToWorld = (event) => {
    const map = mapRef.current;
    if (!map) return null;

    let point = null;
    if (event?.point && Number.isFinite(event.point.x) && Number.isFinite(event.point.y)) {
      point = event.point;
    } else if (Number.isFinite(event?.clientX) && Number.isFinite(event?.clientY)) {
      const canvas = map.getCanvas?.();
      const rect = canvas?.getBoundingClientRect?.();
      if (!rect) return null;
      point = {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      };
    }

    let projected = null;
    if (point) {
      projected = map.unproject(point);
    }

    if ((!projected || !Number.isFinite(projected.lng) || !Number.isFinite(projected.lat))
      && event?.lngLat && Number.isFinite(event.lngLat.lng) && Number.isFinite(event.lngLat.lat)) {
      projected = event.lngLat;
    }

    if (!projected || !Number.isFinite(projected.lng) || !Number.isFinite(projected.lat)) {
      return null;
    }

    return {
      lng: projected.lng,
      lat: projected.lat,
      elevation: 0,
    };
  };

  const isPointerInMapCanvas = (event) => {
    const map = mapRef.current;
    if (!map) return false;
    const canvas = map.getCanvas?.();
    const rect = canvas?.getBoundingClientRect?.();
    if (!rect) return false;

    const clientX = Number.isFinite(event?.clientX) ? event.clientX : null;
    const clientY = Number.isFinite(event?.clientY) ? event.clientY : null;
    if (clientX === null || clientY === null) return false;

    return clientX >= rect.left
      && clientX <= rect.right
      && clientY >= rect.top
      && clientY <= rect.bottom;
  };

  const updateRoadEndFromPointer = (pointer) => {
    const state = roadStateRef.current;
    if (!state.roadStart) return null;

    const snappedPointer = snapPointerToGrid(pointer);
    if (!snappedPointer) return null;

    const dx = snappedPointer.lng - state.roadStart.lng;
    const dz = snappedPointer.lat - state.roadStart.lat;

    if (!state.axisLock && (Math.abs(dx) > 0 || Math.abs(dz) > 0)) {
      state.axisLock = Math.abs(dx) >= Math.abs(dz) ? 'x' : 'y';
    }

    const axis = state.axisLock || (Math.abs(dx) >= Math.abs(dz) ? 'x' : 'y');
    if (axis === 'x') {
      state.roadEnd = {
        lng: snappedPointer.lng,
        lat: state.roadStart.lat,
        elevation: 0,
      };
    } else {
      state.roadEnd = {
        lng: state.roadStart.lng,
        lat: snappedPointer.lat,
        elevation: 0,
      };
    }

    return state.roadEnd;
  };

  const updateRoadPreviewFromState = (map, pointerOverride = null) => {
    const manager = buildEngineRef.current;
    const state = roadStateRef.current;
    if (!manager || !map) return;
    if (state.mode !== 'placing-road' || !state.isDragging || !state.roadStart || !state.roadEnd) return;

    if (pointerOverride) {
      updateRoadEndFromPointer(pointerOverride);
    }

    manager.updateRoadPlacement?.(state.roadEnd, map);
  };

  useEffect(() => {
    const map = MapEngine.getMap();
    if (!mapReady || !map) return undefined;
    if (!isPlacing || !selectedBuilding) return undefined;
    if (listenersAttachedRef.current) return undefined;

    mapRef.current = map;
    listenersAttachedRef.current = true;

    const canvas = map.getCanvas();
    const previousCursor = canvas.style.cursor;
    canvas.style.cursor = 'crosshair';

    const processPointerMove = (pointer) => {
      const manager = buildEngineRef.current;
      const type = selectedBuildingRef.current;
      const snappedPointer = snapPointerToGrid(pointer);
      if (!manager || !isPlacingRef.current || !type || !snappedPointer) return;

      const def = getBuildingByType(type);
      if (def?.isZoneBrush) {
        if (zonePaintDraggingRef.current) {
          paintZoneAt(snappedPointer, shiftHeldRef.current);
          EventBus.emit('zoning:painted', { zoneType: def.zoneType });
        }
        return;
      }

      if (type === 'road' || type === 'road_highway' || type === 'road_arterial') {
        const state = roadStateRef.current;
        if (state.mode === 'placing-road' && state.isDragging) {
          updateRoadPreviewFromState(map, snappedPointer);
          return;
        }
      }

      manager.previewPlacement?.({
        type,
        location: snappedPointer,
        map,
      });
    };

    const onWindowMouseMove = (event) => {
      if (!isPointerInMapCanvas(event)) return;

      const pointer = raycastPointerToWorld(event);
      if (!pointer) return;

      latestPointerRef.current = pointer;

      if (!pointerMoveRafRef.current) {
        pointerMoveRafRef.current = requestAnimationFrame(() => {
          pointerMoveRafRef.current = 0;
          if (latestPointerRef.current) {
            processPointerMove(latestPointerRef.current);
          }
        });
      }
    };

    const onMouseDown = (event) => {
      const button = Number.isFinite(event?.button) ? event.button : event?.originalEvent?.button;
      if (Number.isFinite(button) && button !== 0) return;
      if (!isPointerInMapCanvas(event)) return;
      if (clickLockRef.current) return;

      clickLockRef.current = true;

      try {
        const manager = buildEngineRef.current;
        const type = selectedBuildingRef.current;
        const pointer = snapPointerToGrid(raycastPointerToWorld(event));
        if (!manager || !isPlacingRef.current || !type || !pointer) return;

        const def = getBuildingByType(type);
    if (def?.isZoneBrush) {
      zonePaintDraggingRef.current = true;
      paintZoneAt(pointer, event.shiftKey);
      EventBus.emit('zoning:painted', { zoneType: def.zoneType });
      setNotification(event.shiftKey
        ? 'Erasing zone'
        : `${def.name} painted — drag to paint, Shift+click to erase`);
      return;
    }

        if (type === 'road' || type === 'road_highway' || type === 'road_arterial') {
          const state = roadStateRef.current;
          if (!state.roadStart) {
            state.roadStart = pointer;
            state.roadEnd = pointer;
            state.axisLock = null;
            state.mode = 'placing-road';
            state.isDragging = true;

            manager.startRoadPlacement?.(pointer, map);
            setNotification('Road start set. Drag to extend and click again to confirm.');
          } else {
            const previewEnd = updateRoadEndFromPointer(pointer) || state.roadEnd;
            if (previewEnd) {
              manager.updateRoadPlacement?.(previewEnd, map);
            }
            updateRoadPreviewFromState(map, pointer);
            manager.confirmPlacement?.(map);
            resetRoadState();
          }
        } else {
          manager.previewPlacement?.({
            type,
            location: pointer,
            map,
          });
          manager.confirmPlacement?.(map);
          resetRoadState();
        }
      } catch (error) {
        resetRoadState();
        setNotification(error?.message || 'Invalid placement');
      } finally {
        window.setTimeout(() => {
          clickLockRef.current = false;
        }, 200);
      }
    };

    // Keep preview updates alive while dragging roads in case event frequency drops.
    const previewLoop = () => {
      if (selectedBuildingRef.current === 'road' && latestPointerRef.current) {
        updateRoadPreviewFromState(map, latestPointerRef.current);
      }
      loopRef.current = requestAnimationFrame(previewLoop);
    };

    const onMouseUp = () => {
      zonePaintDraggingRef.current = false;
      lastPaintCellRef.current = '';
    };

    const onKeyDown = (e) => { if (e.key === 'Shift') shiftHeldRef.current = true; };
    const onKeyUp = (e) => { if (e.key === 'Shift') shiftHeldRef.current = false; };

    window.addEventListener('mousemove', onWindowMouseMove, { passive: true, capture: true });
    window.addEventListener('mousedown', onMouseDown, { passive: true, capture: true });
    window.addEventListener('mouseup', onMouseUp, { capture: true });
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    loopRef.current = requestAnimationFrame(previewLoop);

    return () => {
      window.removeEventListener('mousemove', onWindowMouseMove, { capture: true });
      window.removeEventListener('mousedown', onMouseDown, { capture: true });
      window.removeEventListener('mouseup', onMouseUp, { capture: true });
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);

      if (loopRef.current) {
        cancelAnimationFrame(loopRef.current);
        loopRef.current = 0;
      }
      if (pointerMoveRafRef.current) {
        cancelAnimationFrame(pointerMoveRafRef.current);
        pointerMoveRafRef.current = 0;
      }

      latestPointerRef.current = null;
      mapRef.current = null;
      listenersAttachedRef.current = false;
      resetRoadState();

      canvas.style.cursor = previousCursor;
    };
  }, [mapReady, isPlacing, selectedBuilding, setNotification]);

  useEffect(() => {
    if (!buildEngine) return undefined;

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        // ✅ Guarantee state reset before event emission.
        const wasDragging = roadStateRef.current.mode === 'placing-road';
        resetRoadState();
        buildEngine.cancelPreview?.();
        setNotification('Placement cancelled');
      }

      if (event.key.toLowerCase() === 'r') {
        if (selectedBuildingRef.current === 'road') {
          buildEngine.toggleRoadAxisLock?.();
        } else {
          buildEngine.rotateSelected?.();
        }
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

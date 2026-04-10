import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import MapEngine from '../../engines/MapEngine';
import useMapStore from '../../store/useMapStore';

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
  const listenersAttachedRef = useRef(false);
  const raycasterRef = useRef(null);
  const ndcMouseRef = useRef(null);
  const raycastCameraRef = useRef(null);
  const mapPlaneRef = useRef(null);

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

    if (!raycasterRef.current) {
      raycasterRef.current = new THREE.Raycaster();
    }
    if (!ndcMouseRef.current) {
      ndcMouseRef.current = new THREE.Vector2();
    }
    if (!raycastCameraRef.current) {
      const halfW = window.innerWidth / 2;
      const halfH = window.innerHeight / 2;
      const camera = new THREE.OrthographicCamera(-halfW, halfW, halfH, -halfH, 0.1, 10);
      camera.position.set(0, 0, 5);
      camera.lookAt(0, 0, 0);
      camera.updateProjectionMatrix();
      raycastCameraRef.current = camera;
    }
    if (!mapPlaneRef.current) {
      const size = Math.max(window.innerWidth, window.innerHeight) * 4;
      const plane = new THREE.Mesh(
        new THREE.PlaneGeometry(size, size),
        new THREE.MeshBasicMaterial({ visible: false }),
      );
      plane.position.set(0, 0, 0);
      mapPlaneRef.current = plane;
    }

    const camera = raycastCameraRef.current;
    const mapPlane = mapPlaneRef.current;
    const raycaster = raycasterRef.current;
    const ndcMouse = ndcMouseRef.current;

    if (camera) {
      const halfW = window.innerWidth / 2;
      const halfH = window.innerHeight / 2;
      if (
        camera.left !== -halfW
        || camera.right !== halfW
        || camera.top !== halfH
        || camera.bottom !== -halfH
      ) {
        camera.left = -halfW;
        camera.right = halfW;
        camera.top = halfH;
        camera.bottom = -halfH;
        camera.updateProjectionMatrix();
      }
    }

    // NDC conversion for raycasting.
    const clientX = Number.isFinite(event?.clientX) ? event.clientX : null;
    const clientY = Number.isFinite(event?.clientY) ? event.clientY : null;
    if (clientX !== null && clientY !== null && window.innerWidth > 0 && window.innerHeight > 0) {
      ndcMouse.x = (clientX / window.innerWidth) * 2 - 1;
      ndcMouse.y = -(clientY / window.innerHeight) * 2 + 1;
      raycaster.setFromCamera(ndcMouse, camera);
      const intersects = raycaster.intersectObject(mapPlane);
      if (intersects.length > 0) {
        const hit = intersects[0].point;
        const viewportX = hit.x + (window.innerWidth / 2);
        const viewportY = (window.innerHeight / 2) - hit.y;

        const canvas = map.getCanvas?.();
        const rect = canvas?.getBoundingClientRect?.();
        if (rect) {
          const point = {
            x: viewportX - rect.left,
            y: viewportY - rect.top,
          };
          const projected = map.unproject(point);
          if (projected && Number.isFinite(projected.lng) && Number.isFinite(projected.lat)) {
            return {
              lng: projected.lng,
              lat: projected.lat,
              elevation: 0,
            };
          }
        }
      }
    }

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

    // Required drag diagnostics.
    console.log(state.roadStart, state.roadEnd);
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

      if (type === 'road') {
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
      processPointerMove(pointer);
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

        if (type === 'road') {
          const state = roadStateRef.current;
          if (!state.roadStart) {
            state.roadStart = pointer;
            state.roadEnd = pointer;
            state.axisLock = null;
            state.mode = 'placing-road';
            state.isDragging = true;

            manager.startRoadPlacement?.(pointer, map);
            console.log(state.roadStart, state.roadEnd);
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

    window.addEventListener('mousemove', onWindowMouseMove, { passive: true, capture: true });
    window.addEventListener('mousedown', onMouseDown, { passive: true, capture: true });
    loopRef.current = requestAnimationFrame(previewLoop);

    return () => {
      window.removeEventListener('mousemove', onWindowMouseMove, { capture: true });
      window.removeEventListener('mousedown', onMouseDown, { capture: true });

      if (loopRef.current) {
        cancelAnimationFrame(loopRef.current);
        loopRef.current = 0;
      }

      latestPointerRef.current = null;
      mapRef.current = null;
      listenersAttachedRef.current = false;
      if (mapPlaneRef.current) {
        mapPlaneRef.current.geometry?.dispose?.();
        mapPlaneRef.current.material?.dispose?.();
      }
      mapPlaneRef.current = null;
      raycastCameraRef.current = null;
      raycasterRef.current = null;
      ndcMouseRef.current = null;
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
        console.log('[PlacementPreview] Escape pressed, dragging was:', wasDragging);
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

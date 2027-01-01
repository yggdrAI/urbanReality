/**
 * React hook — subscribe to WorldState-driven interaction.
 * Snapshot must be referentially stable unless data changes (React 19).
 */
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import SimulationInteraction from './SimulationInteractionController.js';
import WorldState from './WorldState.js';

let _cachedSnap = null;
let _cachedKey = '';

function interactionCacheKey() {
  const i = WorldState.getSnapshot().simulation.interaction;
  const preview = i.placementPreview;
  return [
    i.mode,
    i.tool || '',
    i.selectedEntityId || '',
    i.selectedEntityType || '',
    i.hoveredEntityId || '',
    preview ? `${preview.type}|${preview.valid}|${preview.location?.lng}|${preview.location?.lat}` : '',
    WorldState.getSnapshot().simulation.running ? '1' : '0',
    SimulationInteraction._ephemeralPreview
      ? `${SimulationInteraction._ephemeralPreview.type}|${SimulationInteraction._ephemeralPreview?.location?.lng}`
      : '',
  ].join('::');
}

function subscribeWorld(cb) {
  const offWorld = WorldState.subscribe(cb);
  const offLocal = SimulationInteraction.subscribe(cb);
  return () => {
    offWorld();
    offLocal();
  };
}

function getInteractionSnapshot() {
  const key = interactionCacheKey();
  if (_cachedSnap && key === _cachedKey) return _cachedSnap;
  _cachedKey = key;
  _cachedSnap = SimulationInteraction.getInteraction();
  return _cachedSnap;
}

export function useSimulationInteraction() {
  const interaction = useSyncExternalStore(
    subscribeWorld,
    getInteractionSnapshot,
    getInteractionSnapshot,
  );

  const enterPlacing = useCallback((tool) => SimulationInteraction.enterPlacing(tool), []);
  const cancel = useCallback(() => SimulationInteraction.cancel(), []);
  const escape = useCallback(() => SimulationInteraction.escape(), []);
  const confirmPlacement = useCallback((opts) => SimulationInteraction.confirmPlacement(opts), []);
  const beginConfirming = useCallback((preview) => SimulationInteraction.beginConfirming(preview), []);
  const selectEntity = useCallback((id, opts) => SimulationInteraction.selectEntity(id, opts), []);
  const clearSelection = useCallback(() => SimulationInteraction.clearSelection(), []);
  const deleteSelected = useCallback(() => SimulationInteraction.deleteSelected(), []);
  const undo = useCallback(() => SimulationInteraction.undo(), []);
  const redo = useCallback(() => SimulationInteraction.redo(), []);
  const paintZone = useCallback((pointer, opts) => SimulationInteraction.paintZone(pointer, opts), []);
  const setEphemeralPreview = useCallback((p) => SimulationInteraction.setEphemeralPreview(p), []);

  const selectedEntity = SimulationInteraction.resolveSelectedEntity();

  return {
    interaction,
    isPlacing: interaction.isPlacing,
    isInspecting: interaction.isInspecting,
    isSimulating: interaction.isSimulating,
    mode: interaction.mode,
    tool: interaction.tool,
    selectedEntityId: interaction.selectedEntityId,
    selectedEntity,
    enterPlacing,
    cancel,
    escape,
    confirmPlacement,
    beginConfirming,
    selectEntity,
    clearSelection,
    deleteSelected,
    undo,
    redo,
    paintZone,
    setEphemeralPreview,
  };
}

/** Lightweight force-refresh helper for non-syncExternalStore consumers */
export function useInteractionRevision() {
  const [n, setN] = useState(0);
  useEffect(() => SimulationInteraction.subscribe(() => setN((x) => x + 1)), []);
  return n;
}

export default useSimulationInteraction;

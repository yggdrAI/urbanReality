/**
 * Global simulation keyboard shortcuts — gated while typing in inputs.
 */
import { useEffect } from 'react';
import SimulationInteraction from './SimulationInteractionController.js';
import WorldState from './WorldState.js';
import { INTERACTION_MODES } from './schema.js';

function isTypingTarget(target) {
  if (!target || !(target instanceof Element)) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  return Boolean(target.closest?.('[contenteditable="true"]'));
}

/**
 * @param {{ buildEngine?: object, enabled?: boolean }} opts
 */
export function useSimulationKeyboard({ buildEngine, enabled = true } = {}) {
  useEffect(() => {
    if (!enabled) return undefined;
    if (buildEngine) {
      SimulationInteraction.setDeps({ buildEngine });
    }

    const onKeyDown = async (event) => {
      if (isTypingTarget(event.target)) return;

      const key = event.key;
      const lower = key.toLowerCase();
      const ctrl = event.ctrlKey || event.metaKey;
      const mode = WorldState.getSnapshot().simulation.interaction.mode;
      const placing = mode === INTERACTION_MODES.PLACING
        || mode === INTERACTION_MODES.POSITIONING
        || mode === INTERACTION_MODES.ROTATING
        || mode === INTERACTION_MODES.CONFIRMING;

      if (key === 'Escape') {
        event.preventDefault();
        await SimulationInteraction.escape();
        return;
      }

      if (lower === 'r' && placing) {
        event.preventDefault();
        const tool = WorldState.getSnapshot().simulation.interaction.tool;
        if (tool === 'road' || tool === 'road_highway' || tool === 'road_arterial') {
          buildEngine?.toggleRoadAxisLock?.();
        } else {
          buildEngine?.rotateSelected?.();
        }
        return;
      }

      if ((key === 'Delete' || key === 'Backspace') && !placing) {
        const selected = WorldState.getSnapshot().simulation.interaction.selectedEntityId;
        if (selected) {
          event.preventDefault();
          await SimulationInteraction.deleteSelected();
        }
        return;
      }

      if (ctrl && lower === 'z' && !event.shiftKey) {
        event.preventDefault();
        await SimulationInteraction.undo();
        return;
      }

      if (ctrl && (lower === 'y' || (lower === 'z' && event.shiftKey))) {
        event.preventDefault();
        await SimulationInteraction.redo();
        return;
      }

      if (key === ' ' || key === 'Spacebar') {
        // Play/pause only outside placement/confirm
        if (placing) return;
        event.preventDefault();
        await SimulationInteraction.toggleSimulationPlay();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [buildEngine, enabled]);
}

export default useSimulationKeyboard;

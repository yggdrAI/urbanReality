/**
 * Map click → select / clear selection when not in placement mode.
 */
import { useEffect } from 'react';
import MapEngine from '../engines/MapEngine.js';
import SimulationInteraction from './SimulationInteractionController.js';
import { INTERACTION_MODES } from './schema.js';
import WorldState from './WorldState.js';

/**
 * @param {{ enabled?: boolean, mapReady?: boolean }} opts
 */
export function useSimMapSelection({ enabled = true, mapReady = true } = {}) {
  useEffect(() => {
    if (!enabled || !mapReady) return undefined;
    const map = MapEngine.getMap();
    if (!map) return undefined;

    const onClick = (e) => {
      if (SimulationInteraction.blocksMapLocationPick()) return;

      const mode = WorldState.getSnapshot().simulation.interaction.mode;
      if (mode === INTERACTION_MODES.SIMULATING) {
        // Read-only: allow inspect, never place
      }

      const lng = e.lngLat?.lng;
      const lat = e.lngLat?.lat;
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) return;

      const hit = SimulationInteraction.hitTestAsset(lng, lat);
      if (hit?.id) {
        SimulationInteraction.selectEntity(hit.id, { type: 'asset', openInspector: true });
        return;
      }

      if (mode === INTERACTION_MODES.INSPECTING || mode === INTERACTION_MODES.SELECTING) {
        SimulationInteraction.clearSelection();
      }
    };

    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
    };
  }, [enabled, mapReady]);
}

export default useSimMapSelection;

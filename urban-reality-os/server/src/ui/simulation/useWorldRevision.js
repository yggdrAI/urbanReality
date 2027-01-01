/**
 * Stable WorldState subscription for React.
 * Never pass getSnapshot() (deepClone) into useSyncExternalStore — it infinite-loops.
 */
import { useSyncExternalStore } from 'react';
import WorldState from '../../simulation/WorldState.js';

function subscribe(cb) {
  return WorldState.subscribe(cb);
}

function getRevision() {
  return WorldState.getRevision?.() || WorldState.getSnapshot().updatedAt;
}

export function useWorldRevision() {
  return useSyncExternalStore(subscribe, getRevision, () => 'ssr');
}

export function useWorldClock() {
  useWorldRevision();
  return WorldState.getSnapshot().simulation?.clock;
}

export function useWorldEvents() {
  useWorldRevision();
  return WorldState.getSnapshot().events || [];
}

export default useWorldRevision;

import { useEffect, useSyncExternalStore } from 'react';
import UrbanIntelligence from '../../../simulation/intelligence/UrbanIntelligence.js';

const subscribe = (fn) => UrbanIntelligence.subscribe(fn);
const getRevision = () => UrbanIntelligence.getRevision();

/**
 * Re-renders on every hub change.
 * `revision` changes on any change (overlay included); `modelRev` only when model inputs change —
 * use `modelRev` as the memo key for engine results so overlay updates cannot loop.
 */
export function useIntel({ start = false } = {}) {
  const revision = useSyncExternalStore(subscribe, getRevision, getRevision);
  useEffect(() => {
    if (start) UrbanIntelligence.start();
  }, [start]);
  return { hub: UrbanIntelligence, revision, modelRev: UrbanIntelligence.getModelRevision() };
}

export default useIntel;

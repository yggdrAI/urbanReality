import { useEffect, useRef } from 'react';
import runtimePerfMonitor from '../core/RuntimePerfMonitor';
import useMapStore from '../store/useMapStore';

function avg(values) {
  if (!values.length) return 0;
  let sum = 0;
  for (let i = 0; i < values.length; i++) sum += values[i];
  return sum / values.length;
}

export default function useAdaptiveLoadManager(enabled = true) {
  const historyRef = useRef([]);
  const cooldownRef = useRef(0);

  useEffect(() => {
    if (!enabled) return undefined;

    const off = runtimePerfMonitor.subscribe((snapshot) => {
      const now = Date.now();
      const hist = historyRef.current;
      hist.push(snapshot.fps);
      if (hist.length > 30) hist.shift();

      if (now < cooldownRef.current || hist.length < 12) return;

      const meanFps = avg(hist);
      const state = useMapStore.getState();

      if (meanFps < 32) {
        state.setQualityLevel?.('low');
        state.setSafeMode?.(true);
        state.setPerfMode?.('ultra-performance');
        state.setLayers?.((prev) => ({
          ...prev,
          flood: false,
          floodDepth: false,
          nasaEvents: false,
        }));
        cooldownRef.current = now + 12000;
        runtimePerfMonitor.addApiTiming('load-manager:degrade-hard', meanFps);
        return;
      }

      if (meanFps < 45) {
        state.setQualityLevel?.('medium');
        state.setSafeMode?.(true);
        state.setPerfMode?.('balanced');
        cooldownRef.current = now + 9000;
        runtimePerfMonitor.addApiTiming('load-manager:degrade-medium', meanFps);
        return;
      }

      if (meanFps > 57 && state.perfMode !== 'quality') {
        state.setQualityLevel?.('high');
        state.setSafeMode?.(false);
        state.setPerfMode?.('quality');
        cooldownRef.current = now + 12000;
        runtimePerfMonitor.addApiTiming('load-manager:recover', meanFps);
      }
    });

    return () => off?.();
  }, [enabled]);
}

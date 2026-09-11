import { useEffect, useMemo, useState } from 'react';
import { useShallow } from 'zustand/react/shallow';
import useMapStore from '../store/useMapStore';
import runtimePerfMonitor from '../core/RuntimePerfMonitor';

export default function usePerformanceTelemetry(enabled = true) {
  const [snapshot, setSnapshot] = useState(() => runtimePerfMonitor.getSnapshot());

  const uiState = useMapStore(
    useShallow((state) => ({
      layers: state.layers,
      activePanel: state.activePanel,
      qualityLevel: state.qualityLevel,
      perfMode: state.perfMode,
      safeMode: state.safeMode,
    }))
  );

  const activeLayers = useMemo(() => {
    const layers = uiState.layers || {};
    let count = 0;
    Object.keys(layers).forEach((key) => {
      if (layers[key]) count += 1;
    });
    return count;
  }, [uiState.layers]);

  useEffect(() => {
    runtimePerfMonitor.setExternalSnapshot({
      activeLayers,
      activePanel: uiState.activePanel,
      trafficEnabled: Boolean(uiState.layers?.traffic),
      floodEnabled: Boolean(uiState.layers?.flood),
      drainageEnabled: Boolean(uiState.layers?.drainage),
      qualityLevel: uiState.qualityLevel,
      perfMode: uiState.perfMode,
      safeMode: uiState.safeMode,
    });
  }, [activeLayers, uiState.activePanel, uiState.layers, uiState.perfMode, uiState.qualityLevel, uiState.safeMode]);

  useEffect(() => {
    if (!enabled) return undefined;
    runtimePerfMonitor.start();
    const off = runtimePerfMonitor.subscribe((next) => {
      setSnapshot(next);
    });
    return () => {
      off?.();
    };
  }, [enabled]);

  return snapshot;
}

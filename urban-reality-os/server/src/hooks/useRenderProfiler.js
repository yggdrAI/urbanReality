import { useEffect, useRef } from 'react';
import runtimePerfMonitor from '../core/RuntimePerfMonitor';

export default function useRenderProfiler(componentName, enabled = true) {
  const mountedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!enabled || !mountedRef.current) return;
    runtimePerfMonitor.recordRender(componentName);
  });
}

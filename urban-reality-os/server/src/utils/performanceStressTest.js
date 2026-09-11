import EventBus from '../core/EventBus';
import useMapStore from '../store/useMapStore';

function createTrafficSnapshot(edgeCount = 10000) {
  const edges = [];
  for (let i = 0; i < edgeCount; i++) {
    const lng = 77 + ((i % 160) * 0.0012);
    const lat = 28 + (Math.floor(i / 160) * 0.0012);
    edges.push({
      id: `stress-edge-${i}`,
      from: `n-${i}`,
      to: `n-${i + 1}`,
      source: [lng, lat],
      target: [lng + 0.0008, lat + 0.0008],
      speedLimit: 12,
      avgSpeed: 4 + ((i % 8) * 1.3),
      trafficLoad: (i % 100) / 100,
      density: (i % 40) * 0.4,
    });
  }

  return {
    graph: {
      nodes: [],
      edges,
    },
    vehicles: [],
    metrics: {
      congestion: 0.62,
      averageSpeedKph: 21.3,
      vehicleDensity: 2.1,
      dataHealth: {
        status: 'warn',
        message: 'stress test synthetic feed',
        mapEdges: edgeCount,
        customEdges: 0,
      },
    },
  };
}

export function runPerformanceStressTest({ durationMs = 20000, edgeCount = 10000 } = {}) {
  const snapshot = createTrafficSnapshot(edgeCount);
  const startedAt = performance.now();
  const state = useMapStore.getState();

  state.setLayers?.((prev) => ({
    ...prev,
    traffic: true,
    flood: true,
    drainage: true,
  }));

  let frame = 0;
  let raf = 0;

  const tick = () => {
    frame += 1;

    // Emit synthetic high-volume map payloads.
    EventBus.emit('traffic:updated', snapshot);

    if (frame % 8 === 0) {
      EventBus.emit('drainage:updated', {
        metrics: {
          floodRisk: 0.55,
          blockedEdges: 200,
          maxDepth: 0.35,
          avgDepth: 0.11,
        },
        riskPoints: { type: 'FeatureCollection', features: [] },
        overflowPoints: { type: 'FeatureCollection', features: [] },
        drains: { type: 'FeatureCollection', features: [] },
        nodes: { type: 'FeatureCollection', features: [] },
        suggestions: [],
        blockageEdgeIds: [],
      });
    }

    if ((performance.now() - startedAt) < durationMs) {
      raf = requestAnimationFrame(tick);
    }
  };

  raf = requestAnimationFrame(tick);

  return () => {
    if (raf) cancelAnimationFrame(raf);
  };
}

export function installStressTestGlobals() {
  if (typeof window === 'undefined') return;
  window.__UR_PERF_STRESS__ = {
    start: runPerformanceStressTest,
  };
}

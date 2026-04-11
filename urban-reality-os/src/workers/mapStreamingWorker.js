const cache = new Map();

function keyFor(cameraState) {
  return [
    Math.round((cameraState?.lng || 0) * 1000),
    Math.round((cameraState?.lat || 0) * 1000),
    Math.round((cameraState?.zoom || 0) * 10),
    Math.round((cameraState?.bearing || 0) * 10),
    Math.round((cameraState?.pitch || 0) * 10),
  ].join(':');
}

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function predictViewport(cameraState = {}) {
  const velocity = Number(cameraState.velocity || 0);
  const direction = Number(cameraState.direction || 0);
  const zoom = Number(cameraState.zoom || 0);
  const lng = Number(cameraState.lng || 0);
  const lat = Number(cameraState.lat || 0);

  const scale = clamp(0.0015 + (velocity * 0.0008) + (zoom > 16 ? 0.0004 : 0), 0.0007, 0.01);
  const predictedLng = lng + (Math.cos(direction) * scale);
  const predictedLat = lat + (Math.sin(direction) * scale);

  return {
    lng: predictedLng,
    lat: predictedLat,
    zoom: zoom,
    zoomBias: zoom < 10 ? 0.5 : zoom > 16 ? -0.2 : 0,
    velocity,
    direction,
  };
}

function buildPrefetchPoints(prediction) {
  const radius = prediction.zoom > 15 ? 0.006 : prediction.zoom > 12 ? 0.014 : 0.03;
  return [
    { lng: prediction.lng, lat: prediction.lat },
    { lng: prediction.lng + radius, lat: prediction.lat },
    { lng: prediction.lng - radius, lat: prediction.lat },
    { lng: prediction.lng, lat: prediction.lat + radius },
    { lng: prediction.lng, lat: prediction.lat - radius },
  ];
}

self.onmessage = (event) => {
  const { type, payload } = event.data || {};
  if (type !== 'predict') return;

  const cameraState = payload || {};
  const cacheKey = keyFor(cameraState);
  if (cache.has(cacheKey)) {
    self.postMessage({ type: 'prediction', payload: cache.get(cacheKey) });
    return;
  }

  const prediction = predictViewport(cameraState);
  const next = {
    prediction,
    prefetchPoints: buildPrefetchPoints(prediction),
    simplification: prediction.zoom > 16 ? 'full' : prediction.zoom > 13 ? 'medium' : 'low',
    ts: Date.now(),
  };
  cache.set(cacheKey, next);
  if (cache.size > 48) {
    const first = cache.keys().next();
    if (!first.done) cache.delete(first.value);
  }

  self.postMessage({ type: 'prediction', payload: next });
};

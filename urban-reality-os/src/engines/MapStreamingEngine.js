import runtimePerfMonitor from '../core/RuntimePerfMonitor';
import MapEngine from './MapEngine';
import DataEngine from './DataEngine';
import PerformanceManager from '../core/PerformanceManager';
import { createLogger } from '../core/Logger';
import { throttleRAF } from '../utils/cache';

const log = createLogger('MapStreamingEngine');
const WORKER_TIMEOUT_MS = 250;

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

function distanceLngLat(a, b) {
  const dx = (a.lng || 0) - (b.lng || 0);
  const dy = (a.lat || 0) - (b.lat || 0);
  return Math.sqrt((dx * dx) + (dy * dy));
}

class MapStreamingEngine {
  constructor() {
    this._map = null;
    this._worker = null;
    this._inflight = new Map();
    this._cache = new Map();
    this._listeners = [];
    this._cameraHistory = [];
    this._lastPrediction = null;
    this._qualityState = 'high';
    this._moveHandler = null;
    this._moveEndHandler = null;
    this._idleHandler = null;
    this._throttledPrefetch = throttleRAF((state) => this._requestPrediction(state));
  }

  initialize(map) {
    if (!map || this._map === map) return this;
    this.destroy();
    this._map = map;

    this._ensureWorker();
    this._bindMap();
    runtimePerfMonitor.subscribe((snapshot) => {
      this._applyAdaptiveQuality(snapshot?.fps || 60);
    });

    this._requestPrediction(this._snapshotCamera());
    return this;
  }

  destroy() {
    this._listeners.forEach((off) => off?.());
    this._listeners = [];
    if (this._worker) {
      this._worker.terminate();
      this._worker = null;
    }
    this._inflight.forEach((item) => item.controller.abort());
    this._inflight.clear();
    this._cache.clear();
    this._cameraHistory = [];
    this._lastPrediction = null;
    this._map = null;
    this._qualityState = 'high';
  }

  _ensureWorker() {
    if (this._worker || typeof Worker === 'undefined') return;
    this._worker = new Worker(new URL('../workers/mapStreamingWorker.js', import.meta.url), { type: 'module' });
    this._worker.onmessage = (event) => {
      const { type, payload } = event.data || {};
      if (type !== 'prediction' || !payload) return;
      this._lastPrediction = payload;
      this._cachePrediction(payload);
      this._prefetchPrediction(payload);
    };
  }

  _bindMap() {
    if (!this._map) return;

    this._moveHandler = () => {
      const state = this._snapshotCamera();
      this._cameraHistory.push(state);
      if (this._cameraHistory.length > 10) this._cameraHistory.shift();
      this._throttledPrefetch(state);
    };

    this._moveEndHandler = () => {
      const state = this._snapshotCamera();
      this._requestPrediction(state);
    };

    this._idleHandler = () => {
      const state = this._snapshotCamera();
      this._requestPrediction(state);
    };

    this._map.on('move', this._moveHandler);
    this._map.on('moveend', this._moveEndHandler);
    this._map.on('idle', this._idleHandler);

    this._listeners.push(() => this._map?.off('move', this._moveHandler));
    this._listeners.push(() => this._map?.off('moveend', this._moveEndHandler));
    this._listeners.push(() => this._map?.off('idle', this._idleHandler));
  }

  _snapshotCamera() {
    if (!this._map) return null;
    const center = this._map.getCenter();
    const last = this._cameraHistory[this._cameraHistory.length - 1];
    let velocity = 0;
    let direction = 0;

    if (last) {
      const delta = distanceLngLat(center, last);
      velocity = clamp(delta * 8500, 0, 2);
      direction = Math.atan2(center.lat - last.lat, center.lng - last.lng);
    }

    return {
      lng: center.lng,
      lat: center.lat,
      zoom: this._map.getZoom(),
      bearing: this._map.getBearing(),
      pitch: this._map.getPitch(),
      velocity,
      direction,
      bounds: this._map.getBounds?.()?.toArray?.() || null,
    };
  }

  _requestPrediction(cameraState) {
    if (!this._worker || !cameraState) return;
    const key = this._cameraKey(cameraState);
    if (this._cache.has(key)) return;

    const existing = this._inflight.get(key);
    if (existing) return existing.promise;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), WORKER_TIMEOUT_MS);
    const promise = new Promise((resolve) => {
      const onMessage = (event) => {
        if (event.data?.type !== 'prediction') return;
        this._worker.removeEventListener('message', onMessage);
        clearTimeout(timeoutId);
        this._inflight.delete(key);
        resolve(event.data.payload);
      };
      this._worker.addEventListener('message', onMessage);
      this._worker.postMessage({ type: 'predict', payload: cameraState, key }, []);
    }).catch(() => null);

    this._inflight.set(key, { controller, promise });
    return promise;
  }

  _prefetchPrediction(payload) {
    const points = payload?.prefetchPoints || [];
    if (!points.length) return;
    for (const point of points) {
      DataEngine.fetchRealtimeGeoForLocation(point.lat, point.lng, { debounceMs: 120 }).catch(() => null);
    }
  }

  _cachePrediction(payload) {
    const key = payload?.prediction ? this._cameraKey(payload.prediction) : null;
    if (!key) return;
    this._cache.set(key, payload);
    if (this._cache.size > 64) {
      const first = this._cache.keys().next();
      if (!first.done) this._cache.delete(first.value);
    }
  }

  _cameraKey(state) {
    return [
      Math.round((state?.lng || 0) * 1000),
      Math.round((state?.lat || 0) * 1000),
      Math.round((state?.zoom || 0) * 10),
      Math.round((state?.bearing || 0) * 10),
      Math.round((state?.pitch || 0) * 10),
    ].join(':');
  }

  _applyAdaptiveQuality(fps) {
    if (!this._map) return;
    const next = fps < 40 ? 'low' : fps < 55 ? 'medium' : 'high';
    if (next === this._qualityState) return;
    this._qualityState = next;
    MapEngine.setStreamingQuality(next);
    PerformanceManager.setSafeMode(fps < 45);
    log.info(`Streaming quality -> ${next} (${fps} fps)`);
  }
}

export default new MapStreamingEngine();

import DataEngine from '../engines/DataEngine';

const MAX_EVENTS = 220;
const MAX_LONG_TASKS = 120;
const MAX_RENDER_COMPONENTS = 160;

function pushRing(arr, item, max) {
  const next = arr.length >= max ? arr.slice(1) : arr.slice();
  next.push(item);
  return next;
}

class RuntimePerfMonitor {
  constructor() {
    this._started = false;
    this._listeners = new Set();
    this._observers = [];
    this._raf = 0;
    this._lastTs = 0;
    this._frames = [];
    this._external = {
      activeLayers: 0,
      activePanel: null,
      trafficEnabled: false,
      floodEnabled: false,
      drainageEnabled: false,
    };

    this._renderCounts = new Map();

    this._state = {
      fps: 60,
      frameTimeMs: 16.67,
      droppedFrames: 0,
      jankEvents: 0,
      cpuUsagePct: 0,
      longTaskCount: 0,
      longTasks: [],
      memoryMB: null,
      memoryTotalMB: null,
      memorySpikeMB: 0,
      apiLatencyMs: 0,
      pendingApiRequests: 0,
      activeLayers: 0,
      activePanel: null,
      renderCounts: {},
      timestamp: Date.now(),
      events: [],
    };

    this._boundTick = this._tick.bind(this);
  }

  start() {
    if (this._started || typeof window === 'undefined' || typeof performance === 'undefined') return;
    this._started = true;
    this._lastTs = performance.now();
    this._installObservers();
    this._raf = requestAnimationFrame(this._boundTick);
    this._appendEvent('monitor:start', { ok: true });
  }

  stop() {
    if (!this._started) return;
    this._started = false;
    if (this._raf) cancelAnimationFrame(this._raf);
    this._raf = 0;
    this._observers.forEach((observer) => {
      try {
        observer.disconnect();
      } catch (_) {}
    });
    this._observers = [];
    this._appendEvent('monitor:stop', { ok: true });
    this._emit();
  }

  subscribe(cb) {
    this._listeners.add(cb);
    cb(this.getSnapshot());
    return () => this._listeners.delete(cb);
  }

  mark(name) {
    try {
      performance.mark(name);
    } catch (_) {}
  }

  measure(name, startMark, endMark) {
    try {
      performance.measure(name, startMark, endMark);
    } catch (_) {}
  }

  recordRender(componentName) {
    if (!componentName) return;
    const next = (this._renderCounts.get(componentName) || 0) + 1;
    this._renderCounts.set(componentName, next);
    if (this._renderCounts.size > MAX_RENDER_COMPONENTS) {
      const first = this._renderCounts.keys().next();
      if (!first.done) this._renderCounts.delete(first.value);
    }
  }

  setExternalSnapshot(next = {}) {
    this._external = {
      ...this._external,
      ...next,
    };
  }

  addApiTiming(label, durationMs) {
    if (!Number.isFinite(durationMs)) return;
    this._appendEvent('api:timing', {
      label: label || 'request',
      durationMs: Math.round(durationMs * 100) / 100,
    });
  }

  getSnapshot() {
    return {
      ...this._state,
      renderCounts: { ...this._state.renderCounts },
      longTasks: this._state.longTasks.slice(),
      events: this._state.events.slice(),
    };
  }

  _installObservers() {
    if (typeof PerformanceObserver === 'undefined') return;

    const tryObserve = (entryTypes, handler) => {
      try {
        const observer = new PerformanceObserver((list) => {
          const entries = list.getEntries();
          if (entries.length) handler(entries);
        });
        observer.observe({ entryTypes });
        this._observers.push(observer);
      } catch (_) {}
    };

    tryObserve(['longtask'], (entries) => {
      for (const entry of entries) {
        const item = {
          name: entry.name || 'longtask',
          startTime: Math.round(entry.startTime),
          duration: Math.round(entry.duration * 100) / 100,
        };
        this._state.longTasks = pushRing(this._state.longTasks, item, MAX_LONG_TASKS);
        this._state.longTaskCount += 1;
        this._appendEvent('longtask', item);
      }
      this._emit();
    });

    tryObserve(['measure'], (entries) => {
      for (const entry of entries) {
        this._appendEvent('measure', {
          name: entry.name,
          duration: Math.round(entry.duration * 100) / 100,
        });
      }
      this._emit();
    });
  }

  _tick(ts) {
    if (!this._started) return;

    const delta = ts - this._lastTs;
    this._lastTs = ts;

    if (Number.isFinite(delta) && delta > 0) {
      this._frames = pushRing(this._frames, delta, 90);
      if (delta > 19) this._state.droppedFrames += 1;
      if (delta > 24) this._state.jankEvents += 1;
    }

    let avg = 16.67;
    if (this._frames.length) {
      let sum = 0;
      for (let i = 0; i < this._frames.length; i++) sum += this._frames[i];
      avg = sum / this._frames.length;
    }

    this._state.frameTimeMs = Math.round(avg * 100) / 100;
    this._state.fps = Math.max(1, Math.round(1000 / Math.max(avg, 1)));
    this._state.cpuUsagePct = Math.max(1, Math.min(100, Math.round((avg / 16.67) * 100)));

    const perfMem = performance?.memory;
    if (perfMem) {
      const used = perfMem.usedJSHeapSize / 1048576;
      const total = perfMem.totalJSHeapSize / 1048576;
      const prev = this._state.memoryMB;
      this._state.memoryMB = Math.round(used * 10) / 10;
      this._state.memoryTotalMB = Math.round(total * 10) / 10;
      if (Number.isFinite(prev)) {
        const spike = used - prev;
        if (spike > this._state.memorySpikeMB) {
          this._state.memorySpikeMB = Math.round(spike * 10) / 10;
        }
      }
    }

    const dataStats = DataEngine.getStats?.() || {};
    this._state.apiLatencyMs = Math.round(Number(dataStats.avgResponseTime || 0));
    this._state.pendingApiRequests = Number(dataStats.pendingRequests || 0);

    const counts = {};
    this._renderCounts.forEach((value, key) => {
      counts[key] = value;
    });

    this._state.renderCounts = counts;
    this._state.activeLayers = Number(this._external.activeLayers || 0);
    this._state.activePanel = this._external.activePanel || null;
    this._state.timestamp = Date.now();

    this._emit();
    this._raf = requestAnimationFrame(this._boundTick);
  }

  _appendEvent(type, payload) {
    this._state.events = pushRing(this._state.events, {
      type,
      ts: Date.now(),
      payload,
    }, MAX_EVENTS);
  }

  _emit() {
    const snapshot = this.getSnapshot();
    for (const listener of this._listeners) {
      try {
        listener(snapshot);
      } catch (_) {}
    }
  }
}

const runtimePerfMonitor = new RuntimePerfMonitor();

export default runtimePerfMonitor;

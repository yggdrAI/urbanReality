import test from 'node:test';
import assert from 'node:assert/strict';
import { attachCameraPreloader, shouldPreload, detachCameraPreloader } from './CameraPreloader.js';

function fakeMap() {
  const handlers = {};
  const proto = {
    flyTo(o) { this.calls.push(['flyTo', o]); return this; },
    easeTo(o, e) { this.calls.push(['easeTo', o, e]); return this; },
    panTo(c, o, e) { this.calls.push(['panTo', c, o, e]); return this; },
    zoomTo(z, o, e) { this.calls.push(['zoomTo', z, o, e]); return this; },
  };
  const map = Object.create(proto);
  Object.assign(map, {
    calls: [],
    on(ev, fn) { (handlers[ev] ||= []).push(fn); },
    off(ev, fn) { handlers[ev] = (handlers[ev] || []).filter((f) => f !== fn); },
    once(ev, fn) { const w = (...a) => { this.off(ev, w); fn(...a); }; this.on(ev, w); },
    fire(ev) { (handlers[ev] || []).slice().forEach((f) => f({})); },
    getZoom: () => 14,
    getCanvas: () => ({ clientWidth: 1000, clientHeight: 800 }),
    // crude projection: 1 degree = 10000 px around Delhi
    project: ({ lng, lat }) => ({ x: 500 + (lng - 77.2) * 10000, y: 400 - (lat - 28.6) * 10000 }),
    style: { tileManagers: {} },
  });
  return map;
}

test('wraps only flyTo; drag/scroll/keyboard camera methods stay untouched', async () => {
  const map = fakeMap();
  attachCameraPreloader(map);
  map.fire('idle');
  await new Promise((r) => setTimeout(r, 50));
  assert.ok(Object.prototype.hasOwnProperty.call(map, 'flyTo'), 'flyTo wrapped');
  for (const m of ['easeTo', 'panTo', 'zoomTo']) {
    assert.ok(!Object.prototype.hasOwnProperty.call(map, m), `${m} restored to MapLibre's own`);
  }
  // zoomTo keeps its (zoom, options, eventData) signature and stays synchronous
  assert.equal(map.zoomTo(15, { duration: 300 }, { originalEvent: 1 }), map);
  assert.deepEqual(map.calls.at(-1), ['zoomTo', 15, { duration: 300 }, { originalEvent: 1 }]);
  // flyTo still returns the map synchronously and starts the flight at once
  assert.equal(map.flyTo({ center: [77.9, 28.9], zoom: 15 }), map);
  assert.equal(map.calls.at(-1)[0], 'flyTo');
  detachCameraPreloader(map);
  assert.ok(!Object.prototype.hasOwnProperty.call(map, 'flyTo'));
});

test('preloads long flights only', async () => {
  const map = fakeMap();
  attachCameraPreloader(map);
  map.fire('idle');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(shouldPreload(map, { center: [77.2005, 28.6005], zoom: 14.2 }), false, 'short hop');
  assert.equal(shouldPreload(map, { center: [77.9, 28.9], zoom: 14 }), true, 'far away');
  assert.equal(shouldPreload(map, { center: [77.2, 28.6], zoom: 11 }), true, 'big zoom change');
  assert.equal(shouldPreload(map, { center: [77.9, 28.9], animate: false }), false, 'no animation');
  detachCameraPreloader(map);
});

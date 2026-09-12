/**
 * Lightweight unit checks for AQI forecast adapter helpers (no network).
 * Run: node --test src/adapters/aqiForecastAdapter.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  nearestAqiStation,
  safeAqiNumber,
  DEFAULT_AQI_STATION_ID,
  AQI_FORECAST_KEY_HORIZONS,
} from './aqiForecastAdapter.js';

test('safeAqiNumber rejects NaN/Infinity/undefined', () => {
  assert.equal(safeAqiNumber(undefined), null);
  assert.equal(safeAqiNumber(null), null);
  assert.equal(safeAqiNumber(Number.NaN), null);
  assert.equal(safeAqiNumber(Number.POSITIVE_INFINITY), null);
  assert.equal(safeAqiNumber('448.8'), 448.8);
  assert.equal(safeAqiNumber(42), 42);
});

test('nearestAqiStation finds DEL_AV near Anand Vihar', () => {
  const stations = [
    { id: 'DEL_AV', name: 'Anand Vihar', latitude: 28.6469, longitude: 77.316 },
    { id: 'DEL_ITO', name: 'ITO', latitude: 28.6317, longitude: 77.2494 },
  ];
  const hit = nearestAqiStation(28.65, 77.32, stations, 25);
  assert.equal(hit.id, 'DEL_AV');
  assert.ok(hit.distanceKm < 5);
});

test('defaults and horizons', () => {
  assert.equal(DEFAULT_AQI_STATION_ID, 'DEL_AV');
  assert.deepEqual(AQI_FORECAST_KEY_HORIZONS, [1, 6, 12, 24]);
});

/**
 * Unit tests for client-side H3 AQI aggregation.
 * Run: node --test server/src/utils/h3AqiSurface.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  aggregateStationsToH3,
  aqiCssToRgba,
  extractStationPm25,
  formatHorizonLabel,
  surfaceToH3Cells,
} from './h3AqiSurface.js';

const STATIONS = [
  {
    station_id: 'DEL_A',
    name: 'A',
    latitude: 28.65,
    longitude: 77.22,
    current_aqi: 100,
    forecasts: { h24: { predicted_aqi: 220 } },
    pollutants: { pm25: 80 },
  },
  {
    station_id: 'DEL_B',
    name: 'B',
    latitude: 28.651,
    longitude: 77.221,
    current_aqi: 200,
    forecasts: { h24: { predicted_aqi: 240 } },
  },
  {
    station_id: 'BAD_COORDS',
    name: 'Bad',
    latitude: 'nope',
    longitude: 77,
    current_aqi: 300,
  },
  {
    station_id: 'NO_AQI',
    name: 'Empty',
    latitude: 28.7,
    longitude: 77.3,
    current_aqi: null,
  },
];

test('aqiCssToRgba parses CPCB greens', () => {
  assert.deepEqual(aqiCssToRgba('#22c55e', 100), [34, 197, 94, 100]);
  assert.deepEqual(aqiCssToRgba('bad', 50)[3], 50);
});

test('extractStationPm25 only when present', () => {
  assert.equal(extractStationPm25({ pollutants: { pm25: 42 } }), 42);
  assert.equal(extractStationPm25({ current_aqi: 100 }), null);
});

test('formatHorizonLabel', () => {
  assert.equal(formatHorizonLabel('current'), 'NOW');
  assert.equal(formatHorizonLabel(24), '+24h');
});

test('aggregateStationsToH3 means AQI and ignores invalid rows', () => {
  const cells = aggregateStationsToH3(STATIONS, 'current', { resolution: 8 });
  assert.ok(cells.length >= 1);
  const withTwo = cells.find((c) => c.stationCount >= 2);
  assert.ok(withTwo, 'nearby stations should share an H3 cell at res 8');
  assert.equal(withTwo.aqi, 150);
  assert.equal(withTwo.pm25, 80);
  assert.ok(withTwo.polygon.length >= 6);
  assert.equal(withTwo.category, 'Moderately Polluted');
});

test('aggregateStationsToH3 follows horizon forecasts', () => {
  const now = aggregateStationsToH3(STATIONS, 'current', { resolution: 8 });
  const h24 = aggregateStationsToH3(STATIONS, 24, { resolution: 8 });
  const nowCell = now.find((c) => c.stationCount >= 2);
  const futCell = h24.find((c) => c.stationCount >= 2);
  assert.ok(nowCell && futCell);
  assert.ok(futCell.aqi > nowCell.aqi);
  assert.equal(futCell.aqi, 230);
});

test('surfaceToH3Cells empty-safe', () => {
  assert.deepEqual(surfaceToH3Cells(null, 'current'), []);
  assert.deepEqual(surfaceToH3Cells({ stations: [] }, 6), []);
});

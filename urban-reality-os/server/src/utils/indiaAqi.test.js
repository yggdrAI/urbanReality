import test from 'node:test';
import assert from 'node:assert/strict';
import { subIndex, indiaAqi } from './indiaAqi.js';

test('CPCB PM2.5 sub-index band edges', () => {
  assert.equal(subIndex('pm25', 30), 50);
  assert.equal(subIndex('pm25', 60), 100);
  assert.equal(subIndex('pm25', 90), 200);
  assert.equal(subIndex('pm25', 250), 400);
  assert.equal(subIndex('pm25', 900), 500);
});
test('AQI is the worse of PM2.5 and PM10', () => {
  assert.equal(indiaAqi({ pm25: 45, pm10: 300 }), 250);
  assert.equal(indiaAqi({}), null);
});

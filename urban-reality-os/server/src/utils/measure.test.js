import test from 'node:test';
import assert from 'node:assert/strict';
import { measureFeature, formatLength, formatArea } from './measure.js';

test('line length along a meridian is ~111.2 km per degree', () => {
  const m = measureFeature({ geometry: { type: 'LineString', coordinates: [[77.2, 28], [77.2, 29]] } });
  assert.equal(m.kind, 'line');
  assert.ok(Math.abs(m.length - 111195) < 50, `got ${m.length}`);
  assert.equal(formatLength(m.length), '111.2 km');
});

test('area of a ~1 km square near Delhi', () => {
  const d = 0.009; // ~1 km in latitude
  const dx = d / Math.cos((28.6 * Math.PI) / 180);
  const ring = [[77.2, 28.6], [77.2 + dx, 28.6], [77.2 + dx, 28.6 + d], [77.2, 28.6 + d], [77.2, 28.6]];
  const m = measureFeature({ geometry: { type: 'Polygon', coordinates: [ring] } });
  assert.equal(m.kind, 'area');
  assert.ok(Math.abs(m.area - 1e6) / 1e6 < 0.02, `got ${m.area}`);
  assert.ok(Math.abs(m.perimeter - 4000) < 60, `got ${m.perimeter}`);
});

test('format helpers pick sensible units', () => {
  assert.equal(formatLength(842), '842 m');
  assert.equal(formatArea(850), '850 m²');
  assert.equal(formatArea(25000), '2.50 ha');
  assert.equal(formatArea(3.4e6), '3.40 km²');
});

// ================================================
// Node built-in test runner: node --test src/utils/urbanIntelligence.test.js
// ================================================
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  safeNumber,
  clamp100,
  normalizeValue,
  parseRiskNumeric01,
  estimateRegionalMetrics,
  deriveDataConfidence,
  isLikelyIndia,
  SpatialCache,
} from './urbanIntelligence.js';

describe('safeNumber', () => {
  it('replaces NaN and non-finite with fallback', () => {
    assert.equal(safeNumber(NaN, 3), 3);
    assert.equal(safeNumber(undefined, 1), 1);
    assert.equal(safeNumber('12.5', 0), 12.5);
  });
});

describe('parseRiskNumeric01', () => {
  it('parses numeric and legacy emoji labels', () => {
    assert.equal(parseRiskNumeric01(0.4), 0.4);
    assert.equal(parseRiskNumeric01(40), 0.4);
    assert.ok(Math.abs(parseRiskNumeric01('Low 🟡') - 0.22) < 0.01);
    assert.ok(parseRiskNumeric01('Moderate 🟠') > 0.4);
    assert.ok(parseRiskNumeric01('Severe 🔴') > 0.6);
  });
});

describe('India click spots', () => {
  it('Delhi is in India bounds', () => {
    assert.equal(isLikelyIndia(28.6139, 77.209), true);
  });
  it('Mumbai gets elevated coastal flood prior', () => {
    const m = estimateRegionalMetrics(19.076, 72.8777);
    assert.ok(m.coastalFlood01 > 0.3);
  });
  it('Leh is in India with high elevation prior', () => {
    assert.equal(isLikelyIndia(34.1526, 77.5771), true);
    const m = estimateRegionalMetrics(34.1526, 77.5771);
    assert.ok(m.elevationPriorM > 100);
  });
  it('rural Bihar band gets ruralSparse signal', () => {
    const m = estimateRegionalMetrics(25.6, 85.1);
    assert.ok(m.ruralSparse01 > 0.4);
  });
  it('North-East coarse cell still in India', () => {
    assert.equal(isLikelyIndia(25.5, 91.9), true);
  });
});

describe('deriveDataConfidence', () => {
  it('marks high when most APIs succeed', () => {
    assert.equal(
      deriveDataConfidence({ hadGeocode: true, hadAqi: true, hadRain: true, hadTraffic: true }),
      'high'
    );
  });
  it('estimated when nothing succeeded', () => {
    assert.equal(deriveDataConfidence({}), 'estimated');
  });
});

describe('SpatialCache', () => {
  it('stores and retrieves by rounded key', () => {
    const c = new SpatialCache(5, 60_000);
    c.set(28.6139, 77.209, { x: 1 });
    assert.deepEqual(c.get(28.614, 77.2091), { x: 1 });
  });
});

describe('normalizeValue', () => {
  it('clamps to 0–100', () => {
    assert.equal(normalizeValue(50, 0, 100), 50);
    assert.equal(normalizeValue(200, 0, 100), 100);
    assert.equal(normalizeValue(-10, 0, 100), 0);
  });
});

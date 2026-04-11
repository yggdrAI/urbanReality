import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { calculateImpactModel } from './impactModel.js';

describe('calculateImpactModel', () => {
  it('returns finite 0–1 risk and label (Delhi / Mumbai / Leh style inputs)', () => {
    const cases = [
      { label: 'Delhi-ish', floodRisk: 0.28, aqi: 160, rainfallMm: 2 },
      { label: 'Mumbai-ish', floodRisk: 0.62, aqi: 90, rainfallMm: 14 },
      { label: 'Leh-ish', floodRisk: 0.12, aqi: 35, rainfallMm: 0 },
      { label: 'Bihar rural-ish', floodRisk: 0.45, aqi: 140, rainfallMm: 6 },
      { label: 'NE-ish', floodRisk: 0.5, aqi: 45, rainfallMm: 25 },
    ];
    for (const c of cases) {
      const out = calculateImpactModel({
        year: 2030,
        baseYear: 2026,
        populationBase: 1_400_000_000,
        populationGrowthRate: 1.6,
        aqi: c.aqi,
        rainfallMm: c.rainfallMm,
        trafficCongestion: 0.42,
        floodRisk: c.floodRisk,
        worldBank: { gdpPerCapita: { value: 2400 } },
      });
      assert.ok(Number.isFinite(out.risk), `${c.label} risk finite`);
      assert.ok(out.risk >= 0 && out.risk <= 1, `${c.label} risk range`);
      assert.ok(typeof out.riskLabel === 'string' && out.riskLabel.length > 0, `${c.label} label`);
      assert.ok(Number.isFinite(out.economicLossCr), `${c.label} loss`);
      assert.ok(Number.isFinite(out.peopleAffected), `${c.label} people`);
    }
  });
});

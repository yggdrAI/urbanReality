/**
 * Unit tests for AQI intelligence helpers (no network).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildEnrichedHotspots,
  buildAlertFeed,
  buildPopulationExposureEstimate,
  buildPriorityZones,
  buildSituationRecommendations,
  buildDataHealth,
} from './aqiIntelligence.js';

const surface = {
  stations_total: 3,
  stations_with_current: 3,
  stations_with_forecast: 2,
  forecast_complete: false,
  cpcb_status: 'connected',
  secondary_status: 'connected',
  generated_at: '2026-04-01T10:00:00+05:30',
  stations: [
    {
      station_id: 'DEL_AV',
      name: 'Anand Vihar',
      latitude: 28.65,
      longitude: 77.3,
      current_aqi: 180,
      aqi_category: 'Moderately Polluted',
      forecasts: {
        h6: { predicted_aqi: 240, aqi_category: 'Poor', timestamp: '2026-04-01T16:00:00+05:30' },
        h12: { predicted_aqi: 320, aqi_category: 'Very Poor', timestamp: '2026-04-01T22:00:00+05:30' },
        h24: { predicted_aqi: 280, aqi_category: 'Poor' },
      },
    },
    {
      station_id: 'DEL_RK',
      name: 'RK Puram',
      latitude: 28.56,
      longitude: 77.18,
      current_aqi: 120,
      forecasts: {
        h12: { predicted_aqi: 150 },
      },
    },
    {
      station_id: 'DEL_PB',
      name: 'Punjabi Bagh',
      latitude: 28.67,
      longitude: 77.13,
      current_aqi: 310,
      aqi_category: 'Very Poor',
      forecasts: {
        h6: { predicted_aqi: 330 },
      },
    },
  ],
};

test('buildEnrichedHotspots ranks by severity then AQI', () => {
  const hot = buildEnrichedHotspots(surface, 'current', 5);
  assert.equal(hot[0].id, 'DEL_PB');
  assert.ok(hot[0].severity === 'CRITICAL' || hot[0].aqi >= 300);
  assert.ok(hot.some((h) => h.trendPct != null || h.peak));
});

test('buildAlertFeed creates dynamic alerts from forecasts', () => {
  const alerts = buildAlertFeed(surface);
  assert.ok(alerts.length >= 1);
  assert.ok(alerts.some((a) => a.severity === 'CRITICAL' || a.severity === 'HIGH'));
  assert.ok(!alerts.some((a) => /fake|mock/i.test(a.message)));
});

test('buildPopulationExposureEstimate is labeled ESTIMATED', () => {
  const exp = buildPopulationExposureEstimate(surface, 'current');
  assert.equal(exp.available, true);
  assert.equal(exp.label, 'ESTIMATED');
  assert.ok(exp.note.includes('Equal-share') || exp.note.includes('Not a ward'));
  assert.ok(exp.bands.some((b) => b.id === 'gt300' && b.people > 0));
});

test('buildPriorityZones uses facilities when provided', () => {
  const hot = buildEnrichedHotspots(surface, 'current', 3);
  const zones = buildPriorityZones(hot, {
    schools: [{ lat: 28.65, lon: 77.3 }],
    hospitals: [{ latitude: 28.651, longitude: 77.301 }],
  });
  assert.equal(zones.available, true);
  assert.equal(zones.facilitiesAvailable, true);
  const av = zones.zones.find((z) => z.id === 'DEL_AV');
  assert.ok(av);
  assert.ok(av.nearbySchools >= 1);
  assert.ok(av.nearbyHospitals >= 1);
});

test('buildSituationRecommendations does not invent simulated deltas', () => {
  const hot = buildEnrichedHotspots(surface, 'current', 1)[0];
  const reco = buildSituationRecommendations({
    hotspot: hot,
    peak: hot.peak,
    currentAqi: hot.currentAqi,
    trendPct: 15,
  });
  assert.equal(reco.available, true);
  assert.ok(reco.items.every((i) => i.effectLabel !== 'SIMULATED' || /simulat/i.test(i.expectedEffect)));
  assert.ok(reco.note.includes('not') || reco.note.includes('Simulation'));
});

test('buildDataHealth reflects CPCB status', () => {
  const health = buildDataHealth(surface);
  assert.equal(health.overall, 'HEALTHY');
  assert.equal(health.stationsOnline, 3);
  assert.ok(health.sources.some((s) => s.id === 'cpcb'));
});

/**
 * Unit tests for grounded Gemini helpers (no live API key required).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  executeAqiTool,
  fallbackChat,
  fallbackForecastExplanation,
  fallbackLocationExplanation,
  fallbackPriorityAnalysis,
  fallbackRecommendations,
  validateChatResponse,
  validateForecastExplanation,
  validateLocationExplanation,
  validatePriorityAnalysis,
  validateRecommendations,
} from '../../services/aqiGeminiGrounding.js';
import { buildAqiDecisionContext } from '../adapters/aqiDecisionContext.js';

test('validateLocationExplanation accepts grounded payload', () => {
  const v = validateLocationExplanation({
    summary: 'PM2.5 associations are elevated.',
    primary_drivers: ['PM2.5'],
    secondary_drivers: ['Low wind'],
    meteorological_effect: 'Weak winds may limit dispersion.',
    recent_trend_interpretation: 'Rising',
    forecast_interpretation: 'Elevated AQI may persist',
    uncertainty: 'Conformal band available',
    recommended_actions: ['Limit outdoor exertion'],
  });
  assert.equal(v.grounded, true);
  assert.equal(v.primary_drivers[0], 'PM2.5');
});

test('validateLocationExplanation rejects incomplete payload', () => {
  assert.equal(validateLocationExplanation({ summary: 'x' }), null);
});

test('validateForecastExplanation works', () => {
  const v = validateForecastExplanation({
    summary: 'Deterioration expected',
    expected_direction: 'up',
    contributing_factors: ['PM2.5'],
    uncertainty: 'band 200-280',
  });
  assert.ok(v.summary);
});

test('validateRecommendations requires role', () => {
  assert.equal(validateRecommendations({ role: 'HACKER', items: [] }), null);
  const v = validateRecommendations({
    role: 'CITIZEN',
    headline: 'Advisory',
    items: [{ title: 'Stay indoors', detail: 'AQI elevated' }],
  });
  assert.equal(v.role, 'CITIZEN');
});

test('validatePriorityAnalysis only allows known labels', () => {
  assert.equal(validatePriorityAnalysis({ priority: 'EXTREME', why_this_zone_matters: 'x' }), null);
  const v = validatePriorityAnalysis({
    priority: 'HIGH',
    why_this_zone_matters: 'High AQI near schools',
    recommended_authority_action: ['Deploy monitoring'],
  });
  assert.equal(v.priority, 'HIGH');
});

test('validateChatResponse works', () => {
  const v = validateChatResponse({ answer: 'Based on supplied AQI…', bullets: ['a'] });
  assert.match(v.answer, /AQI/);
});

test('fallbacks never invent numeric AQI when missing', () => {
  const loc = fallbackLocationExplanation({});
  assert.match(loc.summary, /unavailable|incomplete/i);
  const fc = fallbackForecastExplanation({});
  assert.match(fc.summary, /unavailable/i);
  const chat = fallbackChat({}, 'Why is it bad?');
  assert.match(chat.answer, /unavailable/i);
});

test('fallbackPriorityAnalysis echoes deterministic priority', () => {
  const v = fallbackPriorityAnalysis({
    priority: { zones: [{ priority: 'CRITICAL', score: 6.2, why: ['AQI 420'] }] },
  });
  assert.equal(v.priority, 'CRITICAL');
  assert.equal(v.score_echo, 6.2);
});

test('fallbackRecommendations keeps role', () => {
  const v = fallbackRecommendations({}, 'EMERGENCY_RESPONSE');
  assert.equal(v.role, 'EMERGENCY_RESPONSE');
  assert.ok(v.items.length);
});

test('executeAqiTool rejects disallowed tools', async () => {
  const r = await executeAqiTool('rm_rf', {});
  assert.equal(r.error, 'tool_not_allowed');
});

test('executeAqiTool rejects invalid station ids', async () => {
  const r = await executeAqiTool('get_current_aqi', { station: '../etc/passwd' });
  assert.equal(r.error, 'invalid_station');
});

test('executeAqiTool unwraps forecast list by station id (no empty series)', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify([
        {
          station: 'DEL_BAW',
          forecast_generated_at: 't0',
          forecasts: [
            { forecast_hour: 12, predicted_aqi: 222, lower_bound: 200, upper_bound: 250, timestamp: 't12' },
          ],
        },
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  try {
    const fc = await executeAqiTool('get_forecast', { station: 'DEL_BAW', horizon: 12 });
    assert.equal(fc.station_id, 'DEL_BAW');
    assert.equal(fc.points.length, 1);
    assert.equal(fc.points[0].predicted_aqi, 222);

    const miss = await executeAqiTool('get_forecast', { station: 'DEL_LOD', horizon: 12 });
    assert.equal(miss.error, 'station_forecast_missing');

    const interval = await executeAqiTool('get_prediction_interval', { station: 'DEL_BAW', horizon: 12 });
    assert.equal(interval.predicted_aqi, 222);
    assert.equal(interval.lower_bound, 200);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('buildAqiDecisionContext marks exposure as estimated', () => {
  const ctx = buildAqiDecisionContext({
    view: { stationId: 'DEL_AV', stationName: 'Anand Vihar', currentAqi: 280, aqiCategory: 'Poor' },
    surface: {
      stations: [
        { station_id: 'DEL_AV', name: 'Anand Vihar', current_aqi: 280, aqi_category: 'Poor' },
      ],
      stations_total: 1,
      stations_with_current: 1,
      cpcb_status: 'connected',
    },
    horizon: 'current',
  });
  assert.equal(ctx.schema_version, 1);
  assert.equal(ctx.current.aqi, 280);
  assert.equal(ctx.exposure.estimated, true);
  assert.ok(Array.isArray(ctx.disclaimers));
});

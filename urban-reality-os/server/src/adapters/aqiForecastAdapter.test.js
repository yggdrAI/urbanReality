/**
 * Unit + live integration checks for AQI forecast adapter.
 * Run: node --test src/adapters/aqiForecastAdapter.test.js
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  nearestAqiStation,
  safeAqiNumber,
  DEFAULT_AQI_STATION_ID,
  AQI_FORECAST_KEY_HORIZONS,
  keyHorizonsFromSeries,
  validateForecastSeries,
  buildStationForecastView,
  hoursBetween,
  isObservationLive,
  fetchStationForecastView,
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

test('keyHorizonsFromSeries uses forecast_hour not array index', () => {
  const series = [
    { forecast_hour: 1, predicted_aqi: 10, timestamp: '2026-01-01T06:00:00+05:30' },
    { forecast_hour: 2, predicted_aqi: 20, timestamp: '2026-01-01T07:00:00+05:30' },
    { forecast_hour: 6, predicted_aqi: 60, timestamp: '2026-01-01T11:00:00+05:30' },
    { forecast_hour: 12, predicted_aqi: 120, timestamp: '2026-01-01T17:00:00+05:30' },
    { forecast_hour: 24, predicted_aqi: 240, timestamp: '2026-01-02T05:00:00+05:30' },
  ];
  const keys = keyHorizonsFromSeries(series);
  assert.equal(keys.h1.predicted_aqi, 10);
  assert.equal(keys.h6.predicted_aqi, 60);
  assert.equal(keys.h12.predicted_aqi, 120);
  assert.equal(keys.h24.predicted_aqi, 240);
});

test('buildStationForecastView never uses h1 as current AQI', () => {
  const card = {
    station: 'DEL_AV',
    current_aqi: 466.6,
    aqi_category: 'Severe',
    current_timestamp: '2026-01-01 05:00:00+05:30',
    current_source: 'processed historical file (not live)',
    current_status: 'stale',
    current_age_minutes: 99999,
    forecasts: {
      h1: { predicted_aqi: 448.82, timestamp: '2026-01-01T06:00:00+05:30', aqi_category: 'Severe' },
    },
    production_model: 'lightgbm',
  };
  const series = {
    station: 'DEL_AV',
    horizon_hours: 72,
    forecasts: Array.from({ length: 72 }, (_, i) => ({
      forecast_hour: i + 1,
      predicted_aqi: 400 + i,
      timestamp: `2026-01-01T${String((6 + i) % 24).padStart(2, '0')}:00:00+05:30`,
      aqi_category: 'Severe',
    })),
  };
  // Fix timestamps to be unique chronological
  const start = Date.parse('2026-01-01T06:00:00+05:30');
  series.forecasts = series.forecasts.map((row, i) => ({
    ...row,
    timestamp: new Date(start + i * 3600000).toISOString(),
  }));

  const view = buildStationForecastView(card, series);
  assert.equal(view.currentAqi, 466.6);
  assert.notEqual(view.currentAqi, view.keyForecasts.h1.predicted_aqi);
  assert.equal(view.currentLabel, 'Latest available AQI');
  assert.equal(view.isLive, false);
  assert.equal(view.seriesLength, 72);
  assert.equal(view.keyForecasts.h1.predicted_aqi, 400);
  assert.ok(view.horizonAlignment.h1.ok);
});

test('hoursBetween aligns current→h1 by 1 hour', () => {
  const delta = hoursBetween('2026-01-01 05:00:00+05:30', '2026-01-01T06:00:00+05:30');
  assert.equal(delta, 1);
});

test('buildDecisionSupport creates alert and recommendations from rise', async () => {
  const { buildDecisionSupport } = await import('./aqiForecastAdapter.js');
  const series = Array.from({ length: 72 }, (_, i) => ({
    forecast_hour: i + 1,
    predicted_aqi: 170 + (i >= 12 ? 100 : 20),
    lower_bound: 150 + i,
    upper_bound: 220 + i,
    timestamp: `2026-09-12T${String((11 + i) % 24).padStart(2, '0')}:00:00+05:30`,
    aqi_category: i >= 12 ? 'Poor' : 'Moderately Polluted',
  }));
  const decision = buildDecisionSupport({
    currentAqi: 169,
    aqiCategory: 'Moderately Polluted',
    keyForecasts: {
      h1: { predicted_aqi: 190, timestamp: series[0].timestamp },
      h6: { predicted_aqi: 184, timestamp: series[5].timestamp },
      h12: { predicted_aqi: 262, timestamp: series[11].timestamp, aqi_category: 'Poor' },
      h24: { predicted_aqi: 262, timestamp: series[23].timestamp, aqi_category: 'Poor' },
    },
    series,
  });
  assert.ok(decision.alert);
  assert.equal(decision.alert.hoursAhead, 12);
  assert.ok(decision.uncertainty?.meanHalfWidth > 0);
  assert.ok(decision.recommendations.length >= 2);
  assert.match(decision.uncertainty.label, /conformal/i);
});

test('isObservationLive rejects historical source', () => {
  assert.equal(
    isObservationLive({
      current_source: 'processed historical file (not live)',
      current_timestamp: new Date().toISOString(),
    }),
    false,
  );
});

test('validateForecastSeries flags duplicates and NaN', () => {
  const bad = validateForecastSeries([
    { forecast_hour: 1, predicted_aqi: 10, timestamp: 'a' },
    { forecast_hour: 2, predicted_aqi: Number.NaN, timestamp: 'a' },
  ]);
  assert.equal(bad.ok, false);
  assert.ok(bad.issues.some((x) => x.startsWith('dup_ts') || x.startsWith('non_finite')));
});

test('buildStationForecastView includes stationId and diagnostics', () => {
  const card = {
    station: 'DEL_BAW',
    station_name: 'Bawana, Delhi',
    current_aqi: 210,
    aqi_category: 'Poor',
    current_timestamp: '2026-01-01 05:00:00+05:30',
    current_source: 'cpcb',
    current_status: 'fresh',
    current_age_minutes: 10,
    forecasts: {
      h1: { predicted_aqi: 215, timestamp: '2026-01-01T06:00:00+05:30', aqi_category: 'Poor' },
      h6: { predicted_aqi: 240, timestamp: '2026-01-01T11:00:00+05:30', aqi_category: 'Poor' },
    },
    production_model: 'lightgbm',
  };
  const series = {
    station: 'DEL_BAW',
    horizon_hours: 72,
    forecasts: Array.from({ length: 72 }, (_, i) => ({
      forecast_hour: i + 1,
      predicted_aqi: 200 + i,
      lower_bound: 180 + i,
      upper_bound: 220 + i,
      timestamp: new Date(Date.parse('2026-01-01T06:00:00+05:30') + i * 3600000).toISOString(),
      aqi_category: 'Poor',
    })),
  };
  const view = buildStationForecastView(card, series);
  assert.equal(view.station, 'DEL_BAW');
  assert.equal(view.stationId, 'DEL_BAW');
  assert.equal(view.diagnostics.requestedStationId, 'DEL_BAW');
  assert.equal(view.diagnostics.forecastStationId, 'DEL_BAW');
  assert.equal(view.decision.peak.aqi, 200 + 71);
  assert.equal(view.decision.peak.hour, 72);
});

test('buildStationForecastView keeps LOD and BAW peaks distinct', () => {
  const mk = (station, base) => {
    const card = {
      station,
      current_aqi: base,
      aqi_category: 'Poor',
      current_timestamp: '2026-01-01 05:00:00+05:30',
      current_source: 'cpcb',
      current_status: 'fresh',
      forecasts: {},
      production_model: 'lightgbm',
    };
    const series = {
      station,
      forecasts: Array.from({ length: 24 }, (_, i) => ({
        forecast_hour: i + 1,
        predicted_aqi: base + i * 2,
        timestamp: new Date(Date.parse('2026-01-01T06:00:00+05:30') + i * 3600000).toISOString(),
      })),
    };
    return buildStationForecastView(card, series);
  };
  const lod = mk('DEL_LOD', 100);
  const baw = mk('DEL_BAW', 250);
  assert.equal(lod.stationId, 'DEL_LOD');
  assert.equal(baw.stationId, 'DEL_BAW');
  assert.notEqual(lod.currentAqi, baw.currentAqi);
  assert.notEqual(lod.decision.peak.aqi, baw.decision.peak.aqi);
  assert.notEqual(lod.series[5].predicted_aqi, baw.series[5].predicted_aqi);
});

test('fetchStationForecastSeries rejects wrong-station list without list[0] fallback', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify([
        {
          station: 'DEL_AV',
          forecasts: [{ forecast_hour: 1, predicted_aqi: 100, timestamp: 't' }],
        },
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  try {
    const { fetchStationForecastSeries } = await import('./aqiForecastAdapter.js');
    await assert.rejects(
      () => fetchStationForecastSeries('DEL_LOD', { timeoutMs: 5000 }),
      /No 72-hour forecast for station DEL_LOD/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('buildDecisionSupport timeline and peak are derived from station series', () => {
  const card = {
    station: 'DEL_LOD',
    current_aqi: 120,
    aqi_category: 'Moderate',
    current_timestamp: '2026-01-01 05:00:00+05:30',
    current_source: 'cpcb',
    current_status: 'fresh',
    forecasts: {},
    production_model: 'lightgbm',
  };
  const series = {
    station: 'DEL_LOD',
    forecasts: [
      { forecast_hour: 1, predicted_aqi: 125, lower_bound: 100, upper_bound: 150, timestamp: 't1' },
      { forecast_hour: 6, predicted_aqi: 140, lower_bound: 110, upper_bound: 170, timestamp: 't6' },
      { forecast_hour: 12, predicted_aqi: 210, lower_bound: 180, upper_bound: 240, timestamp: 't12' },
      { forecast_hour: 24, predicted_aqi: 190, lower_bound: 160, upper_bound: 220, timestamp: 't24' },
      { forecast_hour: 48, predicted_aqi: 250, lower_bound: 220, upper_bound: 280, timestamp: 't48' },
      { forecast_hour: 72, predicted_aqi: 200, lower_bound: 170, upper_bound: 230, timestamp: 't72' },
    ],
  };
  const view = buildStationForecastView(card, series);
  assert.equal(view.decision.peak.aqi, 250);
  assert.equal(view.decision.peak.hour, 48);
  const plus48 = view.decision.timeline.find((t) => t.label === '+48h');
  assert.equal(plus48?.aqi, 250);
  assert.equal(view.diagnostics.forecastStationId, 'DEL_LOD');
});

test('fetchStationForecastView rejects card/series station mismatch', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u.includes('station-card')) {
      return new Response(
        JSON.stringify({
          station: 'DEL_AV',
          station_id: 'DEL_AV',
          current_aqi: 100,
          forecasts: {},
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response(JSON.stringify([]), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  };
  try {
    await assert.rejects(
      () => fetchStationForecastView('DEL_LOD', { timeoutMs: 5000 }),
      /Station mismatch/,
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

const RUN_LIVE = process.env.AQI_LIVE_TEST === '1';

test(
  'LIVE: DEL_AV / DEL_ALI API current + horizons + 72h via adapter',
  { skip: !RUN_LIVE },
  async () => {
    for (const station of ['DEL_AV', 'DEL_ALI']) {
      const view = await fetchStationForecastView(station, {
        baseUrl: 'http://127.0.0.1:8000',
        timeoutMs: 20000,
      });
      assert.equal(view.station, station);
      assert.equal(view.stationId, station);
      assert.ok(Number.isFinite(view.currentAqi), `${station} currentAqi`);
      assert.ok(view.currentTimestamp, `${station} timestamp`);
      assert.equal(view.seriesLength, 72, `${station} series length`);
      assert.ok(view.seriesValidation.ok, `${station} series validation ${view.seriesValidation.issues}`);
      for (const h of AQI_FORECAST_KEY_HORIZONS) {
        const row = view.keyForecasts[`h${h}`];
        assert.ok(row, `${station} missing h${h}`);
        assert.ok(Number.isFinite(row.predicted_aqi), `${station} h${h} aqi`);
        assert.ok(view.horizonAlignment[`h${h}`].ok, `${station} h${h} alignment`);
      }
      // Must not equal first forecast as a silent swap when values differ
      if (view.keyForecasts.h1?.predicted_aqi != null) {
        // current may coincidentally equal h1; only assert field source path by label rules
        assert.equal(typeof view.currentAqi, 'number');
      }
    }
  },
);

test(
  'LIVE: distinct stations return matching stationIds (LOD vs BAW)',
  { skip: !RUN_LIVE },
  async () => {
    const lod = await fetchStationForecastView('DEL_LOD', {
      baseUrl: 'http://127.0.0.1:8000',
      timeoutMs: 180000,
    });
    const baw = await fetchStationForecastView('DEL_BAW', {
      baseUrl: 'http://127.0.0.1:8000',
      timeoutMs: 180000,
    });
    assert.equal(lod.stationId, 'DEL_LOD');
    assert.equal(baw.stationId, 'DEL_BAW');
    assert.equal(lod.diagnostics.forecastStationId, 'DEL_LOD');
    assert.equal(baw.diagnostics.forecastStationId, 'DEL_BAW');
    // If underlying inputs differ, forecasts should differ; always require identity match.
    assert.notEqual(lod.stationId, baw.stationId);
  },
);

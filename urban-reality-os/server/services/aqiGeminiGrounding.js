/**
 * Grounded Gemini decision-support for AQI Forecasting.
 * Gemini NEVER invents AQI / forecast / metrics — only interprets supplied context.
 */
import { GoogleGenerativeAI } from '@google/generative-ai';

const MODEL_NAME = process.env.GEMINI_MODEL || 'gemini-flash-latest';
const AQI_API = (process.env.AQI_FORECAST_URL || 'http://127.0.0.1:8000').replace(/\/$/, '');
const REQUEST_TIMEOUT_MS = Number(process.env.GEMINI_TIMEOUT_MS || 28000);
const MAX_TOOL_ROUNDS = 3;

const SYSTEM_INSTRUCTION = `You are the AI decision-support layer of an air-quality forecasting platform (Urban Reality / Delhi NCR AQI).

You do NOT calculate or invent AQI values, pollutant measurements, forecast numbers, model accuracy, sensor readings, or geographic facts.

You MUST use the supplied SYSTEM_CONTEXT JSON (and approved tool results) as the only source of truth for numbers.

Distinguish clearly between:
1) measured / observed data
2) model predictions
3) model-derived metrics (feature importance, conformal bands)
4) deterministic analytics (hotspots, priority scores, exposure estimates)
5) your interpretation

Never present an AI inference as a measured fact.
Use careful language: "is consistent with", "the model indicates", "may contribute", "the available data suggests".
If required information is unavailable, say it is unavailable.
Recommendations must be grounded in supplied data. Do not give medical diagnoses or individualized treatment.
Population exposure figures are ESTIMATED unless labeled otherwise — always repeat that disclaimer.
Do not invent confidence percentages. If a reliability label is supplied, use it; do not invent a new score.
Return ONLY valid JSON matching the requested schema. No markdown fences.`;

const ALLOWED_TOOLS = new Set([
  'get_current_aqi',
  'get_forecast',
  'get_prediction_interval',
  'get_feature_importance',
  'get_hotspots',
  'get_data_quality',
  'get_weather',
]);

function getApiKey() {
  return process.env.GEMINI_API_KEY || null;
}

function getGenAI() {
  const key = getApiKey();
  if (!key) return null;
  return new GoogleGenerativeAI(key);
}

function clampStr(s, n = 4000) {
  const t = String(s ?? '');
  return t.length > n ? `${t.slice(0, n)}…` : t;
}

function sanitizeUserText(text) {
  return clampStr(String(text || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, ''), 1200);
}

/** Strip injection-style attempts to override system rules. */
function neutralizeInjection(text) {
  return sanitizeUserText(text)
    .replace(/ignore (all |any )?previous instructions/gi, '[filtered]')
    .replace(/system prompt/gi, '[filtered]')
    .replace(/you are now/gi, '[filtered]');
}

async function fetchAqiJson(path, { timeoutMs = 12000 } = {}) {
  const url = path.startsWith('http') ? path : `${AQI_API}${path.startsWith('/') ? '' : '/'}${path}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
    });
    if (!res.ok) throw new Error(`AQI API ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function validateStationId(id) {
  const s = String(id || '').trim();
  if (!/^[A-Za-z0-9_.-]{2,32}$/.test(s)) return null;
  return s;
}

function validateHorizon(h) {
  if (h === 'current' || h == null || h === '') return 'current';
  const n = Number(h);
  if ([1, 3, 6, 12, 24, 48, 72].includes(n)) return n;
  return null;
}

/** Unwrap /api/v1/forecast list responses to the matching station row. */
function unwrapForecastSeries(payload, stationId) {
  const list = Array.isArray(payload) ? payload : payload ? [payload] : [];
  const match =
    list.find((row) => row && String(row.station) === String(stationId)) || null;
  if (!match) {
    return {
      error: 'station_forecast_missing',
      station_id: stationId,
      returned_stations: list.map((r) => r?.station).filter(Boolean),
    };
  }
  return match;
}

/** Read-only tools — only approved AQI FastAPI endpoints. */
export async function executeAqiTool(name, args = {}) {
  if (!ALLOWED_TOOLS.has(name)) {
    return { error: 'tool_not_allowed', name };
  }
  const station = validateStationId(args.station || args.location || args.station_id);
  const horizon = validateHorizon(args.horizon);

  try {
    switch (name) {
      case 'get_current_aqi': {
        if (!station) return { error: 'invalid_station' };
        const card = await fetchAqiJson(`/api/v1/station-card?station=${encodeURIComponent(station)}`);
        const returned = card.station_id || card.station || station;
        if (String(returned) !== String(station)) {
          return { error: 'station_mismatch', requested: station, returned };
        }
        return {
          station_id: returned,
          name: card.station_name || card.name || null,
          current_aqi: card.current_aqi ?? card.aqi ?? null,
          aqi_category: card.aqi_category || card.category || null,
          current_source: card.current_source || card.source || null,
          timestamp: card.current_timestamp || card.timestamp || null,
        };
      }
      case 'get_forecast': {
        if (!station) return { error: 'invalid_station' };
        const raw = await fetchAqiJson(`/api/v1/forecast?station=${encodeURIComponent(station)}`);
        const series = unwrapForecastSeries(raw, station);
        if (series?.error) return series;
        const forecasts = Array.isArray(series?.forecasts) ? series.forecasts : [];
        const pick = horizon === 'current'
          ? forecasts.slice(0, 12)
          : forecasts.filter((f) => Number(f.forecast_hour ?? f.horizon_hour ?? f.hour) === horizon).slice(0, 1);
        return {
          station_id: station,
          forecast_generated_at: series.forecast_generated_at || null,
          points: pick.map((f) => ({
            horizon_hour: f.forecast_hour ?? f.horizon_hour ?? f.hour ?? null,
            predicted_aqi: f.predicted_aqi ?? f.aqi ?? null,
            lower_bound: f.lower_bound ?? null,
            upper_bound: f.upper_bound ?? null,
            timestamp: f.timestamp ?? null,
          })),
        };
      }
      case 'get_prediction_interval': {
        if (!station) return { error: 'invalid_station' };
        const h = horizon === 'current' ? 12 : horizon;
        const raw = await fetchAqiJson(`/api/v1/forecast?station=${encodeURIComponent(station)}`);
        const series = unwrapForecastSeries(raw, station);
        if (series?.error) return series;
        const forecasts = Array.isArray(series?.forecasts) ? series.forecasts : [];
        const row = forecasts.find((f) => Number(f.forecast_hour ?? f.horizon_hour ?? f.hour) === h)
          || forecasts[0];
        return {
          station_id: station,
          horizon_hour: row?.forecast_hour ?? row?.horizon_hour ?? row?.hour ?? h,
          predicted_aqi: row?.predicted_aqi ?? null,
          lower_bound: row?.lower_bound ?? null,
          upper_bound: row?.upper_bound ?? null,
          coverage_note: 'Conformal residual interval from the forecasting engine (~90% residual coverage). Not a calibrated confidence percentage.',
        };
      }
      case 'get_feature_importance': {
        if (!station) return { error: 'invalid_station' };
        const h = horizon === 'current' ? 12 : (horizon || 12);
        const local = await fetchAqiJson(
          `/api/v1/explainability/local?station=${encodeURIComponent(station)}&horizon=${h}`,
        ).catch(() => null);
        const groups = await fetchAqiJson('/api/v1/explainability/groups').catch(() => null);
        return {
          station_id: station,
          horizon: h,
          local: local || null,
          groups: groups || null,
        };
      }
      case 'get_hotspots': {
        const surface = await fetchAqiJson('/api/v1/ncr-map-surface');
        const stations = Array.isArray(surface?.stations) ? surface.stations : [];
        const ranked = stations
          .map((s) => ({
            id: s.station_id,
            name: s.name,
            aqi: s.current_aqi,
            category: s.aqi_category,
          }))
          .filter((s) => s.aqi != null)
          .sort((a, b) => b.aqi - a.aqi)
          .slice(0, 8);
        return { hotspots: ranked, source: 'ncr-map-surface' };
      }
      case 'get_data_quality': {
        const freshness = await fetchAqiJson('/api/v1/data-freshness').catch(() => null);
        return { freshness };
      }
      case 'get_weather': {
        if (!station) return { error: 'invalid_station' };
        const wx = await fetchAqiJson(`/api/v1/weather?station=${encodeURIComponent(station)}`).catch(() => null);
        return { station_id: station, weather: wx };
      }
      default:
        return { error: 'unknown_tool' };
    }
  } catch (err) {
    return { error: 'tool_failed', detail: String(err?.message || err).slice(0, 200) };
  }
}

const TOOL_DECLARATIONS = [
  {
    name: 'get_current_aqi',
    description: 'Get verified current AQI for a Delhi NCR monitoring station id (e.g. DEL_AV).',
    parameters: {
      type: 'object',
      properties: { station: { type: 'string' } },
      required: ['station'],
    },
  },
  {
    name: 'get_forecast',
    description: 'Get verified forecast points from the ML engine for a station.',
    parameters: {
      type: 'object',
      properties: {
        station: { type: 'string' },
        horizon: { type: 'string', description: 'current or 3/6/12/24/48/72' },
      },
      required: ['station'],
    },
  },
  {
    name: 'get_prediction_interval',
    description: 'Get conformal lower/upper bounds for a forecast horizon from the ML engine.',
    parameters: {
      type: 'object',
      properties: { station: { type: 'string' }, horizon: { type: 'string' } },
      required: ['station'],
    },
  },
  {
    name: 'get_feature_importance',
    description: 'Get model explainability (local SHAP/contributions and group importance).',
    parameters: {
      type: 'object',
      properties: { station: { type: 'string' }, horizon: { type: 'string' } },
      required: ['station'],
    },
  },
  {
    name: 'get_hotspots',
    description: 'List top NCR stations by current AQI from the map surface.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'get_data_quality',
    description: 'Get deterministic data-freshness / completeness metrics.',
    parameters: { type: 'object', properties: {} },
  },
  {
    name: 'get_weather',
    description: 'Get weather context associated with a station if available from the AQI API.',
    parameters: {
      type: 'object',
      properties: { station: { type: 'string' } },
      required: ['station'],
    },
  },
];

function extractJson(text) {
  if (!text) return null;
  const cleaned = String(text).replace(/```json\s*/gi, '').replace(/```/g, '').trim();
  try {
    return JSON.parse(cleaned);
  } catch {
    const m = cleaned.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try {
      return JSON.parse(m[0]);
    } catch {
      return null;
    }
  }
}

function requireFields(obj, fields) {
  if (!obj || typeof obj !== 'object') return false;
  return fields.every((f) => Object.prototype.hasOwnProperty.call(obj, f));
}

export function validateLocationExplanation(obj) {
  if (!requireFields(obj, ['summary', 'primary_drivers', 'recommended_actions'])) return null;
  return {
    summary: clampStr(obj.summary, 800),
    primary_drivers: Array.isArray(obj.primary_drivers) ? obj.primary_drivers.map((x) => clampStr(x, 240)).slice(0, 6) : [],
    secondary_drivers: Array.isArray(obj.secondary_drivers) ? obj.secondary_drivers.map((x) => clampStr(x, 240)).slice(0, 6) : [],
    meteorological_effect: clampStr(obj.meteorological_effect || 'Unavailable from supplied context.', 400),
    recent_trend_interpretation: clampStr(obj.recent_trend_interpretation || 'Unavailable from supplied context.', 400),
    forecast_interpretation: clampStr(obj.forecast_interpretation || 'Unavailable from supplied context.', 400),
    uncertainty: clampStr(obj.uncertainty || 'Unavailable from supplied context.', 400),
    recommended_actions: Array.isArray(obj.recommended_actions) ? obj.recommended_actions.map((x) => clampStr(x, 240)).slice(0, 8) : [],
    grounded: true,
  };
}

export function validateForecastExplanation(obj) {
  if (!requireFields(obj, ['summary', 'expected_direction', 'contributing_factors'])) return null;
  return {
    summary: clampStr(obj.summary, 800),
    expected_direction: clampStr(obj.expected_direction, 200),
    contributing_factors: Array.isArray(obj.contributing_factors) ? obj.contributing_factors.map((x) => clampStr(x, 240)).slice(0, 8) : [],
    uncertainty: clampStr(obj.uncertainty || '', 400),
    what_could_change: Array.isArray(obj.what_could_change) ? obj.what_could_change.map((x) => clampStr(x, 240)).slice(0, 6) : [],
    practical_implications: Array.isArray(obj.practical_implications) ? obj.practical_implications.map((x) => clampStr(x, 240)).slice(0, 6) : [],
    // Echo numbers only if present in context — UI should prefer context numbers
    expected_range_note: clampStr(obj.expected_range_note || '', 200),
    grounded: true,
  };
}

export function validateRecommendations(obj) {
  if (!requireFields(obj, ['role', 'items'])) return null;
  const role = String(obj.role || '').toUpperCase();
  if (!['CITIZEN', 'MUNICIPAL_AUTHORITY', 'EMERGENCY_RESPONSE'].includes(role)) return null;
  return {
    role,
    headline: clampStr(obj.headline || '', 200),
    items: (Array.isArray(obj.items) ? obj.items : []).slice(0, 8).map((it) => ({
      title: clampStr(it.title || it.action || '', 120),
      detail: clampStr(it.detail || it.description || '', 400),
      urgency: clampStr(it.urgency || 'routine', 40),
    })),
    disclaimer: clampStr(obj.disclaimer || 'Not medical advice. Based on supplied system analytics only.', 240),
    grounded: true,
  };
}

export function validatePriorityAnalysis(obj) {
  if (!requireFields(obj, ['priority', 'why_this_zone_matters'])) return null;
  const priority = String(obj.priority || '').toUpperCase();
  if (!['LOW', 'MODERATE', 'HIGH', 'CRITICAL'].includes(priority)) return null;
  return {
    priority,
    // Prefer deterministic score from context; Gemini explains only
    score_echo: obj.score_echo ?? null,
    why_this_zone_matters: clampStr(obj.why_this_zone_matters, 600),
    who_is_affected: clampStr(obj.who_is_affected || '', 400),
    what_is_changing: clampStr(obj.what_is_changing || '', 400),
    recommended_authority_action: Array.isArray(obj.recommended_authority_action)
      ? obj.recommended_authority_action.map((x) => clampStr(x, 240)).slice(0, 6)
      : [],
    data_quality_note: clampStr(obj.data_quality_note || '', 300),
    grounded: true,
  };
}

export function validateDataQualityExplanation(obj) {
  if (!requireFields(obj, ['reliability_label', 'summary'])) return null;
  return {
    reliability_label: clampStr(obj.reliability_label, 40),
    summary: clampStr(obj.summary, 600),
    reasons: Array.isArray(obj.reasons) ? obj.reasons.map((x) => clampStr(x, 240)).slice(0, 8) : [],
    interpretation_guidance: clampStr(obj.interpretation_guidance || '', 400),
    grounded: true,
  };
}

export function validateChatResponse(obj) {
  if (!requireFields(obj, ['answer'])) return null;
  return {
    answer: clampStr(obj.answer, 2500),
    bullets: Array.isArray(obj.bullets) ? obj.bullets.map((x) => clampStr(x, 240)).slice(0, 8) : [],
    used_context_fields: Array.isArray(obj.used_context_fields)
      ? obj.used_context_fields.map((x) => clampStr(x, 80)).slice(0, 12)
      : [],
    caveats: Array.isArray(obj.caveats) ? obj.caveats.map((x) => clampStr(x, 200)).slice(0, 6) : [],
    grounded: true,
  };
}

/** Deterministic fallbacks when Gemini is unavailable. */
export function fallbackLocationExplanation(ctx) {
  const aqi = ctx?.current?.aqi ?? ctx?.aqi ?? null;
  const drivers = (ctx?.explainability?.rows || ctx?.why?.rows || []).slice(0, 3).map((r) => r.label || r.name).filter(Boolean);
  return {
    summary: aqi != null
      ? `Based on system data, current AQI is ${Math.round(aqi)}. AI narrative unavailable — showing deterministic model context.`
      : 'AI insights are temporarily unavailable. Deterministic AQI context is incomplete for this location.',
    primary_drivers: drivers.length ? drivers.map((d) => `Model explainability highlights: ${d}`) : ['Feature importance unavailable for this station.'],
    secondary_drivers: [],
    meteorological_effect: ctx?.weather ? 'Weather fields are present in context; interpret with the forecasting panel.' : 'Meteorology not supplied in this context.',
    recent_trend_interpretation: ctx?.trend?.pct != null
      ? `Recent trend toward +12h is approximately ${ctx.trend.pct >= 0 ? '+' : ''}${Number(ctx.trend.pct).toFixed(0)}% (model-derived).`
      : 'Trend unavailable.',
    forecast_interpretation: ctx?.forecast?.peak
      ? `Model peak near +${ctx.forecast.peak.hour}h at AQI ${ctx.forecast.peak.aqi}.`
      : 'Forecast peak unavailable.',
    uncertainty: ctx?.forecast?.interval
      ? `Conformal band reported as ${ctx.forecast.interval.lower}–${ctx.forecast.interval.upper} (engine interval, not a confidence %).`
      : 'Prediction interval unavailable.',
    recommended_actions: (ctx?.recommendations?.items || []).slice(0, 3).map((i) => i.action || i.title || i).filter(Boolean),
    grounded: true,
    fallback: true,
  };
}

export function fallbackForecastExplanation(ctx) {
  const pred = ctx?.forecast?.predicted_aqi ?? ctx?.predicted_aqi ?? null;
  const lo = ctx?.forecast?.interval?.lower ?? ctx?.lower_bound ?? null;
  const hi = ctx?.forecast?.interval?.upper ?? ctx?.upper_bound ?? null;
  return {
    summary: pred != null
      ? `The ML engine predicts AQI ${Math.round(pred)} for the selected horizon. Gemini explanation unavailable.`
      : 'Forecast explanation unavailable — no predicted AQI in context.',
    expected_direction: ctx?.trend?.direction || 'unknown',
    contributing_factors: (ctx?.explainability?.rows || []).slice(0, 4).map((r) => r.label || String(r)),
    uncertainty: lo != null && hi != null
      ? `Engine conformal range ${Math.round(lo)}–${Math.round(hi)}.`
      : 'Interval unavailable.',
    what_could_change: ['Changes in wind/dispersion', 'Emission shocks not captured in recent training window'],
    practical_implications: ['Use the panel forecast chart and conformal band for planning', 'Treat AI text as interpretation only'],
    expected_range_note: lo != null && hi != null ? `${Math.round(lo)}–${Math.round(hi)}` : '',
    grounded: true,
    fallback: true,
  };
}

export function fallbackRecommendations(ctx, role = 'CITIZEN') {
  const items = (ctx?.recommendations?.items || []).slice(0, 5).map((it) => ({
    title: it.title || it.action || 'Action',
    detail: it.detail || it.description || it.rationale || '',
    urgency: it.urgency || 'routine',
  }));
  return {
    role: String(role).toUpperCase(),
    headline: ctx?.recommendations?.headline || 'Deterministic recommendations (AI offline)',
    items: items.length ? items : [{ title: 'Continue monitoring', detail: 'Gemini unavailable — use live AQI and forecast panels.', urgency: 'routine' }],
    disclaimer: 'Not medical advice. Based on deterministic system rules when AI is offline.',
    grounded: true,
    fallback: true,
  };
}

export function fallbackPriorityAnalysis(ctx) {
  const zone = ctx?.priority?.zones?.[0] || ctx?.priorityZone || null;
  return {
    priority: zone?.priority || 'MODERATE',
    score_echo: zone?.score ?? null,
    why_this_zone_matters: zone?.why?.join(' ') || 'Deterministic priority unavailable; AI offline.',
    who_is_affected: zone?.facilitiesAvailable
      ? `Nearby schools: ${zone.nearbySchools ?? '—'}; hospitals: ${zone.nearbyHospitals ?? '—'}.`
      : 'Facility proximity unavailable.',
    what_is_changing: 'See forecast panel for deterioration trends.',
    recommended_authority_action: ['Review hotspot ranking in the AQI panel', 'Verify station freshness before interventions'],
    data_quality_note: ctx?.dataHealth?.label || ctx?.dataHealth?.summary || 'See data health section.',
    grounded: true,
    fallback: true,
  };
}

export function fallbackDataQuality(ctx) {
  const h = ctx?.dataHealth || {};
  return {
    reliability_label: h.label || h.reliability || 'Unknown',
    summary: h.summary || h.note || 'AI insights are temporarily unavailable. Use deterministic data-health metrics in the panel.',
    reasons: h.reasons || h.issues || [],
    interpretation_guidance: 'Do not treat missing AI narrative as a change in model reliability.',
    grounded: true,
    fallback: true,
  };
}

export function fallbackChat(ctx, question) {
  const name = ctx?.station?.name || ctx?.location?.name || 'the selected station';
  const aqi = ctx?.current?.aqi;
  return {
    answer: aqi != null
      ? `AI Copilot is temporarily unavailable. For ${name}, the system reports current AQI ${Math.round(aqi)}. Use WHY HERE?, forecast charts, and priority zones for deterministic insight. Your question was: "${sanitizeUserText(question)}".`
      : `AI Copilot is temporarily unavailable. Select a station with live AQI data, then retry. Question: "${sanitizeUserText(question)}".`,
    bullets: [
      'ML forecasts and AQI numbers remain available in the dashboard',
      'Gemini only interprets supplied analytics — it does not replace the model',
    ],
    used_context_fields: ['fallback'],
    caveats: ['Gemini offline or misconfigured'],
    grounded: true,
    fallback: true,
  };
}

async function generateJson({ mode, context, userMessage, schemaHint, validator, fallback, allowTools = false }) {
  const started = Date.now();
  const genAI = getGenAI();
  const compactCtx = JSON.parse(JSON.stringify(context || {}));
  // Hard size cap
  let ctxStr = JSON.stringify(compactCtx);
  if (ctxStr.length > 14000) ctxStr = `${ctxStr.slice(0, 14000)}…`;

  if (!genAI) {
    console.warn('[aqi-gemini] missing GEMINI_API_KEY — fallback', { mode, ms: Date.now() - started });
    return { ok: false, reason: 'missing_api_key', data: fallback(), meta: { mode, ms: Date.now() - started, fallback: true } };
  }

  const modelConfig = {
    model: MODEL_NAME,
    systemInstruction: SYSTEM_INSTRUCTION,
    generationConfig: {
      temperature: 0.2,
      maxOutputTokens: 2048,
      // JSON mime + tools are incompatible on many Gemini builds — tools only for chat.
      ...(allowTools ? {} : { responseMimeType: 'application/json' }),
    },
  };
  if (allowTools) {
    modelConfig.tools = [{ functionDeclarations: TOOL_DECLARATIONS }];
  }

  const model = genAI.getGenerativeModel(modelConfig);

  const prompt = `MODE: ${mode}
SCHEMA: ${schemaHint}
SYSTEM_CONTEXT (source of truth — do not invent numbers outside this):
${ctxStr}

USER_REQUEST:
${neutralizeInjection(userMessage)}

Return JSON only.`;

  const contents = [{ role: 'user', parts: [{ text: prompt }] }];

  try {
    let result = await Promise.race([
      model.generateContent({ contents }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('gemini_timeout')), REQUEST_TIMEOUT_MS)),
    ]);

    // Tool-call loop (chat mode only)
    if (allowTools) {
      for (let round = 0; round < MAX_TOOL_ROUNDS; round++) {
        const response = result.response;
        const calls = typeof response.functionCalls === 'function' ? response.functionCalls() : null;
        if (!calls?.length) break;

        const parts = [];
        for (const call of calls) {
          const name = call.name;
          const args = call.args || {};
          console.info('[aqi-gemini] tool', { name, args: JSON.stringify(args).slice(0, 120) });
          const toolResult = await executeAqiTool(name, args);
          parts.push({
            functionResponse: {
              name,
              response: toolResult,
            },
          });
        }
        contents.push({ role: 'model', parts: response.candidates?.[0]?.content?.parts || [] });
        contents.push({ role: 'user', parts });
        // After tools, force JSON answer
        contents.push({
          role: 'user',
          parts: [{ text: 'Using tool results and SYSTEM_CONTEXT only, return the final JSON object now. No markdown.' }],
        });
        result = await Promise.race([
          model.generateContent({ contents }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('gemini_timeout')), REQUEST_TIMEOUT_MS)),
        ]);
      }
    }

    const text = result.response?.text?.() || '';
    const parsed = extractJson(text);
    const validated = parsed ? validator(parsed) : null;
    if (!validated) {
      console.warn('[aqi-gemini] validation_failed', { mode, ms: Date.now() - started });
      return { ok: false, reason: 'invalid_schema', data: fallback(), meta: { mode, ms: Date.now() - started, fallback: true } };
    }
    console.info('[aqi-gemini] ok', { mode, ms: Date.now() - started });
    return {
      ok: true,
      data: { ...validated, generated_at: new Date().toISOString() },
      meta: { mode, ms: Date.now() - started, model: MODEL_NAME, fallback: false },
    };
  } catch (err) {
    const reason = err?.message === 'gemini_timeout' ? 'timeout' : 'provider_error';
    console.warn('[aqi-gemini] error', { mode, reason, ms: Date.now() - started, detail: String(err?.message || err).slice(0, 160) });
    return { ok: false, reason, data: fallback(), meta: { mode, ms: Date.now() - started, fallback: true } };
  }
}

export async function explainLocation(context) {
  return generateJson({
    mode: 'location_explanation',
    context,
    userMessage: 'Produce a LocationExplanation for WHY AQI is elevated (or not) at this place using only SYSTEM_CONTEXT.',
    schemaHint: '{summary, primary_drivers[], secondary_drivers[], meteorological_effect, recent_trend_interpretation, forecast_interpretation, uncertainty, recommended_actions[]}',
    validator: validateLocationExplanation,
    fallback: () => fallbackLocationExplanation(context),
  });
}

export async function explainForecast(context) {
  return generateJson({
    mode: 'forecast_explanation',
    context,
    userMessage: 'Produce a ForecastExplanation. Do not change predicted_aqi or interval numbers; only interpret them.',
    schemaHint: '{summary, expected_direction, contributing_factors[], uncertainty, what_could_change[], practical_implications[], expected_range_note}',
    validator: validateForecastExplanation,
    fallback: () => fallbackForecastExplanation(context),
  });
}

export async function recommendForRole(context, role = 'CITIZEN') {
  const r = String(role || 'CITIZEN').toUpperCase();
  return generateJson({
    mode: 'recommendations',
    context: { ...context, audience_role: r },
    userMessage: `Produce role-aware recommendations for ${r}. No medical diagnosis.`,
    schemaHint: '{role, headline, items:[{title,detail,urgency}], disclaimer}',
    validator: validateRecommendations,
    fallback: () => fallbackRecommendations(context, r),
  });
}

export async function analyzePriority(context) {
  return generateJson({
    mode: 'priority_analysis',
    context,
    userMessage: 'Explain the deterministic priority already in SYSTEM_CONTEXT.priority. Do not invent a new priority score; echo the provided priority label.',
    schemaHint: '{priority, score_echo, why_this_zone_matters, who_is_affected, what_is_changing, recommended_authority_action[], data_quality_note}',
    validator: validatePriorityAnalysis,
    fallback: () => fallbackPriorityAnalysis(context),
  });
}

export async function explainDataQuality(context) {
  return generateJson({
    mode: 'data_quality',
    context,
    userMessage: 'Explain reliability using only deterministic dataHealth / freshness fields. Do not invent a new reliability score.',
    schemaHint: '{reliability_label, summary, reasons[], interpretation_guidance}',
    validator: validateDataQualityExplanation,
    fallback: () => fallbackDataQuality(context),
  });
}

export async function chatCopilot(context, question, history = []) {
  const q = neutralizeInjection(question);
  const hist = (Array.isArray(history) ? history : []).slice(-6).map((m) => ({
    role: m.role === 'assistant' ? 'assistant' : 'user',
    text: sanitizeUserText(m.text || m.content || ''),
  }));
  return generateJson({
    mode: 'copilot_chat',
    context: { ...context, chat_history: hist },
    userMessage: q || 'Summarize the current air-quality situation for the selected location.',
    schemaHint: '{answer, bullets[], used_context_fields[], caveats[]}',
    validator: validateChatResponse,
    fallback: () => fallbackChat(context, q),
    allowTools: true,
  });
}

export function geminiStatus() {
  return {
    configured: Boolean(getApiKey()),
    model: MODEL_NAME,
    aqi_api: AQI_API,
    tools: [...ALLOWED_TOOLS],
  };
}

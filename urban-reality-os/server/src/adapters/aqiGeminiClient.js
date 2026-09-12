/**
 * Browser client for grounded AQI Gemini APIs (server-side key only).
 */
const API_BASE = (
  (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_GEMINI_BACKEND_URL)
  || '/gemini-api'
).replace(/\/$/, '');

const DEFAULT_TIMEOUT = 35000;

async function post(path, body, { signal, timeoutMs = DEFAULT_TIMEOUT } = {}) {
  const controller = signal ? null : new AbortController();
  const abortSignal = signal || controller.signal;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(`${API_BASE}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      signal: abortSignal,
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      return {
        ok: false,
        reason: json.error || `http_${res.status}`,
        data: json.data || null,
        message: json.message || 'AI insights are temporarily unavailable.',
        meta: { fallback: true },
      };
    }
    return json;
  } catch (err) {
    return {
      ok: false,
      reason: err?.name === 'AbortError' ? 'timeout' : 'network_error',
      data: null,
      message: 'AI insights are temporarily unavailable.',
      meta: { fallback: true },
    };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function fetchAqiGeminiStatus() {
  try {
    const res = await fetch(`${API_BASE}/api/aqi-gemini/status`, { headers: { Accept: 'application/json' } });
    if (!res.ok) return { configured: false };
    return res.json();
  } catch {
    return { configured: false };
  }
}

export function whyHereWithGemini(context, opts) {
  return post('/api/aqi-gemini/why-here', { context }, opts);
}

export function explainForecastWithGemini(context, opts) {
  return post('/api/aqi-gemini/explain-forecast', { context }, opts);
}

export function recommendationsWithGemini(context, role = 'CITIZEN', opts) {
  return post('/api/aqi-gemini/recommendations', { context, role }, opts);
}

export function priorityWithGemini(context, opts) {
  return post('/api/aqi-gemini/priority', { context }, opts);
}

export function dataQualityWithGemini(context, opts) {
  return post('/api/aqi-gemini/data-quality', { context }, opts);
}

export function chatAqiCopilot(context, question, history = [], opts) {
  return post('/api/aqi-gemini/chat', { context, question, history }, opts);
}

/**
 * Digital-twin health and service probes.
 * In-process engines are "up" because they are this process.
 * External feeds are probed and shown degraded — never as a silent failure.
 */
import { readinessReport } from './authority.js';
import { buildObservatory } from './observatory.js';

export const IN_PROCESS_SERVICES = Object.freeze([
  { id: 'twin', label: 'Digital twin' },
  { id: 'scenario', label: 'Scenario engine' },
  { id: 'graph', label: 'Knowledge graph' },
  { id: 'traffic', label: 'Traffic model' },
  { id: 'flood', label: 'Flood model' },
  { id: 'ai', label: 'AI (in-process tools)' },
  { id: 'command', label: 'Command bus' },
]);

async function probe(url, timeoutMs = 4000) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { Accept: 'application/json' } });
    return { ok: res.ok, status: res.status };
  } catch (e) {
    return { ok: false, status: 0, error: e?.name === 'AbortError' ? 'timeout' : 'unreachable' };
  } finally {
    clearTimeout(t);
  }
}

export async function probeExternalServices(aqiBase = '/aqi-api') {
  const [aqi, api] = await Promise.all([
    probe(`${aqiBase}/health`),
    probe('/api/health'),
  ]);
  return [
    { id: 'aqi', label: 'AQI feed', ...aqi, degraded: !aqi.ok },
    { id: 'api', label: 'City API', ...api, degraded: !api.ok },
  ];
}

export function twinHealth({ layers, live = null, external = [], observatory = null }) {
  const ready = readinessReport(layers);
  const withTime = layers.filter((l) => l.authority !== 'missing' && l.updatedAt).length;
  const present = layers.filter((l) => l.authority !== 'missing').length;
  const temporal = present ? withTime / present : 0;
  const externalOk = external.filter((s) => s.ok).length;
  const apiHealth = external.length ? externalOk / external.length : null;
  const aqi = external.find((s) => s.id === 'aqi');
  const freshness = !aqi ? null : aqi.ok ? (live?.status === 'ready' ? 1 : 0.5) : 0;
  const models = observatory?.models || [];
  const validated = models.filter((m) => (m.horizons || []).some((h) => Number.isFinite(h.mae)));
  const modelHealth = models.length ? validated.length / models.length : null;
  const gaps = layers.filter((l) => l.authority === 'missing' || l.authority === 'screening').map((l) => ({
    id: l.id, label: l.label, authority: l.authority,
  }));
  const modelGaps = models.filter((m) => m.status === 'UNVALIDATED' || !(m.horizons || []).some((h) => Number.isFinite(h.mae))).map((m) => m.name || m.id);
  return {
    spatial: ready.overall,
    temporal,
    freshness,
    modelHealth,
    apiHealth,
    simulation: layers.length ? 1 : 0,
    gaps,
    modelGaps,
    formula: 'Spatial completeness is the region readiness score. Temporal completeness is the share of present layers that carry an update time. Model health is the share of registered models with a published MAE. API health is the share of probed feeds that answered. None of these are city-condition scores.',
  };
}

export function observatoryOrEmpty(live) {
  try {
    return buildObservatory({
      metrics: live?.metrics || null,
      modelInfo: live?.modelInfo || null,
      freshness: live?.freshness || null,
      surfaceMeta: live?.surfaceMeta || null,
      ledger: null,
    });
  } catch {
    return null;
  }
}

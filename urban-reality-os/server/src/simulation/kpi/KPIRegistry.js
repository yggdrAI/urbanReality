/**
 * KPIRegistry — all UI KPIs should resolve through here.
 * Missing models return available: false (never invent numbers).
 */
import WorldState from '../WorldState.js';

const PROVIDERS = new Map();

/**
 * @param {string} key
 * @param {(world: object) => { value: any, unit?: string, source?: string, available?: boolean }} provider
 */
export function registerKPI(key, provider) {
  PROVIDERS.set(key, provider);
}

export function getKPI(key) {
  const world = WorldState.getSnapshot();
  const provider = PROVIDERS.get(key);
  if (!provider) {
    return {
      key,
      value: null,
      unit: null,
      source: null,
      available: false,
      label: 'Model unavailable',
    };
  }
  try {
    const result = provider(world) || {};
    const available = result.available !== false && result.value != null;
    return {
      key,
      value: available ? result.value : null,
      unit: result.unit ?? null,
      source: result.source ?? null,
      available,
      label: available ? (result.label || key) : 'Model unavailable',
    };
  } catch {
    return {
      key,
      value: null,
      unit: null,
      source: null,
      available: false,
      label: 'Model unavailable',
    };
  }
}

export function getKPIs(keys) {
  return (keys || []).map((k) => getKPI(k));
}

/** Built-in providers from WorldState mirrors. */
function installDefaults() {
  registerKPI('population', (w) => ({
    value: w.population?.total,
    unit: 'people',
    source: w.population?.source,
    available: w.population?.source !== 'unavailable' && w.population?.total != null,
  }));
  registerKPI('budget', (w) => ({
    value: w.budget ?? w.economy?.budget,
    unit: 'currency',
    source: w.economy?.source,
    available: (w.budget ?? w.economy?.budget) != null,
  }));
  registerKPI('assetCount', (w) => ({
    value: w.infrastructure?.assetCount ?? w.assets?.length ?? 0,
    unit: 'count',
    source: 'worldState',
    available: true,
  }));
  registerKPI('aqi', (w) => ({
    value: w.environment?.aqiRegional,
    unit: 'AQI',
    source: 'aqiAdapter',
    available: w.environment?.aqiRegional != null,
  }));
  registerKPI('simulationDay', (w) => ({
    value: w.simulation?.clock?.day,
    unit: 'day',
    source: 'worldState.clock',
    available: w.simulation?.clock?.day != null,
  }));
}

installDefaults();

const KPIRegistry = { get: getKPI, getMany: getKPIs, register: registerKPI };

export default KPIRegistry;

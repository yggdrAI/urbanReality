// ================================================
// India-oriented public / open endpoints + graceful fallbacks.
// CPCB/IMD often need keys or CORS — we try lightweight sources, else null.
// ================================================

import { safeNumber } from './urbanIntelligence.js';

const clamp01 = (value) => Math.max(0, Math.min(1, Number(value) || 0));

/**
 * Optional NASA POWER monthly climatology for temperature (C) — no API key.
 * @param {number} lat
 * @param {number} lng
 * @param {AbortSignal} [signal]
 * @returns {Promise<{ tAvgC: number|null, rainfallClimoMm: number|null }>}
 */
export async function fetchNasaPowerClimatology(lat, lng, signal) {
  try {
    const url =
      'https://power.larc.nasa.gov/api/temporal/climatology/point?' +
      'parameters=T2M,PRECTOTCORR&community=RE&' +
      `longitude=${lng}&latitude=${lat}&format=JSON`;
    const res = await fetch(url, { signal });
    if (!res.ok) return { tAvgC: null, rainfallClimoMm: null };
    const j = await res.json();
    const t = j?.properties?.parameter?.T2M;
    const p = j?.properties?.parameter?.PRECTOTCORR;
    const tVal = t && typeof t === 'object' ? Object.values(t).map(Number).find(Number.isFinite) : null;
    const pVal = p && typeof p === 'object' ? Object.values(p).map(Number).find(Number.isFinite) : null;
    return {
      tAvgC: tVal != null ? safeNumber(tVal, null) : null,
      rainfallClimoMm: pVal != null ? safeNumber(pVal, null) : null,
    };
  } catch {
    return { tAvgC: null, rainfallClimoMm: null };
  }
}

/**
 * Parallel fusion — all optional; never throws.
 * @returns {Promise<{ tAvgC: number|null, rainfallClimoMm: number|null }>}
 */
export async function fuseIndiaEnvironmental(lat, lng, signal) {
  const climo = await fetchNasaPowerClimatology(lat, lng, signal).catch(() => ({
    tAvgC: null,
    rainfallClimoMm: null,
  }));
  return {
    tAvgC: climo.tAvgC,
    rainfallClimoMm: climo.rainfallClimoMm,
  };
}

export function dataFusionConfidence(flags) {
  let w = 0.2;
  if (flags.geocode) w += 0.2;
  if (flags.aqiLive) w += 0.2;
  if (flags.rainLive) w += 0.1;
  if (flags.osmFacilities) w += 0.15;
  if (flags.nasaClimo) w += 0.1;
  if (flags.gee) w += 0.15;
  return clamp01(w);
}
// ================================================
// Urban scenario projections (2030 / 2035 / 2040) for intelligence hub
// ================================================

import { safeNumber, clamp100 } from '../utils/urbanIntelligence';

const clamp01 = (value) => Math.max(0, Math.min(1, Number(value) || 0));

/**
 * @param {object} p
 * @param {number} p.currentYear
 * @param {number} p.population
 * @param {number} p.growthRatePct — e.g. 1.6
 * @param {number} p.livability — 0–100
 * @param {number} p.risk — 0–100
 * @param {number} p.floodRisk01
 * @param {number} p.aqi
 * @param {number|null} p.tempC
 * @param {number} p.greenCoverPct
 * @param {number} [p.rainfallMm]
 */
export function computeScenarioProjections(p) {
  const y0 = safeNumber(p.currentYear, new Date().getFullYear());
  const pop0 = safeNumber(p.population, 100_000);
  const g = safeNumber(p.growthRatePct, 1.6) / 100;
  const liv0 = safeNumber(p.livability, 50);
  const risk0 = safeNumber(p.risk, 50);
  const flood01 = clamp01(p.floodRisk01);
  const aqi = safeNumber(p.aqi, 75);
  const tempBase = p.tempC != null ? safeNumber(p.tempC, 28) : 28 + (aqi / 200) * 4;
  const green = safeNumber(p.greenCoverPct, 22);

  const climateTrend = 0.045;
  let targets = [2030, 2035, 2040].filter((y) => y > y0);
  if (!targets.length) {
    targets = [y0 + 5, y0 + 10, y0 + 15];
  }

  return targets.map((year) => {
    const years = Math.max(0, year - y0);
    const futurePop = Math.round(pop0 * Math.pow(1 + g, years));
    const popDeltaPct = pop0 > 0 ? Math.round(((futurePop - pop0) / pop0) * 100) : 0;

    const futureTemp = tempBase + climateTrend * years;
    const heatStress = clamp100(clamp01((futureTemp - 25) / 18) * 100);

    const rainMm = safeNumber(p.rainfallMm, 0);
    const floodStress = clamp100(flood01 * 100 + years * 1.1 + (rainMm > 12 ? 4 : 0));

    const pollutionGrowth = clamp01((aqi / 350) * 0.35 + years * 0.012);
    const infraGrowth = clamp01(0.15 + years * 0.018);
    const greenGrowth = clamp01((green / 100) * 0.08 + years * 0.006);

    const futureLivability = clamp100(
      liv0 + (infraGrowth - pollutionGrowth + greenGrowth) * 22 - years * 0.35
    );
    const futureRisk = clamp100(
      risk0 * 0.55 + floodStress * 0.22 + heatStress * 0.23 + popDeltaPct * 0.08
    );

    return {
      year,
      population: futurePop,
      populationDeltaPct: popDeltaPct,
      livability: futureLivability,
      risk: futureRisk,
      floodRiskIndex: floodStress,
      heatStressIndex: heatStress,
      avgTempC: Number(futureTemp.toFixed(1)),
    };
  });
}
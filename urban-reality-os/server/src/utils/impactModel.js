// ================================================
// impactModel.js — shared pure impact calculations
// ================================================

const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

export function calculateImpactModel({
  year,
  baseYear = 2025,
  populationBase,
  populationGrowthRate = 1.6,
  aqi = 0,
  rainfallMm = 0,
  trafficCongestion = 0,
  floodRisk = 0,
  worldBank = {},
}) {
  const safePopulationBase =
    Number.isFinite(populationBase) && populationBase > 0 ? populationBase : 28_000_000;

  const yearsElapsed = Math.max(0, (Number(year) || baseYear) - baseYear);
  const population = safePopulationBase * Math.pow(1 + populationGrowthRate / 100, yearsElapsed);

  const aqiFactor = clamp01((Number(aqi) || 0) / 300);
  const rainFactor = clamp01((Number(rainfallMm) || 0) / 50);
  const trafficFactor = clamp01(trafficCongestion);

  const exposure = 0.45 * aqiFactor + 0.3 * rainFactor + 0.25 * trafficFactor;
  const flood01 = clamp01(floodRisk);
  const risk01 = clamp01(0.42 * exposure + 0.38 * flood01 + 0.2 * aqiFactor);

  const peopleAffected = Math.round(population * exposure * 0.25);

  const gdpPerCapita = Number(worldBank?.gdpPerCapita?.value) || 2500;
  const productivityLossCr = (peopleAffected * gdpPerCapita * 0.002) / 1e7;
  const infrastructureLossCr = flood01 * 1200;
  const timeMultiplier = 1 + yearsElapsed * 0.06;

  const economicLossCr = Math.min(
    2500,
    Math.round((productivityLossCr + infrastructureLossCr) * timeMultiplier)
  );

  let riskLabel = 'Low 🟡';
  if (aqi >= 250 || economicLossCr > 1500 || risk01 >= 0.72 || exposure > 0.68) {
    riskLabel = 'Severe 🔴';
  } else if (aqi >= 150 || economicLossCr > 600 || risk01 >= 0.48 || exposure > 0.45) {
    riskLabel = 'Moderate 🟠';
  }

  return {
    population: Math.round(population),
    peopleAffected,
    economicLossCr,
    exposure: Number(exposure.toFixed(2)),
    risk: Number(risk01.toFixed(4)),
    riskLabel,
  };
}

export function calculateImpact({
  aqi = 0,
  rainfall = 0,
  rainProb = 0,
  traffic = 0,
  year = 2026,
}) {
  const baseYear = 2025;
  const maxYear = 2040;
  const timeFactor = clamp01((year - baseYear) / (maxYear - baseYear));

  const rainSevereFactor = clamp01(rainfall / 20);
  const rainProbFactor = clamp01(rainProb / 100);
  const floodRisk = clamp01(0.25 + 0.4 * timeFactor + rainSevereFactor * 0.45 + rainProbFactor * 0.15);

  const basePop = 28_000;
  const growth = 6000 * timeFactor;
  const peopleAffected = Math.round(
    (800 + 110 * (aqi || 0)) * 0.4 +
    12000 * floodRisk +
    9000 * clamp01(traffic) +
    0.05 * (basePop + growth)
  );

  let riskLabel = 'Low 🟡';
  if (floodRisk > 0.65) riskLabel = 'Severe 🔴';
  else if (floodRisk > 0.4) riskLabel = 'Moderate 🟠';

  return {
    floodRisk: Number(floodRisk.toFixed(2)),
    peopleAffected: Math.max(100, peopleAffected),
    riskLabel,
  };
}
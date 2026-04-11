// ================================================
// impactWorker.js — Impact Model off the main thread
// Receives calc params via postMessage, returns result.
// ================================================

self.onmessage = (event) => {
  const {
    year,
    baseYear = 2025,
    populationBase,
    populationGrowthRate = 1.6,
    aqi = 0,
    rainfallMm = 0,
    trafficCongestion = 0,
    floodRisk = 0,
    worldBank = {},
  } = event.data;

  // ── Safety checks ──
  const safePopulationBase =
    Number.isFinite(populationBase) && populationBase > 0
      ? populationBase
      : 28_000_000;

  const yearsElapsed = Math.max(0, year - baseYear);

  // ── Population ──
  const population =
    safePopulationBase *
    Math.pow(1 + populationGrowthRate / 100, yearsElapsed);

  // ── Exposure factors ──
  const aqiFactor = Math.min(aqi / 300, 1);
  const rainFactor = Math.min(rainfallMm / 50, 1);
  const trafficFactor = Math.min(trafficCongestion, 1);

  const exposure =
    0.45 * aqiFactor +
    0.30 * rainFactor +
    0.25 * trafficFactor;

  const flood01 = Math.max(0, Math.min(1, floodRisk));
  const risk01 = Math.max(
    0,
    Math.min(1, 0.42 * exposure + 0.38 * flood01 + 0.2 * aqiFactor)
  );

  const peopleAffected = Math.round(population * exposure * 0.25);

  // ── Economic loss ──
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

  self.postMessage({
    population: Math.round(population),
    peopleAffected,
    economicLossCr,
    exposure: Number(exposure.toFixed(2)),
    risk: Number(risk01.toFixed(4)),
    riskLabel,
  });
};

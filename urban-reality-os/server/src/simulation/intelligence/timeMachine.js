/**
 * Digital Twin Time Machine (#20).
 *
 * The same layer moves through time: 2020 → 2026 → 2035 → 2050.
 * Past years are modeled back-casts (NOT observations) unless observed series are supplied.
 */
import { clamp } from './geo.js';
import { normalizeLandUse, METRICS } from './zoneModel.js';
import { BASE_YEAR } from './referenceData.js';
import { DATA_KINDS, makeProvenance } from './provenance.js';

export const TIMELINE_YEARS = [2020, 2022, 2024, 2026, 2030, 2035, 2040, 2050];

export const CLIMATE_TRENDS = {
  airTempCPerYear: { value: 0.025, basis: 'South Asia warming ~0.2–0.3 °C/decade under SSP2-4.5 (IPCC AR6 WG1 Atlas)' },
  extremeRainPerDecade: { value: 0.05, basis: 'Extreme hourly rainfall intensity +~5%/decade (Clausius–Clapeyron scaling with regional warming)' },
};

export const TIME_PROVENANCE = makeProvenance({
  source: 'Time machine v1 (zone model projection)',
  kind: DATA_KINDS.MODELED,
  method: 'Compound zone growth (city rates, faster at developable fringe) + vacant-land absorption + climate trends; past years are back-casts',
  assumptions: [
    CLIMATE_TRENDS.airTempCPerYear.basis,
    CLIMATE_TRENDS.extremeRainPerDecade.basis,
    'Infrastructure capacity held at 2026 levels unless a scenario adds capacity.',
    'AQI is only available for the current observation; historical/future AQI is not projected here.',
  ],
  layer: 'time',
});

/** Build a model clone projected to `year`. */
export function projectModel(base, year) {
  const dy = year - (base.meta.year || BASE_YEAR);
  const model = base.clone();
  for (const z of model.zones) {
    const g = z.annualGrowth ?? 0.02;
    const popMult = (1 + g) ** dy;
    const jobMult = (1 + g * 0.9) ** dy;
    const addedPop = z.population * (popMult - 1);
    z.population *= popMult;
    z.jobs *= jobMult;
    if (dy > 0 && z.landUse.vacant > 0.02) {
      const areaHa = z.areaKm2 * 100;
      const absorbed = clamp(addedPop / 350 / Math.max(areaHa, 1), 0, z.landUse.vacant * 0.9);
      z.landUse = normalizeLandUse({
        ...z.landUse,
        vacant: z.landUse.vacant - absorbed,
        residential: z.landUse.residential + absorbed * 0.75,
        mixed: z.landUse.mixed + absorbed * 0.15,
        transport: z.landUse.transport + absorbed * 0.1,
      });
    }
    if (year !== (base.meta.year || BASE_YEAR)) z.aqiBase = null;
  }
  model.env = {
    ...model.env,
    designStormMmHr: base.env.designStormMmHr * (1 + CLIMATE_TRENDS.extremeRainPerDecade.value * dy / 10),
    heatDay: { ...base.env.heatDay, airTempC: base.env.heatDay.airTempC + CLIMATE_TRENDS.airTempCPerYear.value * dy },
  };
  model.meta = { ...model.meta, year, projected: dy !== 0, backcast: dy < 0 };
  model.invalidate();
  return model;
}

/**
 * Time series for one metric across years.
 * @returns {{ years, metric, city:number[], perZone: Record<string, number[]>, frames }}
 */
export function timeSeries(base, metricKey, years = TIMELINE_YEARS) {
  const perZone = {};
  const city = [];
  const frames = [];
  for (const y of years) {
    const model = y === (base.meta.year || BASE_YEAR) ? base : projectModel(base, y);
    const agg = model.aggregate();
    const cityValue = metricKey in agg ? agg[metricKey] : null;
    city.push(Number.isFinite(cityValue) ? cityValue : null);
    for (const z of model.zones) {
      const v = model.metrics(z.id)?.[metricKey];
      (perZone[z.id] ||= []).push(Number.isFinite(v) ? v : null);
    }
    frames.push({
      year: y,
      kind: y < (base.meta.year || BASE_YEAR) ? 'backcast' : y === (base.meta.year || BASE_YEAR) ? 'baseline' : 'projection',
      population: agg.population,
      heatExposedPop: agg.heatExposedPop,
      floodExposedPop: agg.floodExposedPop,
      waterStress: agg.waterStress,
      vc: agg.vc,
      designStormMmHr: model.env.designStormMmHr,
      airTempC: model.env.heatDay.airTempC,
    });
  }
  return {
    metric: metricKey,
    label: METRICS[metricKey]?.label || metricKey,
    years,
    city,
    perZone,
    frames,
    provenance: TIME_PROVENANCE,
  };
}

/**
 * Mechanistic zone model — the single source of derived urban metrics.
 *
 * Every engine (what-if, land use, policy, green infrastructure, budget, time machine)
 * changes zone *primitives* and re-derives through deriveZoneMetrics(). This keeps the
 * causal chain consistent: population → trips → congestion → emissions → AQI exposure, etc.
 *
 * Coefficients are planning-grade assumptions, documented in ASSUMPTIONS with their basis.
 */
import { clamp } from './geo.js';
import { DATA_KINDS, makeProvenance } from './provenance.js';

export const LAND_USES = Object.freeze([
  'residential', 'commercial', 'industrial', 'institutional', 'green', 'transport', 'mixed', 'vacant',
]);

export const LAND_USE_LABELS = {
  residential: 'Residential',
  commercial: 'Commercial',
  industrial: 'Industrial',
  institutional: 'Institutional',
  green: 'Green space',
  transport: 'Transport',
  mixed: 'Mixed-use',
  vacant: 'Vacant / developable',
};

/** Per-hectare intensity parameters by land use (gross, planning-grade). */
export const LAND_USE_PARAMS = {
  residential: { popPerHa: 350, jobsPerHa: 20, impervious: 0.70, vegetation: 0.15, buildingDensity: 0.60, emission: 0.0 },
  commercial: { popPerHa: 40, jobsPerHa: 400, impervious: 0.90, vegetation: 0.05, buildingDensity: 0.90, emission: 0.1 },
  industrial: { popPerHa: 20, jobsPerHa: 150, impervious: 0.85, vegetation: 0.05, buildingDensity: 0.60, emission: 1.0 },
  institutional: { popPerHa: 60, jobsPerHa: 120, impervious: 0.55, vegetation: 0.30, buildingDensity: 0.45, emission: 0.0 },
  green: { popPerHa: 0, jobsPerHa: 2, impervious: 0.05, vegetation: 0.85, buildingDensity: 0.02, emission: 0.0 },
  transport: { popPerHa: 0, jobsPerHa: 30, impervious: 0.90, vegetation: 0.05, buildingDensity: 0.10, emission: 0.2 },
  mixed: { popPerHa: 250, jobsPerHa: 200, impervious: 0.80, vegetation: 0.10, buildingDensity: 0.75, emission: 0.05 },
  vacant: { popPerHa: 5, jobsPerHa: 2, impervious: 0.15, vegetation: 0.35, buildingDensity: 0.05, emission: 0.0 },
};

export const ASSUMPTIONS = {
  tripRatePerCapita: { value: 1.6, basis: 'Delhi CMP / RITES household surveys: ~1.4–1.8 person-trips per capita per day' },
  tripAttractionPerJob: { value: 0.9, basis: 'Work + business trip attraction per job (planning norm)' },
  vehicleModeShare: { value: 0.45, basis: 'Private + IPT motorised share ~40–50% outside walk/cycle/transit (Delhi CMP 2021)' },
  transitModeShift: { value: 0.12, basis: 'Reduction in vehicle share within ~1 km of metro (TOD literature, 8–15%)' },
  peakHourFactor: { value: 0.09, basis: 'Peak-hour share of daily vehicle trips (IRC:106 range 8–10%)' },
  laneCapacityPcu: { value: 1800, basis: 'Urban arterial lane capacity ~1,800 PCU/h (IRC:106-1990)' },
  bprAlpha: { value: 0.15, basis: 'Bureau of Public Roads travel-time function α=0.15, β=4' },
  localTrafficPmShare: { value: 0.22, basis: 'Vehicles ~17–28% of Delhi PM2.5 (IIT-Kanpur 2016; TERI-ARAI 2018 source apportionment)' },
  localIndustryPmShare: { value: 0.10, basis: 'Industry ~7–11% of Delhi PM2.5 (same studies); scaled by industrial land share' },
  heavyVehicleShareOfTrafficPm: { value: 0.40, basis: 'Heavy-duty vehicles contribute a disproportionate share of vehicular PM (TERI-ARAI 2018)' },
  domesticLpcd: { value: 150, basis: 'CPHEEO norm for metro cities with sewerage: 150 lpcd' },
  nonDomesticPerJobLitres: { value: 45, basis: 'Institutional/commercial per-employee norm (CPHEEO/NBC ~45 l/day)' },
  sewageReturnFactor: { value: 0.8, basis: 'CPHEEO: ~80% of supplied water returns as sewage' },
  bedsPer1000: { value: 3, basis: 'Commonly used planning benchmark ~3 beds per 1,000 (WHO/NHP discussion)' },
  emsCallsPerCapitaYear: { value: 0.05, basis: 'Order-of-magnitude EMS call rate for large Indian metros' },
  powerKwPerCapita: { value: 0.30, basis: 'Delhi peak ~8.6 GW / ~22 M people ≈ 0.39 kW per capita incl. commercial (split)' },
  powerKwPerJob: { value: 0.25, basis: 'Commercial/industrial share of peak load allocated per job' },
  uhiImpervious: { value: 6.0, basis: 'Surface UHI in Delhi 2–8 °C, strongly correlated with imperviousness (Landsat LST studies)' },
  uhiVegetation: { value: 4.0, basis: 'NDVI cooling of 2–5 °C for dense vegetation cover' },
  uhiBuilding: { value: 1.5, basis: 'Building mass / canyon heat storage' },
  uhiWind: { value: 0.4, basis: 'Ventilation cooling per m/s wind' },
  runoffBase: { value: 0.15, basis: 'Rational method C for pervious ground' },
  runoffImpervious: { value: 0.75, basis: 'Rational method C increase for impervious surfaces (C≈0.9 fully paved)' },
  emergencySpeedKmh: { value: 25, basis: 'Free-flow urban emergency vehicle speed' },
  circuityFactor: { value: 1.3, basis: 'Network distance / straight-line distance for Indian cities' },
};

export const DEFAULT_ENV = Object.freeze({
  designStormMmHr: 50,
  heatDay: { airTempC: 42, rh: 0.3, windMs: 2.0, label: 'Design heat day (May–June typical, rural reference 42 °C)' },
  // Apparent-temperature threshold for "extreme heat exposure". Background heat index on the
  // design day is ~47 °C, so exposure is driven by the local UHI increment above it.
  heatThresholdC: 49,
});

export function landUseBlend(landUse, key) {
  let s = 0;
  for (const lu of LAND_USES) s += (landUse?.[lu] || 0) * LAND_USE_PARAMS[lu][key];
  return s;
}

export function normalizeLandUse(landUse) {
  const out = {};
  let sum = 0;
  for (const lu of LAND_USES) {
    out[lu] = Math.max(0, Number(landUse?.[lu]) || 0);
    sum += out[lu];
  }
  if (sum <= 0) return { ...out, vacant: 1 };
  for (const lu of LAND_USES) out[lu] /= sum;
  return out;
}

/** Steadman / NOAA apparent temperature (°C) for hot conditions. */
export function heatIndexC(tC, rh) {
  const t = tC * 9 / 5 + 32;
  const r = clamp(rh, 0, 1) * 100;
  let hi = 0.5 * (t + 61 + (t - 68) * 1.2 + r * 0.094);
  if (hi >= 80) {
    hi = -42.379 + 2.04901523 * t + 10.14333127 * r - 0.22475541 * t * r
      - 0.00683783 * t * t - 0.05481717 * r * r + 0.00122874 * t * t * r
      + 0.00085282 * t * r * r - 0.00000199 * t * t * r * r;
  }
  return ((hi - 32) * 5) / 9;
}

const sigmoid = (x) => 1 / (1 + Math.exp(-x));

/** Emission index of a ~4 km² zone that is ~25% industrial (normalises the industry AQI term). */
const INDUSTRIAL_EMISSION_TYPICAL = 10000;

/**
 * Derive every metric for one zone.
 * @param {object} z   zone primitives (see CityModel)
 * @param {object} env environment (DEFAULT_ENV + live overrides)
 */
export function deriveZoneMetrics(z, env = DEFAULT_ENV) {
  const A = ASSUMPTIONS;
  const m = z.modifiers || {};
  const areaHa = z.areaKm2 * 100;
  const lu = z.landUse;

  const greenFrac = clamp((m.greenHaAdded || 0) / Math.max(areaHa, 1), 0, 0.6);
  const perviousFrac = clamp((m.perviousHa || 0) / Math.max(areaHa, 1), 0, 0.3);
  const greenRoofFrac = clamp((m.greenRoofHa || 0) / Math.max(areaHa, 1), 0, 0.2);
  const impervious = clamp(landUseBlend(lu, 'impervious') - greenFrac * 0.8 - perviousFrac * 0.6 - greenRoofFrac * 0.5, 0.02, 0.98);
  const vegetation = clamp(landUseBlend(lu, 'vegetation') + greenFrac * 0.8 + greenRoofFrac * 0.4 + (m.coolingCorridorHa || 0) / Math.max(areaHa, 1) * 0.6, 0, 0.95);
  const buildingDensity = clamp(landUseBlend(lu, 'buildingDensity') * (0.6 + 0.4 * clamp(z.population / Math.max(areaHa, 1) / 300)), 0, 1);

  // ── Mobility ────────────────────────────────────────────────
  const personTrips = z.population * A.tripRatePerCapita.value + z.jobs * A.tripAttractionPerJob.value;
  const transitShift = A.transitModeShift.value * Math.exp(-(z.metroKm ?? 5) / 1.0);
  const vehicleShare = clamp(A.vehicleModeShare.value - transitShift, 0.15, 0.7);
  const vehicleTrips = personTrips * vehicleShare * (m.trafficDemandMult ?? 1) * (m.carTripMult ?? 1);
  const peakVeh = vehicleTrips * A.peakHourFactor.value * (m.peakSpreadMult ?? 1);
  const capacity = Math.max(200, z.roadCapacity * (1 + (m.roadCapacityPct || 0)) * (m.closureCapacityMult ?? 1));
  const vc = peakVeh / capacity;
  // BPR is only meaningful near capacity; beyond v/c≈2 queues spill and the curve is capped.
  const tti = 1 + A.bprAlpha.value * Math.min(vc, 2) ** 4;

  // ── Air quality ─────────────────────────────────────────────
  const heavyShareMult = m.heavyVehicleShareMult ?? 1;
  const vehEmission = vehicleTrips * (m.vehicleEmissionMult ?? 1)
    * (1 - A.heavyVehicleShareOfTrafficPm.value + A.heavyVehicleShareOfTrafficPm.value * heavyShareMult)
    * (0.7 + 0.3 * tti);
  const indEmission = areaHa * landUseBlend(lu, 'emission') * 100 * (m.industrialEmissionMult ?? 1);
  let aqi = null;
  if (Number.isFinite(z.aqiBase)) {
    const vRef = z.refs?.vehEmission || vehEmission || 1;
    const iRef = z.refs?.indEmission ?? indEmission;
    const localT = A.localTrafficPmShare.value;
    // Industry term is additive and calibrated so the baseline reproduces the observed AQI.
    const iTerm = (e) => A.localIndustryPmShare.value * clamp(e / INDUSTRIAL_EMISSION_TYPICAL, 0, 2);
    const vegDeposition = 1 - 0.04 * (greenFrac / 0.1); // ~0.4 AQI-% per 1% of area greened (dry deposition, local)
    aqi = z.aqiBase * (
      1 - localT - iTerm(iRef)
      + localT * (vehEmission / vRef)
      + iTerm(indEmission)
    ) * clamp(vegDeposition, 0.9, 1);
  }
  const aqiExposure = aqi != null ? z.population * aqi : null;

  // ── Heat ────────────────────────────────────────────────────
  const hd = env.heatDay || DEFAULT_ENV.heatDay;
  const uhi = A.uhiImpervious.value * impervious - A.uhiVegetation.value * vegetation
    + A.uhiBuilding.value * buildingDensity - A.uhiWind.value * (hd.windMs - 2)
    - (m.coolingDeltaC || 0);
  const surfaceTempC = hd.airTempC + uhi;
  const apparentTempC = heatIndexC(hd.airTempC + uhi * 0.35, hd.rh);
  const heatExposedShare = sigmoid((apparentTempC - (env.heatThresholdC ?? DEFAULT_ENV.heatThresholdC)) / 0.7);
  const heatExposedPop = z.population * heatExposedShare;

  // ── Flood / drainage ────────────────────────────────────────
  const C = A.runoffBase.value + A.runoffImpervious.value * impervious;
  const storm = (env.designStormMmHr ?? DEFAULT_ENV.designStormMmHr) * (m.rainfallMult ?? 1);
  const runoffMmHr = C * storm;
  const retentionMm = ((m.retentionM3 || 0) / Math.max(z.areaKm2 * 1e6, 1)) * 1000;
  const capacityMmHr = z.drainageCapacityMmHr * (1 + (m.drainageUpgradePct || 0)) + retentionMm;
  const drainagePressure = runoffMmHr / Math.max(capacityMmHr, 1);
  const pondingMm = Math.max(0, runoffMmHr - capacityMmHr) * (0.5 + z.floodSusceptibility);
  const floodRisk = clamp(0.35 * z.floodSusceptibility + 0.65 * clamp((drainagePressure - 0.7) / 1.3));
  const floodExposedPop = z.population * clamp(pondingMm / 30) * (0.4 + 0.6 * z.floodSusceptibility);

  // ── Water ───────────────────────────────────────────────────
  const waterDemandMLD = (z.population * (m.lpcd ?? A.domesticLpcd.value) + z.jobs * A.nonDomesticPerJobLitres.value) / 1e6 * (m.waterDemandMult ?? 1);
  const waterSupplyMLD = Math.max(0.01, z.waterSupplyMLD * (1 + (m.waterSupplyPct || 0)));
  const waterStress = waterDemandMLD / waterSupplyMLD;
  const sewageMLD = A.sewageReturnFactor.value * Math.min(waterDemandMLD, waterSupplyMLD * 1.15);
  const groundwaterDraw = Math.max(0, waterDemandMLD - waterSupplyMLD);
  const groundwaterStress = clamp(z.groundwaterStress + 0.4 * (groundwaterDraw / Math.max(waterDemandMLD, 0.01)));

  // ── Health / emergency ──────────────────────────────────────
  const bedsNeeded = z.population / 1000 * A.bedsPer1000.value;
  const bedsPer1000 = z.access?.bedsPer1000 ?? null;
  const hospitalDemandLoad = bedsPer1000 != null ? A.bedsPer1000.value / Math.max(bedsPer1000, 0.05) : null;
  const hospitalKm = z.access?.hospitalKm ?? null;
  const emergencyMinutes = hospitalKm != null
    ? (hospitalKm * A.circuityFactor.value / (A.emergencySpeedKmh.value / tti)) * 60 + 3
    : null;
  const emergencyAccess = emergencyMinutes != null ? clamp(1 - (emergencyMinutes - 8) / 22) : null;
  const emsCallsPerDay = z.population * A.emsCallsPerCapitaYear.value / 365
    * (1 + 0.5 * heatExposedShare + 0.3 * floodRisk);

  // ── Power / load ────────────────────────────────────────────
  const powerMW = (z.population * A.powerKwPerCapita.value + z.jobs * A.powerKwPerJob.value) / 1000
    * (1 + 0.15 * heatExposedShare);
  const infraLoad = (clamp(vc / 1.2) + clamp(waterStress / 1.5) + clamp(drainagePressure / 2)
    + clamp(hospitalDemandLoad != null ? hospitalDemandLoad / 3 : 0.5)) / 4;

  return {
    population: z.population,
    jobs: z.jobs,
    densityPerKm2: z.population / Math.max(z.areaKm2, 0.01),
    impervious,
    vegetation,
    buildingDensity,
    personTrips,
    vehicleTrips,
    peakVehPerHr: peakVeh,
    roadCapacity: capacity,
    vc,
    tti,
    vehEmission,
    indEmission,
    aqi,
    aqiExposure,
    uhiC: uhi,
    surfaceTempC,
    apparentTempC,
    heatExposedPop,
    heatExposedShare,
    runoffMmHr,
    drainageCapacityMmHr: capacityMmHr,
    drainagePressure,
    pondingMm,
    floodRisk,
    floodExposedPop,
    waterDemandMLD,
    waterSupplyMLD,
    waterStress,
    sewageMLD,
    groundwaterStress,
    bedsNeeded,
    bedsPer1000,
    hospitalDemandLoad,
    emergencyMinutes,
    emergencyAccess,
    emsCallsPerDay,
    powerMW,
    infraLoad,
  };
}

/**
 * Metric catalog — labels, units, direction and provenance for UI/map/evidence.
 * higherIsWorse drives colour ramps and risk ranking.
 */
export const METRICS = {
  population: { label: 'Population', unit: 'people', fmt: 'int', higherIsWorse: false, group: 'human', layer: 'population' },
  densityPerKm2: { label: 'Population density', unit: '/km²', fmt: 'int', higherIsWorse: true, group: 'human', layer: 'population' },
  jobs: { label: 'Jobs', unit: 'jobs', fmt: 'int', higherIsWorse: false, group: 'human', layer: 'landuse' },
  aqi: { label: 'AQI (local)', unit: 'AQI', fmt: 'int', higherIsWorse: true, group: 'environment', layer: 'aqi' },
  apparentTempC: { label: 'Heat (apparent temp)', unit: '°C', fmt: 'dec1', higherIsWorse: true, group: 'environment', layer: 'heat' },
  uhiC: { label: 'Urban heat island', unit: '°C', fmt: 'dec1', higherIsWorse: true, group: 'environment', layer: 'heat' },
  floodRisk: { label: 'Flood risk', unit: '0–1', fmt: 'pct', higherIsWorse: true, group: 'environment', layer: 'flood' },
  vc: { label: 'Traffic (volume/capacity)', unit: 'v/c', fmt: 'dec2', higherIsWorse: true, group: 'mobility', layer: 'traffic' },
  tti: { label: 'Travel-time index', unit: '×', fmt: 'dec2', higherIsWorse: true, group: 'mobility', layer: 'traffic' },
  emergencyMinutes: { label: 'Emergency access time', unit: 'min', fmt: 'dec1', higherIsWorse: true, group: 'mobility', layer: 'emergency' },
  bedsPer1000: { label: 'Accessible hospital beds', unit: '/1000', fmt: 'dec2', higherIsWorse: false, group: 'infrastructure', layer: 'emergency' },
  drainagePressure: { label: 'Drainage pressure', unit: 'runoff/capacity', fmt: 'dec2', higherIsWorse: true, group: 'infrastructure', layer: 'flood' },
  waterStress: { label: 'Water stress', unit: 'demand/supply', fmt: 'dec2', higherIsWorse: true, group: 'infrastructure', layer: 'water' },
  groundwaterStress: { label: 'Groundwater stress', unit: '0–1', fmt: 'pct', higherIsWorse: true, group: 'infrastructure', layer: 'water' },
  vegetation: { label: 'Vegetation cover', unit: 'share', fmt: 'pct', higherIsWorse: false, group: 'environment', layer: 'green' },
  impervious: { label: 'Impervious surface', unit: 'share', fmt: 'pct', higherIsWorse: true, group: 'environment', layer: 'green' },
  infraLoad: { label: 'Infrastructure load', unit: '0–1', fmt: 'pct', higherIsWorse: true, group: 'infrastructure', layer: 'infrastructure' },
  powerMW: { label: 'Peak power demand', unit: 'MW', fmt: 'dec1', higherIsWorse: false, group: 'infrastructure', layer: 'infrastructure' },
  waterDemandMLD: { label: 'Water demand', unit: 'MLD', fmt: 'dec2', higherIsWorse: false, group: 'infrastructure', layer: 'water' },
  sewageMLD: { label: 'Sewage generation', unit: 'MLD', fmt: 'dec2', higherIsWorse: false, group: 'infrastructure', layer: 'water' },
  heatExposedShare: { label: 'Heat-exposed share', unit: 'share of residents', fmt: 'pct', higherIsWorse: true, group: 'human', layer: 'heat' },
  heatExposedPop: { label: 'Heat-exposed population', unit: 'people', fmt: 'int', higherIsWorse: true, group: 'human', layer: 'heat' },
  floodExposedPop: { label: 'Flood-exposed population', unit: 'people', fmt: 'int', higherIsWorse: true, group: 'human', layer: 'flood' },
  emsCallsPerDay: { label: 'Emergency demand', unit: 'calls/day', fmt: 'dec1', higherIsWorse: true, group: 'human', layer: 'emergency' },
  hospitalDemandLoad: { label: 'Hospital demand load', unit: 'need/access', fmt: 'dec2', higherIsWorse: true, group: 'infrastructure', layer: 'emergency' },
};

export function metricProvenance(key, extra = {}) {
  const def = METRICS[key] || { label: key };
  if (key === 'aqi') {
    return makeProvenance({
      source: extra.aqiSource || 'AQI API station observations (IDW-interpolated)',
      kind: extra.aqiKind || DATA_KINDS.LIVE,
      updatedAt: extra.aqiUpdatedAt || null,
      maxAgeMinutes: 90,
      method: 'Inverse-distance weighting of station AQI, adjusted for modeled local traffic/industry emissions',
      coverage: extra.aqiCoverage || null,
      layer: 'aqi',
      assumptions: [ASSUMPTIONS.localTrafficPmShare.basis, ASSUMPTIONS.localIndustryPmShare.basis],
    });
  }
  if (key === 'population' || key === 'densityPerKm2') {
    return makeProvenance({
      source: 'Zone model v1 — density kernels calibrated to approximate 2026 city totals',
      kind: DATA_KINDS.MODELED,
      method: 'Gaussian urban-core kernels × residential land share, normalised per city',
      layer: 'population',
      assumptions: ['Not a census count. Replace with ward census / WorldPop grid when available.'],
    });
  }
  return makeProvenance({
    source: `Zone model v1 — ${def.label}`,
    kind: DATA_KINDS.MODELED,
    method: MODEL_METHODS[key] || 'Mechanistic planning model (see ASSUMPTIONS)',
    layer: def.layer || null,
  });
}

const MODEL_METHODS = {
  vc: 'Trip generation × vehicle mode share × peak factor ÷ corridor + local road capacity',
  tti: 'BPR function t = t0 (1 + 0.15 (v/c)^4)',
  apparentTempC: 'Design heat day + UHI(impervious, vegetation, building mass, wind) → NOAA heat index',
  uhiC: 'UHI = 6·impervious − 4·vegetation + 1.5·building density − 0.4·(wind−2)',
  floodRisk: 'Rational method runoff (C·i) vs drainage capacity, weighted by river/drain/hotspot susceptibility',
  drainagePressure: 'Runoff rate (C·i) ÷ drainage design capacity (+retention storage)',
  waterStress: 'Demand (150 lpcd + 45 l/job) ÷ allocated treatment-plant supply',
  emergencyMinutes: 'Nearest hospital distance × circuity ÷ congested emergency speed + 3 min dispatch',
  bedsPer1000: 'Two-step floating catchment area (2SFCA), 10 km catchment',
  infraLoad: 'Mean of normalised road v/c, water stress, drainage pressure and hospital load',
};

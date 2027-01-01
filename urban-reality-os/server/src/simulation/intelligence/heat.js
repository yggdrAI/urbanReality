/**
 * Urban Heat Island intelligence (#6).
 *
 * Heat vulnerability = exposure × sensitivity × (1 − adaptive capacity), each component
 * exposed separately so officials can see *why* a neighbourhood ranks high.
 */
import { haversineKm, clamp } from './geo.js';
import { runWhatIf } from './scenario.js';
import { ASSUMPTIONS } from './zoneModel.js';
import { DATA_KINDS, makeProvenance, evidence } from './provenance.js';

export const HEAT_PROVENANCE = makeProvenance({
  source: 'Heat model v1 (zone model UHI + NOAA heat index)',
  kind: DATA_KINDS.MODELED,
  method: 'UHI = 6·impervious − 4·vegetation + 1.5·building density − 0.4·(wind−2); apparent temp via heat index on a design heat day',
  assumptions: [ASSUMPTIONS.uhiImpervious.basis, ASSUMPTIONS.uhiVegetation.basis, 'No satellite LST ingested yet — model is uncalibrated against Landsat/MODIS.'],
  layer: 'heat',
});

export function heatVulnerability(model, { limit = 10, cityId = null } = {}) {
  const rows = [];
  for (const z of model.zones) {
    if (cityId && z.cityId !== cityId) continue;
    const m = model.metrics(z.id);
    const exposure = clamp((m.apparentTempC - 46) / 5);
    const sensitivity = clamp(0.6 * clamp(m.densityPerKm2 / 40000) + 0.4 * clamp(1 - m.vegetation * 2.5));
    const adaptive = clamp(0.5 * (m.emergencyAccess ?? 0.3) + 0.3 * clamp(1 - (m.waterStress - 0.8)) + 0.2 * m.vegetation * 2);
    const vulnerability = clamp(exposure * (0.4 + 0.6 * sensitivity) * (1 - 0.5 * adaptive));
    rows.push({
      id: z.id,
      name: z.name,
      city: z.cityName,
      centroid: z.centroid,
      population: m.population,
      apparentTempC: m.apparentTempC,
      uhiC: m.uhiC,
      vegetation: m.vegetation,
      impervious: m.impervious,
      heatExposedPop: m.heatExposedPop,
      components: { exposure, sensitivity, adaptiveCapacity: adaptive },
      decomposition: {
        impervious: ASSUMPTIONS.uhiImpervious.value * m.impervious,
        vegetation: -ASSUMPTIONS.uhiVegetation.value * m.vegetation,
        buildingMass: ASSUMPTIONS.uhiBuilding.value * m.buildingDensity,
        wind: -ASSUMPTIONS.uhiWind.value * ((model.env.heatDay?.windMs ?? 2) - 2),
      },
      vulnerability,
    });
  }
  rows.sort((a, b) => b.vulnerability * Math.sqrt(b.population) - a.vulnerability * Math.sqrt(a.population));
  const agg = model.aggregate(cityId ? (z) => z.cityId === cityId : undefined);
  return {
    designDay: model.env.heatDay,
    thresholdC: model.env.heatThresholdC,
    city: { heatExposedPop: agg.heatExposedPop, population: agg.population, uhiC: agg.uhiC, apparentTempC: agg.apparentTempC },
    top: rows.slice(0, limit),
    all: rows,
    provenance: HEAT_PROVENANCE,
  };
}

/**
 * "What if we add N hectares of green space here?" — includes park-cool-island spillover
 * to neighbouring zones (cooling decays over ~1.5 km).
 */
export function simulateGreenSpace(model, { zoneId, hectares = 20, spilloverKm = 2.5 }) {
  const target = model.byId.get(zoneId);
  if (!target) throw new Error(`Unknown zone ${zoneId}`);
  const neighbours = model.zones.filter((z) => z.id !== zoneId && haversineKm(z.centroid, target.centroid) <= spilloverKm);
  const scopeIds = [zoneId, ...neighbours.map((z) => z.id)];
  const res = runWhatIf(model, {
    label: `+${hectares} ha green space in ${target.name}`,
    zoneIds: scopeIds,
    recomputeAccess: false,
    perZone: (z) => {
      if (z.id === zoneId) return { greenHa: hectares };
      const d = haversineKm(z.centroid, target.centroid);
      // Park cool island: ~0.3 °C per 10 ha at the edge, decaying with distance.
      return { modifiers: { coolingDeltaC: 0.03 * hectares * Math.exp(-d / 1.5) } };
    },
  });
  const b = res.before;
  const a = res.after;
  return {
    ...res,
    heat: {
      temperatureExposure: { before: b.uhiC, after: a.uhiC, unit: '°C UHI (population-weighted)' },
      populationExposed: { before: b.heatExposedPop, after: a.heatExposedPop },
      coolingImpactPct: b.uhiC > 0 ? ((b.uhiC - a.uhiC) / b.uhiC) * 100 : 0,
      targetZone: {
        before: model.metrics(zoneId),
        after: res.scenario.metrics(zoneId),
      },
      spilloverZones: neighbours.length,
    },
    evidence: [...res.evidence, evidence('heat', 'Heat model', HEAT_PROVENANCE)],
  };
}

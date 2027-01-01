/**
 * Urban Water Twin (#8).
 *
 * Tracks demand, treatment-plant supply, groundwater draw, sewage, stormwater runoff and
 * drainage per zone, and projects stress with population growth to find which wards
 * become vulnerable first.
 */
import { projectModel, TIMELINE_YEARS } from './timeMachine.js';
import { ASSUMPTIONS } from './zoneModel.js';
import { DATA_KINDS, makeProvenance, evidence } from './provenance.js';

export const WATER_THRESHOLDS = { stressed: 1.25, critical: 1.5 };

export const WATER_PROVENANCE = makeProvenance({
  source: 'Urban water twin v1',
  kind: DATA_KINDS.MODELED,
  method: 'Demand = 150 lpcd + 45 l/job; supply = treatment-plant capacity allocated by distance-decay (Delhi) or per-capita service level (other cities); sewage = 80% return; stormwater via rational method',
  assumptions: [
    ASSUMPTIONS.domesticLpcd.basis,
    ASSUMPTIONS.sewageReturnFactor.basis,
    'Plant capacities are approximate public figures; distribution losses (~40% NRW) not modeled separately.',
    'Groundwater stress informed by CGWB over-exploitation pattern (approximate, not block-level data).',
  ],
  layer: 'water',
});

function waterRows(model) {
  return model.zones.map((z) => {
    const m = model.metrics(z.id);
    return {
      id: z.id,
      name: z.name,
      city: z.cityName,
      cityId: z.cityId,
      population: m.population,
      demandMLD: m.waterDemandMLD,
      supplyMLD: m.waterSupplyMLD,
      stress: m.waterStress,
      sewageMLD: m.sewageMLD,
      groundwaterStress: m.groundwaterStress,
      stormRunoffMm: m.runoffMmHr,
      drainagePressure: m.drainagePressure,
      waterPlantId: z.access?.waterPlantId || null,
    };
  });
}

export function waterSnapshot(model) {
  const rows = waterRows(model);
  const agg = model.aggregate();
  const byCity = {};
  for (const r of rows) {
    const c = (byCity[r.cityId] ||= { city: r.city, demandMLD: 0, supplyMLD: 0, sewageMLD: 0, population: 0 });
    c.demandMLD += r.demandMLD;
    c.supplyMLD += r.supplyMLD;
    c.sewageMLD += r.sewageMLD;
    c.population += r.population;
  }
  for (const c of Object.values(byCity)) c.stress = c.demandMLD / Math.max(c.supplyMLD, 0.01);
  return {
    year: model.meta.year,
    totals: {
      demandMLD: agg.waterDemandMLD,
      supplyMLD: agg.waterSupplyMLD,
      stress: agg.waterStress,
      sewageMLD: agg.sewageMLD,
      groundwaterStress: agg.groundwaterStress,
      drainagePressure: agg.drainagePressure,
    },
    byCity,
    stressedZones: rows.filter((r) => r.stress >= WATER_THRESHOLDS.stressed).length,
    criticalZones: rows.filter((r) => r.stress >= WATER_THRESHOLDS.critical).length,
    rows,
  };
}

/**
 * Projected water stress + "which wards become vulnerable first".
 */
export function projectWaterStress(base, { years = TIMELINE_YEARS.filter((y) => y >= 2026), limit = 12 } = {}) {
  const timeline = [];
  const firstCross = new Map();
  for (const y of years) {
    const model = y === base.meta.year ? base : projectModel(base, y);
    const snap = waterSnapshot(model);
    timeline.push({
      year: y,
      demandMLD: snap.totals.demandMLD,
      supplyMLD: snap.totals.supplyMLD,
      stress: snap.totals.stress,
      stressedZones: snap.stressedZones,
      criticalZones: snap.criticalZones,
      sewageMLD: snap.totals.sewageMLD,
    });
    for (const r of snap.rows) {
      if (r.stress >= WATER_THRESHOLDS.critical && !firstCross.has(r.id)) {
        firstCross.set(r.id, { ...r, year: y });
      }
    }
  }
  const baseRows = new Map(waterRows(base).map((r) => [r.id, r]));
  const vulnerableFirst = [...firstCross.values()]
    .filter((r) => (baseRows.get(r.id)?.stress ?? 0) < WATER_THRESHOLDS.critical)
    .sort((a, b) => a.year - b.year || b.population - a.population)
    .slice(0, limit)
    .map((r) => ({ ...r, baselineStress: baseRows.get(r.id)?.stress ?? null }));
  const alreadyCritical = [...baseRows.values()]
    .filter((r) => r.stress >= WATER_THRESHOLDS.critical)
    .sort((a, b) => b.population * b.stress - a.population * a.stress)
    .slice(0, limit);
  return {
    thresholds: WATER_THRESHOLDS,
    timeline,
    vulnerableFirst,
    alreadyCritical,
    provenance: WATER_PROVENANCE,
    evidence: [evidence('water', 'Water balance model', WATER_PROVENANCE)],
  };
}

/**
 * Green Infrastructure Planner (#7).
 *
 * Interventions change zone primitives (imperviousness, vegetation, retention storage,
 * drainage capacity, cooling) and are evaluated jointly on flood + heat + AQI + exposure.
 */
import { runWhatIf } from './scenario.js';
import { DATA_KINDS, makeProvenance, evidence } from './provenance.js';

/** Unit effects and indicative costs (₹ crore). Costs exclude land acquisition. */
export const GREEN_INTERVENTIONS = {
  urban_forest: {
    label: 'Urban forest',
    unit: 'ha',
    defaultQty: 10,
    costCrPerUnit: 0.5,
    effect: (q) => ({ greenHa: q }),
    basis: 'Miyawaki-style dense planting; cooling + infiltration + PM deposition',
  },
  rain_garden: {
    label: 'Rain gardens',
    unit: 'units (0.1 ha)',
    defaultQty: 40,
    costCrPerUnit: 0.05,
    effect: (q) => ({ modifiers: { perviousHa: q * 0.1, retentionM3: q * 120 } }),
    basis: 'Bioretention ~120 m³ storage per 0.1 ha cell',
  },
  permeable_pavement: {
    label: 'Permeable pavement',
    unit: 'ha',
    defaultQty: 15,
    costCrPerUnit: 1.2,
    effect: (q) => ({ modifiers: { perviousHa: q } }),
    basis: 'Reduces effective imperviousness; infiltration 50–80% of design storm',
  },
  retention_pond: {
    label: 'Retention pond',
    unit: 'ponds (20,000 m³)',
    defaultQty: 2,
    costCrPerUnit: 3,
    effect: (q) => ({ modifiers: { retentionM3: q * 20000 } }),
    basis: 'Detention storage attenuates peak runoff for the design hour',
  },
  green_roof: {
    label: 'Green roofs',
    unit: 'ha of roof',
    defaultQty: 5,
    costCrPerUnit: 1.5,
    effect: (q) => ({ modifiers: { greenRoofHa: q } }),
    basis: 'Extensive green roofs: 40–60% rainfall retention, rooftop cooling',
  },
  drainage_upgrade: {
    label: 'Drainage upgrade',
    unit: 'packages (+25% capacity)',
    defaultQty: 1,
    costCrPerUnit: 25,
    effect: (q) => ({ modifiers: { drainageUpgradePct: 0.25 * q } }),
    basis: 'Desilting + re-sectioning of storm drains to raise design intensity',
  },
  cooling_corridor: {
    label: 'Cooling corridor',
    unit: 'km (30 m wide)',
    defaultQty: 3,
    costCrPerUnit: 1,
    effect: (q) => ({ modifiers: { coolingCorridorHa: q * 3, coolingDeltaC: 0.08 * q } }),
    basis: 'Tree-lined ventilation corridors; ~0.5–1 °C local air cooling',
  },
};

export const GREEN_PROVENANCE = makeProvenance({
  source: 'Green infrastructure planner v1',
  kind: DATA_KINDS.MODELED,
  method: 'Intervention unit effects applied to zone primitives; joint re-derivation of flood, heat, AQI and exposure',
  assumptions: Object.values(GREEN_INTERVENTIONS).map((i) => `${i.label}: ${i.basis}`)
    .concat(['Costs are indicative ₹ crore per unit (excl. land); replace with SOR rates.']),
  layer: 'green',
});

function mergeChanges(list) {
  const out = { greenHa: 0, modifiers: {} };
  for (const c of list) {
    if (c.greenHa) out.greenHa += c.greenHa;
    for (const [k, v] of Object.entries(c.modifiers || {})) out.modifiers[k] = (out.modifiers[k] || 0) + v;
  }
  return out;
}

/**
 * @param {object} model
 * @param {{ type: string, zoneId: string, qty?: number }[]} placements
 */
export function simulateGreenInfrastructure(model, placements = []) {
  const valid = placements.filter((p) => GREEN_INTERVENTIONS[p.type] && model.byId.has(p.zoneId));
  const byZone = new Map();
  let cost = 0;
  for (const p of valid) {
    const def = GREEN_INTERVENTIONS[p.type];
    const qty = Number.isFinite(p.qty) ? p.qty : def.defaultQty;
    cost += qty * def.costCrPerUnit;
    if (!byZone.has(p.zoneId)) byZone.set(p.zoneId, []);
    byZone.get(p.zoneId).push(def.effect(qty));
  }
  const zoneIds = [...byZone.keys()];
  if (!zoneIds.length) return { placements: [], costCr: 0, zoneIds: [], empty: true };
  const res = runWhatIf(model, {
    label: `Green infrastructure package (${valid.length} interventions)`,
    zoneIds,
    recomputeAccess: false,
    perZone: (z) => mergeChanges(byZone.get(z.id) || []),
  });
  const b = res.before;
  const a = res.after;
  const peopleProtected = Math.max(0, b.floodExposedPop - a.floodExposedPop) + Math.max(0, b.heatExposedPop - a.heatExposedPop);
  return {
    ...res,
    placements: valid,
    costCr: cost,
    outcomes: {
      floodExposedPop: { before: b.floodExposedPop, after: a.floodExposedPop },
      drainagePressure: { before: b.drainagePressure, after: a.drainagePressure },
      heatExposedPop: { before: b.heatExposedPop, after: a.heatExposedPop },
      uhiC: { before: b.uhiC, after: a.uhiC },
      aqiPopWeighted: { before: b.aqiPopWeighted, after: a.aqiPopWeighted },
      peopleProtected,
      peopleProtectedPerCr: cost > 0 ? peopleProtected / cost : null,
    },
    evidence: [...res.evidence, evidence('green', 'Intervention effects', GREEN_PROVENANCE)],
  };
}

/** Suggest the best zone for each intervention type (highest joint flood+heat pressure). */
export function suggestGreenSites(model, { limit = 5 } = {}) {
  return model.zones
    .map((z) => {
      const m = model.metrics(z.id);
      const pressure = 0.5 * Math.min(m.drainagePressure / 2, 1) * (0.5 + z.floodSusceptibility) + 0.5 * Math.min(Math.max(m.uhiC, 0) / 5, 1);
      return { id: z.id, name: z.name, city: z.cityName, pressure, population: m.population, drainagePressure: m.drainagePressure, uhiC: m.uhiC };
    })
    .sort((a, b) => b.pressure * Math.sqrt(b.population) - a.pressure * Math.sqrt(a.population))
    .slice(0, limit);
}

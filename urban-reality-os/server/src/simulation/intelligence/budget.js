/**
 * Resource allocation / budget optimizer (#13).
 *
 * "Given ₹100 Cr, where should we spend it?" — greedy marginal-benefit allocation over
 * intervention packages. Every package is evaluated through the zone model, so modeled
 * impacts stay consistent with the rest of the twin.
 */
import { computeAccess } from './CityModel.js';
import { applyZoneChanges, areaSummary } from './scenario.js';
import { deriveZoneMetrics } from './zoneModel.js';
import { haversineKm } from './geo.js';
import { DATA_KINDS, makeProvenance, evidence } from './provenance.js';

export const BUDGET_CATEGORIES = {
  drainage: {
    label: 'Drainage',
    packageCr: 10,
    describe: 'Storm-drain desilting/re-sectioning (+20% capacity)',
    changes: (n) => ({ modifiers: { drainageUpgradePct: 0.2 / Math.sqrt(n) } }),
    rank: (z, m) => m.floodExposedPop + 2000 * Math.max(0, m.drainagePressure - 1) * z.floodSusceptibility,
  },
  green: {
    label: 'Green infrastructure',
    packageCr: 5,
    describe: '10 ha urban forest / rain gardens',
    changes: (n) => ({ greenHa: 10 / Math.sqrt(n), modifiers: { retentionM3: 3000 / Math.sqrt(n) } }),
    rank: (z, m) => m.heatExposedPop + 0.5 * m.floodExposedPop,
  },
  roads: {
    label: 'Road improvement',
    packageCr: 10,
    describe: 'Junction redesign / signal optimisation (+8% capacity)',
    changes: (n) => ({ modifiers: { roadCapacityPct: 0.08 / Math.sqrt(n) } }),
    rank: (z, m) => m.peakVehPerHr * Math.max(0, m.vc - 0.8),
  },
  emergency: {
    label: 'Emergency infrastructure',
    packageCr: 15,
    describe: '100-bed emergency / trauma facility with ambulance base',
    facility: true,
    rank: (z, m) => m.population * Math.max(0, (m.emergencyMinutes ?? 0) - 12),
  },
  water: {
    label: 'Water supply',
    packageCr: 10,
    describe: '+5 MLD network augmentation / recharge',
    changes: (n, z) => ({ modifiers: { waterSupplyPct: 5 / Math.max(z.waterSupplyMLD, 1) / Math.sqrt(n) } }),
    rank: (z, m) => Math.max(0, m.waterDemandMLD - m.waterSupplyMLD),
  },
  air: {
    label: 'Clean air measures',
    packageCr: 5,
    describe: 'E-bus feeders + road dust control (−5% vehicle emissions)',
    changes: () => ({ modifiers: { vehicleEmissionMult: 0.95 } }),
    rank: (z, m) => m.aqiExposure ?? 0,
  },
};

export const OBJECTIVES = {
  floodExposedPop: { label: 'Flood-exposed population', better: 'lower' },
  heatExposedPop: { label: 'Heat-exposed population', better: 'lower' },
  vc: { label: 'Congestion (v/c)', better: 'lower' },
  emergencyMinutes: { label: 'Emergency access time', better: 'lower' },
  waterStress: { label: 'Water stress', better: 'lower' },
  aqiExposure: { label: 'AQI exposure', better: 'lower' },
};

export const DEFAULT_OBJECTIVE_WEIGHTS = {
  floodExposedPop: 1, heatExposedPop: 1, vc: 1, emergencyMinutes: 1, waterStress: 1, aqiExposure: 1,
};

export const BUDGET_PROVENANCE = makeProvenance({
  source: 'Budget optimizer v1',
  kind: DATA_KINDS.MODELED,
  method: 'Greedy allocation: each ₹ package goes to the category/zone with the highest weighted % improvement across objectives; diminishing returns (1/√n) for repeat investment in one zone',
  assumptions: [
    ...Object.values(BUDGET_CATEGORIES).map((c) => `${c.label}: ₹${c.packageCr} Cr → ${c.describe}`),
    'Package unit costs are indicative; replace with schedule-of-rates / DPR costs.',
  ],
  layer: 'budget',
});

/** Raw additive contributions of one zone to objective totals. */
function contribution(m) {
  return {
    floodExposedPop: m.floodExposedPop,
    heatExposedPop: m.heatExposedPop,
    peak: m.peakVehPerHr,
    cap: m.roadCapacity,
    emSum: m.emergencyMinutes != null ? m.emergencyMinutes * m.population : 0,
    emPop: m.emergencyMinutes != null ? m.population : 0,
    waterD: m.waterDemandMLD,
    waterS: m.waterSupplyMLD,
    aqiExposure: m.aqiExposure ?? 0,
  };
}

function totalsOf(model) {
  const t = { floodExposedPop: 0, heatExposedPop: 0, peak: 0, cap: 0, emSum: 0, emPop: 0, waterD: 0, waterS: 0, aqiExposure: 0 };
  for (const z of model.zones) {
    const c = contribution(model.metrics(z.id));
    for (const k of Object.keys(t)) t[k] += c[k];
  }
  return t;
}

function objectivesFromTotals(t) {
  return {
    floodExposedPop: t.floodExposedPop,
    heatExposedPop: t.heatExposedPop,
    vc: t.peak / Math.max(t.cap, 1),
    emergencyMinutes: t.emPop > 0 ? t.emSum / t.emPop : null,
    waterStress: t.waterD / Math.max(t.waterS, 0.01),
    aqiExposure: t.aqiExposure || null,
  };
}

/** Evaluate a trial package without cloning the model: re-derive only touched zones. */
function trialTotals(model, totals, catId, zoneId, counts) {
  const cat = BUDGET_CATEGORIES[catId];
  const target = model.byId.get(zoneId);
  const next = { ...totals };
  const swap = (z, patch) => {
    const oldC = contribution(model.metrics(z.id));
    const newC = contribution(deriveZoneMetrics(patch, model.env));
    for (const k of Object.keys(next)) next[k] += newC[k] - oldC[k];
  };
  if (cat.facility) {
    for (const z of model.zones) {
      const d = haversineKm(z.centroid, target.centroid);
      if (d > 10 || (z.access?.hospitalKm ?? Infinity) <= d) continue;
      swap(z, { ...z, access: { ...z.access, hospitalKm: d } });
    }
  } else {
    const n = (counts.get(`${catId}:${zoneId}`) || 0) + 1;
    const copy = { ...target, landUse: { ...target.landUse }, modifiers: { ...target.modifiers } };
    applyZoneChanges(copy, cat.changes(n, target));
    swap(target, copy);
  }
  return next;
}

function objectiveScore(before, after, weights) {
  let s = 0;
  for (const [k, w] of Object.entries(weights)) {
    const b = before[k];
    const a = after[k];
    if (!Number.isFinite(b) || !Number.isFinite(a) || b === 0) continue;
    s += w * ((b - a) / Math.abs(b));
  }
  return s;
}

function topZones(model, cat, n = 6) {
  return model.zones
    .map((z) => ({ z, v: cat.rank(z, model.metrics(z.id)) }))
    .filter((r) => Number.isFinite(r.v) && r.v > 0)
    .sort((a, b) => b.v - a.v)
    .slice(0, n)
    .map((r) => r.z.id);
}

function applyPackage(model, catId, zoneId, counts) {
  const cat = BUDGET_CATEGORIES[catId];
  const z = model.byId.get(zoneId);
  const key = `${catId}:${zoneId}`;
  const n = (counts.get(key) || 0) + 1;
  counts.set(key, n);
  if (cat.facility) {
    model.facilities.push({
      id: `budget_er_${zoneId}_${n}`, type: 'hospital', name: `Emergency facility (${z.name})`,
      lat: z.centroid.lat, lng: z.centroid.lng, capacity: 100, unit: 'beds', critical: true, origin: 'budget',
    });
    computeAccess(model.zones, model.facilities);
  } else {
    applyZoneChanges(z, cat.changes(n, z));
  }
  model.invalidate();
}

/**
 * @param {object} model
 * @param {{ budgetCr?:number, weights?:object, categories?:string[] }} opts
 */
export function optimizeBudget(model, opts = {}) {
  const budget = opts.budgetCr ?? 100;
  const weights = { ...DEFAULT_OBJECTIVE_WEIGHTS, ...(opts.weights || {}) };
  const cats = (opts.categories || Object.keys(BUDGET_CATEGORIES)).filter((c) => BUDGET_CATEGORIES[c]);
  const working = model.clone();
  const baseline = areaSummary(model);
  const counts = new Map();
  const allocation = Object.fromEntries(cats.map((c) => [c, 0]));
  const placements = [];
  const candidates = Object.fromEntries(cats.map((c) => [c, topZones(model, BUDGET_CATEGORIES[c])]));
  let remaining = budget;
  let guard = 0;

  while (remaining > 0 && guard++ < 80) {
    const totals = totalsOf(working);
    const current = objectivesFromTotals(totals);
    let best = null;
    for (const c of cats) {
      const cat = BUDGET_CATEGORIES[c];
      if (cat.packageCr > remaining) continue;
      for (const zid of candidates[c]) {
        const trial = objectivesFromTotals(trialTotals(working, totals, c, zid, counts));
        const gain = objectiveScore(current, trial, weights) / cat.packageCr;
        if (gain > 0 && (!best || gain > best.gain)) best = { c, zid, gain };
      }
    }
    if (!best) break;
    applyPackage(working, best.c, best.zid, counts);
    allocation[best.c] += BUDGET_CATEGORIES[best.c].packageCr;
    remaining -= BUDGET_CATEGORIES[best.c].packageCr;
    placements.push({ category: best.c, zoneId: best.zid, zoneName: model.byId.get(best.zid)?.name, costCr: BUDGET_CATEGORIES[best.c].packageCr, gainPerCr: best.gain });
  }

  const after = areaSummary(working);
  return summarize(model, baseline, after, allocation, placements, budget, remaining, weights);
}

/** Evaluate a manual allocation {drainage: 40, green: 20, ...} ₹ Cr. */
export function evaluateAllocation(model, allocationCr = {}, opts = {}) {
  const weights = { ...DEFAULT_OBJECTIVE_WEIGHTS, ...(opts.weights || {}) };
  const working = model.clone();
  const baseline = areaSummary(model);
  const counts = new Map();
  const placements = [];
  const allocation = {};
  let spent = 0;
  for (const [c, cr] of Object.entries(allocationCr)) {
    const cat = BUDGET_CATEGORIES[c];
    if (!cat || !(cr > 0)) continue;
    const zones = topZones(model, cat);
    const packages = Math.floor(cr / cat.packageCr);
    allocation[c] = packages * cat.packageCr;
    for (let i = 0; i < packages && zones.length; i++) {
      const zid = zones[i % zones.length];
      applyPackage(working, c, zid, counts);
      placements.push({ category: c, zoneId: zid, zoneName: model.byId.get(zid)?.name, costCr: cat.packageCr });
      spent += cat.packageCr;
    }
  }
  const total = Object.values(allocationCr).reduce((a, b) => a + (Number(b) || 0), 0);
  return summarize(model, baseline, areaSummary(working), allocation, placements, total, total - spent, weights);
}

function summarize(model, before, after, allocation, placements, budget, remaining, weights) {
  const impacts = Object.entries(OBJECTIVES).map(([k, o]) => ({
    key: k,
    label: o.label,
    before: before[k],
    after: after[k],
    deltaPct: Number.isFinite(before[k]) && before[k] ? ((after[k] - before[k]) / Math.abs(before[k])) * 100 : null,
    weight: weights[k],
  }));
  return {
    budgetCr: budget,
    remainingCr: remaining,
    allocation: Object.entries(allocation).map(([c, cr]) => ({ id: c, label: BUDGET_CATEGORIES[c].label, cr, share: budget ? cr / budget : 0 })),
    placements,
    impacts,
    score: objectiveScore(before, after, weights),
    provenance: BUDGET_PROVENANCE,
    evidence: [evidence('budget', 'Allocation model', BUDGET_PROVENANCE), evidence('zones', 'Zone model', model.provenance().zones)],
  };
}

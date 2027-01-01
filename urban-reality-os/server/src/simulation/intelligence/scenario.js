/**
 * What-If engine (#5) + Land-Use Intelligence (#2).
 *
 * One variable changes → primitives change → every derived metric is recomputed through
 * the same zone model → the consequence chain is reported with its causal edges.
 */
import { computeAccess } from './CityModel.js';
import { LAND_USES, LAND_USE_LABELS, LAND_USE_PARAMS, ASSUMPTIONS, landUseBlend, normalizeLandUse } from './zoneModel.js';
import { DATA_KINDS, makeProvenance, evidence, combineConfidence } from './provenance.js';
import { clamp } from './geo.js';

/** Causal chain, in propagation order. `from` lists upstream drivers. */
export const CONSEQUENCE_CHAIN = [
  { key: 'population', label: 'Population', unit: 'people', from: [], why: 'Scenario driver' },
  { key: 'jobs', label: 'Jobs', unit: 'jobs', from: [], why: 'Scenario driver / land use' },
  { key: 'vehicleTrips', label: 'Vehicle trips', unit: 'trips/day', from: ['population', 'jobs'], why: 'Trip generation × vehicle mode share', assumption: 'tripRatePerCapita' },
  { key: 'vc', label: 'Traffic (v/c)', unit: 'v/c', from: ['vehicleTrips'], why: 'Peak volume ÷ corridor + local capacity', assumption: 'peakHourFactor' },
  { key: 'aqiExposure', label: 'AQI exposure', unit: 'person-AQI', from: ['population', 'vc'], why: 'More people × higher local traffic emissions', assumption: 'localTrafficPmShare' },
  { key: 'waterDemandMLD', label: 'Water demand', unit: 'MLD', from: ['population', 'jobs'], why: '150 lpcd domestic + 45 l/job', assumption: 'domesticLpcd' },
  { key: 'sewageMLD', label: 'Sewage', unit: 'MLD', from: ['waterDemandMLD'], why: '80% return flow of supplied water', assumption: 'sewageReturnFactor' },
  { key: 'drainagePressure', label: 'Drainage pressure', unit: 'runoff/capacity', from: ['impervious'], why: 'Rational-method runoff vs drain capacity', assumption: 'runoffImpervious' },
  { key: 'heatExposedPop', label: 'Heat-exposed population', unit: 'people', from: ['population', 'impervious', 'vegetation'], why: 'UHI from paving/vegetation on design heat day', assumption: 'uhiImpervious' },
  { key: 'powerMW', label: 'Peak power demand', unit: 'MW', from: ['population', 'jobs', 'heatExposedPop'], why: 'Per-capita / per-job peak load + cooling', assumption: 'powerKwPerCapita' },
  { key: 'hospitalLoad', label: 'Hospital demand', unit: 'beds needed/accessible', from: ['population'], why: '3 beds/1000 need vs 2SFCA accessible beds', assumption: 'bedsPer1000' },
  { key: 'emergencyMinutes', label: 'Emergency access time', unit: 'min', from: ['vc'], why: 'Congestion slows emergency vehicles (BPR)', assumption: 'emergencySpeedKmh' },
  { key: 'emsCallsPerDay', label: 'Emergency demand', unit: 'calls/day', from: ['population', 'heatExposedPop'], why: 'EMS call rate × heat/flood stress', assumption: 'emsCallsPerCapitaYear' },
  { key: 'floodExposedPop', label: 'Flood-exposed population', unit: 'people', from: ['population', 'drainagePressure'], why: 'Ponding where runoff exceeds drain capacity', assumption: 'runoffBase' },
];

/** Area summary used for before/after comparisons. */
export function areaSummary(model, zoneIds = null) {
  const ids = zoneIds ? new Set(zoneIds) : null;
  const s = {
    population: 0, jobs: 0, vehicleTrips: 0, peak: 0, cap: 0, aqiExposure: 0, aqiPop: 0,
    waterDemandMLD: 0, waterSupplyMLD: 0, sewageMLD: 0, runoffA: 0, capA: 0, area: 0,
    heatExposedPop: 0, floodExposedPop: 0, powerMW: 0, bedsNeeded: 0, bedsAccessible: 0,
    emPop: 0, emSum: 0, emsCallsPerDay: 0, impA: 0, vegA: 0, uhiPop: 0,
  };
  for (const z of model.zones) {
    if (ids && !ids.has(z.id)) continue;
    const m = model.metrics(z.id);
    s.population += m.population;
    s.jobs += m.jobs;
    s.vehicleTrips += m.vehicleTrips;
    s.peak += m.peakVehPerHr;
    s.cap += m.roadCapacity;
    if (m.aqiExposure != null) {
      s.aqiExposure += m.aqiExposure;
      s.aqiPop += m.population;
    }
    s.waterDemandMLD += m.waterDemandMLD;
    s.waterSupplyMLD += m.waterSupplyMLD;
    s.sewageMLD += m.sewageMLD;
    s.runoffA += m.runoffMmHr * z.areaKm2;
    s.capA += m.drainageCapacityMmHr * z.areaKm2;
    s.area += z.areaKm2;
    s.heatExposedPop += m.heatExposedPop;
    s.floodExposedPop += m.floodExposedPop;
    s.powerMW += m.powerMW;
    s.bedsNeeded += m.bedsNeeded;
    if (m.bedsPer1000 != null) s.bedsAccessible += (m.bedsPer1000 * m.population) / 1000;
    if (m.emergencyMinutes != null) {
      s.emSum += m.emergencyMinutes * m.population;
      s.emPop += m.population;
    }
    s.emsCallsPerDay += m.emsCallsPerDay;
    s.impA += m.impervious * z.areaKm2;
    s.vegA += m.vegetation * z.areaKm2;
    s.uhiPop += m.uhiC * m.population;
  }
  return {
    population: s.population,
    jobs: s.jobs,
    vehicleTrips: s.vehicleTrips,
    vc: s.peak / Math.max(s.cap, 1),
    aqiExposure: s.aqiPop > 0 ? s.aqiExposure : null,
    aqiPopWeighted: s.aqiPop > 0 ? s.aqiExposure / s.aqiPop : null,
    waterDemandMLD: s.waterDemandMLD,
    waterSupplyMLD: s.waterSupplyMLD,
    waterStress: s.waterDemandMLD / Math.max(s.waterSupplyMLD, 0.01),
    sewageMLD: s.sewageMLD,
    drainagePressure: s.runoffA / Math.max(s.capA, 0.01),
    heatExposedPop: s.heatExposedPop,
    floodExposedPop: s.floodExposedPop,
    powerMW: s.powerMW,
    hospitalLoad: s.bedsNeeded / Math.max(s.bedsAccessible, 0.01),
    emergencyMinutes: s.emPop > 0 ? s.emSum / s.emPop : null,
    emsCallsPerDay: s.emsCallsPerDay,
    impervious: s.impA / Math.max(s.area, 0.01),
    vegetation: s.vegA / Math.max(s.area, 0.01),
    uhiC: s.uhiPop / Math.max(s.population, 1),
    areaKm2: s.area,
  };
}

function pct(before, after) {
  if (!Number.isFinite(before) || !Number.isFinite(after)) return null;
  if (Math.abs(before) < 1e-9) return after === 0 ? 0 : null;
  return ((after - before) / Math.abs(before)) * 100;
}

/** Local density calibration: how dense this zone is vs its land-use norm. */
function intensityScale(z) {
  const normPop = landUseBlend(z.landUse, 'popPerHa') * z.areaKm2 * 100;
  const normJobs = landUseBlend(z.landUse, 'jobsPerHa') * z.areaKm2 * 100;
  return {
    pop: clamp(normPop > 0 ? z.population / normPop : 1, 0.3, 2.5),
    jobs: clamp(normJobs > 0 ? z.jobs / normJobs : 1, 0.3, 2.5),
  };
}

/**
 * Apply a change set to one zone (mutates).
 * changes: { populationPct, jobsPct (percent, 20 = +20%), landUse:{to, share, from?}, greenHa, modifiers:{} }
 */
export function applyZoneChanges(z, changes = {}) {
  if (Number.isFinite(changes.populationPct)) z.population *= Math.max(0, 1 + changes.populationPct / 100);
  if (Number.isFinite(changes.jobsPct)) z.jobs *= Math.max(0, 1 + changes.jobsPct / 100);
  if (changes.landUse?.to && LAND_USES.includes(changes.landUse.to)) {
    convertZoneLandUse(z, changes.landUse);
  }
  if (Number.isFinite(changes.greenHa) && changes.greenHa > 0) {
    z.modifiers.greenHaAdded = (z.modifiers.greenHaAdded || 0) + changes.greenHa;
  }
  if (changes.modifiers) {
    for (const [k, v] of Object.entries(changes.modifiers)) {
      if (!Number.isFinite(v)) continue;
      if (k.endsWith('Mult')) z.modifiers[k] = (z.modifiers[k] ?? 1) * v;
      else z.modifiers[k] = (z.modifiers[k] || 0) + v;
    }
  }
  return z;
}

/**
 * Convert `share` (0..1) of zone area to land use `to`, taken from `from` (a use or 'auto').
 * Population / jobs follow the per-hectare norms scaled by local intensity.
 */
export function convertZoneLandUse(z, { to, share = 0.25, from = 'auto' }) {
  const s = clamp(share, 0, 1);
  const lu = { ...z.landUse };
  const donors = from && from !== 'auto' && LAND_USES.includes(from)
    ? [from]
    : LAND_USES.filter((u) => u !== to && u !== 'green' && u !== 'transport');
  const donorTotal = donors.reduce((a, u) => a + lu[u], 0);
  if (donorTotal <= 0) return { convertedShare: 0 };
  const take = Math.min(s, donorTotal);
  const scale = intensityScale(z);
  const areaHa = z.areaKm2 * 100;
  let dPop = 0;
  let dJobs = 0;
  for (const u of donors) {
    const portion = take * (lu[u] / donorTotal);
    lu[u] -= portion;
    dPop -= portion * areaHa * LAND_USE_PARAMS[u].popPerHa * scale.pop;
    dJobs -= portion * areaHa * LAND_USE_PARAMS[u].jobsPerHa * scale.jobs;
  }
  lu[to] += take;
  dPop += take * areaHa * LAND_USE_PARAMS[to].popPerHa * scale.pop;
  dJobs += take * areaHa * LAND_USE_PARAMS[to].jobsPerHa * scale.jobs;
  z.landUse = normalizeLandUse(lu);
  z.population = Math.max(0, z.population + dPop);
  z.jobs = Math.max(0, z.jobs + dJobs);
  return { convertedShare: take, dPop, dJobs };
}

/**
 * Run a what-if scenario on a clone of `baseModel`.
 * @param {import('./CityModel.js').CityModel} baseModel
 * @param {object} spec  { label, zoneIds, changes | perZone:(zone)=>changes, recomputeAccess, env }
 */
export function runWhatIf(baseModel, spec = {}) {
  const zoneIds = spec.zoneIds?.length ? spec.zoneIds : baseModel.zones.map((z) => z.id);
  const scenario = baseModel.clone();
  if (spec.env) scenario.env = { ...scenario.env, ...spec.env, heatDay: { ...scenario.env.heatDay, ...(spec.env.heatDay || {}) } };
  for (const id of zoneIds) {
    const z = scenario.byId.get(id);
    if (!z) continue;
    const ch = typeof spec.perZone === 'function' ? spec.perZone(z) : spec.changes;
    applyZoneChanges(z, ch || {});
  }
  if (spec.extraFacilities?.length) scenario.facilities.push(...spec.extraFacilities);
  if (spec.recomputeAccess !== false) computeAccess(scenario.zones, scenario.facilities);
  if (typeof spec.mutate === 'function') spec.mutate(scenario);
  scenario.invalidate();

  const before = areaSummary(baseModel, zoneIds);
  const after = areaSummary(scenario, zoneIds);
  const cityBefore = areaSummary(baseModel);
  const cityAfter = areaSummary(scenario);

  const chain = CONSEQUENCE_CHAIN.map((step) => {
    const b = before[step.key];
    const a = after[step.key];
    const d = pct(b, a);
    return {
      ...step,
      before: b,
      after: a,
      deltaPct: d,
      available: Number.isFinite(b) && Number.isFinite(a),
      basis: step.assumption ? ASSUMPTIONS[step.assumption]?.basis : null,
    };
  });

  const perZone = zoneIds.map((id) => {
    const mb = baseModel.metrics(id);
    const ma = scenario.metrics(id);
    return {
      id,
      name: baseModel.byId.get(id)?.name,
      population: pct(mb?.population, ma?.population),
      vc: pct(mb?.vc, ma?.vc),
      heatExposedPop: pct(mb?.heatExposedPop, ma?.heatExposedPop),
      floodRisk: pct(mb?.floodRisk, ma?.floodRisk),
      waterStress: pct(mb?.waterStress, ma?.waterStress),
    };
  });

  const prov = makeProvenance({
    source: 'What-If engine over Zone model v1',
    kind: DATA_KINDS.MODELED,
    method: 'Primitive change → full re-derivation (trip generation, BPR, rational method, UHI, CPHEEO water norms, 2SFCA)',
    assumptions: chain.filter((c) => c.basis).map((c) => `${c.label}: ${c.basis}`),
  });
  const aqiProv = baseModel.provenance().aqi;

  return {
    label: spec.label || 'What-if scenario',
    scope: { zoneIds, zoneCount: zoneIds.length, names: zoneIds.slice(0, 6).map((id) => baseModel.byId.get(id)?.name) },
    before,
    after,
    cityBefore,
    cityAfter,
    chain,
    perZone,
    scenario,
    provenance: prov,
    confidence: combineConfidence([prov, aqiProv]),
    evidence: [
      evidence('zone-model', 'Zone model (population, land use, networks)', baseModel.provenance().zones, `${baseModel.zones.length} zones`),
      evidence('aqi', 'Air quality baseline', aqiProv, `${baseModel.meta.aqi?.stationCount || 0} stations`),
      evidence('whatif', 'Consequence propagation', prov, 'Mechanistic re-derivation'),
    ],
  };
}

/** Human summary lines "Population +20% → Traffic +13% → …" */
export function chainSummary(result, limit = 8) {
  return result.chain
    .filter((c) => c.available && c.deltaPct != null && Math.abs(c.deltaPct) >= 0.05)
    .slice(0, limit)
    .map((c) => `${c.label} ${c.deltaPct >= 0 ? '+' : ''}${c.deltaPct.toFixed(1)}%`);
}

// ── Land-use intelligence ──────────────────────────────────────────

export function landUseProfile(model, zoneIds) {
  const ids = new Set(zoneIds?.length ? zoneIds : model.zones.map((z) => z.id));
  const ha = Object.fromEntries(LAND_USES.map((u) => [u, 0]));
  let total = 0;
  for (const z of model.zones) {
    if (!ids.has(z.id)) continue;
    const a = z.areaKm2 * 100;
    total += a;
    for (const u of LAND_USES) ha[u] += z.landUse[u] * a;
  }
  return {
    totalHa: total,
    categories: LAND_USES.map((u) => ({ id: u, label: LAND_USE_LABELS[u], ha: ha[u], share: total ? ha[u] / total : 0 })),
    provenance: makeProvenance({
      source: 'Zone model v1 land-use estimate',
      kind: DATA_KINDS.MODELED,
      method: 'Anchor-based classification (ridges, industrial estates, CBDs, floodplain) — not a cadastral land-use map',
      layer: 'landuse',
    }),
  };
}

/** "What happens if this area becomes residential?" */
export function simulateLandUseChange(model, { zoneIds, to, share = 0.3, from = 'auto' }) {
  const label = `${Math.round(share * 100)}% of ${zoneIds.length > 1 ? `${zoneIds.length} zones` : model.byId.get(zoneIds[0])?.name || 'zone'} → ${LAND_USE_LABELS[to] || to}`;
  const res = runWhatIf(model, { label, zoneIds, changes: { landUse: { to, share, from } } });
  res.landUse = {
    before: landUseProfile(model, zoneIds),
    after: landUseProfile(res.scenario, zoneIds),
  };
  return res;
}

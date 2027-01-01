/**
 * Policy Sandbox (#14).
 *
 * Non-physical interventions expressed as primitive modifiers with an evidence basis and
 * an uncertainty band (low / central / high response). Compare several side by side.
 */
import { haversineKm } from './geo.js';
import { runWhatIf, areaSummary } from './scenario.js';
import { DATA_KINDS, makeProvenance, evidence } from './provenance.js';

const CENTRAL_DELHI = { lat: 28.632, lng: 77.219 };

export const POLICY_SCOPES = {
  citywide: { label: 'All NCR zones', filter: () => true },
  delhi: { label: 'Delhi (NCT)', filter: (z) => z.cityId === 'delhi' },
  central: { label: 'Central Delhi (≤6 km of CP)', filter: (z) => haversineKm(z.centroid, CENTRAL_DELHI) <= 6 },
};

export const POLICIES = {
  heavy_vehicle_restriction: {
    label: 'Restrict heavy vehicles 8–11 AM',
    defaultScope: 'delhi',
    params: { windowHours: 3 },
    band: [0.6, 1, 1.3],
    modifiers: (k) => ({ heavyVehicleShareMult: 1 - 0.6 * k, peakSpreadMult: 1 - 0.04 * k }),
    basis: 'Heavy vehicles ~8–10% of peak PCU but a disproportionate share of vehicular PM (TERI-ARAI 2018); time-window bans shift freight off-peak.',
    caveat: 'Freight displaced to other hours partially offsets daily AQI gains.',
  },
  parking_fee_increase: {
    label: 'Double parking fees (central Delhi)',
    defaultScope: 'central',
    params: { increasePct: 100 },
    band: [0.5, 1, 1.6],
    modifiers: (k) => ({ carTripMult: 1 - 0.12 * k }),
    basis: 'Parking price elasticity of car trips −0.1 to −0.3; cars ~50% of vehicle trips → ~12% vehicle-trip reduction for +100% fees.',
    caveat: 'Effect depends on enforcement and transit alternatives.',
  },
  low_emission_zone: {
    label: 'Low-emission zone (BS-VI / EV only)',
    defaultScope: 'central',
    params: {},
    band: [0.5, 1, 1.4],
    modifiers: (k) => ({ vehicleEmissionMult: 1 - 0.2 * k, trafficDemandMult: 1 - 0.03 * k }),
    basis: 'LEZ evaluations (London ULEZ, Madrid Central) report ~15–30% roadside NOx/PM reductions; modest traffic reduction.',
    caveat: 'PM reduction smaller than NOx; regional pollution unaffected.',
  },
  green_coverage_10: {
    label: 'Increase green coverage by 10%',
    defaultScope: 'delhi',
    params: { sharePct: 10 },
    band: [0.7, 1, 1.2],
    zoneChanges: (z, k) => ({ greenHa: z.areaKm2 * 100 * 0.1 * k }),
    basis: 'Converting 10% of zone area to vegetated cover (UHI and runoff effects via zone model).',
    caveat: 'Requires land; in dense wards this implies green roofs/streets rather than parks.',
  },
  odd_even: {
    label: 'Odd–even car rationing',
    defaultScope: 'delhi',
    params: {},
    band: [0.3, 1, 1.5],
    modifiers: (k) => ({ carTripMult: 1 - 0.08 * k }),
    basis: 'Delhi 2016 trials: evidence mixed — traffic volumes fell, PM2.5 impact small/uncertain (EPIC/Univ. Chicago; CSE).',
    caveat: 'Exemptions (two-wheelers, CNG) dilute effect.',
  },
  hybrid_work: {
    label: 'Hybrid work (2 WFH days/week, offices)',
    defaultScope: 'citywide',
    params: {},
    band: [0.5, 1, 1.3],
    modifiers: (k) => ({ trafficDemandMult: 1 - 0.07 * k }),
    basis: 'Commute share of peak trips ~40%; 2/5 days WFH by ~40% of office workers → ~6–8% peak demand reduction.',
    caveat: 'Rebound in non-work trips.',
  },
};

export const POLICY_PROVENANCE = makeProvenance({
  source: 'Policy sandbox v1',
  kind: DATA_KINDS.MODELED,
  method: 'Policy → primitive modifiers (trip demand, emission factors, heavy-vehicle share, green cover) → zone model re-derivation; band = low/central/high response',
  assumptions: Object.values(POLICIES).map((p) => `${p.label}: ${p.basis}`),
  layer: 'policy',
});

function policyChanges(def, z, k) {
  if (def.zoneChanges) return def.zoneChanges(z, k);
  return { modifiers: def.modifiers(k) };
}

/**
 * @param {object} model
 * @param {{ id:string, scope?:string, zoneIds?:string[], intensity?:number }} policy
 */
export function simulatePolicy(model, policy) {
  const def = POLICIES[policy.id];
  if (!def) throw new Error(`Unknown policy ${policy.id}`);
  const scope = POLICY_SCOPES[policy.scope || def.defaultScope] || POLICY_SCOPES.citywide;
  const zoneIds = policy.zoneIds?.length ? policy.zoneIds : model.zones.filter(scope.filter).map((z) => z.id);
  const intensity = policy.intensity ?? 1;
  const runs = def.band.map((k) => runWhatIf(model, {
    label: def.label,
    zoneIds,
    recomputeAccess: false,
    perZone: (z) => policyChanges(def, z, k * intensity),
  }));
  const [low, central, high] = runs;
  const pick = (r, key) => r.after[key];
  const metric = (key, label, unit) => ({
    key,
    label,
    unit,
    before: central.before[key],
    after: central.after[key],
    range: [pick(low, key), pick(high, key)].sort((a, b) => a - b),
    deltaPct: central.before[key] ? ((central.after[key] - central.before[key]) / central.before[key]) * 100 : null,
  });
  return {
    id: policy.id,
    label: def.label,
    scope: { id: policy.scope || def.defaultScope, label: scope.label, zoneCount: zoneIds.length },
    intensity,
    basis: def.basis,
    caveat: def.caveat,
    metrics: [
      metric('vehicleTrips', 'Vehicle trips', 'trips/day'),
      metric('vc', 'Traffic (v/c)', 'v/c'),
      metric('emergencyMinutes', 'Emergency access time', 'min'),
      metric('aqiPopWeighted', 'AQI (pop-weighted)', 'AQI'),
      metric('aqiExposure', 'AQI exposure', 'person-AQI'),
      metric('heatExposedPop', 'Heat-exposed population', 'people'),
      metric('floodExposedPop', 'Flood-exposed population', 'people'),
      metric('uhiC', 'Urban heat island', '°C'),
    ],
    chain: central.chain,
    scenario: central.scenario,
    zoneIds,
    provenance: POLICY_PROVENANCE,
    evidence: [...central.evidence, evidence('policy', 'Policy response assumptions', POLICY_PROVENANCE, def.basis)],
  };
}

export function comparePolicies(model, policies) {
  const results = policies.map((p) => simulatePolicy(model, p));
  const keys = results[0]?.metrics.map((m) => m.key) || [];
  return {
    results,
    table: keys.map((k) => ({
      key: k,
      label: results[0].metrics.find((m) => m.key === k)?.label,
      values: results.map((r) => {
        const m = r.metrics.find((x) => x.key === k);
        return { policy: r.id, deltaPct: m?.deltaPct ?? null, range: m?.range, before: m?.before, after: m?.after };
      }),
    })),
  };
}

/** Apply enacted policies (from WorldState.policies) to a model in place. */
export function applyEnactedPolicies(model, enacted = []) {
  for (const p of enacted) {
    const def = POLICIES[p.policyId || p.id];
    if (!def || p.status === 'REVOKED') continue;
    const scope = POLICY_SCOPES[p.scope || def.defaultScope] || POLICY_SCOPES.citywide;
    const ids = new Set(p.zoneIds?.length ? p.zoneIds : model.zones.filter(scope.filter).map((z) => z.id));
    for (const z of model.zones) {
      if (!ids.has(z.id)) continue;
      const ch = policyChanges(def, z, p.intensity ?? 1);
      if (ch.greenHa) z.modifiers.greenHaAdded = (z.modifiers.greenHaAdded || 0) + ch.greenHa;
      for (const [k, v] of Object.entries(ch.modifiers || {})) {
        z.modifiers[k] = k.endsWith('Mult') ? (z.modifiers[k] ?? 1) * v : (z.modifiers[k] || 0) + v;
      }
    }
  }
  model.invalidate();
  return model;
}

export { areaSummary };

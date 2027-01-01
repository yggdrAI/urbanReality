/**
 * Stress test, multi-hazard cascade, and mission search.
 * Every number comes from the existing zone model. Combined scenarios are
 * labeled as modeled cascades, not as a calibrated city-physics model.
 */
import { runWhatIf } from './scenario.js';
import { runCascade } from './dependencyGraph.js';
import { optimizeBudget } from './budget.js';
import { UNCERTAINTY } from './authority.js';
import { DATA_KINDS, makeProvenance } from './provenance.js';

export const STRESS_PROVENANCE = makeProvenance({
  source: 'City stress test v1',
  kind: DATA_KINDS.MODELED,
  method: 'One what-if run on the zone model, plus a dependency-graph cascade when an infrastructure failure is selected',
  assumptions: [
    'Climate, demographic, and operational shocks are applied as zone-model modifiers together.',
    'The dependency cascade is a nearest-provider screening graph, not a utility SCADA model.',
    'No numeric uncertainty band is attached unless a calibrated error exists.',
  ],
});

export function runStressTest(model, graph, spec = {}) {
  const modifiers = {};
  const parts = [];
  if (spec.rainfallPct) {
    modifiers.rainfallMult = 1 + Number(spec.rainfallPct) / 100;
    parts.push(`rainfall ${spec.rainfallPct > 0 ? '+' : ''}${spec.rainfallPct}%`);
  }
  if (spec.heatDeltaC) {
    modifiers.heatDeltaC = Number(spec.heatDeltaC);
    parts.push(`heat ${spec.heatDeltaC > 0 ? '+' : ''}${spec.heatDeltaC} °C`);
  }
  if (spec.drought) {
    modifiers.rainfallMult = Math.min(modifiers.rainfallMult ?? 1, 0.6);
    parts.push('drought (rainfall ×0.6)');
  }
  const changes = {};
  if (Object.keys(modifiers).length) changes.modifiers = modifiers;
  if (spec.populationPct) {
    changes.populationPct = Number(spec.populationPct);
    parts.push(`population ${spec.populationPct > 0 ? '+' : ''}${spec.populationPct}%`);
  }
  if (spec.trafficPct) {
    changes.modifiers = { ...(changes.modifiers || {}), trafficDemandMult: 1 + Number(spec.trafficPct) / 100 };
    parts.push(`traffic demand ${spec.trafficPct > 0 ? '+' : ''}${spec.trafficPct}%`);
  }
  const label = parts.length ? parts.join(' · ') : 'No shock selected';
  const whatIf = parts.length ? runWhatIf(model, { label, changes, recomputeAccess: false }) : null;

  let cascade = null;
  if (spec.hazard && spec.center) {
    cascade = runCascade(model, graph, {
      type: spec.hazard,
      center: spec.center,
      radiusKm: spec.radiusKm || 3,
      intensity: spec.intensity ?? 0.8,
    });
    parts.push(spec.hazard.replace('_', ' '));
  }

  const topics = ['flood', 'traffic', 'population', 'heat', 'aqi'];
  return {
    label,
    whatIf,
    cascade,
    uncertainties: topics.map((id) => ({ id, ...UNCERTAINTY[id] })),
    provenance: STRESS_PROVENANCE,
    note: 'Combined shocks run through the same zone model as What-if. This is a screening stress test, not a joint climate–traffic calibration.',
  };
}

const CAUSAL_CHAIN = [
  { id: 'rain', label: 'Extreme rainfall', why: 'Design storm increased in the scenario.' },
  { id: 'flood', label: 'Flooding', why: 'Runoff rises against screening-grade drainage capacity.' },
  { id: 'roads', label: 'Road closure', why: 'Flooded arterials in the reference network lose capacity.' },
  { id: 'traffic', label: 'Traffic redistribution', why: 'The same trips load the remaining capacity.' },
  { id: 'aqi', label: 'AQI exposure', why: 'Higher vehicle-hours increase the modeled local traffic share of PM.' },
  { id: 'hospital', label: 'Hospital demand', why: 'Exposed population and slower access raise modeled emergency demand.' },
  { id: 'response', label: 'Emergency response capacity', why: 'Travel time rises when roads and demand move together.' },
];

/** Multi-hazard cascade: rainfall during peak traffic, traced as causal hypotheses. */
export function cityCascade(model, { rainfallPct = 80, trafficPct = 0, populationPct = 0 } = {}) {
  const result = runWhatIf(model, {
    label: `Rainfall +${rainfallPct}%` + (trafficPct ? ` · traffic +${trafficPct}%` : '') + (populationPct ? ` · population +${populationPct}%` : ''),
    changes: {
      populationPct: populationPct || undefined,
      modifiers: {
        rainfallMult: 1 + rainfallPct / 100,
        ...(trafficPct ? { trafficDemandMult: 1 + trafficPct / 100 } : {}),
      },
    },
    recomputeAccess: false,
  });
  const byKey = new Map((result.chain || []).map((s) => [s.key, s]));
  const steps = CAUSAL_CHAIN.map((step) => {
    const src = step.id === 'flood' ? byKey.get('floodExposedPop')
      : step.id === 'roads' || step.id === 'traffic' ? byKey.get('vc')
        : step.id === 'aqi' ? byKey.get('aqiExposure')
          : step.id === 'hospital' ? byKey.get('hospitalLoad')
            : step.id === 'response' ? byKey.get('emergencyMinutes')
              : null;
    return {
      ...step,
      klass: 'causal_hypothesis',
      deltaPct: src?.deltaPct ?? null,
      available: step.id === 'rain' ? true : Boolean(src?.available),
    };
  });
  return {
    result,
    steps,
    note: 'Each arrow is a causal hypothesis inside the zone model, not an observed chain of events. Drainage and roads are screening-grade, so the magnitudes are not a calibrated forecast.',
    uncertainties: [UNCERTAINTY.flood, UNCERTAINTY.traffic, UNCERTAINTY.aqi],
  };
}

const MISSIONS = {
  flood: { key: 'floodExposedPop', label: 'Flood-exposed population', weights: { floodExposedPop: 5, heatExposedPop: 1, vc: 0.2, emergencyMinutes: 0.5, waterStress: 0.5, aqiExposure: 0.2 } },
  heat: { key: 'heatExposedPop', label: 'Heat-exposed population', weights: { heatExposedPop: 5, floodExposedPop: 1, vc: 0.2, emergencyMinutes: 0.2, waterStress: 0.2, aqiExposure: 0.5 } },
  aqi: { key: 'aqiExposure', label: 'AQI exposure', weights: { aqiExposure: 5, vc: 1, heatExposedPop: 0.5, floodExposedPop: 0.2, emergencyMinutes: 0.2, waterStress: 0.2 } },
};

/** Search feasible budget packages. Does not pick one. */
export function searchMission(model, { objective = 'flood', targetPct = -30, budgetCr = 100 } = {}) {
  const mission = MISSIONS[objective] || MISSIONS.flood;
  const levels = [0.67, 0.82, 1].map((f) => Math.max(mission.key === 'flood' ? 10 : 5, Math.round((budgetCr * f) / 5) * 5));
  const unique = [...new Set(levels)];
  const scenarios = unique.map((cr, i) => {
    const r = optimizeBudget(model, { budgetCr: cr, weights: mission.weights });
    const impact = r.impacts.find((x) => x.key === mission.key);
    return {
      id: String.fromCharCode(65 + i),
      budgetCr: r.budgetCr - r.remainingCr,
      ceilingCr: cr,
      deltaPct: impact?.deltaPct ?? null,
      meetsTarget: Number.isFinite(impact?.deltaPct) && impact.deltaPct <= targetPct,
      allocation: r.allocation.filter((a) => a.cr > 0),
      impacts: r.impacts,
    };
  });
  return {
    objective: mission.label,
    targetPct,
    budgetCr,
    scenarios,
    note: 'These are feasible modeled packages under the stated weights. UrbanReality does not select one. Effect sizes use the same uncalibrated planning assumptions as the budget tool.',
    uncertainty: UNCERTAINTY[objective === 'heat' ? 'heat' : objective === 'aqi' ? 'aqi' : 'flood'],
  };
}

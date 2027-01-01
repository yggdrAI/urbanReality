/**
 * Natural-language → urban-intelligence intents and grounded proposals.
 *
 * Every number in a proposal comes from an intelligence engine run; evidence entries carry
 * provenance + a map layer so the UI can offer "View on map".
 */
import { INTENT_TYPES, validateIntent } from './schemas.js';
import UrbanIntelligence from '../intelligence/UrbanIntelligence.js';
import { FACILITY_TYPES } from '../intelligence/siteSelection.js';
import { POLICIES } from '../intelligence/policy.js';
import { INCIDENT_TYPES } from '../intelligence/incident.js';
import { LAND_USES } from '../intelligence/zoneModel.js';

let _seq = 0;
const nextId = (p) => `prop_${p}_${Date.now().toString(36)}_${(_seq += 1)}`;

const fmtInt = (v) => (Number.isFinite(v) ? Math.round(v).toLocaleString('en-IN') : '—');
const fmtPct = (v, d = 1) => (Number.isFinite(v) ? `${v >= 0 ? '+' : ''}${v.toFixed(d)}%` : '—');
const impact = (metric, value, label, available = Number.isFinite(value)) => ({ metric, value: Number.isFinite(value) ? value : null, available, label: available ? label : 'Model unavailable' });

const FACILITY_PATTERNS = [
  [/hospital|health\s*care|clinic/i, 'hospital'],
  [/fire\s*station/i, 'fire_station'],
  [/school/i, 'school'],
  [/police/i, 'police'],
  [/metro|transit\s*station/i, 'metro'],
  [/park|green\s*space/i, 'park'],
];

const POLICY_PATTERNS = [
  [/heavy\s*(vehicle|truck)|truck\s*ban|freight/i, 'heavy_vehicle_restriction'],
  [/parking/i, 'parking_fee_increase'],
  [/low[\s-]*emission|ulez|\blez\b/i, 'low_emission_zone'],
  [/green\s*(cover|coverage)/i, 'green_coverage_10'],
  [/odd[\s-]*even/i, 'odd_even'],
  [/work\s*from\s*home|wfh|hybrid\s*work/i, 'hybrid_work'],
];

const INCIDENT_PATTERNS = [
  [/extreme\s*rain|cloud\s*burst|heavy\s*rain/i, 'extreme_rainfall'],
  [/flood|waterlog/i, 'flood'],
  [/\bfire\b(?!\s*station)|blaze/i, 'fire'],
  [/power\s*(cut|outage|failure)|blackout|grid\s*(failure|outage)/i, 'power_outage'],
  [/road\s*(closure|closed|blocked)|accident|collapse/i, 'road_closure'],
];

function match(patterns, text) {
  for (const [re, id] of patterns) if (re.test(text)) return id;
  return null;
}

function locate(q, context) {
  const named = UrbanIntelligence.resolveLocation(q);
  if (named) return named;
  if (context.selectedLocation && Number.isFinite(Number(context.selectedLocation.lng))) {
    return { lng: Number(context.selectedLocation.lng), lat: Number(context.selectedLocation.lat), name: 'selected location' };
  }
  return null;
}

/** @returns validated intent or null when the text is not an intelligence request. */
export function detectIntelligenceIntent(q, context = {}) {
  const lower = q.toLowerCase();
  const loc = locate(q, context);
  const location = loc ? { lng: loc.lng, lat: loc.lat } : null;
  const place = loc?.name || null;
  const base = { query: q, location, constraints: { place, cityId: loc?.cityId || null } };

  const isBuildVerb = /\b(build|place|construct)\b/.test(lower);
  const incident = match(INCIDENT_PATTERNS, lower);
  if (incident && !isBuildVerb && !/what\s+if|simulate|why|explain|plan\b/.test(lower)
    && /incident|emergency|respond|response|declare|reported|there\s+is|there's|happening|in\s+progress|now|near|at|in\s/.test(lower)) {
    return validateIntent({ ...base, type: INTENT_TYPES.INCIDENT_RESPONSE, objective: incident, requiresConfirmation: true });
  }

  if (/\b(depends on|dependent on|connected to|relies on|what serves|knowledge graph|upstream of|downstream of)\b/.test(lower)) {
    return validateIntent({ ...base, type: INTENT_TYPES.GRAPH_QUERY, requiresConfirmation: false });
  }

  if (/\b(why|cause[sd]?|causing|reason|driv(er|ing))\b/.test(lower)) {
    const subject = /heat|hot|temperature|uhi/.test(lower) ? 'heat' : /flood|waterlog|drain/.test(lower) ? 'flood' : /aqi|air|pollut|smog|pm2/.test(lower) ? 'aqi' : null;
    if (subject) return validateIntent({ ...base, type: INTENT_TYPES.EXPLAIN_CAUSE, parameter: subject, requiresConfirmation: false });
  }

  if (/(₹|rs\.?|inr)\s*\d|\d+\s*(cr\b|crore)|budget/.test(lower) && /spend|allocat|invest|where|budget|prioriti/.test(lower)) {
    const n = lower.match(/(\d+(?:\.\d+)?)\s*(cr\b|crore)/);
    return validateIntent({ ...base, type: INTENT_TYPES.ALLOCATE_BUDGET, change: n ? Number(n[1]) : 100, requiresConfirmation: false });
  }

  const policy = match(POLICY_PATTERNS, lower);
  if (policy && /polic|restrict|ban|fee|zone|rationing|coverage|introduce|impose|enact|test|simulate|what\s+if|compare/.test(lower)) {
    const scope = /citywide|whole city|all ncr/.test(lower) ? 'citywide' : /central|cp\b|connaught/.test(lower) ? 'central' : /delhi/.test(lower) ? 'delhi' : null;
    return validateIntent({ ...base, type: INTENT_TYPES.POLICY_TEST, objective: policy, constraints: { ...base.constraints, scope }, requiresConfirmation: true });
  }

  const facility = match(FACILITY_PATTERNS, lower);
  if (facility && /where\s+should|best\s+(location|site|place|spot)|suitable\s+(site|location)|candidate|site\s+(for|selection)|plan\s+(a|the|new)|optimal/.test(lower)) {
    const n = lower.match(/\b(\d)\s+(sites|candidates|locations|options)/);
    return validateIntent({ ...base, type: INTENT_TYPES.PLAN_FACILITY, objective: facility, change: n ? Number(n[1]) : 3, requiresConfirmation: true });
  }

  const whatIf = /what\s+(happens|if|would)|simulate|scenario|impact\s+of|effect\s+of/.test(lower)
    || /population\s+increase|increase\s+population|\d+%\s+population/.test(lower);
  if (whatIf) {
    const pop = lower.match(/population\s*(?:grows?|increases?|rises?|by)?\s*(?:by\s*)?([+-]?\d+(?:\.\d+)?)\s*%/) || lower.match(/([+-]?\d+(?:\.\d+)?)\s*%\s*(?:more\s+)?population/);
    const lu = lower.match(/(?:becomes?|turns?\s+into|convert\w*\s+(?:to|into)|rezon\w*\s+(?:as|to))\s+(residential|commercial|industrial|green|mixed|institutional|park)/);
    const green = lower.match(/(\d+(?:\.\d+)?)\s*(?:ha|hectares?)\b/);
    const rain = lower.match(/rain\w*\s*(?:increases?|by|\+)?\s*(?:by\s*)?\+?(\d+(?:\.\d+)?)\s*%/);
    const traffic = lower.match(/traffic\s*(?:increases?|decreases?|by)?\s*(?:by\s*)?([+-]?\d+(?:\.\d+)?)\s*%/);
    if (lu) {
      const to = lu[1] === 'park' ? 'green' : lu[1];
      return validateIntent({ ...base, type: INTENT_TYPES.WHAT_IF, parameter: 'landUse', constraints: { ...base.constraints, to: LAND_USES.includes(to) ? to : 'residential', share: 0.4 }, requiresConfirmation: false });
    }
    if (green && /green|park|forest|tree/.test(lower)) {
      return validateIntent({ ...base, type: INTENT_TYPES.WHAT_IF, parameter: 'green', change: Number(green[1]), requiresConfirmation: false });
    }
    if (rain) return validateIntent({ ...base, type: INTENT_TYPES.WHAT_IF, parameter: 'rainfall', change: Number(rain[1]), requiresConfirmation: false });
    if (traffic) return validateIntent({ ...base, type: INTENT_TYPES.WHAT_IF, parameter: 'traffic', change: Number(traffic[1]) * (/decreas|reduc|fall/.test(lower) ? -1 : 1), requiresConfirmation: false });
    if (pop || /population/.test(lower)) {
      return validateIntent({ ...base, type: INTENT_TYPES.WHAT_IF, parameter: 'population', change: pop ? Number(pop[1]) : 20, requiresConfirmation: false });
    }
  }

  if (/\b(ward|neighbou?rhood|locality|this\s+area|area\s+brief)\b/.test(lower) && /brief|profile|risk|summary|about|status|how\s+is/.test(lower) && location) {
    return validateIntent({ ...base, type: INTENT_TYPES.WARD_BRIEF, requiresConfirmation: false });
  }
  return null;
}

function scopeZones(model, location, radiusKm = 2) {
  if (!location) return null;
  const within = model.zonesWithin(location, radiusKm).map((z) => z.id);
  if (within.length) return within;
  const z = model.zoneAt(location.lng, location.lat);
  return z ? [z.id] : null;
}

function stripScenario(result) {
  if (!result || typeof result !== 'object') return result;
  const { scenario, ...rest } = result;
  return rest;
}

function informational(intent, title, description, extra = {}) {
  return {
    proposalId: nextId(String(intent.type).toLowerCase()),
    intent,
    title,
    description,
    actions: [],
    assumptions: extra.assumptions || [],
    evidence: extra.evidence || [],
    expectedImpacts: extra.expectedImpacts || [],
    warnings: extra.warnings || [],
    uncertainty: extra.uncertainty || 'Modeled estimate — see evidence for sources and confidence.',
    requiresApproval: false,
    status: 'READY',
    createdAt: new Date().toISOString(),
    audit: { provider: 'UrbanIntelligence', userQuery: intent.query, toolsUsed: extra.tools || [] },
    analysis: extra.analysis || null,
  };
}

/** Build a raw (unvalidated) proposal for an intelligence intent. */
export function buildIntelligenceProposal(intent) {
  const hub = UrbanIntelligence;
  const model = hub.getModel();
  const c = intent.constraints || {};
  const where = c.place ? ` near ${c.place}` : '';

  switch (intent.type) {
    case INTENT_TYPES.PLAN_FACILITY: {
      const type = FACILITY_TYPES[intent.objective] ? intent.objective : 'hospital';
      const near = intent.location && !c.cityId ? intent.location : null;
      const result = hub.planSites({ type, count: Math.min(5, Math.max(1, intent.change || 3)), cityId: c.cityId || null, near, radiusKm: 8 });
      const [best] = result.candidates;
      if (!best) return informational(intent, 'No suitable sites', 'The planner found no candidate zones for these criteria.');
      const p = hub.siteProposal(result, best);
      p.intent = intent;
      p.description += ` Alternatives: ${result.candidates.slice(1).map((k) => `${k.label} ${k.zoneName} (${Math.round(k.score * 100)})`).join('; ') || 'none'}.`;
      p.analysis = { kind: 'sites', type, candidates: result.candidates, weights: result.weights, overlay: { candidates: result.candidates, metric: 'emergencyMinutes' } };
      return p;
    }

    case INTENT_TYPES.WHAT_IF:
    case INTENT_TYPES.SCENARIO_MODIFICATION: {
      const parameter = intent.parameter || 'population';
      if (intent.type === INTENT_TYPES.SCENARIO_MODIFICATION && Number.isFinite(intent.change) && Math.abs(intent.change) < 1) {
        intent = { ...intent, change: intent.change * 100 };
      }
      const zoneIds = scopeZones(model, intent.location);
      const scope = zoneIds ? `${zoneIds.length} zone${zoneIds.length > 1 ? 's' : ''}${where}` : 'all NCR zones';
      let result;
      let title;
      if (parameter === 'landUse' && zoneIds) {
        result = hub.landUse({ zoneIds, to: c.to || 'residential', share: c.share ?? 0.4 });
        title = `What if 40% of the area${where} becomes ${c.to || 'residential'}?`;
      } else if (parameter === 'green' && intent.location) {
        const z = model.zoneAt(intent.location.lng, intent.location.lat);
        const g = z ? hub.greenSpace({ zoneId: z.id, hectares: intent.change || 20 }) : null;
        if (!g) return informational(intent, 'Location outside model', 'Pick a location inside Delhi NCR.');
        const h = g.heat;
        return informational(intent, `Add ${intent.change || 20} ha green space${where}`, `Heat-island intensity (population-weighted) ${h.temperatureExposure.before.toFixed(2)} → ${h.temperatureExposure.after.toFixed(2)} °C over ${h.spilloverZones + 1} zones; heat-exposed population ${fmtInt(h.populationExposed.before)} → ${fmtInt(h.populationExposed.after)}; cooling impact ${h.coolingImpactPct.toFixed(1)}%.`, {
          evidence: g.evidence,
          assumptions: g.provenance?.assumptions,
          expectedImpacts: [
            impact('Heat-island intensity', h.temperatureExposure.after, `${h.temperatureExposure.before.toFixed(2)} → ${h.temperatureExposure.after.toFixed(2)} °C`),
            impact('Population heat-exposed', h.populationExposed.after, `${fmtInt(h.populationExposed.before)} → ${fmtInt(h.populationExposed.after)}`),
            impact('Cooling impact', h.coolingImpactPct, `${h.coolingImpactPct.toFixed(1)}%`),
          ],
          analysis: { kind: 'green', result: stripScenario(g), overlay: { metric: 'heatExposedShare', selectedZoneId: z.id } },
          tools: ['simulateGreenSpace'],
        });
      } else {
        const changes = parameter === 'rainfall' ? { modifiers: { rainfallMult: 1 + (intent.change || 20) / 100 } }
          : parameter === 'traffic' ? { modifiers: { trafficDemandMult: 1 + (intent.change || 10) / 100 } }
            : { populationPct: intent.change ?? 20 };
        const label = parameter === 'rainfall' ? `Rainfall +${intent.change || 20}%` : parameter === 'traffic' ? `Traffic ${fmtPct(intent.change || 10, 0)}` : `Population ${fmtPct(intent.change ?? 20, 0)}`;
        result = hub.whatIf({ label, zoneIds, changes, recomputeAccess: false });
        title = `What if: ${label} (${scope})`;
      }
      const chain = hub.chainSummary(result, 9);
      return informational(intent, title, chain.length ? chain.join(' → ') : 'No material change in the modeled chain.', {
        evidence: result.evidence,
        assumptions: result.provenance.assumptions.slice(0, 8),
        expectedImpacts: result.chain.filter((s) => s.available && s.deltaPct != null).slice(0, 10).map((s) => impact(s.label, s.deltaPct, fmtPct(s.deltaPct))),
        warnings: ['What-if results run on a clone of the city model — nothing in the simulation was changed.'],
        analysis: { kind: 'whatif', result: stripScenario(result), overlay: zoneIds ? { selectedZoneId: zoneIds[0], metric: 'vc' } : { metric: 'vc' } },
        tools: ['runWhatIf'],
      });
    }

    case INTENT_TYPES.EXPLAIN_CAUSE: {
      const z = intent.location ? model.zoneAt(intent.location.lng, intent.location.lat) : null;
      const zone = z || model.zones.reduce((a, b) => (model.metrics(b.id).population > model.metrics(a.id).population ? b : a));
      const subject = intent.parameter || 'aqi';
      const ex = hub.explain(subject, zone.id);
      if (!ex) return informational(intent, 'Explanation unavailable', 'No explanation could be computed for this location.');
      const lines = (ex.contributions || []).slice(0, 5).map((k) => (ex.percentagesDefensible && k.share != null
        ? `${k.label} ${(k.share * 100).toFixed(0)}%`
        : k.value != null ? `${k.label} ${k.value >= 0 ? '+' : ''}${Number(k.value).toFixed(2)}` : `${k.label} (${k.level || k.direction || 'contributing'})`));
      const indicators = (ex.indicators || []).slice(0, 4).map((i) => `${i.label}: ${i.level}`);
      return informational(intent, `Why: ${ex.subject} at ${ex.location}`, [
        ex.value != null ? `Current value ${Number(ex.value).toFixed(subject === 'aqi' ? 0 : 2)} ${ex.unit || ''}.` : '',
        lines.length ? `Contributions — ${lines.join('; ')}.` : '',
        indicators.length ? `Indicators — ${indicators.join('; ')}.` : '',
        ex.contributionMethod || '',
      ].filter(Boolean).join(' '), {
        evidence: ex.evidence || [],
        expectedImpacts: (ex.interventions || []).slice(0, 4).map((i) => ({ metric: `Intervention: ${i.label}`, value: i.deltaPct ?? null, available: i.deltaPct != null, label: i.deltaPct != null ? `${fmtPct(i.deltaPct)} AQI` : 'Simulate in workspace' })),
        warnings: ex.percentagesDefensible ? [] : ['No defensible attribution method for this location — showing qualitative indicators instead of percentages.'],
        uncertainty: ex.contributionMethod || 'Qualitative indicators',
        analysis: { kind: 'explain', subject, zoneId: zone.id, result: ex, overlay: { selectedZoneId: zone.id, metric: subject === 'aqi' ? 'aqi' : subject === 'heat' ? 'heatExposedShare' : 'floodRisk' } },
        tools: ['explain'],
      });
    }

    case INTENT_TYPES.INCIDENT_RESPONSE: {
      const type = INCIDENT_TYPES[intent.objective] ? intent.objective : 'flood';
      const center = intent.location || { lng: 77.25, lat: 28.62 };
      const a = hub.assessIncident({ type, center });
      const p = hub.incidentProposal(a);
      p.intent = intent;
      if (!intent.location) p.warnings = [...(p.warnings || []), 'No location given — assessed at a default riverside location. Select the incident location on the map and re-run.'];
      p.analysis = { kind: 'incident', assessment: { ...a, cascade: { ...a.cascade } }, overlay: { incident: { id: a.id, center: a.center, radiusKm: a.radiusKm, severity: a.severity, type: a.type }, cascade: a.cascade, metric: 'floodRisk' } };
      return p;
    }

    case INTENT_TYPES.POLICY_TEST: {
      const id = POLICIES[intent.objective] ? intent.objective : 'low_emission_zone';
      const r = hub.policy({ id, scope: c.scope || undefined });
      const get = (k) => r.metrics.find((m) => m.key === k);
      const aqi = get('aqiPopWeighted');
      const vc = get('vc');
      const em = get('emergencyMinutes');
      return {
        proposalId: nextId('policy'),
        intent,
        title: `Policy: ${r.label} (${r.scope.label})`,
        description: `Modeled central estimate — AQI ${fmtPct(aqi?.deltaPct)}, traffic v/c ${fmtPct(vc?.deltaPct)}, emergency access ${fmtPct(em?.deltaPct)} across ${r.scope.zoneCount} zones. ${r.caveat}`,
        actions: [{ commandType: 'EnactPolicy', label: `Enact ${r.label} in the simulation`, payload: { policyId: id, scope: r.scope.id, source: 'aiProposal' } }],
        assumptions: [r.basis],
        evidence: r.evidence,
        expectedImpacts: r.metrics.map((m) => {
          const rp = (v) => (Number.isFinite(v) && m.before ? ((v - m.before) / Math.abs(m.before)) * 100 : null);
          const [lo, hi] = (m.range || []).map(rp);
          const band = Number.isFinite(lo) && Number.isFinite(hi) && Math.abs(hi - lo) >= 0.05 ? ` (range ${fmtPct(lo)} to ${fmtPct(hi)})` : '';
          return impact(m.label, m.deltaPct, `${fmtPct(m.deltaPct)}${band}`);
        }),
        warnings: ['Enacting changes the simulated city only. Policy response coefficients come from literature ranges, not Delhi-specific calibration.'],
        uncertainty: 'Low/central/high response band shown per metric.',
        requiresApproval: true,
        status: 'READY',
        createdAt: new Date().toISOString(),
        audit: { provider: 'UrbanIntelligence', userQuery: intent.query, toolsUsed: ['simulatePolicy'] },
        analysis: { kind: 'policy', result: stripScenario(r), overlay: { metric: 'aqi' } },
      };
    }

    case INTENT_TYPES.ALLOCATE_BUDGET: {
      const budgetCr = Math.min(10000, Math.max(5, intent.change || 100));
      const r = hub.optimizeBudget({ budgetCr });
      const alloc = r.allocation.filter((a) => a.cr > 0).map((a) => `${a.label} ₹${a.cr} Cr`).join(', ');
      return informational(intent, `Where to spend ₹${budgetCr} Cr`, `Recommended allocation: ${alloc}. ${r.impacts.filter((i) => i.deltaPct != null).slice(0, 4).map((i) => `${i.label} ${fmtPct(i.deltaPct)}`).join('; ')}.`, {
        evidence: r.evidence,
        assumptions: r.provenance?.assumptions,
        expectedImpacts: r.impacts.map((i) => impact(i.label, i.deltaPct, fmtPct(i.deltaPct))),
        warnings: ['Unit costs and effect sizes are planning-grade assumptions; placements are indicative.'],
        analysis: { kind: 'budget', result: r, overlay: { metric: 'floodRisk' } },
        tools: ['optimizeBudget'],
      });
    }

    case INTENT_TYPES.GRAPH_QUERY: {
      const z = intent.location ? model.zoneAt(intent.location.lng, intent.location.lat) : null;
      const q = String(intent.query || '').toLowerCase();
      const named = !z ? model.facilities.find((f) => q.includes(String(f.name).toLowerCase())) : null;
      const kg = hub.knowledge(z ? { zoneId: z.id } : { assetId: named?.id || null });
      if (!kg.subject) return informational(intent, 'Nothing to connect', 'Name a place or an asset inside the active region, or click the map.');
      const lines = kg.facts.slice(0, 8).map((f) => `${f.label}: ${f.detail}`);
      return informational(intent, `${kg.subject.label}`, lines.join(' · '), {
        evidence: [{ id: 'graph', label: 'Knowledge graph', ...kg.provenance }],
        warnings: [kg.note],
        analysis: {
          kind: 'graph',
          result: kg,
          overlay: z ? { selectedZoneId: z.id, metric: 'infraLoad' } : { metric: 'infraLoad' },
        },
        tools: ['knowledgeGraph'],
      });
    }

    case INTENT_TYPES.WARD_BRIEF: {
      const z = model.zoneAt(intent.location.lng, intent.location.lat);
      if (!z) return informational(intent, 'Outside model extent', 'Select a location within Delhi NCR.');
      const w = hub.ward(z.id);
      return informational(intent, `Ward brief: ${w.name}`, `Population ~${fmtInt(w.population)} (modeled). Top risks: ${w.topRisks.map((r) => `${r.label} (${r.level})`).join(', ')}. Top interventions: ${w.topInterventions.map((i) => i.label).join(', ')}.`, {
        evidence: w.evidence,
        expectedImpacts: w.exposures.map((e) => ({ metric: e.label, value: e.score ?? null, available: e.score != null, label: e.score != null ? `${e.level}` : 'Model unavailable' })),
        analysis: { kind: 'ward', zoneId: z.id, overlay: { selectedZoneId: z.id } },
        tools: ['wardProfile'],
      });
    }

    default:
      return null;
  }
}

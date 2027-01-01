/**
 * Rule-based Urban AI — deterministic NL → structured intent/proposal.
 * No fabricated impacts. No WorldState mutation.
 */
import { INTENT_TYPES, validateIntent, validateProposal, isAssetAllowed } from '../schemas.js';
import { buildAIContext, executeAITool } from '../tools.js';
import { getBuildingByType } from '../../../core/building/BuildingRegistry.js';
import { detectIntelligenceIntent, buildIntelligenceProposal } from '../intelligenceIntents.js';

const INTELLIGENCE_INTENTS = new Set([
  INTENT_TYPES.PLAN_FACILITY,
  INTENT_TYPES.WHAT_IF,
  INTENT_TYPES.SCENARIO_MODIFICATION,
  INTENT_TYPES.EXPLAIN_CAUSE,
  INTENT_TYPES.INCIDENT_RESPONSE,
  INTENT_TYPES.WARD_BRIEF,
  INTENT_TYPES.POLICY_TEST,
  INTENT_TYPES.ALLOCATE_BUDGET,
  INTENT_TYPES.GRAPH_QUERY,
]);

let _seq = 0;
function nextId() {
  _seq += 1;
  return `prop_${Date.now().toString(36)}_${_seq}`;
}

const ASSET_PATTERNS = [
  [/hospital|healthcare|clinic/i, 'hospital'],
  [/school|education/i, 'school'],
  [/residential|housing|homes?/i, 'residential'],
  [/commercial|shop|retail/i, 'commercial'],
  [/industrial|factory|logistics/i, 'industrial'],
  [/road|street/i, 'road'],
  [/park|green|greenery/i, 'greenery'],
  [/metro|transit/i, 'metro'],
  [/police/i, 'policestation'],
  [/fire\s*station|firehouse/i, 'firestation'],
];

export class RuleBasedUrbanAIProvider {
  constructor(deps = {}) {
    this.deps = deps;
    this.name = 'RuleBasedUrbanAIProvider';
  }

  async interpretIntent(text, context = {}) {
    const q = String(text || '').trim();
    if (!q) {
      return validateIntent({ type: INTENT_TYPES.UNKNOWN, query: '' });
    }

    const lower = q.toLowerCase();

    const intel = detectIntelligenceIntent(q, context);
    if (intel?.valid) return intel;

    if (/compare|vs\.?|versus|difference/i.test(lower) && /scenario|baseline|proposed/i.test(lower)) {
      return validateIntent({
        type: INTENT_TYPES.COMPARE_SCENARIOS,
        scenarioA: 'baseline',
        scenarioB: context.activeScenarioId || null,
        query: q,
        requiresConfirmation: false,
      });
    }

    if (/population\s+increase|increase\s+population|20%\s+population/i.test(lower)) {
      return validateIntent({
        type: INTENT_TYPES.SCENARIO_MODIFICATION,
        parameter: 'population',
        change: 0.2,
        query: q,
        requiresConfirmation: true,
      });
    }

    if (/congestion|traffic|mobility/i.test(lower) && /reduc|improv|optim/i.test(lower)) {
      return validateIntent({
        type: INTENT_TYPES.OPTIMIZE_MOBILITY,
        objective: 'reduce_congestion',
        query: q,
        requiresConfirmation: true,
      });
    }

    if (/analy[sz]e|what\s+should|tell\s+me|explain|how\s+is/i.test(lower)) {
      return validateIntent({
        type: INTENT_TYPES.ANALYZE_AREA,
        query: q,
        location: context.selectedLocation || null,
        requiresConfirmation: false,
      });
    }

    if (/build|place|add|construct/i.test(lower)) {
      let assetType = null;
      for (const [re, id] of ASSET_PATTERNS) {
        if (re.test(lower)) {
          assetType = id;
          break;
        }
      }
      if (assetType && isAssetAllowed(assetType)) {
        const near = lower.match(/near\s+([a-z0-9\s,-]{2,40})/i);
        return validateIntent({
          type: INTENT_TYPES.BUILD_ASSET,
          assetType,
          locationIntent: near ? { description: near[1].trim() } : { description: 'user-specified or selected map location' },
          location: context.selectedLocation || null,
          query: q,
          requiresConfirmation: true,
        });
      }
    }

    if (/remove|delete|demolish/i.test(lower) && context.selectedEntityId) {
      return validateIntent({
        type: INTENT_TYPES.REMOVE_ASSET,
        query: q,
        requiresConfirmation: true,
      });
    }

    return validateIntent({
      type: INTENT_TYPES.QUERY,
      query: q,
      requiresConfirmation: false,
    });
  }

  async generateProposal(intent, context = {}) {
    const ctx = buildAIContext({
      activeScenarioId: context.activeScenarioId,
      selectedLocation: context.selectedLocation,
    });
    const evidence = [
      { source: 'WorldState', detail: `scenario=${ctx.scenarioId}`, available: true },
      { source: 'KPIRegistry', detail: 'population/budget', available: Boolean(ctx.kpis?.population || ctx.kpis?.budget) },
    ];

    if (INTELLIGENCE_INTENTS.has(intent.type)) {
      try {
        const raw = buildIntelligenceProposal({ ...intent, location: intent.location || context.selectedLocation || null });
        if (raw) return validateProposal(raw);
      } catch (err) {
        return validateProposal({
          proposalId: nextId(),
          intent,
          title: 'Analysis failed',
          description: `The intelligence engine could not complete this request: ${err?.message || err}`,
          actions: [],
          evidence,
          expectedImpacts: [],
          warnings: ['No numbers are shown because the engine run failed.'],
          requiresApproval: false,
          status: 'READY',
        });
      }
    }

    if (intent.type === INTENT_TYPES.BUILD_ASSET) {
      const def = getBuildingByType(intent.assetType);
      const loc = intent.location || context.selectedLocation;
      const actions = [];
      const warnings = [];
      if (!loc) {
        warnings.push('No coordinates yet — enter placement mode and confirm location before Apply can succeed.');
      }
      warnings.push('Impacts (coverage, traffic) require deterministic models — shown as Model unavailable until evaluated.');

      // PlaceAsset needs preview on build engine — action records intent payload only
      actions.push({
        commandType: 'PlaceAsset',
        label: `Place ${def?.name || intent.assetType}`,
        payload: {
          type: intent.assetType,
          location: loc || null,
          source: 'aiProposal',
          requiresPreview: true,
        },
      });

      const proposal = {
        proposalId: nextId(),
        intent,
        title: `Build ${def?.name || intent.assetType}`,
        description: intent.locationIntent?.description
          ? `Place ${intent.assetType} (${intent.locationIntent.description}).`
          : `Place ${intent.assetType} via CommandBus after approval.`,
        actions,
        assumptions: [
          'User will ensure a valid placement preview exists before Apply.',
          'Budget and collision checks run inside PlaceAssetCommand.validate.',
        ],
        evidence,
        expectedImpacts: [
          { metric: 'cost', value: def?.cost ?? null, available: def?.cost != null, label: def?.cost != null ? `$${Number(def.cost).toLocaleString()}` : 'Model unavailable' },
          { metric: 'populationCoverage', value: null, available: false, label: 'Model unavailable' },
          { metric: 'traffic', value: null, available: false, label: 'Model unavailable' },
        ],
        warnings,
        uncertainty: 'Spatial suitability and secondary impacts not fully evaluated.',
        requiresApproval: true,
        status: 'READY',
        createdAt: new Date().toISOString(),
        audit: {
          provider: this.name,
          userQuery: intent.query || null,
          toolsUsed: ['getWorldSnapshot', 'listAssetTypes'],
        },
      };
      return validateProposal(proposal);
    }

    if (intent.type === INTENT_TYPES.REMOVE_ASSET) {
      const id = context.selectedEntityId;
      if (!id) {
        return validateProposal({
          proposalId: nextId(),
          intent,
          title: 'Remove asset',
          description: 'No entity selected.',
          actions: [],
          evidence,
          expectedImpacts: [],
          warnings: ['Select an asset first.'],
          requiresApproval: true,
          status: 'FAILED',
        });
      }
      return validateProposal({
        proposalId: nextId(),
        intent,
        title: `Remove ${id}`,
        description: 'Dispatch RemoveAssetCommand after approval.',
        actions: [{ commandType: 'RemoveAsset', payload: { id }, label: 'Remove asset' }],
        evidence: [...evidence, { source: 'selection', detail: id, available: true }],
        expectedImpacts: [],
        warnings: [],
        uncertainty: 'Model unavailable',
        requiresApproval: true,
        status: 'READY',
        createdAt: new Date().toISOString(),
        audit: { provider: this.name, toolsUsed: ['getSelectedEntity'] },
      });
    }

    if (intent.type === INTENT_TYPES.COMPARE_SCENARIOS) {
      const cmp = await executeAITool('compareScenarios', {
        a: intent.scenarioA,
        b: intent.scenarioB,
      }, this.deps);
      return validateProposal({
        proposalId: nextId(),
        intent,
        title: 'Scenario comparison',
        description: cmp.ok
          ? 'Comparison uses ScenarioRegistry + KPIRegistry (no invented deltas).'
          : (cmp.error || 'Comparison unavailable'),
        actions: [],
        evidence: [
          ...evidence,
          { source: 'ScenarioRegistry', detail: 'compare()', available: cmp.ok },
        ],
        expectedImpacts: cmp.ok && cmp.data?.deltas
          ? Object.entries(cmp.data.deltas).map(([metric, d]) => ({
            metric,
            value: d?.delta ?? null,
            available: d?.available !== false,
            label: d?.available === false ? 'Model unavailable' : String(d?.delta),
          }))
          : [],
        warnings: cmp.ok ? [] : [cmp.error || 'ScenarioRegistry unavailable'],
        uncertainty: 'Based on stored scenario snapshots only.',
        requiresApproval: false,
        status: 'READY',
        createdAt: new Date().toISOString(),
        audit: { provider: this.name, toolsUsed: ['compareScenarios'], comparison: cmp.data || null },
      });
    }

    if (intent.type === INTENT_TYPES.OPTIMIZE_MOBILITY) {
      const traffic = this.deps.trafficEngine?.getTrafficSnapshot?.();
      return validateProposal({
        proposalId: nextId(),
        intent,
        title: 'Mobility optimization (analysis)',
        description: traffic
          ? 'Traffic snapshot available for interpretation. No auto-build commands invented.'
          : 'Traffic model unavailable — cannot propose specific road interventions.',
        actions: [],
        evidence: [
          ...evidence,
          {
            source: 'TrafficSimulationEngine',
            detail: traffic ? 'getTrafficSnapshot()' : 'unavailable',
            available: Boolean(traffic),
          },
        ],
        expectedImpacts: [
          { metric: 'congestion', value: traffic?.metrics?.congestion ?? null, available: traffic?.metrics?.congestion != null, label: traffic?.metrics?.congestion != null ? String(traffic.metrics.congestion) : 'Model unavailable' },
        ],
        warnings: ['Optimization candidates require UrbanOptimizationEngine + human selection before commands.'],
        uncertainty: 'No fabricated road placements.',
        requiresApproval: false,
        status: 'READY',
        createdAt: new Date().toISOString(),
        audit: { provider: this.name, toolsUsed: ['getWorldSnapshot'] },
      });
    }

    // QUERY / ANALYZE / UNKNOWN — answer from context only
    return validateProposal({
      proposalId: nextId(),
      intent,
      title: 'Urban AI answer',
      description: this._answerFromContext(intent, ctx),
      actions: [],
      evidence,
      expectedImpacts: [],
      warnings: [],
      uncertainty: 'Interpretive only — not a simulation forecast.',
      requiresApproval: false,
      status: 'READY',
      createdAt: new Date().toISOString(),
      audit: { provider: this.name, toolsUsed: ['getWorldSnapshot'] },
    });
  }

  _answerFromContext(intent, ctx) {
    const parts = [
      `Active scenario: ${ctx.scenarioId}.`,
      `Simulation day: ${ctx.clock?.day ?? '—'}.`,
      `Assets: ${ctx.assetCount}.`,
    ];
    const pop = ctx.kpis?.population;
    parts.push(pop?.available ? `Population KPI: ${pop.value}.` : 'Population: Model unavailable.');
    const budget = ctx.kpis?.budget;
    parts.push(budget?.available ? `Budget KPI: ${budget.value}.` : 'Budget: Model unavailable.');
    if (intent.query) parts.push(`Regarding: "${intent.query}"`);
    parts.push('Ask to build a specific asset (e.g. hospital) for an actionable proposal.');
    return parts.join(' ');
  }

  async explainImpact() {
    return { text: 'Impact explanation requires deterministic model outputs.', available: false };
  }

  async analyzeScenario(comparison) {
    if (!comparison) return { text: 'No comparison data.', available: false };
    return {
      text: 'Scenario deltas are taken from ScenarioRegistry.compare — AI does not recompute authoritative KPIs.',
      available: true,
      comparison,
    };
  }

  async answerQuestion(text, context) {
    const intentRes = await this.interpretIntent(text, context);
    if (!intentRes.valid) return { text: intentRes.errors.join('; '), available: false };
    const prop = await this.generateProposal(intentRes.intent, context);
    return { text: prop.proposal?.description || 'No answer', available: prop.valid, proposal: prop.proposal };
  }
}

export default RuleBasedUrbanAIProvider;

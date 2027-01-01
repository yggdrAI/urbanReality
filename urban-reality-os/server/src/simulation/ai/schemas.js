/**
 * AI intent + proposal schemas — validate all LLM / rule output.
 * Untrusted. Never execute without validation + human approval.
 */

export const INTENT_TYPES = Object.freeze({
  BUILD_ASSET: 'BUILD_ASSET',
  REMOVE_ASSET: 'REMOVE_ASSET',
  OPTIMIZE_MOBILITY: 'OPTIMIZE_MOBILITY',
  SCENARIO_MODIFICATION: 'SCENARIO_MODIFICATION',
  COMPARE_SCENARIOS: 'COMPARE_SCENARIOS',
  ANALYZE_AREA: 'ANALYZE_AREA',
  QUERY: 'QUERY',
  PLAN_FACILITY: 'PLAN_FACILITY',
  WHAT_IF: 'WHAT_IF',
  EXPLAIN_CAUSE: 'EXPLAIN_CAUSE',
  INCIDENT_RESPONSE: 'INCIDENT_RESPONSE',
  WARD_BRIEF: 'WARD_BRIEF',
  POLICY_TEST: 'POLICY_TEST',
  ALLOCATE_BUDGET: 'ALLOCATE_BUDGET',
  GRAPH_QUERY: 'GRAPH_QUERY',
  UNKNOWN: 'UNKNOWN',
});

const ALLOWED_COMMANDS = new Set([
  'PlaceAsset', 'RemoveAsset', 'PaintZone', 'EraseZone',
  'SetInteractionMode', 'StartSimulation', 'PauseSimulation', 'SetSimulationTime',
  'DeclareIncident', 'CloseRoad', 'OpenEvacuationRoute', 'DeployResources',
  'ResolveIncident', 'EnactPolicy', 'RevokePolicy',
]);

export const PROPOSAL_STATUS = Object.freeze({
  DRAFT: 'DRAFT',
  VALIDATING: 'VALIDATING',
  READY: 'READY',
  PREVIEWING: 'PREVIEWING',
  APPLYING: 'APPLYING',
  APPLIED: 'APPLIED',
  FAILED: 'FAILED',
  REJECTED: 'REJECTED',
});

const ASSET_ALLOWLIST = new Set([
  'hospital', 'school', 'residential', 'commercial', 'industrial', 'mixeduse',
  'road', 'road_arterial', 'road_highway', 'park', 'greenery', 'metro', 'bushub',
  'policestation', 'firestation', 'powerplant', 'waterplant', 'solarplant',
  'zone_residential', 'zone_commercial', 'zone_industrial',
]);

function isFiniteCoord(n) {
  return Number.isFinite(Number(n));
}

/**
 * @param {unknown} raw
 * @returns {{ valid: boolean, intent?: object, errors: string[] }}
 */
export function validateIntent(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object') {
    return { valid: false, errors: ['Intent must be an object'] };
  }
  const type = String(raw.type || '');
  if (!Object.values(INTENT_TYPES).includes(type)) {
    errors.push(`Unknown intent type: ${type}`);
  }
  if (type === INTENT_TYPES.BUILD_ASSET) {
    const assetType = String(raw.assetType || '').toLowerCase();
    if (!ASSET_ALLOWLIST.has(assetType)) {
      errors.push(`Asset type not allowed: ${assetType || '(missing)'}`);
    }
  }
  if (raw.location && typeof raw.location === 'object') {
    if (!isFiniteCoord(raw.location.lng) || !isFiniteCoord(raw.location.lat)) {
      errors.push('location requires finite lng/lat');
    }
  }
  if (errors.length) return { valid: false, errors };
  return {
    valid: true,
    intent: {
      type,
      assetType: raw.assetType ? String(raw.assetType).toLowerCase() : null,
      locationIntent: raw.locationIntent && typeof raw.locationIntent === 'object'
        ? { description: String(raw.locationIntent.description || '') }
        : null,
      location: raw.location && isFiniteCoord(raw.location.lng)
        ? { lng: Number(raw.location.lng), lat: Number(raw.location.lat) }
        : null,
      area: raw.area || null,
      objective: raw.objective ? String(raw.objective) : null,
      parameter: raw.parameter ? String(raw.parameter) : null,
      change: Number.isFinite(Number(raw.change)) ? Number(raw.change) : null,
      query: raw.query ? String(raw.query).slice(0, 2000) : null,
      constraints: raw.constraints && typeof raw.constraints === 'object' ? raw.constraints : {},
      objectives: Array.isArray(raw.objectives) ? raw.objectives : [],
      requiresConfirmation: raw.requiresConfirmation !== false,
      scenarioA: raw.scenarioA ? String(raw.scenarioA) : null,
      scenarioB: raw.scenarioB ? String(raw.scenarioB) : null,
    },
    errors: [],
  };
}

/**
 * @param {unknown} raw
 */
export function validateProposal(raw) {
  const errors = [];
  if (!raw || typeof raw !== 'object') {
    return { valid: false, errors: ['Proposal must be an object'] };
  }
  if (!raw.proposalId || typeof raw.proposalId !== 'string') {
    errors.push('proposalId required');
  }
  if (!raw.title || typeof raw.title !== 'string') {
    errors.push('title required');
  }
  if (!Array.isArray(raw.actions)) {
    errors.push('actions must be an array');
  } else {
    for (const a of raw.actions) {
      if (!a?.commandType || typeof a.commandType !== 'string') {
        errors.push('each action needs commandType');
        break;
      }
      if (!ALLOWED_COMMANDS.has(a.commandType)) {
        errors.push(`Disallowed commandType: ${a.commandType}`);
        break;
      }
    }
  }
  if (errors.length) return { valid: false, errors };
  return {
    valid: true,
    proposal: {
      proposalId: String(raw.proposalId),
      intent: raw.intent || null,
      title: String(raw.title),
      description: String(raw.description || ''),
      actions: raw.actions.map((a) => ({
        commandType: a.commandType,
        payload: a.payload && typeof a.payload === 'object' ? a.payload : {},
        label: a.label ? String(a.label) : a.commandType,
      })),
      assumptions: Array.isArray(raw.assumptions) ? raw.assumptions.map(String) : [],
      evidence: Array.isArray(raw.evidence) ? raw.evidence : [],
      expectedImpacts: Array.isArray(raw.expectedImpacts) ? raw.expectedImpacts : [],
      warnings: Array.isArray(raw.warnings) ? raw.warnings.map(String) : [],
      uncertainty: raw.uncertainty ? String(raw.uncertainty) : 'Model unavailable',
      requiresApproval: raw.requiresApproval !== false,
      status: raw.status || PROPOSAL_STATUS.DRAFT,
      createdAt: raw.createdAt || new Date().toISOString(),
      audit: raw.audit && typeof raw.audit === 'object' ? raw.audit : {},
      analysis: raw.analysis && typeof raw.analysis === 'object' ? raw.analysis : null,
    },
    errors: [],
  };
}

export function isAssetAllowed(type) {
  return ASSET_ALLOWLIST.has(String(type || '').toLowerCase());
}

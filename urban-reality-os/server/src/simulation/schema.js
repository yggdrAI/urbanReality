/**
 * Simulation WorldState schema — versioned for scenario export/import.
 * Keep this module free of React / MapLibre imports.
 */

export const SCHEMA_VERSION = '2.0';

/** @typedef {'IDLE'|'SELECTING'|'PLACING'|'POSITIONING'|'ROTATING'|'CONFIRMING'|'SIMULATING'|'INSPECTING'|'SCENARIO_COMPARE'} InteractionMode */

export const INTERACTION_MODES = Object.freeze({
  IDLE: 'IDLE',
  SELECTING: 'SELECTING',
  PLACING: 'PLACING',
  POSITIONING: 'POSITIONING',
  ROTATING: 'ROTATING',
  CONFIRMING: 'CONFIRMING',
  SIMULATING: 'SIMULATING',
  INSPECTING: 'INSPECTING',
  SCENARIO_COMPARE: 'SCENARIO_COMPARE',
});

/** Allowed transitions for the interaction state machine. */
export const INTERACTION_TRANSITIONS = Object.freeze({
  IDLE: ['SELECTING', 'PLACING', 'INSPECTING', 'SIMULATING', 'SCENARIO_COMPARE'],
  SELECTING: ['IDLE', 'INSPECTING', 'PLACING'],
  PLACING: ['IDLE', 'POSITIONING', 'CONFIRMING'],
  POSITIONING: ['PLACING', 'ROTATING', 'CONFIRMING', 'IDLE'],
  ROTATING: ['POSITIONING', 'CONFIRMING', 'IDLE'],
  CONFIRMING: ['IDLE', 'PLACING'],
  SIMULATING: ['IDLE'],
  INSPECTING: ['IDLE', 'SELECTING'],
  SCENARIO_COMPARE: ['IDLE'],
});

/**
 * @returns {import('./WorldState.js').WorldStateSnapshot}
 */
export function createEmptyWorldState(overrides = {}) {
  const now = new Date().toISOString();
  return {
    schemaVersion: SCHEMA_VERSION,
    scenarioId: 'baseline',
    createdAt: now,
    updatedAt: now,
    simulation: {
      clock: {
        year: 2026,
        day: 1,
        hour: 8,
        minute: 0,
        speed: 1,
        paused: true,
        source: 'unified', // future: absorb year / sky / city clocks
      },
      interaction: {
        mode: INTERACTION_MODES.IDLE,
        selectedEntityId: null,
        selectedEntityType: null,
        hoveredEntityId: null,
        tool: null,
        placementPreview: null,
        lastValidation: null,
      },
      running: false,
    },
    population: { total: null, source: 'unavailable' },
    economy: { budget: null, income: null, expenses: null, source: 'unavailable' },
    mobility: { trafficIndex: null, source: 'unavailable' },
    infrastructure: { assetCount: 0 },
    environment: {
      aqiHorizon: 'current',
      aqiRegional: null,
      weather: null,
      floodRisk: null,
      heat: null,
    },
    zoning: { tool: null, density: 'medium' },
    assets: [],
    roads: [],
    utilities: { power: null, water: null },
    hazards: [],
    incidents: [],
    policies: [],
    scenarios: {
      baselineId: 'baseline',
      activeId: 'baseline',
      list: [
        {
          scenarioId: 'baseline',
          name: 'Baseline',
          description: 'Default city state',
          status: 'active',
          createdAt: now,
        },
      ],
    },
    metrics: {},
    events: [],
    budget: null,
    ...overrides,
  };
}

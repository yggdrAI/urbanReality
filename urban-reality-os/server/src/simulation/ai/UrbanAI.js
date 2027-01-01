/**
 * UrbanAI orchestrator — interpret → tools → proposal → ProposalTransaction.
 * Never mutates WorldState directly.
 */
import { GeminiUrbanAIProvider } from './providers/GeminiUrbanAIProvider.js';
import { RuleBasedUrbanAIProvider } from './providers/RuleBasedUrbanAIProvider.js';
import ProposalTransaction from './ProposalTransaction.js';
import ScenarioRegistry from '../scenarios/ScenarioRegistry.js';
import { INTENT_TYPES } from './schemas.js';
import EventBus from '../../core/EventBus.js';

export const AI_UI_STATES = Object.freeze({
  IDLE: 'IDLE',
  THINKING: 'THINKING',
  RETRIEVING_DATA: 'RETRIEVING_DATA',
  ANALYZING: 'ANALYZING',
  PROPOSAL_READY: 'PROPOSAL_READY',
  ERROR: 'ERROR',
  UNAVAILABLE: 'UNAVAILABLE',
});

class UrbanAIEngine {
  constructor() {
    this._deps = {};
    this._provider = null;
    this._state = AI_UI_STATES.IDLE;
    this._lastError = null;
    this._listeners = new Set();
  }

  setDeps(deps = {}) {
    this._deps = { ...this._deps, ...deps, scenarioRegistry: ScenarioRegistry };
    this._provider = new GeminiUrbanAIProvider(this._deps);
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _setState(state, extra = {}) {
    this._state = state;
    for (const fn of this._listeners) {
      try { fn({ state, ...extra }); } catch { /* isolate */ }
    }
  }

  getState() {
    return this._state;
  }

  getProviderName() {
    return this._provider?.name || 'none';
  }

  /**
   * Full NL → proposal pipeline (no apply).
   */
  async handleCommand(text, context = {}) {
    if (!this._provider) this.setDeps(this._deps);
    ScenarioRegistry.ensureBaseline();

    this._setState(AI_UI_STATES.THINKING);
    this._lastError = null;

    try {
      this._setState(AI_UI_STATES.RETRIEVING_DATA);
      const ctx = {
        ...context,
        activeScenarioId: ScenarioRegistry.getActiveId(),
        selectedEntityId: context.selectedEntityId
          || undefined,
      };

      this._setState(AI_UI_STATES.ANALYZING);
      const intentRes = await this._provider.interpretIntent(text, ctx);
      if (!intentRes.valid) {
        this._setState(AI_UI_STATES.ERROR, { errors: intentRes.errors });
        return { ok: false, errors: intentRes.errors };
      }

      const propRes = await this._provider.generateProposal(intentRes.intent, ctx);
      if (!propRes.valid) {
        this._setState(AI_UI_STATES.ERROR, { errors: propRes.errors });
        return { ok: false, errors: propRes.errors };
      }

      // Attach comparison payload for COMPARE intents
      if (intentRes.intent.type === INTENT_TYPES.COMPARE_SCENARIOS) {
        propRes.proposal.audit = {
          ...propRes.proposal.audit,
          comparison: ScenarioRegistry.compare(
            intentRes.intent.scenarioA || 'baseline',
            intentRes.intent.scenarioB || ScenarioRegistry.getActiveId(),
          ),
        };
      }

      ProposalTransaction.load(propRes.proposal);
      this._setState(AI_UI_STATES.PROPOSAL_READY, { proposal: propRes.proposal });
      EventBus.emit('ai:command-handled', {
        query: text,
        intent: intentRes.intent,
        proposalId: propRes.proposal.proposalId,
      });
      return {
        ok: true,
        intent: intentRes.intent,
        proposal: propRes.proposal,
        provider: this._provider.name,
      };
    } catch (err) {
      this._lastError = err?.message || String(err);
      this._setState(AI_UI_STATES.ERROR, { error: this._lastError });
      // Simulation must remain usable
      return {
        ok: false,
        errors: [this._lastError],
        unavailable: true,
        fallback: 'Urban AI unavailable — simulation continues.',
      };
    }
  }

  async applyCurrent(deps = {}) {
    return ProposalTransaction.apply({ ...this._deps, ...deps });
  }

  rejectCurrent(reason) {
    return ProposalTransaction.reject(reason);
  }
}

const UrbanAI = new UrbanAIEngine();
export default UrbanAI;
export { UrbanAIEngine, RuleBasedUrbanAIProvider, GeminiUrbanAIProvider };

if (typeof window !== 'undefined') {
  window.__UR_SIMULATION__ = {
    ...(window.__UR_SIMULATION__ || {}),
    UrbanAI,
  };
  window.UR_SIMULATION = window.__UR_SIMULATION__;
}

/**
 * Gemini Urban AI — tries server JSON endpoint; falls back to RuleBased.
 * Never mutates WorldState. All outputs schema-validated.
 */
import { RuleBasedUrbanAIProvider } from './RuleBasedUrbanAIProvider.js';
import { validateIntent, validateProposal, INTENT_TYPES } from '../schemas.js';
import { buildAIContext } from '../tools.js';

const API_BASE = typeof import.meta !== 'undefined'
  && import.meta.env?.VITE_GEMINI_BACKEND_URL
  ? import.meta.env.VITE_GEMINI_BACKEND_URL
  : 'http://localhost:3001';

export class GeminiUrbanAIProvider {
  constructor(deps = {}) {
    this.deps = deps;
    this.name = 'GeminiUrbanAIProvider';
    this.fallback = new RuleBasedUrbanAIProvider(deps);
    this.available = null;
  }

  async checkAvailable() {
    try {
      const res = await fetch(`${API_BASE}/api/health`, { signal: AbortSignal.timeout?.(4000) });
      this.available = res.ok;
    } catch {
      this.available = false;
    }
    return this.available;
  }

  async interpretIntent(text, context = {}) {
    // Prefer structured rule parse first (deterministic + free)
    const rule = await this.fallback.interpretIntent(text, context);
    if (rule.valid && rule.intent.type !== INTENT_TYPES.QUERY && rule.intent.type !== INTENT_TYPES.UNKNOWN) {
      return rule;
    }

    const up = await this.checkAvailable();
    if (!up) return rule;

    try {
      const ctx = buildAIContext({ selectedLocation: context.selectedLocation });
      const res = await fetch(`${API_BASE}/api/urban-analysis`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'urban-intent',
          query: text,
          context: ctx,
          // Server may ignore and return prose — we still validate
        }),
        signal: AbortSignal.timeout?.(12000),
      });
      if (!res.ok) return rule;
      const data = await res.json();
      // Accept only if server returns structured intent
      if (data?.intent) {
        const validated = validateIntent(data.intent);
        if (validated.valid) return validated;
      }
      return rule;
    } catch {
      return rule;
    }
  }

  async generateProposal(intent, context = {}) {
    // Always build proposal via rule/deterministic path so impacts are not invented by LLM prose
    return this.fallback.generateProposal(intent, context);
  }

  async explainImpact(proposal) {
    return this.fallback.explainImpact(proposal);
  }

  async analyzeScenario(comparison) {
    return this.fallback.analyzeScenario(comparison);
  }

  async answerQuestion(text, context) {
    return this.fallback.answerQuestion(text, context);
  }
}

export default GeminiUrbanAIProvider;

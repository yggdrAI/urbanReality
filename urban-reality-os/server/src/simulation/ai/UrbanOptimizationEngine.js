/**
 * UrbanOptimizationEngine — multi-objective candidate scoring.
 * Does not mutate WorldState. Does not invent "best" without evidence.
 */
import { executeAITool } from './tools.js';

/**
 * @typedef {{ metric: string, direction: 'maximize'|'minimize', weight: number }} Objective
 * @typedef {{ location: {lng:number,lat:number}, feasibility: object, metrics: object, evidence: object[] }} Candidate
 */

export class UrbanOptimizationEngine {
  /**
   * @param {{
   *   worldState?: object,
   *   constraints?: object,
   *   objectives?: Objective[],
   *   candidateLocations?: Array<{lng:number,lat:number}>,
   * }} input
   * @param {object} deps
   */
  async evaluate(input = {}, deps = {}) {
    const objectives = Array.isArray(input.objectives) ? input.objectives : [];
    const locations = Array.isArray(input.candidateLocations) ? input.candidateLocations : [];

    if (!locations.length) {
      return {
        available: false,
        reason: 'No candidate locations supplied',
        candidates: [],
        note: 'Insufficient evidence — provide candidateLocations from spatial analysis.',
      };
    }

    const candidates = [];
    for (const loc of locations) {
      const nearby = await executeAITool('getNearbyAssets', {
        lng: loc.lng,
        lat: loc.lat,
      }, deps);
      const placement = await executeAITool('validatePlacement', {
        assetType: input.constraints?.assetType,
        location: loc,
      }, deps);

      const metrics = {};
      const evidence = [
        { source: 'getNearbyAssets', available: nearby.ok, detail: `${nearby.data?.length ?? 0} nearby` },
        { source: 'validatePlacement', available: placement.ok, detail: placement.data?.reason || '' },
      ];

      // Only attach metrics that are actually measured
      metrics.nearbyAssetCount = nearby.ok ? (nearby.data?.length ?? 0) : null;

      for (const obj of objectives) {
        if (!(obj.metric in metrics) || metrics[obj.metric] == null) {
          metrics[obj.metric] = null; // Model unavailable — do not invent
        }
      }

      candidates.push({
        location: loc,
        feasibility: placement.data || { valid: null, reason: 'Not evaluated' },
        metrics,
        constraints: input.constraints || {},
        evidence,
        scores: this._scorePartial(metrics, objectives),
      });
    }

    return {
      available: true,
      candidates,
      objectives,
      note: 'Scores only use available metrics. Missing metrics labeled Model unavailable — no forced ranking.',
    };
  }

  _scorePartial(metrics, objectives) {
    const parts = [];
    let any = false;
    for (const obj of objectives) {
      const v = metrics[obj.metric];
      if (v == null || !Number.isFinite(Number(v))) {
        parts.push({ metric: obj.metric, available: false, label: 'Model unavailable' });
        continue;
      }
      any = true;
      parts.push({
        metric: obj.metric,
        available: true,
        value: Number(v),
        weight: obj.weight,
        direction: obj.direction,
      });
    }
    return { partial: true, ranked: false, anyAvailable: any, parts };
  }
}

const UrbanOptimization = new UrbanOptimizationEngine();
export default UrbanOptimization;

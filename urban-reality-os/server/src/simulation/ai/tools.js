/**
 * Read-only AI tools — never mutate WorldState.
 */
import WorldState from '../WorldState.js';
import KPIRegistry from '../kpi/KPIRegistry.js';
import { getBuildingByType } from '../../core/building/BuildingRegistry.js';

export const AI_TOOL_NAMES = Object.freeze([
  'getWorldSnapshot',
  'getSelectedEntity',
  'getKPI',
  'getNearbyAssets',
  'getScenario',
  'compareScenarios',
  'validatePlacement',
  'listAssetTypes',
]);

/**
 * Compact AI context — never send full WorldState blob to LLM.
 */
export function buildAIContext(extras = {}) {
  const w = WorldState.getSnapshot();
  const i = w.simulation?.interaction || {};
  return {
    scenarioId: w.scenarioId,
    revision: w.updatedAt,
    clock: w.simulation?.clock || null,
    mode: i.mode,
    selectedEntityId: i.selectedEntityId,
    tool: i.tool,
    assetCount: w.assets?.length ?? 0,
    kpis: {
      population: KPIRegistry.get('population'),
      budget: KPIRegistry.get('budget'),
      assetCount: KPIRegistry.get('assetCount'),
      simulationDay: KPIRegistry.get('simulationDay'),
    },
    environment: {
      aqiRegional: w.environment?.aqiRegional ?? null,
      floodRisk: w.environment?.floodRisk ?? null,
    },
    ...extras,
  };
}

export async function executeAITool(name, args = {}, deps = {}) {
  const w = WorldState.getSnapshot();

  switch (name) {
    case 'getWorldSnapshot':
      return { ok: true, data: buildAIContext() };

    case 'getSelectedEntity': {
      const id = args.id || w.simulation?.interaction?.selectedEntityId;
      if (!id) return { ok: true, data: null, note: 'No selection' };
      const asset = (w.assets || []).find((a) => String(a.id) === String(id));
      return { ok: true, data: asset || null };
    }

    case 'getKPI': {
      const key = args.key;
      if (!key) return { ok: false, error: 'key required' };
      return { ok: true, data: KPIRegistry.get(key) };
    }

    case 'getNearbyAssets': {
      const lng = Number(args.lng);
      const lat = Number(args.lat);
      const radius = Number(args.radiusDeg) || 0.01;
      if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
        return { ok: false, error: 'lng/lat required' };
      }
      const near = (w.assets || []).filter((a) => {
        const loc = a.location || a.position;
        if (!loc) return false;
        return Math.hypot(Number(loc.lng) - lng, Number(loc.lat) - lat) <= radius;
      }).slice(0, 40);
      return { ok: true, data: near };
    }

    case 'getScenario': {
      const reg = deps.scenarioRegistry;
      if (!reg) return { ok: false, error: 'ScenarioRegistry unavailable' };
      const id = args.id || reg.getActiveId();
      return { ok: true, data: reg.get(id) };
    }

    case 'compareScenarios': {
      const reg = deps.scenarioRegistry;
      if (!reg) return { ok: false, error: 'ScenarioRegistry unavailable' };
      const a = args.a || reg.getBaselineId();
      const b = args.b || reg.getActiveId();
      return { ok: true, data: reg.compare(a, b) };
    }

    case 'validatePlacement': {
      const type = args.assetType;
      const def = getBuildingByType(type);
      if (!def) return { ok: true, data: { valid: false, reason: 'Unknown asset type' } };
      const buildEngine = deps.buildEngine;
      if (!buildEngine?.preview && !args.location) {
        return {
          ok: true,
          data: {
            valid: false,
            reason: 'No preview — Not evaluated without location/preview',
            evaluated: [],
            notEvaluated: ['coordinates', 'road', 'flood', 'budget'],
          },
        };
      }
      return {
        ok: true,
        data: {
          valid: null,
          reason: 'Full spatial validation deferred to PlaceAssetCommand',
          cost: def.cost ?? null,
          evaluated: ['assetType'],
          notEvaluated: ['road', 'flood', 'zoning', 'utilities'],
        },
      };
    }

    case 'listAssetTypes':
      return {
        ok: true,
        data: [
          'hospital', 'school', 'residential', 'commercial', 'industrial',
          'road', 'greenery', 'metro', 'policestation', 'firestation',
        ],
      };

    default:
      return { ok: false, error: `Unknown or forbidden tool: ${name}` };
  }
}

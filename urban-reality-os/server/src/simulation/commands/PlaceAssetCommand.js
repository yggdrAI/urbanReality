/**
 * PlaceAssetCommand — authoritative placement commit.
 * Preview must never call this path; only confirm → CommandBus.dispatch.
 */
import { getBuildingByType, resolveBuildingType } from '../../core/building/BuildingRegistry.js';
import { INTERACTION_MODES } from '../schema.js';
import { COMMAND_TYPES } from './types.js';

export const PLACE_ASSET = COMMAND_TYPES.PLACE_ASSET;

function validationResult(overrides = {}) {
  return {
    valid: true,
    errors: [],
    warnings: [],
    metrics: {},
    ...overrides,
  };
}

function readAppMode(ctx) {
  if (ctx?.appMode) return ctx.appMode;
  try {
    if (typeof window !== 'undefined' && window.__UR_MAP_STORE__) {
      return window.__UR_MAP_STORE__.getState?.()?.appMode;
    }
  } catch {
    /* node / SSR */
  }
  return null;
}

/**
 * @param {{ buildEngine?: object }} deps
 */
export function createPlaceAssetHandler(deps = {}) {
  return {
    async validate(payload, ctx) {
      const errors = [];
      const warnings = [];
      const buildEngine = deps.buildEngine || ctx.buildEngine;

      if (!buildEngine) {
        errors.push({ code: 'NO_BUILD_ENGINE', message: 'Building manager unavailable' });
        return validationResult({ valid: false, errors, warnings });
      }

      const appMode = readAppMode(ctx);
      if (appMode && appMode !== 'simulation') {
        warnings.push({
          code: 'MODE_WARNING',
          message: `Placing while appMode=${appMode}; expected simulation`,
        });
      }

      const type = resolveBuildingType(payload?.assetType || payload?.type || buildEngine.selectedBuilding);
      if (!type || !getBuildingByType(type)) {
        errors.push({ code: 'INVALID_ASSET_TYPE', message: 'Unknown or missing asset type' });
      }

      if (payload?.autoDevelop || payload?.source === 'autoDevelop') {
        if (!payload?.location && !payload?.position) {
          errors.push({ code: 'NO_LOCATION', message: 'Auto-develop requires location' });
        }
        return validationResult({ valid: errors.length === 0, errors, warnings });
      }

      const preview = payload?.preview || buildEngine.preview;
      if (!preview) {
        errors.push({ code: 'NO_PREVIEW', message: 'No placement preview — move cursor over map first' });
      } else {
        const loc = preview.location || preview.position || payload?.location;
        const lng = Number(loc?.lng);
        const lat = Number(loc?.lat);
        if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
          errors.push({ code: 'INVALID_COORDINATES', message: 'Preview location coordinates are invalid' });
        }
      }

      if (typeof ctx.spatialValidate === 'function') {
        const extra = await ctx.spatialValidate({ payload, preview, buildEngine });
        if (extra?.errors?.length) errors.push(...extra.errors);
        if (extra?.warnings?.length) warnings.push(...extra.warnings);
        if (extra?.valid === false) {
          return validationResult({ valid: false, errors, warnings, metrics: extra.metrics || {} });
        }
      }

      return validationResult({ valid: errors.length === 0, errors, warnings });
    },

    async execute(payload, ctx) {
      const buildEngine = deps.buildEngine || ctx.buildEngine;
      const map = payload?.map || ctx.map || null;
      const type = resolveBuildingType(payload?.assetType || payload?.type || buildEngine.selectedBuilding);
      if (type && buildEngine.setSelectedBuilding && !payload?.autoDevelop) {
        buildEngine.setSelectedBuilding(type);
      }

      try {
        ctx.world?.setInteractionMode?.(INTERACTION_MODES.CONFIRMING);
      } catch {
        ctx.world?.patchInteraction?.({ mode: INTERACTION_MODES.CONFIRMING });
      }

      const prev = buildEngine.__urCommandContext;
      buildEngine.__urCommandContext = true;
      let placement;
      try {
        if (payload?.autoDevelop || payload?.source === 'autoDevelop') {
          placement = buildEngine.placeBuildingAt?.(
            type,
            payload.location || payload.position,
            map,
          );
        } else {
          placement = buildEngine.confirmPlacement(map);
        }
      } finally {
        buildEngine.__urCommandContext = prev;
      }

      if (!placement?.id) {
        const err = new Error('Placement failed validation or budget');
        err.code = 'PLACE_FAILED';
        throw err;
      }

      ctx.world?.upsertAsset?.({
        id: placement.id,
        type: placement.type,
        kind: 'building',
        cells: placement.cells || [],
        rotation: placement.rotation ?? 0,
        cost: placement.cost ?? null,
        location: placement.location || placement.position || null,
        meta: {
          scenarioId: payload?.scenarioId || ctx.world?.getSnapshot?.()?.scenarioId,
          autoDeveloped: Boolean(payload?.autoDevelop || placement.autoDeveloped),
        },
      });

      try {
        ctx.world?.setInteractionMode?.(INTERACTION_MODES.IDLE, {
          tool: null,
          placementPreview: null,
          lastValidation: { valid: true },
        });
      } catch {
        ctx.world?.patchInteraction?.({
          mode: INTERACTION_MODES.IDLE,
          tool: null,
          placementPreview: null,
        });
      }

      ctx.world?.pushEvent?.({
        type: 'ASSET_PLACED',
        payload: { id: placement.id, type: placement.type },
      });

      return {
        placement,
        inverse: { type: COMMAND_TYPES.REMOVE_ASSET, payload: { id: placement.id } },
        affectedEntities: [placement.id],
        events: ['ASSET_PLACED'],
      };
    },

    async undo(entry, ctx) {
      const buildEngine = deps.buildEngine || ctx.buildEngine;
      const prev = buildEngine.__urCommandContext;
      buildEngine.__urCommandContext = true;
      try {
        const removed = buildEngine.undo?.();
        if (removed?.id) ctx.world?.removeAsset?.(removed.id);
        return { ok: true, removed };
      } finally {
        buildEngine.__urCommandContext = prev;
      }
    },

    async redo(entry, ctx) {
      const buildEngine = deps.buildEngine || ctx.buildEngine;
      const prev = buildEngine.__urCommandContext;
      buildEngine.__urCommandContext = true;
      try {
        const placement = buildEngine.redo?.();
        if (placement?.id) {
          ctx.world?.upsertAsset?.({
            id: placement.id,
            type: placement.type,
            kind: 'building',
            cells: placement.cells || [],
            rotation: placement.rotation ?? 0,
            cost: placement.cost ?? null,
          });
        }
        return { ok: true, placement };
      } finally {
        buildEngine.__urCommandContext = prev;
      }
    },
  };
}

export function placeAssetCommand(payload = {}) {
  return {
    type: PLACE_ASSET,
    payload: {
      assetType: payload.assetType || payload.type || null,
      location: payload.location || null,
      rotation: payload.rotation ?? null,
      scenarioId: payload.scenarioId || null,
      map: payload.map || null,
      metadata: payload.metadata || {},
      ...(payload.autoDevelop ? { autoDevelop: true } : {}),
      ...(payload.source ? { source: String(payload.source) } : {}),
    },
  };
}

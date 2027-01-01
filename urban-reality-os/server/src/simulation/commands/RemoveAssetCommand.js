/**
 * RemoveAsset / MoveAsset / RotateAsset commands.
 * Move/Rotate: explicit not-implemented until BuildingManager APIs exist.
 */
import { COMMAND_TYPES } from './types.js';

export const REMOVE_ASSET = COMMAND_TYPES.REMOVE_ASSET;
export const MOVE_ASSET = COMMAND_TYPES.MOVE_ASSET;
export const ROTATE_ASSET = COMMAND_TYPES.ROTATE_ASSET;

export function createRemoveAssetHandler(deps = {}) {
  return {
    async validate(payload, ctx) {
      const buildEngine = deps.buildEngine || ctx.buildEngine;
      const id = payload?.id || payload?.assetId;
      if (!id) {
        return {
          valid: false,
          errors: [{ code: 'MISSING_ID', message: 'RemoveAsset requires id' }],
          warnings: [],
          metrics: {},
        };
      }
      if (!buildEngine?.removePlacement) {
        return {
          valid: false,
          errors: [{ code: 'NO_BUILD_ENGINE', message: 'Building manager unavailable' }],
          warnings: [],
          metrics: {},
        };
      }
      return { valid: true, errors: [], warnings: [], metrics: {} };
    },

    async execute(payload, ctx) {
      const buildEngine = deps.buildEngine || ctx.buildEngine;
      const id = payload?.id || payload?.assetId;
      const prev = buildEngine.__urCommandContext;
      buildEngine.__urCommandContext = true;
      let removed;
      try {
        removed = buildEngine.removePlacement(id);
      } finally {
        buildEngine.__urCommandContext = prev;
      }
      if (!removed) {
        const err = new Error(`Asset not found: ${id}`);
        err.code = 'ASSET_NOT_FOUND';
        throw err;
      }
      ctx.world?.removeAsset?.(id);
      ctx.world?.pushEvent?.({ type: 'ASSET_REMOVED', payload: { id } });
      return {
        removed,
        affectedEntities: [id],
        events: ['ASSET_REMOVED'],
        inverse: { type: COMMAND_TYPES.PLACE_ASSET, payload: { restore: removed } },
      };
    },

    async undo(entry, ctx) {
      const buildEngine = deps.buildEngine || ctx.buildEngine;
      const prev = buildEngine.__urCommandContext;
      buildEngine.__urCommandContext = true;
      try {
        return { ok: true, placement: buildEngine.undo?.() };
      } finally {
        buildEngine.__urCommandContext = prev;
      }
    },

    async redo(entry, ctx) {
      const buildEngine = deps.buildEngine || ctx.buildEngine;
      const prev = buildEngine.__urCommandContext;
      buildEngine.__urCommandContext = true;
      try {
        return { ok: true, removed: buildEngine.redo?.() };
      } finally {
        buildEngine.__urCommandContext = prev;
      }
    },
  };
}

/** TODO Phase 5: requires BuildingManager.movePlacement API */
export function createMoveAssetHandler() {
  return {
    async validate() {
      return {
        valid: false,
        errors: [{
          code: 'NOT_IMPLEMENTED',
          message: 'MoveAsset requires BuildingManager.movePlacement (Phase 5)',
        }],
        warnings: [],
        metrics: {},
      };
    },
    async execute() {
      const err = new Error('MoveAsset not implemented');
      err.code = 'NOT_IMPLEMENTED';
      throw err;
    },
  };
}

/** TODO Phase 5: rotate committed asset (rotateSelected only affects preview today) */
export function createRotateAssetHandler() {
  return {
    async validate() {
      return {
        valid: false,
        errors: [{
          code: 'NOT_IMPLEMENTED',
          message: 'RotateAsset for committed entities is Phase 5',
        }],
        warnings: [],
        metrics: {},
      };
    },
    async execute() {
      const err = new Error('RotateAsset not implemented');
      err.code = 'NOT_IMPLEMENTED';
      throw err;
    },
  };
}

export function removeAssetCommand(payload = {}) {
  return { type: REMOVE_ASSET, payload };
}

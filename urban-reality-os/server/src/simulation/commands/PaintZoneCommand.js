/**
 * PaintZone / EraseZone commands — zone brush authoritative mutations.
 */
import { COMMAND_TYPES } from './types.js';

export const PAINT_ZONE = 'PaintZone';
export const ERASE_ZONE = 'EraseZone';

// Extend COMMAND_TYPES usage without mutating frozen object
export function createPaintZoneHandler(deps = {}) {
  return {
    async validate(payload) {
      const loc = payload?.location;
      if (!loc || !Number.isFinite(Number(loc.lng)) || !Number.isFinite(Number(loc.lat))) {
        return {
          valid: false,
          errors: [{ code: 'INVALID_COORDINATES', message: 'Zone paint requires valid coordinates' }],
          warnings: [],
          metrics: {},
        };
      }
      if (!payload?.zoneType) {
        return {
          valid: false,
          errors: [{ code: 'MISSING_ZONE_TYPE', message: 'zoneType required' }],
          warnings: [],
          metrics: {},
        };
      }
      return { valid: true, errors: [], warnings: [], metrics: {} };
    },

    async execute(payload, ctx) {
      const cityEngine = deps.cityEngine || ctx.cityEngine;
      if (!cityEngine?.paintZone) {
        const err = new Error('CitySimulationEngine.paintZone unavailable');
        err.code = 'NO_CITY_ENGINE';
        throw err;
      }
      const painted = cityEngine.paintZone(
        payload.location,
        payload.zoneType,
        payload.density || 'medium',
        payload.radius ?? 1,
      );
      ctx.world?.pushEvent?.({
        type: 'ZONE_PAINTED',
        payload: { zoneType: payload.zoneType, count: painted?.length || 0 },
      });
      return {
        painted,
        affectedEntities: [],
        events: ['ZONE_PAINTED'],
        inverse: {
          type: ERASE_ZONE,
          payload: {
            location: payload.location,
            radius: payload.radius ?? 1,
            restore: painted,
          },
        },
      };
    },

    async undo(entry, ctx) {
      const cityEngine = deps.cityEngine || ctx.cityEngine;
      const payload = entry.payload || {};
      cityEngine?.eraseZone?.(payload.location, payload.radius ?? 1);
      return { ok: true };
    },
  };
}

export function createEraseZoneHandler(deps = {}) {
  return {
    async validate(payload) {
      const loc = payload?.location;
      if (!loc || !Number.isFinite(Number(loc.lng)) || !Number.isFinite(Number(loc.lat))) {
        return {
          valid: false,
          errors: [{ code: 'INVALID_COORDINATES', message: 'Zone erase requires valid coordinates' }],
          warnings: [],
          metrics: {},
        };
      }
      return { valid: true, errors: [], warnings: [], metrics: {} };
    },

    async execute(payload, ctx) {
      const cityEngine = deps.cityEngine || ctx.cityEngine;
      if (!cityEngine?.eraseZone) {
        const err = new Error('CitySimulationEngine.eraseZone unavailable');
        err.code = 'NO_CITY_ENGINE';
        throw err;
      }
      const removed = cityEngine.eraseZone(payload.location, payload.radius ?? 1);
      ctx.world?.pushEvent?.({
        type: 'ZONE_ERASED',
        payload: { count: removed?.length || 0 },
      });
      return {
        removed,
        affectedEntities: [],
        events: ['ZONE_ERASED'],
      };
    },

    async undo() {
      // Full cell restore would need snapshot; Phase 4 documents limitation
      return { ok: false, note: 'EraseZone undo limited — re-paint manually' };
    },
  };
}

export function paintZoneCommand(payload = {}) {
  return { type: PAINT_ZONE, payload };
}

export function eraseZoneCommand(payload = {}) {
  return { type: ERASE_ZONE, payload };
}

// Silence unused import lint if COMMAND_TYPES unused
void COMMAND_TYPES;

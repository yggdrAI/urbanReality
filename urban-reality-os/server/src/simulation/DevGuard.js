/**
 * Development guard — warn when BuildingManager mutates outside CommandBus.
 * No-op / silent in production builds.
 */
import CommandBus from './CommandBus.js';

const isDev = typeof import.meta !== 'undefined'
  && import.meta.env
  && import.meta.env.DEV;

/**
 * @param {string} operation
 * @param {object} [meta]
 */
export function warnDirectMutation(operation, meta = {}) {
  if (!isDev) return;
  if (CommandBus.isExecuting()) return;
  // Allow internal BuildingManager history replay flagged via __urCommandContext
  if (meta?.commandContext) return;

  // eslint-disable-next-line no-console -- intentional DEV diagnostics
  console.warn(
    '[SIMULATION] Direct mutation bypass detected.',
    {
      operation,
      entity: meta.entity || null,
      recommendedCommand: meta.recommendedCommand || 'dispatch via CommandBus',
      caller: meta.caller || 'unknown',
    },
  );
}

export function withCommandContext(buildEngine, fn) {
  const prev = buildEngine.__urCommandContext;
  buildEngine.__urCommandContext = true;
  try {
    return fn();
  } finally {
    buildEngine.__urCommandContext = prev;
  }
}

export default { warnDirectMutation, withCommandContext };

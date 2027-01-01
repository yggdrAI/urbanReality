/**
 * Structured command result helpers + IDs.
 */

let _seq = 0;

export function nextCommandId() {
  _seq += 1;
  return `cmd_${Date.now().toString(36)}_${_seq}`;
}

/**
 * @param {object} partial
 */
export function commandSuccess(partial = {}) {
  return {
    success: true,
    commandId: partial.commandId || nextCommandId(),
    affectedEntities: partial.affectedEntities || [],
    events: partial.events || [],
    errors: [],
    warnings: partial.warnings || [],
    result: partial.result ?? null,
    validation: partial.validation || { valid: true, errors: [], warnings: [], metrics: {} },
  };
}

/**
 * @param {object} partial
 */
export function commandFailure(partial = {}) {
  return {
    success: false,
    commandId: partial.commandId || nextCommandId(),
    affectedEntities: [],
    events: [],
    errors: Array.isArray(partial.errors) ? partial.errors : [{
      code: partial.code || 'COMMAND_FAILED',
      message: partial.message || 'Command failed',
    }],
    warnings: partial.warnings || [],
    result: null,
    validation: partial.validation || {
      valid: false,
      errors: partial.errors || [],
      warnings: [],
      metrics: {},
    },
  };
}

export const COMMAND_TYPES = Object.freeze({
  PLACE_ASSET: 'PlaceAsset',
  REMOVE_ASSET: 'RemoveAsset',
  MOVE_ASSET: 'MoveAsset',
  ROTATE_ASSET: 'RotateAsset',
  SET_INTERACTION_MODE: 'SetInteractionMode',
  SET_SIMULATION_TIME: 'SetSimulationTime',
  START_SIMULATION: 'StartSimulation',
  PAUSE_SIMULATION: 'PauseSimulation',
  RESET_SIMULATION: 'ResetSimulation',
});

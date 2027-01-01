/**
 * Typed command bus — authoritative mutation boundary for simulation.
 */
import EventBus from '../core/EventBus.js';
import WorldState from './WorldState.js';
import { createLogger } from '../core/Logger.js';
import { commandSuccess, commandFailure, nextCommandId } from './commands/types.js';

const log = createLogger('CommandBus');

class CommandBusEngine {
  constructor() {
    this._undo = [];
    this._redo = [];
    this._maxHistory = 120;
    this._handlers = new Map();
    this._executing = false;
    this._lastCommand = null;
    this._lastResult = null;
    this._deps = {};
  }

  setDeps(deps = {}) {
    this._deps = { ...this._deps, ...deps };
  }

  register(type, handler) {
    if (!type || !handler?.execute) {
      throw new Error('Command handler requires type + execute');
    }
    this._handlers.set(type, handler);
  }

  has(type) {
    return this._handlers.has(type);
  }

  isExecuting() {
    return this._executing;
  }

  getLastCommand() {
    return this._lastCommand;
  }

  /** @deprecated alias — prefer getLastCommand */
  getDebugCommand() {
    return this.getLastCommand();
  }

  getLastResult() {
    return this._lastResult;
  }

  clearHistory() {
    this._undo = [];
    this._redo = [];
    this._lastCommand = null;
    this._lastResult = null;
  }

  /**
   * @param {{ type: string, payload?: object }} command
   * @param {object} [ctx]
   */
  async dispatch(command, ctx = {}) {
    const commandId = nextCommandId();
    const type = command?.type;
    this._lastCommand = { ...command, commandId };

    const handler = this._handlers.get(type);
    if (!handler) {
      const result = commandFailure({
        commandId,
        code: 'COMMAND_UNKNOWN',
        message: `No handler registered for command: ${type}`,
      });
      this._lastResult = result;
      EventBus.emit('command:rejected', { type, result });
      return result;
    }

    const context = {
      world: WorldState,
      eventBus: EventBus,
      ...this._deps,
      ...ctx,
    };

    const started = performance.now?.() ?? Date.now();
    let validation = { valid: true, errors: [], warnings: [], metrics: {} };

    try {
      if (typeof handler.validate === 'function') {
        validation = (await handler.validate(command.payload, context)) || validation;
      }
      if (validation.valid === false) {
        const result = commandFailure({
          commandId,
          errors: validation.errors?.length
            ? validation.errors
            : [{ code: 'VALIDATION_FAILED', message: 'Command validation failed' }],
          warnings: validation.warnings,
          validation,
        });
        this._lastResult = result;
        EventBus.emit('command:rejected', { type, result });
        return result;
      }

      this._executing = true;
      const execResult = await handler.execute(command.payload, context);
      this._executing = false;

      const ms = (performance.now?.() ?? Date.now()) - started;
      const undoEntry = {
        type,
        payload: command.payload,
        inverse: execResult?.inverse ?? null,
        at: new Date().toISOString(),
        commandId,
      };
      // Only stack undoable domain mutations (placement etc.)
      if (handler.undo || execResult?.inverse) {
        this._undo.push(undoEntry);
        if (this._undo.length > this._maxHistory) this._undo.shift();
        this._redo.length = 0;
      }

      WorldState.pushEvent({
        type: 'COMMAND_EXECUTED',
        payload: { command: type, commandId, ms, ok: true },
      });

      const result = commandSuccess({
        commandId,
        affectedEntities: execResult?.affectedEntities || [],
        events: execResult?.events || ['COMMAND_EXECUTED'],
        warnings: validation.warnings || [],
        validation,
        result: execResult,
      });
      result.ms = ms;
      // Back-compat alias used by Phase 2 tests
      result.ok = true;
      this._lastResult = result;
      EventBus.emit('command:executed', { type, result, ms });
      log.info(`command ${type} ok in ${Math.round(ms)}ms`);
      return result;
    } catch (err) {
      this._executing = false;
      const result = commandFailure({
        commandId,
        errors: [{
          code: err.code || 'COMMAND_FAILED',
          message: err.message || 'Command failed',
        }],
        validation,
      });
      result.ok = false;
      this._lastResult = result;
      EventBus.emit('command:failed', { type, result, error: err });
      log.warn(`command ${type} failed`, err);
      return result;
    }
  }

  canUndo() {
    return this._undo.length > 0;
  }

  canRedo() {
    return this._redo.length > 0;
  }

  async undo(ctx = {}) {
    const entry = this._undo.pop();
    if (!entry) {
      return commandFailure({ code: 'NOTHING_TO_UNDO', message: 'Undo stack empty' });
    }
    const handler = this._handlers.get(entry.type);
    const context = { world: WorldState, eventBus: EventBus, ...this._deps, ...ctx };
    this._executing = true;
    try {
      if (handler?.undo) {
        await handler.undo(entry, context);
      } else if (context.buildEngine?.undo) {
        context.buildEngine.undo();
      }
      this._redo.push(entry);
      WorldState.pushEvent({ type: 'COMMAND_UNDONE', payload: { command: entry.type } });
      EventBus.emit('command:undone', { type: entry.type });
      const result = commandSuccess({
        commandId: entry.commandId,
        events: ['COMMAND_UNDONE'],
        result: { entry },
      });
      result.ok = true;
      this._lastResult = result;
      return result;
    } catch (err) {
      this._undo.push(entry);
      const result = commandFailure({
        code: err.code || 'UNDO_FAILED',
        message: err.message || 'Undo failed',
      });
      result.ok = false;
      this._lastResult = result;
      return result;
    } finally {
      this._executing = false;
    }
  }

  async redo(ctx = {}) {
    const entry = this._redo.pop();
    if (!entry) {
      return commandFailure({ code: 'NOTHING_TO_REDO', message: 'Redo stack empty' });
    }
    const handler = this._handlers.get(entry.type);
    const context = { world: WorldState, eventBus: EventBus, ...this._deps, ...ctx };
    this._executing = true;
    try {
      if (handler?.redo) {
        await handler.redo(entry, context);
      } else if (context.buildEngine?.redo) {
        context.buildEngine.redo();
      } else if (handler?.execute) {
        await handler.execute(entry.payload, context);
      }
      this._undo.push(entry);
      WorldState.pushEvent({ type: 'COMMAND_REDONE', payload: { command: entry.type } });
      EventBus.emit('command:redone', { type: entry.type });
      const result = commandSuccess({
        commandId: entry.commandId,
        events: ['COMMAND_REDONE'],
        result: { entry },
      });
      result.ok = true;
      this._lastResult = result;
      return result;
    } catch (err) {
      this._redo.push(entry);
      const result = commandFailure({
        code: err.code || 'REDO_FAILED',
        message: err.message || 'Redo failed',
      });
      result.ok = false;
      this._lastResult = result;
      return result;
    } finally {
      this._executing = false;
    }
  }
}

const CommandBus = new CommandBusEngine();

export default CommandBus;
export { CommandBusEngine };

if (typeof window !== 'undefined') {
  window.__UR_SIMULATION__ = {
    ...(window.__UR_SIMULATION__ || {}),
    CommandBus,
    undo: (ctx) => CommandBus.undo(ctx),
    redo: (ctx) => CommandBus.redo(ctx),
    dispatch: (cmd, ctx) => CommandBus.dispatch(cmd, ctx),
  };
  window.UR_SIMULATION = window.__UR_SIMULATION__;
}

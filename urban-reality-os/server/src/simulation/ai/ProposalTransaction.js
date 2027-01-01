/**
 * Proposal transaction — validate → preview → approve → CommandBus.
 */
import CommandBus from '../CommandBus.js';
import EventBus from '../../core/EventBus.js';
import WorldState from '../WorldState.js';
import { PROPOSAL_STATUS, validateProposal } from './schemas.js';
import { placeAssetCommand } from '../commands/PlaceAssetCommand.js';
import { removeAssetCommand } from '../commands/RemoveAssetCommand.js';
import { paintZoneCommand, eraseZoneCommand } from '../commands/PaintZoneCommand.js';
import {
  setInteractionModeCommand,
  startSimulationCommand,
  pauseSimulationCommand,
  setSimulationTimeCommand,
} from '../commands/SimulationControlCommands.js';
import { INTELLIGENCE_COMMAND_TYPES } from '../commands/IntelligenceCommands.js';
import { reviewApproval } from '../intelligence/approval.js';
import { getSessionRole } from '../intelligence/sessionRole.js';

function toCommand(action) {
  const p = action.payload || {};
  if (INTELLIGENCE_COMMAND_TYPES.includes(action.commandType)) {
    return { type: action.commandType, payload: p };
  }
  switch (action.commandType) {
    case 'PlaceAsset':
      return placeAssetCommand(p);
    case 'RemoveAsset':
      return removeAssetCommand(p);
    case 'PaintZone':
      return paintZoneCommand(p);
    case 'EraseZone':
      return eraseZoneCommand(p);
    case 'SetInteractionMode':
      return setInteractionModeCommand(p.mode, p.patch || {});
    case 'StartSimulation':
      return startSimulationCommand(p);
    case 'PauseSimulation':
      return pauseSimulationCommand(p);
    case 'SetSimulationTime':
      return setSimulationTimeCommand(p);
    default:
      return null;
  }
}

class ProposalTransactionEngine {
  constructor() {
    this._current = null;
    this._history = [];
    this._listeners = new Set();
    this._audit = [];
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _notify() {
    const snap = this.getCurrent();
    for (const fn of this._listeners) {
      try { fn(snap); } catch { /* isolate */ }
    }
  }

  getCurrent() {
    return this._current;
  }

  getAuditTrail() {
    return [...this._audit];
  }

  load(proposal) {
    const v = validateProposal(proposal);
    if (!v.valid) {
      this._current = {
        ...proposal,
        status: PROPOSAL_STATUS.FAILED,
        errors: v.errors,
      };
      this._notify();
      return { ok: false, errors: v.errors };
    }
    this._current = {
      ...v.proposal,
      status: PROPOSAL_STATUS.READY,
      errors: [],
    };
    this._audit.push({
      at: new Date().toISOString(),
      event: 'PROPOSAL_LOADED',
      proposalId: this._current.proposalId,
      title: this._current.title,
    });
    EventBus.emit('ai:proposal', this._current);
    this._notify();
    return { ok: true, proposal: this._current };
  }

  reject(reason = 'User dismissed') {
    if (!this._current) return { ok: false };
    this._current = {
      ...this._current,
      status: PROPOSAL_STATUS.REJECTED,
      rejectReason: reason,
    };
    this._audit.push({
      at: new Date().toISOString(),
      event: 'PROPOSAL_REJECTED',
      proposalId: this._current.proposalId,
      reason,
    });
    EventBus.emit('ai:proposal-rejected', this._current);
    this._history.push(this._current);
    const done = this._current;
    this._current = null;
    this._notify();
    return { ok: true, proposal: done };
  }

  async validateAll(deps = {}) {
    if (!this._current) return { ok: false, errors: ['No proposal'] };
    this._current = { ...this._current, status: PROPOSAL_STATUS.VALIDATING };
    this._notify();

    const errors = [];
    for (const action of this._current.actions) {
      const cmd = toCommand(action);
      if (!cmd) {
        errors.push(`Cannot map action ${action.commandType}`);
        continue;
      }
      if (action.commandType === 'PlaceAsset' && action.payload?.requiresPreview) {
        const be = deps.buildEngine;
        if (!be?.preview) {
          errors.push('PlaceAsset requires an active placement preview on the map before Apply.');
        }
      }
      if (action.commandType === 'RemoveAsset' && !action.payload?.id) {
        errors.push('RemoveAsset missing id');
      }
    }

    if (errors.length) {
      this._current = {
        ...this._current,
        status: PROPOSAL_STATUS.FAILED,
        errors,
      };
      this._notify();
      return { ok: false, errors };
    }

    this._current = { ...this._current, status: PROPOSAL_STATUS.READY, errors: [] };
    this._notify();
    return { ok: true };
  }

  async apply(deps = {}) {
    if (!this._current) return { ok: false, errors: ['No proposal'] };
    if (this._current.requiresApproval === false && this._current.actions.length === 0) {
      this.reject('Informational only');
      return { ok: true, informational: true };
    }

    const gate = reviewApproval(this._current, getSessionRole());
    this._current = gate.proposal;
    this._notify();
    if (!gate.ready) return { ok: false, recorded: Boolean(gate.recorded), errors: [gate.error] };

    const pre = await this.validateAll(deps);
    if (!pre.ok) return pre;

    this._current = { ...this._current, status: PROPOSAL_STATUS.APPLYING };
    this._notify();

    const results = [];
    let appliedCount = 0;
    for (const action of this._current.actions) {
      const cmd = toCommand(action);
      if (!cmd) {
        this._current = {
          ...this._current,
          status: PROPOSAL_STATUS.FAILED,
          errors: [`Unknown command ${action.commandType}`],
        };
        this._notify();
        return { ok: false, errors: this._current.errors, results };
      }
      const result = await CommandBus.dispatch(cmd, deps);
      results.push({ action, result });
      if (!result.success) {
        // Best-effort transactional rollback via CommandBus undo stack
        for (let i = 0; i < appliedCount; i++) {
          try { await CommandBus.undo(deps); } catch { /* isolate */ }
        }
        this._current = {
          ...this._current,
          status: PROPOSAL_STATUS.FAILED,
          errors: (result.errors || []).map((e) => e.message || e.code || String(e)),
          results,
        };
        this._audit.push({
          at: new Date().toISOString(),
          event: 'PROPOSAL_APPLY_FAILED',
          proposalId: this._current.proposalId,
          results,
          rolledBack: appliedCount,
        });
        this._notify();
        return { ok: false, errors: this._current.errors, results };
      }
      appliedCount += 1;
    }

    this._current = {
      ...this._current,
      status: PROPOSAL_STATUS.APPLIED,
      results,
    };
    this._audit.push({
      at: new Date().toISOString(),
      event: 'PROPOSAL_APPLIED',
      proposalId: this._current.proposalId,
      commands: this._current.actions.map((a) => a.commandType),
    });
    EventBus.emit('ai:proposal-applied', this._current);
    try {
      WorldState.pushEvent({
        type: 'AI_PROPOSAL_APPLIED',
        payload: { proposalId: this._current.proposalId, title: this._current.title },
      });
    } catch { /* ignore */ }
    this._history.push(this._current);
    const done = this._current;
    this._current = null;
    this._notify();
    return { ok: true, proposal: done, results };
  }
}

const ProposalTransaction = new ProposalTransactionEngine();
export default ProposalTransaction;
export { ProposalTransactionEngine, toCommand };

if (typeof window !== 'undefined') {
  window.__UR_SIMULATION__ = {
    ...(window.__UR_SIMULATION__ || {}),
    ProposalTransaction,
  };
  window.UR_SIMULATION = window.__UR_SIMULATION__;
}

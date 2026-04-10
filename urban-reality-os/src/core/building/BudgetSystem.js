import EventBus from '../EventBus';
import useBudgetStore from '../../state/useBudgetStore';

export default class BudgetSystem {
  constructor(initialBudget = 1000000) {
    this._budget = useBudgetStore.getState().setValue(initialBudget);
    this._lastEmittedBudget = this._budget;
  }

  getBudget() {
    return this._budget;
  }

  setBudget(amount) {
    this._budget = useBudgetStore.getState().setValue(amount);
    this._emitIfChanged();
    return this._budget;
  }

  canAfford(cost) {
    return this._budget >= (Number(cost) || 0);
  }

  spend(cost) {
    const amount = Number(cost) || 0;
    if (amount < 0) return false;

    if (!useBudgetStore.getState().deduct(amount)) {
      EventBus.emit('build:error', { code: 'INSUFFICIENT_BUDGET', message: 'Insufficient budget' });
      return false;
    }

    this._budget = useBudgetStore.getState().value;
    this._emitIfChanged();
    return true;
  }

  refund(cost) {
    this._budget = useBudgetStore.getState().refund(cost);
    this._emitIfChanged();
    return this._budget;
  }

  _emitIfChanged() {
    if (this._budget !== this._lastEmittedBudget) {
      this._lastEmittedBudget = this._budget;
      try {
        EventBus.emit('build:budget-changed', this._budget);
      } catch (e) {
        console.warn('[BudgetSystem] Event emit failed:', e);
      }
    }
  }
}

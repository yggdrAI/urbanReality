import EventBus from '../EventBus';

export default class BudgetSystem {
  constructor(initialBudget = 1000000) {
    this._budget = Math.max(0, Number(initialBudget) || 0);
  }

  getBudget() {
    return this._budget;
  }

  setBudget(amount) {
    this._budget = Math.max(0, Number(amount) || 0);
    EventBus.emit('build:budget-changed', this._budget);
    return this._budget;
  }

  canAfford(cost) {
    return this._budget >= (Number(cost) || 0);
  }

  spend(cost) {
    const amount = Number(cost) || 0;
    if (amount < 0) return false;

    if (!this.canAfford(amount)) {
      EventBus.emit('build:error', { code: 'INSUFFICIENT_BUDGET', message: 'Insufficient budget' });
      return false;
    }

    this._budget -= amount;
    EventBus.emit('build:budget-changed', this._budget);
    return true;
  }

  refund(cost) {
    const amount = Number(cost) || 0;
    if (amount <= 0) return this._budget;
    this._budget += amount;
    EventBus.emit('build:budget-changed', this._budget);
    return this._budget;
  }
}

import { create } from 'zustand';
import EventBus from '../core/EventBus';

const useBudgetStore = create((set, get) => ({
  value: 1000000,
  setValue: (nextValue) => {
    const numeric = Math.max(0, Number(nextValue) || 0);
    if (numeric === get().value) return numeric;
    set({ value: numeric });
    return numeric;
  },
  canAfford: (cost) => get().value >= (Number(cost) || 0),
  deduct: (cost) => {
    const amount = Number(cost) || 0;
    if (amount < 0) return false;
    if (get().value < amount) return false;
    set({ value: get().value - amount });
    return true;
  },
  refund: (cost) => {
    const amount = Number(cost) || 0;
    if (amount <= 0) return get().value;
    const next = get().value + amount;
    set({ value: next });
    return next;
  },
}));

let budgetEventBridgeBound = false;
if (!budgetEventBridgeBound) {
  budgetEventBridgeBound = true;

  const applyBudgetValue = (payload) => {
    const numeric = typeof payload === 'number' ? payload : payload?.budget;
    if (!Number.isFinite(numeric)) return;
    useBudgetStore.getState().setValue(numeric);
  };

  EventBus.on('build:budget-changed', applyBudgetValue);
  EventBus.on('build:hydrated', applyBudgetValue);
}

export default useBudgetStore;

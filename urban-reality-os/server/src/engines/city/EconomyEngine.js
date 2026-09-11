import EventBus from '../../core/EventBus';

const DEFAULT_TAXES = { residential: 9, commercial: 12, industrial: 10 };
const DEFAULT_EXPENSES = { road: 0.8, service: 1.2, utility: 1.5 };

function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export default class EconomyEngine {
  constructor() {
    this.treasury = 250000;
    this.taxes = { ...DEFAULT_TAXES };
    this.income = 0;
    this.expenses = 0;
    this.employment = 0.72;
    this.landValue = 1;
    this.history = [];
  }

  reset() {
    this.treasury = 250000;
    this.taxes = { ...DEFAULT_TAXES };
    this.income = 0;
    this.expenses = 0;
    this.employment = 0.72;
    this.landValue = 1;
    this.history = [];
  }

  tick({ population = 0, zones = {}, services = {}, traffic = {}, dayFraction = 1 }) {
    const resDemand = zones.residential?.demand || 0;
    const comDemand = zones.commercial?.demand || 0;
    const indDemand = zones.industrial?.demand || 0;

    const resIncome = population * (this.taxes.residential / 100) * 0.42 * resDemand;
    const comIncome = population * 0.18 * (this.taxes.commercial / 100) * comDemand * (1 + services.commercial || 0);
    const indIncome = population * 0.12 * (this.taxes.industrial / 100) * indDemand;

    this.income = Math.round(resIncome + comIncome + indIncome);

    const congestionPenalty = clamp(1 + (traffic.congestion || 0) * 0.35, 1, 1.6);
    this.expenses = Math.round(
      (population * 0.015 + (services.count || 0) * 180) * congestionPenalty * DEFAULT_EXPENSES.service,
    );

    const net = (this.income - this.expenses) * dayFraction;

    this.employment = clamp(
      0.35 + comDemand * 0.28 + indDemand * 0.32 - (traffic.congestion || 0) * 0.15,
      0.2,
      0.98,
    );

    this.landValue = clamp(
      0.6 + resDemand * 0.25 + comDemand * 0.2 + (services.coverage || 0) * 0.35 - (traffic.congestion || 0) * 0.2,
      0.3,
      2.5,
    );

    this.history.push({ treasury: this.treasury, income: this.income, expenses: this.expenses, net });
    if (this.history.length > 120) this.history.shift();

    EventBus.emit('city:economy-updated', this.getSnapshot());
    return { net, income: this.income, expenses: this.expenses };
  }

  canAfford(cost) {
    return this.treasury >= cost;
  }

  spend(amount, reason = 'placement') {
    if (!Number.isFinite(amount) || amount <= 0) return true;
    if (this.treasury < amount) return false;
    this.treasury -= amount;
    EventBus.emit('city:economy-updated', this.getSnapshot());
    EventBus.emit('city:spent', { amount, reason, treasury: this.treasury });
    return true;
  }

  credit(amount, reason = 'bonus') {
    if (!Number.isFinite(amount) || amount <= 0) return;
    this.treasury += amount;
    EventBus.emit('city:economy-updated', this.getSnapshot());
    EventBus.emit('city:credited', { amount, reason, treasury: this.treasury });
  }

  setTaxRate(zone, rate) {
    if (!this.taxes[zone]) return;
    this.taxes[zone] = clamp(rate, 0, 25);
    EventBus.emit('city:economy-updated', this.getSnapshot());
  }

  getSnapshot() {
    return {
      treasury: Math.round(this.treasury),
      income: this.income,
      expenses: this.expenses,
      taxes: { ...this.taxes },
      employment: this.employment,
      landValue: this.landValue,
      history: this.history.slice(-24),
    };
  }
}

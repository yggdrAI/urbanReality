/**
 * Bootstraps Cities: Skylines-style builder when entering simulation mode.
 */
import EventBus from '../../core/EventBus';
import MapEngine from '../MapEngine';

const STARTING_BUDGET = 2500000;
const MIN_BUDGET_FLOOR = 500000;

export function bootstrapCityBuilder({ buildEngine, citySimulationEngine, map } = {}) {
  if (!buildEngine) return;

  let budget = buildEngine.getBudget?.() || 0;
  if (budget < MIN_BUDGET_FLOOR) {
    budget = STARTING_BUDGET;
    buildEngine.setBudget?.(budget);
  }

  if (citySimulationEngine?.economy) {
    citySimulationEngine.economy.treasury = budget;
    citySimulationEngine.economy.income = 0;
    citySimulationEngine.economy.expenses = 0;
  }

  buildEngine.setPlacementsVisible?.(true);
  EventBus.emit('build:placements-visibility-changed', true);
  EventBus.emit('build:budget-changed', budget);
  EventBus.emit('city:builder-ready', { budget });

  const m = map || MapEngine.getMap?.();
  if (m) {
    const center = m.getCenter?.();
    MapEngine.smoothEaseTo?.({
      center: center ? [center.lng, center.lat] : [77.209, 28.6139],
      zoom: Math.max(m.getZoom?.() || 12, 15.5),
      pitch: 68,
      bearing: m.getBearing?.() || -24,
      duration: 1200,
    });
    MapEngine.setTime?.(14);
  }
}

export function applyEconomyNetToBudget(buildEngine, economy, netDelta) {
  if (!buildEngine || !Number.isFinite(netDelta) || netDelta === 0) return;
  const next = Math.max(0, (buildEngine.getBudget?.() || 0) + netDelta);
  buildEngine.setBudget?.(next);
  if (economy) economy.treasury = next;
  return next;
}

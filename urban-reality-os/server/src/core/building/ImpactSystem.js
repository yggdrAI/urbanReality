import { BUILDINGS, resolveBuildingType } from './BuildingRegistry';

const BASE_IMPACT = {
  economy: 0,
  mobility: 0,
  floodRisk: 0,
  greenery: 0,
  heat: 0,
  health: 0,
  resilience: 0,
  livability: 0,
};

function addImpact(acc, delta = {}, multiplier = 1) {
  const next = { ...acc };
  Object.keys(delta).forEach((key) => {
    const value = Number(delta[key]) || 0;
    next[key] = (Number(next[key]) || 0) + (value * multiplier);
  });
  return next;
}

export default class ImpactSystem {
  static compute(placements = []) {
    let totals = { ...BASE_IMPACT };

    for (const placement of placements) {
      const resolvedType = resolveBuildingType(placement.type) || placement.type;
      const impact = BUILDINGS[resolvedType]?.impact || {};
      totals = addImpact(totals, impact, 1);
    }

    const score = Math.round(
      (totals.economy * 1.2)
      + (totals.mobility * 1.1)
      + (totals.greenery * 1.3)
      + (totals.health * 1.1)
      + (totals.resilience * 1.2)
      + (totals.livability * 1.4)
      - (totals.heat * 0.8)
      - (totals.floodRisk * 1.4)
    );

    return {
      ...totals,
      score,
      buildingCount: placements.length,
      timestamp: Date.now(),
    };
  }
}

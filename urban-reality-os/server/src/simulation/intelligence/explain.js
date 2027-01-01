/**
 * "Why is this happening?" (#15).
 *
 * AQI: uses the AQI model's own explainability (feature-group importance / local SHAP-style
 * contributions). These are *predictive* contributions, never presented as source
 * apportionment. Heat and flood: exact decomposition of the modeled index (our own model).
 * Each explanation ends in interventions that can be simulated.
 */
import { ASSUMPTIONS } from './zoneModel.js';
import { simulatePolicy } from './policy.js';
import { DATA_KINDS, makeProvenance, evidence } from './provenance.js';

const GROUP_LABELS = {
  pollution: 'Recent pollution levels (persistence)',
  temporal: 'Time of day / season',
  weather: 'Weather',
  regional_transport: 'Regional transport',
  interactions: 'Interaction effects',
  dispersion: 'Dispersion (wind, mixing height)',
  traffic: 'Traffic',
  dust: 'Dust',
  industry: 'Industry',
  spatial: 'Location',
  construction: 'Construction',
  stubble_burning: 'Stubble burning (fires)',
  other: 'Other',
};

function aqiCategory(aqi) {
  if (!Number.isFinite(aqi)) return 'Unavailable';
  if (aqi <= 50) return 'Good';
  if (aqi <= 100) return 'Satisfactory';
  if (aqi <= 200) return 'Moderate';
  if (aqi <= 300) return 'Poor';
  if (aqi <= 400) return 'Very Poor';
  return 'Severe';
}

/**
 * @param {object} model
 * @param {object} opts { zoneId, explainGroups, localExplain, weather:{windMs, month} }
 */
export function explainAqi(model, { zoneId, explainGroups = null, localExplain = null, weather = null } = {}) {
  const z = zoneId ? model.byId.get(zoneId) : null;
  const m = z ? model.metrics(z.id) : null;
  const agg = model.aggregate();
  const aqi = m?.aqi ?? agg.aqiPopWeighted;

  let contributions = [];
  let method = null;
  let methodKind = 'qualitative';
  let topFeatures = [];
  let explainedAt = null;
  if (localExplain?.group_importance_pct) {
    contributions = Object.entries(localExplain.group_importance_pct)
      .map(([id, pct]) => ({ id, label: GROUP_LABELS[id] || id, share: pct / 100, direction: 'contribution' }))
      .filter((c) => c.share > 0.001)
      .sort((a, b) => b.share - a.share)
      .slice(0, 6);
    topFeatures = [
      ...Object.entries(localExplain.top_positive_contributions || {}).map(([f, v]) => ({ feature: f, aqi: v })),
      ...Object.entries(localExplain.top_negative_contributions || {}).map(([f, v]) => ({ feature: f, aqi: v })),
    ].sort((a, b) => Math.abs(b.aqi) - Math.abs(a.aqi)).slice(0, 8);
    explainedAt = localExplain.origin_timestamp || null;
    method = `${localExplain.method === 'shap_tree_explainer' ? 'SHAP (tree explainer)' : 'Local'} contributions for station ${localExplain.station_id || ''} at h+${localExplain.horizon ?? '?'}`
      + `${explainedAt ? `, forecast origin ${explainedAt}` : ''}. ${localExplain.note || 'Predictive associations, not causal source shares.'}`;
    methodKind = 'local_model_attribution';
  } else if (explainGroups?.group_importance_pct) {
    contributions = Object.entries(explainGroups.group_importance_pct)
      .map(([id, pct]) => ({ id, label: GROUP_LABELS[id] || id, share: pct / 100, direction: 'importance' }))
      .filter((c) => c.share > 0.001)
      .sort((a, b) => b.share - a.share)
      .slice(0, 6);
    method = explainGroups.language_required
      || 'Global feature-group importance of the forecast model — share of predictive importance, not share of emissions.';
    methodKind = 'global_feature_importance';
  }

  const month = weather?.month ?? new Date().getMonth() + 1;
  const indicators = [];
  if (Number.isFinite(weather?.windMs)) {
    indicators.push({ id: 'wind', label: 'Wind / stagnation', level: weather.windMs < 2 ? 'strong' : weather.windMs < 4 ? 'moderate' : 'weak', detail: `Wind ${weather.windMs.toFixed(1)} m/s${weather.windMs < 2 ? ' — stagnant air traps pollutants' : ''}` });
  }
  indicators.push({
    id: 'season',
    label: 'Seasonal regime',
    level: [10, 11, 12, 1].includes(month) ? 'strong' : [2, 3, 9].includes(month) ? 'moderate' : 'weak',
    detail: [10, 11].includes(month) ? 'Post-monsoon: stubble burning + low mixing height' : [12, 1].includes(month) ? 'Winter inversions, low mixing height' : 'Outside peak pollution season',
  });
  if (m) {
    indicators.push({ id: 'traffic', label: 'Local traffic load', level: m.vc > 1 ? 'strong' : m.vc > 0.6 ? 'moderate' : 'weak', detail: `Modeled v/c ${m.vc.toFixed(2)} (vehicles ≈${Math.round(ASSUMPTIONS.localTrafficPmShare.value * 100)}% of PM2.5 in apportionment studies)` });
    indicators.push({ id: 'industry', label: 'Industrial land nearby', level: z.landUse.industrial > 0.2 ? 'strong' : z.landUse.industrial > 0.07 ? 'moderate' : 'weak', detail: `${Math.round(z.landUse.industrial * 100)}% industrial land use (modeled)` });
  }

  let interventions = [];
  if (z) {
    interventions = ['low_emission_zone', 'heavy_vehicle_restriction'].map((id) => {
      const r = simulatePolicy(model, { id, zoneIds: [z.id] });
      const aq = r.metrics.find((x) => x.key === 'aqiPopWeighted');
      return { id, label: r.label, projectedAqi: aq?.after, deltaPct: aq?.deltaPct, range: aq?.range, basis: r.basis };
    });
  }

  return {
    subject: 'AQI',
    location: z ? `${z.name}, ${z.cityName}` : 'Delhi NCR (population-weighted)',
    value: aqi,
    category: aqiCategory(aqi),
    contributions,
    topFeatures,
    explainedAt,
    contributionMethod: method,
    contributionMethodKind: methodKind,
    percentagesDefensible: methodKind !== 'qualitative',
    indicators,
    interventions,
    evidence: [
      evidence('aqi', 'Observed AQI', model.provenance().aqi),
      evidence('explain', 'Model explainability', makeProvenance({
        source: 'AQI forecast API /explainability',
        kind: contributions.length ? DATA_KINDS.FORECAST : DATA_KINDS.UNAVAILABLE,
        model: 'LightGBM (production registry)',
        method: method || 'Unavailable — qualitative indicators only',
        layer: 'aqi',
      })),
    ],
  };
}

export function explainHeat(model, zoneId) {
  const z = model.byId.get(zoneId);
  if (!z) return null;
  const m = model.metrics(zoneId);
  const A = ASSUMPTIONS;
  const parts = [
    { id: 'impervious', label: 'Impervious surfaces', valueC: A.uhiImpervious.value * m.impervious },
    { id: 'vegetation', label: 'Vegetation (cooling)', valueC: -A.uhiVegetation.value * m.vegetation },
    { id: 'buildings', label: 'Building mass', valueC: A.uhiBuilding.value * m.buildingDensity },
    { id: 'wind', label: 'Ventilation', valueC: -A.uhiWind.value * ((model.env.heatDay?.windMs ?? 2) - 2) },
    { id: 'cooling', label: 'Cooling interventions', valueC: -(z.modifiers?.coolingDeltaC || 0) },
  ].map((p) => ({ ...p, value: p.valueC }));
  return {
    subject: 'Urban heat',
    location: `${z.name}, ${z.cityName}`,
    value: m.uhiC,
    unit: '°C UHI',
    apparentTempC: m.apparentTempC,
    contributions: parts,
    contributionMethod: 'Exact additive decomposition of the modeled UHI index (our model, not satellite attribution).',
    percentagesDefensible: true,
    interventions: [
      { id: 'urban_forest', label: 'Add green space', engine: 'heat' },
      { id: 'cooling_corridor', label: 'Cooling corridor', engine: 'green' },
      { id: 'green_roof', label: 'Green / cool roofs', engine: 'green' },
    ],
  };
}

export function explainFlood(model, zoneId) {
  const z = model.byId.get(zoneId);
  if (!z) return null;
  const m = model.metrics(zoneId);
  return {
    subject: 'Flood risk',
    location: `${z.name}, ${z.cityName}`,
    value: m.floodRisk,
    unit: '0–1',
    contributions: [
      { id: 'susceptibility', label: 'Terrain / river / drain proximity', value: 0.35 * z.floodSusceptibility },
      { id: 'drainage', label: 'Runoff exceeding drain capacity', value: m.floodRisk - 0.35 * z.floodSusceptibility },
    ],
    drivers: {
      yamunaKm: z.distances?.yamunaKm,
      hotspot: z.distances?.hotspotKm < 2 ? z.distances.hotspot : null,
      impervious: m.impervious,
      runoffMmHr: m.runoffMmHr,
      drainageCapacityMmHr: m.drainageCapacityMmHr,
    },
    contributionMethod: 'Exact decomposition of the modeled flood index: 0.35·susceptibility + 0.65·drainage-exceedance term.',
    percentagesDefensible: true,
    interventions: [
      { id: 'drainage_upgrade', label: 'Drainage upgrade', engine: 'green' },
      { id: 'retention_pond', label: 'Retention pond', engine: 'green' },
      { id: 'permeable_pavement', label: 'Permeable pavement', engine: 'green' },
    ],
  };
}

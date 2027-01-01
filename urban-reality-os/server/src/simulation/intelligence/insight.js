/**
 * City Health model (#9), Ward intelligence (#10) and City Compare (#11).
 *
 * City Health is deliberately NOT a black-box score: every domain exposes its indicators,
 * normalisation bounds, weights and provenance so officials can drill down.
 */
import { NCR_CITIES } from './referenceData.js';
import { METRICS, metricProvenance } from './zoneModel.js';
import { DATA_KINDS, makeProvenance, evidence, combineConfidence } from './provenance.js';
import { clamp } from './geo.js';

/** Indicator catalogue: normalisation bounds [good, bad] on a 0–100 "condition" scale. */
export const HEALTH_TREE = [
  {
    id: 'environment',
    label: 'Environment',
    indicators: [
      { key: 'aqiPopWeighted', label: 'AQI (pop-weighted)', good: 50, bad: 300, unit: 'AQI', layer: 'aqi', metric: 'aqi' },
      { key: 'heatShare', label: 'Heat-exposed share', good: 0, bad: 0.6, unit: 'share', layer: 'heat', metric: 'heatExposedPop' },
      { key: 'floodShare', label: 'Flood-exposed share', good: 0, bad: 0.15, unit: 'share', layer: 'flood', metric: 'floodRisk' },
      { key: 'vegetation', label: 'Vegetation cover', good: 0.4, bad: 0.1, unit: 'share', layer: 'green', metric: 'vegetation' },
    ],
  },
  {
    id: 'mobility',
    label: 'Mobility',
    indicators: [
      { key: 'vc', label: 'Road congestion (v/c)', good: 0.5, bad: 1.4, unit: 'v/c', layer: 'traffic', metric: 'vc' },
      { key: 'transitAccessShare', label: 'Population ≤1 km of metro', good: 0.6, bad: 0.1, unit: 'share', layer: 'traffic', metric: 'population' },
      { key: 'emergencyMinutes', label: 'Emergency access time', good: 8, bad: 35, unit: 'min', layer: 'emergency', metric: 'emergencyMinutes' },
    ],
  },
  {
    id: 'infrastructure',
    label: 'Infrastructure',
    indicators: [
      { key: 'roadAccessShare', label: 'Population ≤1 km of arterial', good: 0.8, bad: 0.3, unit: 'share', layer: 'traffic', metric: 'vc' },
      { key: 'drainagePressure', label: 'Drainage pressure (design storm)', good: 0.8, bad: 1.8, unit: 'ratio', layer: 'flood', metric: 'drainagePressure' },
      { key: 'waterStress', label: 'Water stress', good: 0.9, bad: 1.6, unit: 'ratio', layer: 'water', metric: 'waterStress' },
      { key: 'bedsPer1000', label: 'Accessible hospital beds (major)', good: 2.5, bad: 0.2, unit: '/1000', layer: 'emergency', metric: 'bedsPer1000' },
    ],
  },
  {
    id: 'human',
    label: 'Human impact',
    indicators: [
      { key: 'vulnerablePopShare', label: 'Pop. in multi-hazard zones', good: 0, bad: 0.4, unit: 'share', layer: 'health', metric: 'infraLoad' },
      { key: 'densityPressure', label: 'Pop. in >40k/km² zones', good: 0, bad: 0.35, unit: 'share', layer: 'population', metric: 'densityPerKm2' },
      { key: 'jobsHousingBalance', label: 'Jobs–housing balance', good: 0.45, bad: 0.15, unit: 'jobs/person', layer: 'landuse', metric: 'jobs' },
    ],
  },
];

function condition(value, good, bad) {
  if (!Number.isFinite(value)) return null;
  return clamp((value - bad) / (good - bad)) * 100;
}

/** Indicator raw values for a zone subset. */
export function indicatorValues(model, filter = () => true) {
  const agg = model.aggregate(filter);
  let transit = 0;
  let road = 0;
  let vuln = 0;
  let dense = 0;
  for (const z of model.zones) {
    if (!filter(z)) continue;
    const m = model.metrics(z.id);
    if ((z.access?.metroKm ?? 99) <= 1) transit += m.population;
    if (z.arterialKm <= 1) road += m.population;
    const hazards = (m.floodRisk > 0.45 ? 1 : 0) + (m.heatExposedShare > 0.5 ? 1 : 0) + ((m.aqi ?? 0) > 200 ? 1 : 0) + (m.waterStress > 1.5 ? 1 : 0);
    if (hazards >= 2) vuln += m.population;
    if (m.densityPerKm2 > 40000) dense += m.population;
  }
  const P = agg.population || 1;
  return {
    aqiPopWeighted: agg.aqiPopWeighted,
    heatShare: agg.heatExposedPop / P,
    floodShare: agg.floodExposedPop / P,
    vegetation: agg.vegetation,
    vc: agg.vc,
    transitAccessShare: transit / P,
    emergencyMinutes: agg.emergencyMinutes,
    roadAccessShare: road / P,
    drainagePressure: agg.drainagePressure,
    waterStress: agg.waterStress,
    bedsPer1000: agg.bedsPer1000,
    vulnerablePopShare: vuln / P,
    densityPressure: dense / P,
    jobsHousingBalance: agg.jobs / P,
    population: agg.population,
  };
}

export function cityHealth(model, { cityId = null, weights = {} } = {}) {
  const filter = cityId ? (z) => z.cityId === cityId : () => true;
  const vals = indicatorValues(model, filter);
  const aqiProv = model.provenance().aqi;
  const domains = HEALTH_TREE.map((d) => {
    const indicators = d.indicators.map((ind) => {
      const value = vals[ind.key];
      const prov = ind.key === 'aqiPopWeighted' ? aqiProv : metricProvenance(ind.metric);
      return {
        ...ind,
        value,
        condition: condition(value, ind.good, ind.bad),
        weight: weights[ind.key] ?? 1,
        provenance: prov,
        available: Number.isFinite(value),
      };
    });
    const usable = indicators.filter((i) => i.condition != null);
    const wSum = usable.reduce((s, i) => s + i.weight, 0);
    return {
      id: d.id,
      label: d.label,
      indicators,
      condition: wSum ? usable.reduce((s, i) => s + i.condition * i.weight, 0) / wSum : null,
      coverage: indicators.length ? usable.length / indicators.length : 0,
      confidence: combineConfidence(indicators.map((i) => i.provenance)),
    };
  });
  return {
    scope: cityId ? NCR_CITIES.find((c) => c.id === cityId)?.name : 'Delhi NCR',
    population: vals.population,
    domains,
    method: 'Each indicator is linearly normalised between a stated "good" and "bad" bound (0–100 condition). Domain = weighted mean of available indicators (equal weights by default). No hidden composite.',
    provenance: makeProvenance({
      source: 'City Health model v1',
      kind: DATA_KINDS.MODELED,
      method: 'Transparent indicator tree with explicit bounds and weights',
      layer: 'health',
    }),
  };
}

// ── Ward intelligence ──────────────────────────────────────────────

export const RISK_DIMENSIONS = [
  { id: 'aqi', label: 'AQI', metric: 'aqi', score: (m) => (m.aqi != null ? clamp((m.aqi - 50) / 250) : null) },
  { id: 'flood', label: 'Flood', metric: 'floodRisk', score: (m) => clamp((m.floodRisk - 0.2) / 0.4) },
  { id: 'heat', label: 'Heat', metric: 'apparentTempC', score: (m) => clamp(m.heatExposedShare) },
  { id: 'traffic', label: 'Traffic', metric: 'vc', score: (m) => clamp((m.vc - 0.4) / 1.2) },
  { id: 'infrastructure', label: 'Infrastructure', metric: 'infraLoad', score: (m) => clamp((m.infraLoad - 0.3) / 0.5) },
  { id: 'emergency', label: 'Emergency access', metric: 'emergencyMinutes', score: (m) => (m.emergencyMinutes != null ? clamp((m.emergencyMinutes - 8) / 30) : null) },
  { id: 'water', label: 'Water', metric: 'waterStress', score: (m) => clamp((m.waterStress - 0.9) / 0.9) },
];

export const INTERVENTIONS_BY_RISK = {
  heat: [{ id: 'cooling_corridor', label: 'Green / cooling corridor', engine: 'heat' }, { id: 'urban_forest', label: 'Urban forest & shade', engine: 'green' }],
  traffic: [{ id: 'traffic_redesign', label: 'Traffic redesign (junctions, signals)', engine: 'budget' }, { id: 'transit', label: 'Transit hub / feeder buses', engine: 'plan' }],
  aqi: [{ id: 'low_emission_zone', label: 'Low-emission zone', engine: 'policy' }, { id: 'heavy_vehicle_restriction', label: 'Heavy-vehicle time restriction', engine: 'policy' }],
  flood: [{ id: 'drainage_upgrade', label: 'Drainage improvement', engine: 'green' }, { id: 'retention_pond', label: 'Retention pond / rain gardens', engine: 'green' }],
  water: [{ id: 'water_supply', label: 'Supply augmentation / recharge', engine: 'water' }, { id: 'demand_mgmt', label: 'Leak reduction & metering', engine: 'water' }],
  emergency: [{ id: 'hospital', label: 'New hospital / ambulance base', engine: 'plan' }, { id: 'fire_station', label: 'Fire station', engine: 'plan' }],
  infrastructure: [{ id: 'capacity', label: 'Utility capacity upgrade', engine: 'budget' }, { id: 'drainage_upgrade', label: 'Drainage improvement', engine: 'green' }],
};

export function levelFromScore(s) {
  if (s == null) return 'UNAVAILABLE';
  if (s >= 0.66) return 'HIGH';
  if (s >= 0.33) return 'MEDIUM';
  return 'LOW';
}

export function wardProfile(model, zoneId) {
  const z = model.byId.get(zoneId);
  if (!z) return null;
  const m = model.metrics(zoneId);
  const risks = RISK_DIMENSIONS.map((r) => {
    const s = r.score(m);
    return {
      id: r.id,
      label: r.label,
      score: s,
      level: levelFromScore(s),
      value: m[r.metric],
      metric: r.metric,
      unit: METRICS[r.metric]?.unit,
      provenance: r.metric === 'aqi' ? model.provenance().aqi : metricProvenance(r.metric),
    };
  });
  const ranked = risks.filter((r) => r.score != null).sort((a, b) => b.score - a.score);
  const topRisks = ranked.slice(0, 3);
  const seen = new Set();
  const topInterventions = [];
  for (const r of topRisks) {
    for (const iv of INTERVENTIONS_BY_RISK[r.id] || []) {
      if (seen.has(iv.id)) continue;
      seen.add(iv.id);
      topInterventions.push({ ...iv, addresses: r.label });
      break;
    }
  }
  return {
    id: z.id,
    name: z.name,
    city: z.cityName,
    centroid: z.centroid,
    areaKm2: z.areaKm2,
    boundarySource: z.boundarySource,
    population: m.population,
    jobs: m.jobs,
    density: m.densityPerKm2,
    landUse: z.landUse,
    exposures: risks,
    topRisks,
    topInterventions,
    facts: {
      nearestHospitalKm: z.access?.hospitalKm,
      nearestFireKm: z.access?.fireKm,
      nearestMetroKm: z.access?.metroKm,
      yamunaKm: z.distances?.yamunaKm,
      hotspot: z.distances?.hotspotKm < 2 ? z.distances.hotspot : null,
      aqiStationsUsed: z.aqiStationsUsed,
      aqiNearestStationKm: z.aqiNearestStationKm,
    },
    metrics: m,
    evidence: [
      evidence('zones', 'Zone boundary', model.provenance().zones),
      evidence('aqi', 'Air quality', model.provenance().aqi, z.aqiNearestStationKm != null ? `nearest station ${z.aqiNearestStationKm.toFixed(1)} km` : ''),
      evidence('model', 'Hazard & infrastructure model', metricProvenance('floodRisk')),
    ],
  };
}

export function rankWards(model, riskId = null, limit = 10) {
  return model.zones
    .map((z) => {
      const m = model.metrics(z.id);
      const scores = RISK_DIMENSIONS.map((r) => r.score(m)).filter((s) => s != null);
      const s = riskId ? RISK_DIMENSIONS.find((r) => r.id === riskId)?.score(m) : scores.reduce((a, b) => a + b, 0) / (scores.length || 1);
      return { id: z.id, name: z.name, city: z.cityName, population: m.population, score: s };
    })
    .filter((r) => r.score != null)
    .sort((a, b) => b.score * Math.sqrt(b.population) - a.score * Math.sqrt(a.population))
    .slice(0, limit);
}

// ── City compare ───────────────────────────────────────────────────

export const COMPARE_METRICS = [
  { key: 'aqiPopWeighted', label: 'AQI (pop-weighted)', higherIsWorse: true, period: 'Current observation', fmt: 'int' },
  { key: 'floodShare', label: 'Flood-exposed share', higherIsWorse: true, period: 'Design storm 50 mm/h', fmt: 'pct' },
  { key: 'vc', label: 'Traffic (v/c)', higherIsWorse: true, period: 'Modeled AM peak, 2026', fmt: 'dec2' },
  { key: 'heatShare', label: 'Heat-exposed share', higherIsWorse: true, period: 'Design heat day', fmt: 'pct' },
  { key: 'emergencyMinutes', label: 'Emergency access (min)', higherIsWorse: true, period: 'Modeled, 2026', fmt: 'dec1' },
  { key: 'waterStress', label: 'Water stress', higherIsWorse: true, period: 'Modeled, 2026', fmt: 'dec2' },
  { key: 'vegetation', label: 'Vegetation cover', higherIsWorse: false, period: 'Modeled land use', fmt: 'pct' },
  { key: 'transitAccessShare', label: 'Metro access (≤1 km)', higherIsWorse: false, period: 'Reference stations', fmt: 'pct' },
];

export function compareCities(model, cityIds = null) {
  const known = model.meta?.cities?.length ? model.meta.cities : NCR_CITIES;
  const ids = cityIds || known.map((c) => c.id);
  const rows = ids.map((id) => {
    const c = known.find((x) => x.id === id) || NCR_CITIES.find((x) => x.id === id);
    return { id, name: c?.name || id, values: indicatorValues(model, (z) => z.cityId === id) };
  });
  const metrics = COMPARE_METRICS.map((mdef) => {
    const vals = rows.map((r) => r.values[mdef.key]).filter(Number.isFinite);
    const max = vals.length ? Math.max(...vals) : 1;
    return {
      ...mdef,
      cities: rows.map((r) => ({
        id: r.id,
        name: r.name,
        value: r.values[mdef.key],
        bar: Number.isFinite(r.values[mdef.key]) && max > 0 ? r.values[mdef.key] / max : 0,
      })),
    };
  });
  return {
    cities: rows.map((r) => ({ id: r.id, name: r.name, population: r.values.population })),
    metrics,
    generatedAt: new Date().toISOString(),
    note: 'Transparent metrics on a common model and period. AQI uses the latest station observations; all other metrics come from the same zone model so cities are directly comparable.',
    provenance: makeProvenance({ source: 'City compare v1', kind: DATA_KINDS.MODELED, method: 'Identical indicator definitions applied per city extent' }),
  };
}

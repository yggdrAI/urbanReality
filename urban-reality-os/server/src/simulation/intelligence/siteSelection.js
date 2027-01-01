/**
 * Urban Planning Engine — "Plan the City" (#1).
 *
 * Multi-criteria site selection over the zone model:
 * population + existing facilities + road access + traffic + flood + AQI + land
 * suitability + emergency coverage + future population → ranked candidate sites.
 */
import { haversineKm, clamp } from './geo.js';
import { ASSUMPTIONS } from './zoneModel.js';
import { LANDUSE_ANCHORS } from './referenceData.js';
import { DATA_KINDS, makeProvenance, evidence } from './provenance.js';

export const FACILITY_TYPES = {
  hospital: {
    label: 'New Hospital',
    assetType: 'hospital',
    facilityType: 'hospital',
    capacity: 300,
    capacityUnit: 'beds',
    catchmentKm: 6,
    targetMinutes: 10,
    need: (m) => clamp(1 - (m.bedsPer1000 ?? 0) / ASSUMPTIONS.bedsPer1000.value),
    suitability: { vacant: 1, institutional: 0.85, commercial: 0.6, mixed: 0.55, residential: 0.45, industrial: 0.25, transport: 0.2, green: 0.05 },
  },
  fire_station: {
    label: 'New Fire Station',
    assetType: 'firestation',
    facilityType: 'fire_station',
    capacity: 6,
    capacityUnit: 'tenders',
    catchmentKm: 4,
    targetMinutes: 5,
    need: (m, z) => clamp(((z.access?.fireKm ?? 5) - 3) / 5),
    suitability: { vacant: 1, institutional: 0.8, commercial: 0.7, mixed: 0.7, residential: 0.55, industrial: 0.6, transport: 0.4, green: 0.05 },
  },
  school: {
    label: 'New School',
    assetType: 'school',
    facilityType: 'school',
    capacity: 1500,
    capacityUnit: 'students',
    catchmentKm: 2.5,
    targetMinutes: 15,
    need: (m) => clamp((m.densityPerKm2 || 0) / 30000),
    suitability: { vacant: 1, institutional: 0.9, residential: 0.7, mixed: 0.6, commercial: 0.4, industrial: 0.1, transport: 0.1, green: 0.1 },
  },
  police: {
    label: 'New Police Station',
    assetType: 'policestation',
    facilityType: 'police',
    capacity: 60,
    capacityUnit: 'personnel',
    catchmentKm: 4,
    targetMinutes: 8,
    need: (m, z) => clamp(((z.access?.policeKm ?? 5) - 3) / 6),
    suitability: { vacant: 1, institutional: 0.8, commercial: 0.8, mixed: 0.8, residential: 0.6, industrial: 0.5, transport: 0.4, green: 0.05 },
  },
  metro: {
    label: 'New Metro / Transit Hub',
    assetType: 'metro',
    facilityType: 'metro',
    capacity: 50000,
    capacityUnit: 'riders/day',
    catchmentKm: 1.5,
    targetMinutes: 12,
    need: (m, z) => clamp(((z.access?.metroKm ?? 5) - 1) / 4) * clamp((m.vc || 0) / 1.2 + 0.2),
    suitability: { transport: 1, commercial: 0.9, mixed: 0.9, residential: 0.7, institutional: 0.7, vacant: 0.8, industrial: 0.5, green: 0.05 },
  },
  park: {
    label: 'New Park / Urban Forest',
    assetType: 'greenery',
    facilityType: 'park',
    capacity: 20,
    capacityUnit: 'ha',
    catchmentKm: 1.5,
    targetMinutes: 15,
    need: (m) => clamp((m.uhiC || 0) / 4) * clamp(1 - m.vegetation * 2),
    suitability: { vacant: 1, green: 0.6, institutional: 0.6, residential: 0.4, mixed: 0.3, industrial: 0.3, commercial: 0.2, transport: 0.1 },
  },
};

export const DEFAULT_WEIGHTS = {
  populationCoverage: 0.22,
  emergencyAccess: 0.14,
  roadAccess: 0.1,
  traffic: 0.08,
  floodSafety: 0.12,
  aqiExposure: 0.06,
  landSuitability: 0.12,
  futurePopulation: 0.08,
  travelTimeReduction: 0.08,
};

export const CRITERIA_LABELS = {
  populationCoverage: 'Population coverage (unmet need)',
  emergencyAccess: 'Emergency accessibility',
  roadAccess: 'Road accessibility',
  traffic: 'Local traffic',
  floodSafety: 'Flood safety',
  aqiExposure: 'Low AQI exposure',
  landSuitability: 'Land suitability',
  futurePopulation: 'Future population (2035)',
  travelTimeReduction: 'Travel-time reduction',
};

function isProtectedGreen(p) {
  return LANDUSE_ANCHORS.green.some((a) => haversineKm(p, a) < a.r * 0.7);
}

function landSuitability(z, m, def) {
  let s = 0;
  for (const [u, share] of Object.entries(z.landUse)) s += share * (def.suitability[u] ?? 0.3);
  const floodPenalty = 0.5 * clamp((z.floodSusceptibility - 0.35) / 0.5);
  const crowding = 0.25 * clamp((m.densityPerKm2 - 20000) / 60000);
  return clamp(s - floodPenalty - crowding);
}

function emergencyMinutesFrom(km, tti) {
  const A = ASSUMPTIONS;
  return (km * A.circuityFactor.value / (A.emergencySpeedKmh.value / tti)) * 60 + 3;
}

function band(v, [lo, hi], labels = ['Low', 'Medium', 'High']) {
  if (!Number.isFinite(v)) return 'Unavailable';
  if (v < lo) return labels[0];
  if (v < hi) return labels[1];
  return labels[2];
}

/**
 * @param {import('./CityModel.js').CityModel} model
 * @param {object} opts { type, count, weights, cityId, near:{lng,lat}, radiusKm, minSpacingKm, horizonYear }
 */
export function planSites(model, opts = {}) {
  const def = FACILITY_TYPES[opts.type || 'hospital'];
  if (!def) throw new Error(`Unknown facility type: ${opts.type}`);
  const weights = { ...DEFAULT_WEIGHTS, ...(opts.weights || {}) };
  const wSum = Object.values(weights).reduce((a, b) => a + Math.max(0, b), 0) || 1;
  const count = opts.count || 3;
  const spacing = opts.minSpacingKm ?? Math.max(3, def.catchmentKm * 0.8);
  const horizon = opts.horizonYear || 2035;
  const years = horizon - (model.meta.year || 2026);

  const aqiVals = model.zones.map((z) => model.metrics(z.id).aqi).filter(Number.isFinite);
  const aqiLo = aqiVals.length ? Math.min(...aqiVals) : 0;
  const aqiHi = aqiVals.length ? Math.max(...aqiVals) : 1;

  const nearKm = opts.radiusKm ?? 8;
  const pool = model.zones.filter((z) => (!opts.cityId || z.cityId === opts.cityId)
    && (!opts.near || haversineKm(opts.near, z.centroid) <= nearKm)
    && !isProtectedGreen(z.centroid));
  const scored = [];

  for (const z of pool) {
    const m = model.metrics(z.id);
    const suit = landSuitability(z, m, def);
    if (suit < 0.15) continue;

    let coverPop = 0;
    let needPop = 0;
    let futurePop = 0;
    let reachPop = 0;
    let beforeMinSum = 0;
    let afterMinSum = 0;
    let catchPop = 0;
    for (const o of model.zones) {
      const d = haversineKm(z.centroid, o.centroid);
      if (d > def.catchmentKm * 1.6) continue;
      const om = model.metrics(o.id);
      if (d <= def.catchmentKm) {
        coverPop += om.population;
        needPop += om.population * def.need(om, o);
        futurePop += om.population * (1 + (o.annualGrowth || 0.02)) ** years;
        catchPop += om.population;
        const newMin = emergencyMinutesFrom(d, om.tti);
        if (newMin <= def.targetMinutes) reachPop += om.population;
        if (def.facilityType === 'hospital' && om.emergencyMinutes != null) {
          beforeMinSum += om.emergencyMinutes * om.population;
          afterMinSum += Math.min(om.emergencyMinutes, newMin) * om.population;
        } else {
          const currentKm = def.facilityType === 'fire_station' ? o.access?.fireKm
            : def.facilityType === 'police' ? o.access?.policeKm
              : def.facilityType === 'metro' ? o.access?.metroKm
                : null;
          if (currentKm != null) {
            const cur = emergencyMinutesFrom(currentKm, om.tti);
            beforeMinSum += cur * om.population;
            afterMinSum += Math.min(cur, newMin) * om.population;
          }
        }
      }
    }
    if (coverPop <= 0) continue;
    const travelReduction = beforeMinSum > 0 ? 1 - afterMinSum / beforeMinSum : 0;
    scored.push({
      zone: z,
      m,
      raw: {
        needPop,
        coverPop,
        futurePop,
        reachShare: reachPop / Math.max(catchPop, 1),
        travelReduction,
        arterialKm: z.arterialKm,
        vc: m.vc,
        floodRisk: m.floodRisk,
        aqi: m.aqi,
        suit,
      },
    });
  }
  if (!scored.length) return { type: opts.type, def, candidates: [], weights, evaluated: 0, provenance: null };

  const maxNeed = Math.max(...scored.map((s) => s.raw.needPop), 1);
  const maxFuture = Math.max(...scored.map((s) => s.raw.futurePop - s.raw.coverPop), 1);
  const maxTravel = Math.max(...scored.map((s) => s.raw.travelReduction), 0.01);

  for (const s of scored) {
    const r = s.raw;
    s.criteria = {
      populationCoverage: r.needPop / maxNeed,
      emergencyAccess: r.reachShare,
      roadAccess: clamp(1 - r.arterialKm / 3),
      traffic: clamp(1 - r.vc / 1.5),
      floodSafety: clamp(1 - r.floodRisk / 0.7),
      aqiExposure: Number.isFinite(r.aqi) && aqiHi > aqiLo ? clamp(1 - (r.aqi - aqiLo) / (aqiHi - aqiLo)) : 0.5,
      landSuitability: r.suit,
      futurePopulation: clamp((r.futurePop - r.coverPop) / maxFuture),
      travelTimeReduction: clamp(r.travelReduction / maxTravel),
    };
    s.score = Object.entries(s.criteria).reduce((acc, [k, v]) => acc + v * Math.max(0, weights[k] || 0), 0) / wSum;
  }
  scored.sort((a, b) => b.score - a.score);

  const picked = [];
  for (const s of scored) {
    if (picked.every((p) => haversineKm(p.zone.centroid, s.zone.centroid) >= spacing)) picked.push(s);
    if (picked.length >= count) break;
  }

  const aqiProv = model.provenance().aqi;
  const candidates = picked.map((s, i) => {
    const r = s.raw;
    const letter = String.fromCharCode(65 + i);
    return {
      id: `${opts.type || 'hospital'}-${s.zone.id}`,
      label: `Candidate ${letter}`,
      rank: i + 1,
      zoneId: s.zone.id,
      zoneName: s.zone.name,
      cityName: s.zone.cityName,
      location: { lng: s.zone.centroid.lng, lat: s.zone.centroid.lat },
      score: s.score,
      criteria: s.criteria,
      metrics: {
        populationCoverage: Math.round(r.coverPop),
        unmetNeedPopulation: Math.round(r.needPop),
        emergencyAccessibility: r.reachShare,
        floodRisk: r.floodRisk,
        floodBand: band(r.floodRisk, [0.3, 0.45], ['Low', 'Medium', 'High']),
        aqi: r.aqi,
        aqiBand: Number.isFinite(r.aqi) ? band(r.aqi, [100, 200], ['Low', 'Medium', 'High']) : 'Unavailable',
        travelTimeReduction: r.travelReduction,
        landSuitability: r.suit,
        futurePopulation: Math.round(r.futurePop),
        arterialKm: r.arterialKm,
        vc: r.vc,
      },
      strengths: Object.entries(s.criteria).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => CRITERIA_LABELS[k]),
      weaknesses: Object.entries(s.criteria).sort((a, b) => a[1] - b[1]).slice(0, 2).map(([k]) => CRITERIA_LABELS[k]),
    };
  });

  const prov = makeProvenance({
    source: 'Site selection engine (multi-criteria, zone model v1)',
    kind: DATA_KINDS.MODELED,
    method: `Weighted sum of ${Object.keys(weights).length} normalised criteria; ${def.catchmentKm} km catchment; ≥${spacing.toFixed(1)} km spacing`,
    assumptions: [
      ASSUMPTIONS.bedsPer1000.basis,
      'Existing facilities: curated major-facility reference set + facilities placed in the simulation.',
      'Land suitability is a land-use screening proxy — parcel availability and ownership not checked.',
    ],
    layer: 'emergency',
  });

  return {
    type: opts.type || 'hospital',
    def: { label: def.label, assetType: def.assetType, capacity: def.capacity, capacityUnit: def.capacityUnit, catchmentKm: def.catchmentKm, targetMinutes: def.targetMinutes },
    weights,
    horizonYear: horizon,
    evaluated: scored.length,
    candidates,
    provenance: prov,
    evidence: [
      evidence('population', 'Population distribution', model.provenance().zones, 'Zone model v1'),
      evidence('facilities', 'Existing facilities', makeProvenance({ source: 'NCR reference facilities + simulation assets', kind: DATA_KINDS.REFERENCE, layer: 'emergency' }), `${model.facilities.filter((f) => f.type === def.facilityType).length} existing`),
      evidence('flood', 'Flood susceptibility', makeProvenance({ source: 'Zone model v1 (Yamuna/drain proximity + hotspots)', kind: DATA_KINDS.MODELED, layer: 'flood' })),
      evidence('aqi', 'AQI exposure', aqiProv, `${model.meta.aqi?.stationCount || 0} stations`),
      evidence('traffic', 'Road network & traffic', makeProvenance({ source: 'Schematic arterial network + trip-generation model', kind: DATA_KINDS.MODELED, layer: 'traffic' })),
    ],
  };
}

/** Build an AI proposal (validated by schemas.js) that places the chosen candidate via CommandBus. */
export function candidateToProposal(result, candidate, { proposalId } = {}) {
  const m = candidate.metrics;
  return {
    proposalId: proposalId || `prop_site_${Date.now().toString(36)}`,
    intent: { type: 'PLAN_FACILITY', assetType: result.def.assetType },
    title: `${result.def.label}: ${candidate.label} — ${candidate.zoneName}`,
    description: `Place a ${result.def.label.replace(/^New /, '').toLowerCase()} near ${candidate.zoneName} (${candidate.cityName}). `
      + `Score ${(candidate.score * 100).toFixed(0)}/100 among ${result.evaluated} evaluated zones.`,
    actions: [{
      commandType: 'PlaceAsset',
      label: `Place ${result.def.assetType} at ${candidate.location.lat.toFixed(4)}, ${candidate.location.lng.toFixed(4)}`,
      payload: { type: result.def.assetType, location: candidate.location, autoDevelop: true, source: 'sitePlanner' },
    }],
    assumptions: result.provenance.assumptions,
    evidence: result.evidence,
    expectedImpacts: [
      { metric: 'Population coverage', value: m.populationCoverage, available: true, label: m.populationCoverage.toLocaleString() },
      { metric: 'Emergency accessibility', value: m.emergencyAccessibility, available: true, label: `${Math.round(m.emergencyAccessibility * 100)}%` },
      { metric: 'Travel-time reduction', value: m.travelTimeReduction, available: true, label: `${(m.travelTimeReduction * 100).toFixed(1)}%` },
      { metric: 'Flood risk', value: m.floodRisk, available: true, label: m.floodBand },
      { metric: 'AQI exposure', value: m.aqi, available: Number.isFinite(m.aqi), label: m.aqiBand },
      { metric: 'Land suitability', value: m.landSuitability, available: true, label: `${Math.round(m.landSuitability * 100)}%` },
    ],
    warnings: ['Parcel availability, ownership and zoning compliance are not verified by the model.'],
    uncertainty: 'Screening-grade: modeled population and schematic road network. Validate with field survey.',
    requiresApproval: true,
    status: 'READY',
    createdAt: new Date().toISOString(),
    audit: { provider: 'SiteSelectionEngine', toolsUsed: ['planSites'], candidate: candidate.id },
  };
}

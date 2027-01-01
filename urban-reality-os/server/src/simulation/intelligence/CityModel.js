/**
 * CityModel — ward-level digital twin state for the active region pack (Delhi NCR by default).
 *
 * Zones are a 0.02° planning grid (~4 km², similar in count to MCD wards) unless real
 * ward boundaries are supplied via CityModel.build({ boundaries }). Every zone carries
 * primitives; derived metrics come from zoneModel.deriveZoneMetrics().
 */
import {
  haversineKm, pointInRing, pointPolylineKm, pointInGeometry, geometryAreaKm2,
  ringCentroid, idw, nearest, clamp, kmPerDegree,
} from './geo.js';
import { activeRegion } from './region.js';
import {
  LAND_USES, LAND_USE_PARAMS, ASSUMPTIONS, DEFAULT_ENV, deriveZoneMetrics, normalizeLandUse, landUseBlend,
} from './zoneModel.js';
import { DATA_KINDS, makeProvenance } from './provenance.js';

const HOSPITAL_CATCHMENT_KM = 10;
const JOBS_PER_CAPITA = 0.38;
const MGD_TO_MLD = 3.785;

function gauss(d, s) {
  return Math.exp(-((d / s) ** 2));
}

function anchorInfluence(p, anchors) {
  let best = 0;
  for (const a of anchors) best = Math.max(best, gauss(haversineKm(p, a), a.r));
  return best;
}

function cityFor(p, pack) {
  return pack.cities.find((c) => pointInRing(p, c.ring)) || null;
}

function nameFor(p, pack) {
  const { item, km } = nearest(p, pack.localities || []);
  return item && km < 3.5 ? item.name : null;
}

function landUseFor(p, kernel, pack) {
  const anchors = pack.landUseAnchors || {};
  const river = pack.rivers?.[0]?.line;
  const dRiver = river?.length >= 2 ? pointPolylineKm(p, river) : Infinity;
  const floodplain = dRiver < 1.4 ? 0.65 * gauss(dRiver, 0.9) : 0;
  const green = Math.max(anchorInfluence(p, anchors.green || []) * 0.85, floodplain);
  const industrial = anchorInfluence(p, anchors.industrial || []) * 0.65;
  const commercial = anchorInfluence(p, anchors.commercial || []) * 0.55;
  const institutional = anchorInfluence(p, anchors.institutional || []) * 0.55;
  const transport = 0.08 + anchorInfluence(p, anchors.transport || []) * 0.8;
  const urban = clamp(kernel / 0.9);
  const vacant = clamp(0.75 * (1 - urban) - floodplain * 0.3, 0, 0.75);
  const mixed = 0.1 * urban;
  const others = green + industrial + commercial + institutional + transport + vacant + mixed;
  const residential = Math.max(0.04, 1 - others);
  return normalizeLandUse({ residential, commercial, industrial, institutional, green, transport, mixed, vacant });
}

function densityKernel(p, pack) {
  let s = 0;
  for (const a of pack.densityAnchors || []) s += a.a * gauss(haversineKm(p, a), a.s);
  return s;
}

/** Build base zone geometry: planning grid or supplied boundaries. */
function buildZoneShells(boundaries, pack) {
  if (boundaries?.features?.length) {
    return boundaries.features
      .filter((f) => f?.geometry && ['Polygon', 'MultiPolygon'].includes(f.geometry.type))
      .map((f, i) => {
        const ring = f.geometry.type === 'Polygon' ? f.geometry.coordinates[0] : f.geometry.coordinates[0][0];
        const centroid = ringCentroid(ring);
        const props = f.properties || {};
        return {
          id: String(props.ward_id ?? props.id ?? props.WARD_NO ?? `ward_${i + 1}`),
          name: String(props.ward_name ?? props.name ?? props.WARD_NAME ?? `Ward ${i + 1}`),
          wardNo: props.ward_no ?? props.WARD_NO ?? i + 1,
          geometry: f.geometry,
          centroid,
          areaKm2: Math.max(0.05, geometryAreaKm2(f.geometry)),
          boundarySource: 'supplied',
        };
      });
  }
  const shells = [];
  const { west, east, south, north } = pack.bbox;
  const d = pack.cellDeg || 0.02;
  let row = 0;
  for (let lat = south; lat < north - 1e-9; lat += d, row++) {
    let col = 0;
    for (let lng = west; lng < east - 1e-9; lng += d, col++) {
      const centroid = { lng: lng + d / 2, lat: lat + d / 2 };
      const k = kmPerDegree(centroid.lat);
      shells.push({
        id: `Z${String(row).padStart(2, '0')}${String(col).padStart(2, '0')}`,
        row,
        col,
        geometry: {
          type: 'Polygon',
          coordinates: [[[lng, lat], [lng + d, lat], [lng + d, lat + d], [lng, lat + d], [lng, lat]]],
        },
        centroid,
        areaKm2: d * k.lng * d * k.lat,
        boundarySource: 'planning-grid',
      });
    }
  }
  return shells;
}

/**
 * Two-step floating catchment (2SFCA) accessibility + nearest-facility distances.
 * Mutates zone.access. Called at build and after any population/facility change.
 */
export function computeAccess(zones, facilities) {
  const hospitals = facilities.filter((f) => f.type === 'hospital');
  const ratio = new Map();
  for (const h of hospitals) {
    let demand = 0;
    for (const z of zones) {
      if (haversineKm(h, z.centroid) <= HOSPITAL_CATCHMENT_KM) demand += z.population;
    }
    ratio.set(h.id, demand > 0 ? h.capacity / demand : 0);
  }
  const byType = (t) => facilities.filter((f) => f.type === t);
  const fire = byType('fire_station');
  const police = byType('police');
  const metro = byType('metro');
  const subs = byType('substation');
  const wtps = byType('water_plant');

  for (const z of zones) {
    let access = 0;
    let nearestHosp = null;
    let nearestKm = Infinity;
    for (const h of hospitals) {
      const d = haversineKm(h, z.centroid);
      if (d <= HOSPITAL_CATCHMENT_KM) access += ratio.get(h.id) || 0;
      if (d < nearestKm) {
        nearestKm = d;
        nearestHosp = h;
      }
    }
    const nf = nearest(z.centroid, fire);
    const np = nearest(z.centroid, police);
    const nm = nearest(z.centroid, metro);
    const ns = nearest(z.centroid, subs);
    const nw = nearest(z.centroid, wtps);
    z.metroKm = nm.km;
    z.access = {
      bedsPer1000: access * 1000,
      hospitalKm: Number.isFinite(nearestKm) ? nearestKm : null,
      hospitalId: nearestHosp?.id || null,
      fireKm: nf.km,
      fireId: nf.item?.id || null,
      policeKm: np.km,
      metroKm: nm.km,
      metroId: nm.item?.id || null,
      substationId: ns.item?.id || null,
      substationKm: ns.km,
      waterPlantId: nw.item?.id || null,
      waterPlantKm: nw.km,
    };
  }
  return zones;
}

/** Allocate plant supply where a city has plants or a stated groundwater volume; otherwise per-capita. */
function allocateWater(zones, facilities, pack) {
  const A = ASSUMPTIONS;
  const demandOf = (z) => (z.population * A.domesticLpcd.value + z.jobs * A.nonDomesticPerJobLitres.value) / 1e6;
  const plantCityIds = new Set();
  const assigned = new Set();
  for (const city of pack.cities) {
    const plants = facilities.filter((f) => f.type === 'water_plant' && !assigned.has(f.id) && pointInRing(f, city.ring));
    if (!plants.length && !(city.groundwaterMld > 0)) continue;
    plantCityIds.add(city.id);
    plants.forEach((p) => assigned.add(p.id));
    const cz = zones.filter((z) => z.cityId === city.id);
    for (const z of cz) z.waterSupplyMLD = 0;
    for (const plant of plants) {
      const cap = plant.capacity * MGD_TO_MLD;
      let wsum = 0;
      const weights = cz.map((z) => {
        const w = demandOf(z) * Math.exp(-haversineKm(plant, z.centroid) / 10);
        wsum += w;
        return w;
      });
      cz.forEach((z, i) => { z.waterSupplyMLD += wsum > 0 ? (cap * weights[i]) / wsum : 0; });
    }
    if (city.groundwaterMld > 0) {
      const totalDemand = cz.reduce((s, z) => s + demandOf(z), 0) || 1;
      for (const z of cz) z.waterSupplyMLD += city.groundwaterMld * (demandOf(z) / totalDemand);
    }
  }

  for (const z of zones) {
    if (plantCityIds.has(z.cityId)) continue;
    const city = pack.cities.find((c) => c.id === z.cityId);
    const lpcd = city?.domesticSupplyLpcd ?? 140;
    z.waterSupplyMLD = (z.population * lpcd + z.jobs * A.nonDomesticPerJobLitres.value * 0.9) / 1e6;
  }
}

export class CityModel {
  constructor({ zones, facilities, env, meta }) {
    this.zones = zones;
    this.facilities = facilities;
    this.env = env;
    this.meta = meta;
    this.byId = new Map(zones.map((z) => [z.id, z]));
    this._derived = null;
  }

  /**
   * @param {object} [opts]
   * @param {object} [opts.boundaries]  real ward FeatureCollection (optional)
   * @param {Array}  [opts.aqiStations] [{id,lat,lng,value,updatedAt,source}]
   * @param {Array}  [opts.extraFacilities] simulated assets mapped to facilities
   * @param {object} [opts.env]
   * @param {number} [opts.year]
   * @param {object} [opts.region] region pack; defaults to the active region
   */
  static build(opts = {}) {
    const pack = opts.region || activeRegion();
    const shells = buildZoneShells(opts.boundaries, pack);
    const zones = [];
    for (const s of shells) {
      const city = cityFor(s.centroid, pack);
      if (!city) continue;
      const kernel = densityKernel(s.centroid, pack);
      const landUse = landUseFor(s.centroid, kernel, pack);
      zones.push({
        ...s,
        name: s.name || nameFor(s.centroid, pack) || `Grid ${s.id}`,
        cityId: city.id,
        cityName: city.name,
        kernel,
        landUse,
      });
    }

    for (const city of pack.cities) {
      const cz = zones.filter((z) => z.cityId === city.id);
      const popW = cz.map((z) => (z.kernel ** 0.75 + 0.08) * (z.landUse.residential + 0.6 * z.landUse.mixed + 0.03) * z.areaKm2);
      const popSum = popW.reduce((a, b) => a + b, 0) || 1;
      const jobW = cz.map((z) => landUseBlend(z.landUse, 'jobsPerHa') * z.areaKm2 * (0.3 + z.kernel));
      const jobSum = jobW.reduce((a, b) => a + b, 0) || 1;
      cz.forEach((z, i) => {
        z.population = (city.population2026 * popW[i]) / popSum;
        z.jobs = (city.population2026 * JOBS_PER_CAPITA * jobW[i]) / jobSum;
        z.annualGrowth = city.annualGrowth * (1 + 1.2 * z.landUse.vacant - 0.5 * clamp(z.kernel - 0.6));
      });
    }

    const river = pack.rivers?.[0]?.line;
    const drain = pack.drains?.[0]?.line;
    const hotspots = pack.hotspots || [];
    const corridors = pack.corridors || [];
    const anchors = pack.landUseAnchors || {};

    for (const z of zones) {
      const p = z.centroid;
      const dY = river?.length >= 2 ? pointPolylineKm(p, river) : Infinity;
      const dN = drain?.length >= 2 ? pointPolylineKm(p, drain) : Infinity;
      const hs = nearest(p, hotspots);
      const planned = anchorInfluence(p, anchors.planned || []);
      const fringe = clamp(1 - z.kernel / 0.9);
      z.distances = { yamunaKm: dY, najafgarhDrainKm: dN, hotspotKm: hs.km, hotspot: hs.item?.name || null };
      z.floodSusceptibility = clamp(0.75 * gauss(dY, 1.6) + 0.35 * gauss(dN, 1.2) + 0.3 * gauss(hs.km, 1.0) + 0.08);
      z.drainageCapacityMmHr = Math.max(10, 22 + 10 * planned - 8 * fringe - 6 * gauss(hs.km, 1.2));
      z.planned = planned;

      let corridorCap = 0;
      const nearCorridors = [];
      for (const c of corridors) {
        const d = pointPolylineKm(p, c.line);
        if (d < 1.2) {
          corridorCap += c.lanes * ASSUMPTIONS.laneCapacityPcu.value * 0.5 * (1 - d / 1.2);
          nearCorridors.push(c.id);
        }
      }
      const urbanized = 1 - z.landUse.vacant - z.landUse.green;
      z.roadCapacity = 900 * z.areaKm2 * (0.4 + urbanized) + corridorCap;
      z.corridors = nearCorridors;
      z.arterialKm = corridors.length ? Math.min(...corridors.map((c) => pointPolylineKm(p, c.line))) : null;
      const city = pack.cities.find((c) => c.id === z.cityId);
      let patch = 0;
      for (const g of city?.groundwaterPatches || []) {
        const latOk = g.latBelow == null || p.lat < g.latBelow;
        const lngOk = g.lngBelow == null || p.lng < g.lngBelow;
        if (latOk && lngOk) patch += g.add || 0;
      }
      z.groundwaterStress = clamp((city?.groundwaterStress ?? 0.5) + patch + 0.1 * clamp(z.kernel - 0.5));
      z.modifiers = {};
    }

    const facilities = [
      ...(pack.infrastructure || []).map((f) => ({ ...f, origin: 'reference' })),
      ...(opts.extraFacilities || []),
    ];
    computeAccess(zones, facilities);
    allocateWater(zones, facilities, pack);

    const env = { ...DEFAULT_ENV, ...(opts.env || {}) };
    const aqiMeta = CityModel.applyAqi(zones, opts.aqiStations || []);

    for (const z of zones) {
      const base = deriveZoneMetrics({ ...z, refs: null }, env);
      z.refs = { vehEmission: base.vehEmission, indEmission: base.indEmission };
    }

    return new CityModel({
      zones,
      facilities,
      env,
      meta: {
        year: opts.year || pack.baseYear || 2026,
        builtAt: new Date().toISOString(),
        boundarySource: shells[0]?.boundarySource || 'planning-grid',
        zoneCount: zones.length,
        aqi: aqiMeta,
        regionId: pack.id,
        regionName: pack.name,
        cities: pack.cities.map((c) => ({ id: c.id, name: c.name })),
        corridors,
      },
    });
  }

  /** Interpolate AQI from stations into zones. Returns metadata for provenance. */
  static applyAqi(zones, stations) {
    const samples = (stations || []).filter((s) => Number.isFinite(s.value) && Number.isFinite(s.lat) && Number.isFinite(s.lng));
    let covered = 0;
    for (const z of zones) {
      const r = idw(z.centroid, samples, { maxKm: 25 });
      z.aqiBase = r.value;
      z.aqiStationsUsed = r.used;
      z.aqiNearestStationKm = Number.isFinite(r.nearestKm) ? r.nearestKm : null;
      if (r.value != null) covered += 1;
    }
    const times = samples.map((s) => s.updatedAt).filter(Boolean).sort();
    return {
      stationCount: samples.length,
      zonesCovered: covered,
      completeness: zones.length ? covered / zones.length : 0,
      updatedAt: times[times.length - 1] || null,
      oldestAt: times[0] || null,
      sources: [...new Set(samples.map((s) => s.source).filter(Boolean))],
    };
  }

  setAqiStations(stations) {
    this.meta.aqi = CityModel.applyAqi(this.zones, stations);
    this._derived = null;
    return this.meta.aqi;
  }

  get derived() {
    if (!this._derived) {
      this._derived = new Map(this.zones.map((z) => [z.id, deriveZoneMetrics(z, this.env)]));
    }
    return this._derived;
  }

  invalidate() {
    this._derived = null;
  }

  metrics(zoneId) {
    return this.derived.get(zoneId) || null;
  }

  zoneAt(lng, lat) {
    const p = { lng, lat };
    for (const z of this.zones) if (pointInGeometry(p, z.geometry)) return z;
    const { item, km } = nearest(p, this.zones.map((z) => ({ ...z.centroid, id: z.id })));
    return item && km < 3 ? this.byId.get(item.id) : null;
  }

  zonesWithin(center, radiusKm) {
    return this.zones.filter((z) => haversineKm(center, z.centroid) <= radiusKm);
  }

  /** Deep-ish clone for scenario experiments (geometry shared, primitives copied). */
  clone() {
    const zones = this.zones.map((z) => ({
      ...z,
      landUse: { ...z.landUse },
      modifiers: { ...z.modifiers },
      access: { ...z.access },
      refs: { ...z.refs },
    }));
    return new CityModel({
      zones,
      facilities: this.facilities.map((f) => ({ ...f })),
      env: { ...this.env, heatDay: { ...this.env.heatDay } },
      meta: { ...this.meta },
    });
  }

  /** Sum / population-weighted mean over zones. */
  aggregate(filter = () => true) {
    const t = {
      population: 0, jobs: 0, areaKm2: 0, heatExposedPop: 0, floodExposedPop: 0,
      waterDemandMLD: 0, waterSupplyMLD: 0, sewageMLD: 0, powerMW: 0, emsCallsPerDay: 0,
      vehicleTrips: 0, peakVehPerHr: 0, roadCapacity: 0, aqiPopSum: 0, aqiPop: 0,
      emergencyPopSum: 0, emergencyPop: 0, bedsPopSum: 0, runoffArea: 0, capArea: 0,
      vegArea: 0, imperArea: 0, gwPop: 0, uhiPop: 0, apparentPop: 0, zoneCount: 0,
    };
    for (const z of this.zones) {
      if (!filter(z)) continue;
      const m = this.metrics(z.id);
      t.zoneCount += 1;
      t.population += m.population;
      t.jobs += m.jobs;
      t.areaKm2 += z.areaKm2;
      t.heatExposedPop += m.heatExposedPop;
      t.floodExposedPop += m.floodExposedPop;
      t.waterDemandMLD += m.waterDemandMLD;
      t.waterSupplyMLD += m.waterSupplyMLD;
      t.sewageMLD += m.sewageMLD;
      t.powerMW += m.powerMW;
      t.emsCallsPerDay += m.emsCallsPerDay;
      t.vehicleTrips += m.vehicleTrips;
      t.peakVehPerHr += m.peakVehPerHr;
      t.roadCapacity += m.roadCapacity;
      if (m.aqi != null) {
        t.aqiPopSum += m.aqi * m.population;
        t.aqiPop += m.population;
      }
      if (m.emergencyMinutes != null) {
        t.emergencyPopSum += m.emergencyMinutes * m.population;
        t.emergencyPop += m.population;
      }
      if (m.bedsPer1000 != null) t.bedsPopSum += m.bedsPer1000 * m.population;
      t.runoffArea += m.runoffMmHr * z.areaKm2;
      t.capArea += m.drainageCapacityMmHr * z.areaKm2;
      t.vegArea += m.vegetation * z.areaKm2;
      t.imperArea += m.impervious * z.areaKm2;
      t.gwPop += m.groundwaterStress * m.population;
      t.uhiPop += m.uhiC * m.population;
      t.apparentPop += m.apparentTempC * m.population;
    }
    const P = t.population || 1;
    return {
      zoneCount: t.zoneCount,
      population: t.population,
      jobs: t.jobs,
      areaKm2: t.areaKm2,
      heatExposedPop: t.heatExposedPop,
      floodExposedPop: t.floodExposedPop,
      waterDemandMLD: t.waterDemandMLD,
      waterSupplyMLD: t.waterSupplyMLD,
      waterStress: t.waterDemandMLD / Math.max(t.waterSupplyMLD, 0.01),
      sewageMLD: t.sewageMLD,
      powerMW: t.powerMW,
      emsCallsPerDay: t.emsCallsPerDay,
      vehicleTrips: t.vehicleTrips,
      vc: t.peakVehPerHr / Math.max(t.roadCapacity, 1),
      aqiPopWeighted: t.aqiPop > 0 ? t.aqiPopSum / t.aqiPop : null,
      aqiCoverage: t.aqiPop / P,
      emergencyMinutes: t.emergencyPop > 0 ? t.emergencyPopSum / t.emergencyPop : null,
      bedsPer1000: t.bedsPopSum / P,
      drainagePressure: t.runoffArea / Math.max(t.capArea, 0.01),
      vegetation: t.vegArea / Math.max(t.areaKm2, 0.01),
      impervious: t.imperArea / Math.max(t.areaKm2, 0.01),
      groundwaterStress: t.gwPop / P,
      uhiC: t.uhiPop / P,
      apparentTempC: t.apparentPop / P,
    };
  }

  /** GeoJSON with a chosen metric attached as `value` (for choropleth). */
  toGeoJSON(metricKey = 'population', { selectedId = null, valueOverride = null } = {}) {
    return {
      type: 'FeatureCollection',
      features: this.zones.map((z) => {
        const m = this.metrics(z.id);
        const v = valueOverride ? valueOverride(z, m) : m?.[metricKey];
        return {
          type: 'Feature',
          id: z.id,
          geometry: z.geometry,
          properties: {
            id: z.id,
            name: z.name,
            city: z.cityName,
            value: Number.isFinite(v) ? v : null,
            hasValue: Number.isFinite(v),
            selected: z.id === selectedId,
          },
        };
      }),
    };
  }

  provenance() {
    const aqi = this.meta.aqi || {};
    return {
      zones: makeProvenance({
        source: this.meta.boundarySource === 'supplied' ? 'Supplied ward boundaries' : 'Planning grid 0.02° (ward proxy)',
        kind: this.meta.boundarySource === 'supplied' ? DATA_KINDS.OBSERVED : DATA_KINDS.MODELED,
        coverage: `${this.zones.length} zones across Delhi NCR`,
        layer: 'population',
        note: this.meta.boundarySource === 'supplied'
          ? null
          : 'No official ward GeoJSON in repo — add public/data/wards.geojson to switch to real wards.',
      }),
      aqi: makeProvenance({
        source: aqi.sources?.length ? `AQI API (${aqi.sources.join(', ')})` : 'AQI API',
        kind: aqi.stationCount ? DATA_KINDS.LIVE : DATA_KINDS.UNAVAILABLE,
        updatedAt: aqi.updatedAt || null,
        maxAgeMinutes: 90,
        coverage: `${aqi.stationCount || 0} stations`,
        completeness: aqi.completeness ?? null,
        layer: 'aqi',
      }),
    };
  }
}

export { HOSPITAL_CATCHMENT_KM, LAND_USES, LAND_USE_PARAMS };

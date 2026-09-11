import { MAJOR_INDIAN_CITIES } from '../constants/mapConstants';

const CITY_PROFILE_MAP = {
  delhi: { state: 'Delhi', population: 32900000, growthRate: 1.55, tfr: 1.74 },
  'new delhi': { state: 'Delhi', population: 32900000, growthRate: 1.55, tfr: 1.74 },
  'delhi ncr': { state: 'Delhi', population: 32900000, growthRate: 1.55, tfr: 1.74 },
  'nct of delhi': { state: 'Delhi', population: 32900000, growthRate: 1.55, tfr: 1.74 },
  mumbai: { state: 'Maharashtra', population: 21500000, growthRate: 1.25, tfr: 1.66 },
  kolkata: { state: 'West Bengal', population: 15300000, growthRate: 1.08, tfr: 1.59 },
  chennai: { state: 'Tamil Nadu', population: 11800000, growthRate: 1.11, tfr: 1.63 },
  bangalore: { state: 'Karnataka', population: 14200000, growthRate: 2.26, tfr: 1.72 },
  bengaluru: { state: 'Karnataka', population: 14200000, growthRate: 2.26, tfr: 1.72 },
  hyderabad: { state: 'Telangana', population: 11200000, growthRate: 2.02, tfr: 1.78 },
  pune: { state: 'Maharashtra', population: 7600000, growthRate: 1.92, tfr: 1.71 },
  ahmedabad: { state: 'Gujarat', population: 8600000, growthRate: 1.87, tfr: 1.92 },
  jaipur: { state: 'Rajasthan', population: 4700000, growthRate: 1.78, tfr: 2.02 },
  surat: { state: 'Gujarat', population: 7800000, growthRate: 1.98, tfr: 2.01 },
  lucknow: { state: 'Uttar Pradesh', population: 4300000, growthRate: 1.84, tfr: 2.21 },
  kanpur: { state: 'Uttar Pradesh', population: 3600000, growthRate: 1.45, tfr: 2.15 },
  nagpur: { state: 'Maharashtra', population: 3300000, growthRate: 1.43, tfr: 1.74 },
  indore: { state: 'Madhya Pradesh', population: 3500000, growthRate: 1.75, tfr: 2.03 },
  thane: { state: 'Maharashtra', population: 3100000, growthRate: 1.67, tfr: 1.72 },
  bhopal: { state: 'Madhya Pradesh', population: 2600000, growthRate: 1.53, tfr: 2.03 },
  visakhapatnam: { state: 'Andhra Pradesh', population: 2500000, growthRate: 1.58, tfr: 1.78 },
  patna: { state: 'Bihar', population: 3200000, growthRate: 2.22, tfr: 2.93 },
  vadodara: { state: 'Gujarat', population: 2400000, growthRate: 1.56, tfr: 1.92 },
  ghaziabad: { state: 'Uttar Pradesh', population: 2600000, growthRate: 1.82, tfr: 2.21 },
  ludhiana: { state: 'Punjab', population: 2200000, growthRate: 1.37, tfr: 1.63 },
  agra: { state: 'Uttar Pradesh', population: 2400000, growthRate: 1.62, tfr: 2.21 },
  nashik: { state: 'Maharashtra', population: 2300000, growthRate: 1.58, tfr: 1.72 },
  faridabad: { state: 'Haryana', population: 2100000, growthRate: 1.6, tfr: 1.84 },
  meerut: { state: 'Uttar Pradesh', population: 1900000, growthRate: 1.67, tfr: 2.21 },
};

function normalizeCityName(name) {
  if (!name) return '';
  return String(name)
    .toLowerCase()
    .replace(/[^a-z\s-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function resolveAlias(normalizedName) {
  if (!normalizedName) return '';
  if (normalizedName === 'new delhi') return 'new delhi';
  if (normalizedName.includes('delhi')) return 'delhi';
  if (normalizedName === 'ncr') return 'delhi ncr';
  if (normalizedName.includes('nct delhi')) return 'nct of delhi';
  return normalizedName;
}

function toRad(deg) {
  return (Number(deg) * Math.PI) / 180;
}

function distanceKm(lat1, lng1, lat2, lng2) {
  const la1 = Number(lat1);
  const lo1 = Number(lng1);
  const la2 = Number(lat2);
  const lo2 = Number(lng2);
  if (![la1, lo1, la2, lo2].every(Number.isFinite)) return Number.POSITIVE_INFINITY;

  const R = 6371;
  const dLat = toRad(la2 - la1);
  const dLon = toRad(lo2 - lo1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(la1)) * Math.cos(toRad(la2)) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}

export function resolveCityProfile({ city, state, lat, lng, maxDistanceKm = 95 } = {}) {
  const normalizedInput = resolveAlias(normalizeCityName(city));
  if (normalizedInput) {
    const direct = CITY_PROFILE_MAP[normalizedInput];
    if (direct) {
      const cityMatch = MAJOR_INDIAN_CITIES.find((c) => normalizeCityName(c.name) === normalizedInput);
      return {
        city: cityMatch?.name || city,
        state: direct.state || state || 'India',
        lat: cityMatch?.lat ?? lat ?? null,
        lng: cityMatch?.lng ?? lng ?? null,
        population: direct.population,
        growthRate: direct.growthRate,
        tfr: direct.tfr,
        matchType: 'name',
      };
    }
  }

  let nearest = null;
  let nearestDistance = Number.POSITIVE_INFINITY;
  for (const cityPoint of MAJOR_INDIAN_CITIES) {
    const d = distanceKm(lat, lng, cityPoint.lat, cityPoint.lng);
    if (d < nearestDistance) {
      nearestDistance = d;
      nearest = cityPoint;
    }
  }

  if (!nearest || !Number.isFinite(nearestDistance) || nearestDistance > maxDistanceKm) {
    return null;
  }

  const normalizedNearest = normalizeCityName(nearest.name);
  const profile = CITY_PROFILE_MAP[normalizedNearest];
  if (!profile) return null;

  return {
    city: nearest.name,
    state: profile.state || state || 'India',
    lat: nearest.lat,
    lng: nearest.lng,
    population: profile.population,
    growthRate: profile.growthRate,
    tfr: profile.tfr,
    distanceKm: Number(nearestDistance.toFixed(1)),
    matchType: 'nearest',
  };
}

export function projectPopulation(basePopulation, growthRatePct, currentYear, targetYear) {
  const base = Number(basePopulation);
  const growthPct = Number(growthRatePct);
  const y0 = Number(currentYear);
  const yt = Number(targetYear);
  if (![base, growthPct, y0, yt].every(Number.isFinite) || base <= 0) return null;

  const years = Math.max(0, yt - y0);
  const factor = 1 + growthPct / 100;
  return Math.round(base * Math.pow(factor, years));
}

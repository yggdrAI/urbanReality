import axios from 'axios';
import { safeNumber } from '../utils/safe.js';
import { createLogger } from './logger.js';

const log = createLogger('data');

const isFiniteNumber = (v) => Number.isFinite(Number(v));
const areaKm2FromRadiusMeters = (radiusMeters) => {
  const rKm = Math.max(0.1, safeNumber(radiusMeters, 5000) / 1000);
  return Math.PI * rKm * rKm;
};

const normalize100 = (value, min, max) => {
  const v = Number(value);
  if (!Number.isFinite(v) || max <= min) return null;
  const pct = ((v - min) / (max - min)) * 100;
  return Math.max(0, Math.min(100, pct));
};

async function fetchWAQI(lat, lng, signal) {
  const token = process.env.WAQI_TOKEN;
  if (!token) return { aqi: null, source: 'unavailable', available: false };
  try {
    const { data } = await axios.get(
      `https://api.waqi.info/feed/geo:${lat};${lng}/?token=${token}`,
      { signal, timeout: 8000 }
    );
    const aqi = data?.data?.aqi;
    if (aqi === undefined || aqi === '-') return { aqi: null, source: 'WAQI', available: false };
    return {
      aqi: safeNumber(aqi, null),
      source: 'WAQI',
      available: true,
    };
  } catch {
    return { aqi: null, source: 'error', available: false };
  }
}

async function fetchOpenAQ(lat, lng, signal) {
  try {
    const { data } = await axios.get(
      `https://api.openaq.org/v3/locations?coordinates=${lat},${lng}&limit=1&radius=50000`,
      { signal, timeout: 9000 }
    );
    const measurements = data?.results?.[0]?.measurements || [];
    const pm25 = measurements.find((m) => m.parameter === 'pm25')?.lastValue?.value;
    const derivedAqi = isFiniteNumber(pm25)
      ? Math.max(0, Math.min(500, (Number(pm25) / 50) * 100))
      : null;

    return {
      aqi: isFiniteNumber(derivedAqi) ? Number(derivedAqi) : null,
      source: 'OpenAQ',
      available: isFiniteNumber(derivedAqi),
    };
  } catch {
    return { aqi: null, source: 'error', available: false };
  }
}

async function fetchOpenMeteo(lat, lng, signal) {
  try {
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,precipitation,rain&hourly=rain,precipitation,precipitation_probability&forecast_days=1&timezone=auto`;
    const { data } = await axios.get(url, { signal, timeout: 8000 });
    const cur = data?.current;
    const hourly = data?.hourly || {};
    const rainSeries = hourly.rain ?? hourly.precipitation ?? [];
    const probabilitySeries = hourly.precipitation_probability ?? [];
    const rainValues = Array.isArray(rainSeries)
      ? rainSeries.map((value) => Number(value)).filter((value) => Number.isFinite(value))
      : [];
    const probabilityValues = Array.isArray(probabilitySeries)
      ? probabilitySeries.map((value) => Number(value)).filter((value) => Number.isFinite(value))
      : [];

    return {
      tempC: safeNumber(cur?.temperature_2m, null),
      humidity: safeNumber(cur?.relative_humidity_2m, null),
      wind_speed: safeNumber(cur?.wind_speed_10m, null),
      rainMm: rainValues.length
        ? Number(Math.max(...rainValues).toFixed(1))
        : safeNumber(cur?.rain ?? cur?.precipitation, null),
      rain_probability: probabilityValues.length
        ? Math.max(...probabilityValues)
        : safeNumber(cur?.precipitation_probability, null),
      source: 'OpenMeteo',
      available: true,
    };
  } catch {
    return {
      tempC: null,
      humidity: null,
      wind_speed: null,
      rainMm: null,
      rain_probability: null,
      source: 'error',
      available: false,
    };
  }
}

async function fetchNasaClimo(lat, lng, signal) {
  try {
    const url =
      'https://power.larc.nasa.gov/api/temporal/climatology/point?' +
      'parameters=T2M,PRECTOTCORR&community=RE&' +
      `longitude=${lng}&latitude=${lat}&format=JSON`;
    const { data } = await axios.get(url, { signal, timeout: 12000 });
    const t = data?.properties?.parameter?.T2M;
    const p = data?.properties?.parameter?.PRECTOTCORR;
    const tVal =
      t && typeof t === 'object'
        ? safeNumber(Object.values(t).find((x) => Number.isFinite(Number(x))), null)
        : null;
    const pVal =
      p && typeof p === 'object'
        ? safeNumber(Object.values(p).find((x) => Number.isFinite(Number(x))), null)
        : null;
    return { tAvgC: tVal, rainfallClimoMm: pVal };
  } catch {
    return { tAvgC: null, rainfallClimoMm: null };
  }
}

async function fetchOSM(lat, lng, signal, radius = 5000) {
  const q = `[out:json][timeout:25];
(
  node(around:${radius},${lat},${lng})["amenity"~"hospital|police|fire_station|school|parking"];
  way(around:${radius},${lat},${lng})["amenity"~"hospital|police|fire_station|school|parking"];
);
out center;`;

  try {
    const { data } = await axios.post('https://overpass-api.de/api/interpreter', q, {
      headers: { 'Content-Type': 'text/plain', 'User-Agent': 'UrbanIntelBackend/1.0' },
      signal,
      timeout: 20000,
    });
    const elements = data?.elements || [];
    let hospitals = 0;
    let schools = 0;
    let emergencyServices = 0;
    let parkingAreas = 0;
    for (const el of elements) {
      const am = el?.tags?.amenity;
      if (am === 'hospital') hospitals += 1;
      else if (am === 'school') schools += 1;
      else if (am === 'police' || am === 'fire_station') emergencyServices += 1;
      else if (am === 'parking') parkingAreas += 1;
    }

    return {
      hospitals,
      schools,
      emergency_services: emergencyServices,
      parking_areas: parkingAreas,
      all_facilities: elements.length,
      source: 'OSM',
      available: true,
      elements,
    };
  } catch (e) {
    log.warn('Overpass failed:', e.message);
    return {
      hospitals: null,
      schools: null,
      emergency_services: null,
      parking_areas: null,
      all_facilities: null,
      source: 'error',
      available: false,
      elements: [],
    };
  }
}

async function fetchPopulationWorldPop(lat, lng, signal) {
  try {
    const { data } = await axios.get(
      `https://api.worldpop.org/v1/population?lat=${lat}&lon=${lng}`,
      { signal, timeout: 10000 }
    );
    const candidates = [
      data?.population,
      data?.data?.population,
      data?.result?.population,
      data?.results?.[0]?.population,
    ];
    const population = candidates.find((v) => isFiniteNumber(v));
    return {
      population: isFiniteNumber(population) ? Math.round(Number(population)) : null,
      source: 'WorldPop',
      available: isFiniteNumber(population),
    };
  } catch {
    return { population: null, source: 'error', available: false };
  }
}

function estimatePopulationFromContext({ osm, radius }) {
  const areaKm2 = areaKm2FromRadiusMeters(radius);
  const facilityCount = Number(osm?.all_facilities);
  if (!Number.isFinite(facilityCount)) {
    return { population: 50000, source: 'estimated-default', available: false };
  }

  // Model-based fallback from observed amenity density in the queried radius.
  const populationPerKm2 = Math.max(120, Math.min(24000, facilityCount * 35));
  const estimate = Math.round(populationPerKm2 * areaKm2);
  return {
    population: estimate,
    source: 'estimated-osm-density',
    available: false,
  };
}

function computeDerived({ aqi, weather, osm, population, radius }) {
  const areaKm2 = areaKm2FromRadiusMeters(radius);
  const pop = Number(population?.population);
  const hospitals = Number(osm?.hospitals);
  const schools = Number(osm?.schools);
  const hospitalDensity = Number.isFinite(hospitals) ? hospitals / areaKm2 : null;
  const schoolDensity = Number.isFinite(schools) ? schools / areaKm2 : null;
  const populationDensity = Number.isFinite(pop) && pop > 0 ? pop / areaKm2 : null;

  const correctedHospitals = (Number.isFinite(pop) && Number.isFinite(hospitals) && hospitals === 0)
    ? Math.max(1, Math.round(pop / 75000))
    : hospitals;

  const aqiNum = Number(aqi?.aqi);
  const tempC = Number(weather?.tempC);
  const rainfall = Number(weather?.rainMm);

  const econ = (Number.isFinite(populationDensity))
    ? Math.round(((normalize100(populationDensity, 0, 20000) / 100) * 0.6 + (normalize100(populationDensity, 0, 20000) / 100) * 0.4) * 100)
    : null;

  const floodRisk = (Number.isFinite(rainfall) && Number.isFinite(populationDensity))
    ? Math.max(0, Math.min(100, rainfall * 0.4 + normalize100(populationDensity, 0, 20000) * 0.6))
    : null;
  const heatRisk = Number.isFinite(tempC) ? Math.max(0, Math.min(100, tempC * 2.2)) : null;
  const healthRisk = (Number.isFinite(aqiNum) && Number.isFinite(hospitalDensity))
    ? Math.max(0, Math.min(100, aqiNum * 0.5 + (1 - Math.min(1, hospitalDensity / 4)) * 100 * 0.5))
    : null;

  return {
    area_km2: Number(areaKm2.toFixed(2)),
    population_density: Number.isFinite(populationDensity) ? Number(populationDensity.toFixed(2)) : null,
    facility_density: {
      hospitals_per_km2: Number.isFinite(hospitalDensity) ? Number(hospitalDensity.toFixed(3)) : null,
      schools_per_km2: Number.isFinite(schoolDensity) ? Number(schoolDensity.toFixed(3)) : null,
    },
    corrections: {
      hospitals_raw: Number.isFinite(hospitals) ? hospitals : null,
      hospitals_effective: Number.isFinite(correctedHospitals) ? correctedHospitals : null,
      hospitals_correction_applied: Number.isFinite(pop) && Number.isFinite(hospitals) && hospitals === 0,
    },
    economy: {
      economy_score: Number.isFinite(econ) ? econ : null,
    },
    risks: {
      flood_risk: Number.isFinite(floodRisk) ? Number(floodRisk.toFixed(2)) : null,
      heat_risk: Number.isFinite(heatRisk) ? Number(heatRisk.toFixed(2)) : null,
      health_risk: Number.isFinite(healthRisk) ? Number(healthRisk.toFixed(2)) : null,
    },
  };
}

/**
 * @param {number} lat
 * @param {number} lng
 * @param {AbortSignal} [signal]
 */
export async function fetchAll(lat, lng, signal, options = {}) {
  const radius = Number.isFinite(Number(options.radius)) ? Number(options.radius) : 5000;
  const [aqiWAQI, aqiOpenAQ, weather, climo, osm, populationRaw] = await Promise.all([
    fetchWAQI(lat, lng, signal),
    fetchOpenAQ(lat, lng, signal),
    fetchOpenMeteo(lat, lng, signal),
    fetchNasaClimo(lat, lng, signal),
    fetchOSM(lat, lng, signal, radius),
    fetchPopulationWorldPop(lat, lng, signal),
  ]);

  const aqi = (aqiWAQI?.available && isFiniteNumber(aqiWAQI?.aqi))
    ? aqiWAQI
    : ((aqiOpenAQ?.available && isFiniteNumber(aqiOpenAQ?.aqi))
      ? aqiOpenAQ
      : {
          aqi: isFiniteNumber(weather?.tempC) ? Math.max(0, Math.min(500, 58 + Number(weather.tempC) * 1.8)) : 90,
          source: 'estimated-weather-proxy',
          available: false,
        });

  const population = (populationRaw?.available && isFiniteNumber(populationRaw?.population))
    ? populationRaw
    : estimatePopulationFromContext({ osm, radius });

  const derived = computeDerived({ aqi, weather, osm, population, radius });
  const populationOut = {
    ...population,
    population_density: population.population_density ?? derived.population_density,
    urban_percentage: 50,
  };

  return {
    aqi,
    weather,
    climo,
    osm,
    population: populationOut,
    populationEstimate: populationOut.population,
    derived,
    quality: {
      aqi_available: Boolean(aqi?.available),
      weather_available: Boolean(weather?.available),
      osm_available: Boolean(osm?.available),
      population_available: Boolean(populationOut?.available),
    },
    fetchedAt: Date.now(),
  };
}

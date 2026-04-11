/**
 * Data Service
 * Fetches and aggregates data from multiple real-world APIs
 */

import axios from 'axios';
import NodeCache from 'node-cache';

const dataCache = new NodeCache({ stdTTL: 600 }); // 10 minutes

// Utility to safely fetch with timeout
const fetchWithTimeout = async (url, options = {}, timeout = 10000) => {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeout);

  try {
    const response = await axios({
      ...options,
      url,
      signal: controller.signal,
      timeout: timeout
    });
    clearTimeout(timeoutId);
    return response.data;
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
};

// Anti-NaN utility
const safe = (val, fallback = 0) => {
  return (val === null || val === undefined || isNaN(val)) ? fallback : val;
};

/**
 * Fetch AQI (Air Quality Index)
 */
export const fetchAQI = async (lat, lng) => {
  try {
    // Try WAQI first (if token available)
    const token = process.env.WAQI_TOKEN;
    if (token) {
      const data = await fetchWithTimeout(
        `https://api.waqi.info/feed/geo:${lat};${lng}/?token=${token}`,
        { timeout: 8000 }
      );
      if (data.status === 'ok' && data.data) {
        return {
          aqi: safe(data.data.aqi, 100),
          pm25: safe(data.data.iaqi?.pm25?.v, 30),
          pm10: safe(data.data.iaqi?.pm10?.v, 50),
          no2: safe(data.data.iaqi?.no2?.v, 50),
          o3: safe(data.data.iaqi?.o3?.v, 80),
          source: 'WAQI'
        };
      }
    }

    // Fallback: use OpenAQ
    const data = await fetchWithTimeout(
      `https://api.openaq.org/v3/locations?coordinates=${lat},${lng}&limit=1&radius=50000`,
      { timeout: 8000 }
    );

    if (data.results?.[0]) {
      const measurements = data.results[0].measurements || [];
      const pm25 = measurements.find(m => m.parameter === 'pm25')?.lastValue?.value || 30;
      const aqi = Math.min(100, Math.max(10, (pm25 / 50) * 100));

      return {
        aqi: safe(aqi, 100),
        pm25: safe(pm25, 30),
        source: 'OpenAQ'
      };
    }

    return { aqi: 100, pm25: 30, source: 'default' };
  } catch (err) {
    console.warn('AQI fetch error:', err.message);
    return { aqi: 100, pm25: 30, source: 'error' };
  }
};

/**
 * Fetch Weather Data
 */
export const fetchWeather = async (lat, lng) => {
  try {
    // Using Open-Meteo (free, no key required)
    const data = await fetchWithTimeout(
      `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m&timezone=auto`,
      { timeout: 8000 }
    );

    if (data.current) {
      return {
        temperature: safe(data.current.temperature_2m, 25),
        humidity: safe(data.current.relative_humidity_2m, 55),
        wind_speed: safe(data.current.wind_speed_10m, 5),
        weather_code: safe(data.current.weather_code, 0),
        source: 'OpenMeteo'
      };
    }

    return { temperature: 25, humidity: 55, wind_speed: 5, weather_code: 0, source: 'default' };
  } catch (err) {
    console.warn('Weather fetch error:', err.message);
    return { temperature: 25, humidity: 55, wind_speed: 5, weather_code: 0, source: 'error' };
  }
};

/**
 * Fetch OpenStreetMap Infrastructure
 */
export const fetchOSM = async (lat, lng, radius = 5000) => {
  try {
    const radiusKm = radius / 1000;
    const query = `
      [out:json];
      (
        node["amenity"="hospital"](around:${radius},${lat},${lng});
        node["amenity"="school"](around:${radius},${lat},${lng});
        node["amenity"="police"](around:${radius},${lat},${lng});
        node["amenity"="fire_station"](around:${radius},${lat},${lng});
        node["amenity"="parking"](around:${radius},${lat},${lng});
        way["highway"="primary"](around:${radius},${lat},${lng});
        way["highway"="secondary"](around:${radius},${lat},${lng});
      );
      out center;
    `;

    const data = await fetchWithTimeout(
      'https://overpass-api.de/api/interpreter',
      {
        method: 'POST',
        data: query,
        headers: { 'Content-Type': 'text/plain' }
      },
      15000
    );

    const categorize = (element) => {
      const tags = element.tags || {};
      const amenity = tags.amenity;
      const highway = tags.highway;

      if (amenity === 'hospital') return 'healthcare';
      if (amenity === 'school') return 'education';
      if (amenity === 'police' || amenity === 'fire_station') return 'emergency';
      if (amenity === 'parking') return 'transport';
      if (highway) return 'roads';
      return 'other';
    };

    const facilities = {
      healthcare: [],
      education: [],
      emergency: [],
      transport: [],
      roads: [],
      other: []
    };

    if (data.elements) {
      data.elements.forEach(el => {
        const category = categorize(el);
        facilities[category].push({
          id: el.id,
          lat: el.lat || el.center?.lat,
          lng: el.lon || el.center?.lon,
          name: el.tags?.name || 'Unnamed'
        });
      });
    }

    return {
      hospitals: facilities.healthcare.length,
      schools: facilities.education.length,
      emergency_services: facilities.emergency.length,
      parking_areas: facilities.transport.length,
      roads: facilities.roads.length,
      all_facilities: data.elements?.length || 0,
      source: 'OSM'
    };
  } catch (err) {
    console.warn('OSM fetch error:', err.message);
    return {
      hospitals: 0,
      schools: 0,
      emergency_services: 0,
      parking_areas: 0,
      roads: 0,
      all_facilities: 0,
      source: 'error'
    };
  }
};

/**
 * Fetch Population Data (World Bank / approximation)
 */
export const fetchPopulationData = async (lat, lng) => {
  try {
    // Using approximation based on latitude zone
    // In production: integrate WorldBank API or Google Places Population API
    const populationByLatitude = {
      60: 5000,   // Arctic
      45: 50000,  // Northern regions
      30: 100000, // Mid-latitude
      0: 80000,   // Equator
      '-30': 100000,
      '-45': 30000
    };

    const basePopulation = Object.entries(populationByLatitude)
      .map(([latKey, pop]) => ({ lat: parseInt(latKey), pop }))
      .sort((a, b) => Math.abs(lat - a.lat) - Math.abs(lat - b.lat))[0]?.pop || 50000;

    // Add noise based on longitude for variation
    const variation = 0.8 + (Math.abs(lng % 1) * 0.4);

    return {
      population: Math.floor(basePopulation * variation),
      population_density: Math.floor((basePopulation * variation) / 100),
      urban_percentage: Math.min(95, Math.max(20, (Math.abs(lat % 30) / 30) * 100)),
      source: 'estimated'
    };
  } catch (err) {
    console.warn('Population data fetch error:', err.message);
    return {
      population: 50000,
      population_density: 500,
      urban_percentage: 50,
      source: 'error'
    };
  }
};

/**
 * Fetch all data in parallel
 */
export const fetchAll = async (lat, lng, options = {}) => {
  const cacheKey = `data_${Math.round(lat * 100)}_${Math.round(lng * 100)}`;
  const cached = dataCache.get(cacheKey);
  if (cached && !options.skipCache) return cached;

  try {
    const [aqi, weather, osm, population] = await Promise.all([
      fetchAQI(lat, lng),
      fetchWeather(lat, lng),
      fetchOSM(lat, lng, options.osmRadius || 5000),
      fetchPopulationData(lat, lng)
    ]);

    const result = {
      location: { lat, lng },
      timestamp: new Date().toISOString(),
      aqi,
      weather,
      osm,
      population: population
    };

    dataCache.set(cacheKey, result);
    return result;
  } catch (err) {
    console.error('fetchAll error:', err.message);
    throw err;
  }
};

/**
 * Clear cache
 */
export const clearCache = (key = null) => {
  if (key) {
    dataCache.del(key);
  } else {
    dataCache.flushAll();
  }
};

export default {
  fetchAQI,
  fetchWeather,
  fetchOSM,
  fetchPopulationData,
  fetchAll,
  clearCache,
  safe
};

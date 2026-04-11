import { reverseGeocode } from '../services/geoService.js';
import { fetchAll } from '../services/dataService.js';
import { runIntelligence } from '../services/aiService.js';
import { generateInsightsLLM } from '../services/insightsService.js';
import { cacheGet, cacheSet, cacheKeyCity } from '../services/cacheService.js';
import { saveAnalysisSnapshot } from '../services/dbService.js';
import { safeNumber } from '../utils/safe.js';

export async function getCityData(req, res) {
  const lat = safeNumber(req.query.lat, NaN);
  const lng = safeNumber(req.query.lng, NaN);
  const radius = safeNumber(req.query.radius, 5000);

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return res.status(400).json({ error: 'lat and lng query params required' });
  }

  const key = `${cacheKeyCity(lat, lng)}:v2:r${Math.round(radius)}`;
  const cached = await cacheGet(key);
  if (cached) {
    return res.json({ ...cached, cached: true });
  }

  const ac = new AbortController();
  const to = setTimeout(() => ac.abort(), 55_000);
  const signal = ac.signal;

  try {
    const geo = await reverseGeocode(lat, lng, signal);
    const rawData = await fetchAll(lat, lng, signal, { radius });

    const intel = await runIntelligence(geo, rawData, signal);

    let insights = intel.insights;
    if (!insights) {
      insights = await generateInsightsLLM(
        { features: intel.features, scores: intel.scores, geo },
        signal
      );
    }

    const popEstimate = safeNumber(rawData?.population?.population, 50000);
    const hospitalsRaw = rawData?.osm?.hospitals;
    const schoolsRaw = rawData?.osm?.schools;
    const emergencyRaw = rawData?.osm?.emergency_services;

    const hospitalsEffective = Number.isFinite(Number(rawData?.derived?.corrections?.hospitals_effective))
      ? Number(rawData.derived.corrections.hospitals_effective)
      : (Number.isFinite(Number(hospitalsRaw)) ? Number(hospitalsRaw) : Math.max(1, Math.round(popEstimate / 75000)));
    const schoolsEffective = Number.isFinite(Number(schoolsRaw))
      ? Number(schoolsRaw)
      : Math.max(1, Math.round(popEstimate / 40000));
    const emergencyEffective = Number.isFinite(Number(emergencyRaw))
      ? Number(emergencyRaw)
      : Math.max(1, Math.round(popEstimate / 100000));

    const payload = {
      status: 'success',
      location: {
        coordinates: [lat, lng],
        city: geo.city || 'Unknown',
        district: geo.district || '',
        state: geo.state || '',
        country: geo.country || '',
        address: geo.raw?.address || {},
      },
      data: {
        aqi: safeNumber(rawData?.aqi?.aqi, 90),
        weather: {
          temperature: safeNumber(rawData?.weather?.tempC, 28),
          humidity: safeNumber(rawData?.weather?.humidity, 50),
          wind_speed: safeNumber(rawData?.weather?.wind_speed, 4),
          rainfall_mm: safeNumber(rawData?.weather?.rainMm, 0),
          rain_probability: safeNumber(rawData?.weather?.rain_probability, 0),
        },
        infrastructure: {
          hospitals: Number.isFinite(Number(hospitalsRaw)) ? Number(hospitalsRaw) : hospitalsEffective,
          hospitals_effective: hospitalsEffective,
          hospitals_correction_applied: Boolean(rawData?.derived?.corrections?.hospitals_correction_applied) || !Number.isFinite(Number(hospitalsRaw)),
          schools: schoolsEffective,
          emergency_services: emergencyEffective,
          parking_areas: safeNumber(rawData?.osm?.parking_areas, 0),
        },
        population: {
          estimate: popEstimate,
          density: safeNumber(rawData?.population?.population_density, safeNumber(rawData?.derived?.population_density, 0)),
          urban_percentage: safeNumber(rawData?.population?.urban_percentage, 50),
        },
        derived: rawData?.derived || null,
      },
      geo,
      rawDataSummary: {
        aqi: safeNumber(rawData?.aqi?.aqi, 90),
        populationEstimate: rawData.populationEstimate,
        osmCount: rawData?.osm?.all_facilities ?? (rawData?.osm?.elements?.length ?? 0),
        hasClimo: rawData.climo?.tAvgC != null,
      },
      features: intel.features,
      scores: intel.scores,
      insights: insights || 'LLM not configured — use scores and features client-side.',
      predictions: intel.predictions,
      source: intel.source,
      metadata: {
        timestamp: new Date().toISOString(),
        data_sources: {
          aqi: rawData?.aqi?.source || 'unknown',
          weather: rawData?.weather?.source || 'unknown',
          infrastructure: rawData?.osm?.source || 'unknown',
          population: rawData?.population?.source || 'unknown',
        },
        availability: rawData?.quality || {},
      },
      cached: false,
    };

    await cacheSet(key, payload, Number(process.env.CACHE_TTL_SEC || 600));

    saveAnalysisSnapshot({
      lat,
      lng,
      placeName: geo.placeName,
      state: geo.state,
      features: intel.features,
      scores: intel.scores,
      predictions: intel.predictions,
      source: intel.source,
    }).catch(() => {});

    return res.json(payload);
  } catch (err) {
    return res.status(500).json({
      error: err.message || 'Internal error',
    });
  } finally {
    clearTimeout(to);
  }
}

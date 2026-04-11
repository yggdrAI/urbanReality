/**
 * City Controller
 * Main API handler that orchestrates data fetching, AI analysis, and response
 */

import geoService from '../services/geoService.js';
import dataService from '../services/dataService.js';
import aiService from '../services/aiService.js';

const safe = (val, fallback = 0) => {
  return (val === null || val === undefined || isNaN(val)) ? fallback : val;
};

/**
 * GET /api/city
 * Query parameters: lat, lng (optional: radius, include_predictions)
 */
export const getCityData = async (req, res) => {
  try {
    const { lat, lng, radius = 5000, include_predictions = true } = req.query;

    // Validate coordinates
    if (!lat || !lng) {
      return res.status(400).json({
        error: 'Missing required parameters: lat and lng',
        example: '/api/city?lat=28.7041&lng=77.1025'
      });
    }

    const latNum = parseFloat(lat);
    const lngNum = parseFloat(lng);
    const radiusNum = parseInt(radius, 10);

    geoService.validateCoordinates(latNum, lngNum);

    // 1. Reverse geocode
    console.log(`📍 Fetching data for ${latNum}, ${lngNum}`);
    const geo = await geoService.reverseGeocode(latNum, lngNum);

    // 2. Fetch all raw data in parallel
    console.log('🌐 Fetching real-world data...');
    const rawData = await dataService.fetchAll(latNum, lngNum, { osmRadius: radiusNum });

    // 3. Compute features
    console.log('🧠 Computing features...');
    const features = await aiService.computeFeatures(rawData);

    // 4. Compute scores
    console.log('📊 Computing scores...');
    const scores = await aiService.computeScores(features);

    // 5. Generate insights
    console.log('💡 Generating insights...');
    const insights = await aiService.generateInsights(features, scores, geo);

    // 6. Predict future (optional)
    let predictions = null;
    if (include_predictions === 'true' || include_predictions === true) {
      console.log('🔮 Generating predictions...');
      predictions = await aiService.predictFuture(features, 10);
    }

    // Construct response
    const response = {
      status: 'success',
      location: {
        coordinates: [latNum, lngNum],
        city: geo.city || 'Unknown',
        state: geo.state || '',
        country: geo.country || '',
        address: geo.address || {}
      },
      data: {
        aqi: safe(rawData?.aqi?.aqi, 100),
        weather: {
          temperature: safe(rawData?.weather?.temperature, 25),
          humidity: safe(rawData?.weather?.humidity, 55),
          wind_speed: safe(rawData?.weather?.wind_speed, 5)
        },
        infrastructure: {
          hospitals: safe(rawData?.osm?.hospitals, 0),
          schools: safe(rawData?.osm?.schools, 0),
          emergency_services: safe(rawData?.osm?.emergency_services, 0),
          parking_areas: safe(rawData?.osm?.parking_areas, 0)
        },
        population: {
          estimate: safe(rawData?.population?.population, 50000),
          density: safe(rawData?.population?.population_density, 500),
          urban_percentage: safe(rawData?.population?.urban_percentage, 50)
        }
      },
      features,
      scores,
      insights,
      predictions,
      metadata: {
        timestamp: new Date().toISOString(),
        data_sources: {
          aqi: rawData?.aqi?.source || 'unknown',
          weather: rawData?.weather?.source || 'unknown',
          infrastructure: rawData?.osm?.source || 'unknown',
          population: rawData?.population?.source || 'unknown'
        },
        grid_cell: geoService.getGridCell(latNum, lngNum),
        bbox: geoService.getBoundingBox(latNum, lngNum, radiusNum / 1000)
      }
    };

    return res.json(response);
  } catch (err) {
    console.error('❌ Error in getCityData:', err.message);
    return res.status(500).json({
      status: 'error',
      error: err.message,
      message: 'Failed to fetch city data. Please try again.'
    });
  }
};

/**
 * GET /api/city/search/:city
 * Search by city name
 */
export const searchCity = async (req, res) => {
  try {
    const { city } = req.params;

    if (!city || city.trim().length < 2) {
      return res.status(400).json({
        error: 'City name must be at least 2 characters'
      });
    }

    // In production: integrate Nominatim search or Google Places
    // For now, return error with guidance
    return res.status(501).json({
      status: 'not_implemented',
      message: 'City search endpoint coming soon',
      guidance: 'Use /api/city?lat=X&lng=Y with coordinates'
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};

/**
 * POST /api/city/compare
 * Compare multiple locations
 */
export const compareLocations = async (req, res) => {
  try {
    const { locations } = req.body;

    if (!locations || !Array.isArray(locations) || locations.length === 0) {
      return res.status(400).json({
        error: 'Request body must include locations array with {lat, lng} objects',
        example: { locations: [{ lat: 28.7041, lng: 77.1025 }, { lat: 13.0827, lng: 80.2707 }] }
      });
    }

    if (locations.length > 10) {
      return res.status(400).json({
        error: 'Maximum 10 locations per comparison'
      });
    }

    // Fetch data for all locations in parallel
    const results = await Promise.all(
      locations.map(({ lat, lng }) =>
        (async () => {
          try {
            const geo = await geoService.reverseGeocode(lat, lng);
            const rawData = await dataService.fetchAll(lat, lng);
            const features = await aiService.computeFeatures(rawData);
            const scores = await aiService.computeScores(features);

            return {
              location: { lat, lng, city: geo.city },
              scores,
              aqi: safe(rawData?.aqi?.aqi, 100)
            };
          } catch (err) {
            return {
              location: { lat, lng },
              error: err.message
            };
          }
        })()
      )
    );

    return res.json({
      status: 'success',
      results,
      best_livability: results.reduce((best, curr) =>
        (curr.scores?.livability || 0) > (best.scores?.livability || 0) ? curr : best
      )
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};

/**
 * POST /api/city/analyze-custom
 * Analyze with custom parameters
 */
export const analyzeCustom = async (req, res) => {
  try {
    const { lat, lng, custom_features = {} } = req.body;

    if (!lat || !lng) {
      return res.status(400).json({ error: 'lat and lng required' });
    }

    const geo = await geoService.reverseGeocode(lat, lng);
    const rawData = await dataService.fetchAll(lat, lng);

    // Merge custom features with computed ones
    const baseFeatures = await aiService.computeFeatures(rawData);
    const features = { ...baseFeatures, ...custom_features };

    const scores = await aiService.computeScores(features);
    const insights = await aiService.generateInsights(features, scores, geo);

    return res.json({
      status: 'success',
      location: geo,
      features,
      scores,
      insights
    });
  } catch (err) {
    return res.status(500).json({ error: err.message });
  }
};

/**
 * GET /api/city/health
 * Health check endpoint
 */
export const healthCheck = async (req, res) => {
  try {
    // Test a sample location
    const result = await dataService.fetchAll(0, 0, { skipCache: true });
    return res.json({
      status: 'healthy',
      services: {
        data_service: 'online',
        ai_service: 'online',
        aqi_source: result?.aqi?.source || 'unknown',
        weather_source: result?.weather?.source || 'unknown',
        osm_source: result?.osm?.source || 'unknown'
      },
      timestamp: new Date().toISOString()
    });
  } catch (err) {
    return res.status(503).json({
      status: 'unhealthy',
      error: err.message
    });
  }
};

export default {
  getCityData,
  searchCity,
  compareLocations,
  analyzeCustom,
  healthCheck
};

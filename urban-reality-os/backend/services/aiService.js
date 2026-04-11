/**
 * AI Service
 * Calls Python FastAPI backend for ML inference and integrates with OpenAI for insights
 */

import axios from 'axios';
import NodeCache from 'node-cache';

const aiCache = new NodeCache({ stdTTL: 1800 }); // 30 minutes

// Anti-NaN utility
const safe = (val, fallback = 0) => {
  return (val === null || val === undefined || isNaN(val)) ? fallback : val;
};

const PYTHON_AI_BASE = process.env.PYTHON_AI_HOST || 'http://localhost:8000';
const OPENAI_API_KEY = process.env.OPENAI_API_KEY;

/**
 * Call Python AI engine for feature computation
 */
export const computeFeatures = async (data) => {
  const cacheKey = `features_${JSON.stringify(data).split('').reduce((a, b) => ((a << 5) - a) + b.charCodeAt(0), 0)}`;
  const cached = aiCache.get(cacheKey);
  if (cached) return cached;

  try {
    const response = await axios.post(`${PYTHON_AI_BASE}/analyze`, {
      aqi: safe(data?.aqi?.aqi, 100),
      population: safe(data?.population?.population, 50000),
      hospitals: safe(data?.osm?.hospitals, 0),
      schools: safe(data?.osm?.schools, 0),
      temperature: safe(data?.weather?.temperature, 25),
      humidity: safe(data?.weather?.humidity, 55),
      wind_speed: safe(data?.weather?.wind_speed, 5),
      urban_percentage: safe(data?.population?.urban_percentage, 50)
    }, {
      timeout: 10000
    });

    const features = response.data?.features || {};
    aiCache.set(cacheKey, features);
    return features;
  } catch (err) {
    console.warn('Feature computation error:', err.message);
    // Return synthetic features if Python server unavailable
    return {
      population_density: safe(data?.population?.population_density, 500),
      hospital_density: data?.osm?.hospitals ? (safe(data.osm.hospitals, 0) / Math.max(1, safe(data?.population?.population, 50000))) * 10000 : 0,
      aqi_score: 100 - safe(data?.aqi?.aqi, 100),
      infrastructure_score: (safe(data?.osm?.hospitals, 0) + safe(data?.osm?.schools, 0)) * 10,
      environmental_quality: Math.max(0, 100 - safe(data?.aqi?.aqi, 100) - (safe(data?.weather?.humidity, 55) * 0.3)),
      livability_proxy: (100 - safe(data?.aqi?.aqi, 100)) * 0.4 + (safe(data?.osm?.hospitals, 0) ? 30 : 10) * 0.6
    };
  }
};

/**
 * Call Python AI engine for scoring
 */
export const computeScores = async (features) => {
  const cacheKey = `scores_${JSON.stringify(features).split('').reduce((a, b) => ((a << 5) - a) + b.charCodeAt(0), 0)}`;
  const cached = aiCache.get(cacheKey);
  if (cached) return cached;

  try {
    const response = await axios.post(`${PYTHON_AI_BASE}/score`, {
      features
    }, {
      timeout: 10000
    });

    const scores = response.data?.scores || {};
    aiCache.set(cacheKey, scores);
    return scores;
  } catch (err) {
    console.warn('Scoring error:', err.message);
    // Fallback scoring logic
    const normalize = (val, min = 0, max = 100) => {
      return Math.max(0, Math.min(100, ((val - min) / (max - min)) * 100));
    };

    return {
      healthcare: normalize(features.hospital_density || 0, 0, 5),
      environment: normalize(features.aqi_score || 0, 0, 100),
      infrastructure: normalize(features.infrastructure_score || 0, 0, 100),
      livability: normalize(features.livability_proxy || 50, 0, 100),
      economic_potential: Math.floor(Math.random() * 60 + 30),
      growth_probability: Math.min(100, (normalize(features.population_density || 0, 0, 10000)) * 0.5 + 25)
    };
  }
};

/**
 * Generate AI insights using OpenAI
 */
export const generateInsights = async (features, scores, location) => {
  const cacheKey = `insights_${JSON.stringify({ features, scores })
    .split('')
    .reduce((a, b) => ((a << 5) - a) + b.charCodeAt(0), 0)}`;
  const cached = aiCache.get(cacheKey);
  if (cached) return cached;

  if (!OPENAI_API_KEY) {
    return generateSyntheticInsights(features, scores, location);
  }

  try {
    const prompt = `
You are an urban planning AI analyst. Analyze the following city metrics and provide concise, actionable insights.

**Location:** ${location?.city || 'Unknown City'}, ${location?.state || ''}

**Metrics:**
- Livability Score: ${scores?.livability || 50}/100
- Healthcare Index: ${scores?.healthcare || 40}/100
- Environmental Quality: ${scores?.environment || 50}/100
- Infrastructure Score: ${scores?.infrastructure || 60}/100
- Population Density: ${features?.population_density || 0} people/area
- Current AQI: ${features?.aqi || 100}

**Task:** Provide 3 key insights, 2 risks, and 2 recommendations. Be specific and data-driven. Format as JSON.

Return ONLY valid JSON with keys: "insights" (array of 3 strings), "risks" (array of 2 strings), "recommendations" (array of 2 strings).
    `;

    const response = await axios.post('https://api.openai.com/v1/chat/completions', {
      model: 'gpt-4o-mini',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.7,
      max_tokens: 500
    }, {
      headers: { Authorization: `Bearer ${OPENAI_API_KEY}` },
      timeout: 15000
    });

    const content = response.data?.choices?.[0]?.message?.content || '{}';
    
    try {
      const insights = JSON.parse(content);
      aiCache.set(cacheKey, insights);
      return insights;
    } catch (parseErr) {
      console.warn('LLM JSON parse error, using synthetic');
      return generateSyntheticInsights(features, scores, location);
    }
  } catch (err) {
    console.warn('OpenAI API error:', err.message);
    return generateSyntheticInsights(features, scores, location);
  }
};

/**
 * Generate synthetic insights (fallback)
 */
const generateSyntheticInsights = (features, scores, location) => {
  const city = location?.city || 'This location';
  const livability = scores?.livability || 50;
  
  return {
    insights: [
      `${city} shows a livability score of ${livability}/100, indicating ${livability > 70 ? 'strong' : 'moderate'} quality of life.`,
      `Healthcare infrastructure with ${features?.hospital_density?.toFixed(2) || 0} hospitals per 10k area suggests ${features?.hospital_density > 1 ? 'adequate' : 'limited'} medical access.`,
      `Current environmental conditions (AQI: ${features?.aqi || 'N/A'}) indicate ${features?.aqi > 150 ? 'poor' : features?.aqi > 100 ? 'moderate' : 'good'} air quality.`
    ],
    risks: [
      `${features?.aqi > 150 ? 'Poor air quality poses health risks' : 'Air quality meets standards'} for residents.`,
      `${features?.population_density > 5000 ? 'High population density may strain infrastructure' : 'Population density is manageable'}.`
    ],
    recommendations: [
      `Focus on ${scores?.environment < 60 ? 'environmental improvement initiatives' : 'maintaining current standards'}.`,
      `Consider ${scores?.healthcare < 60 ? 'expanding healthcare facilities' : 'optimizing existing healthcare services'}.`
    ]
  };
};

/**
 * Predict future city growth
 */
export const predictFuture = async (features, years = 10) => {
  const cacheKey = `prediction_${JSON.stringify(features)}_${years}`;
  const cached = aiCache.get(cacheKey);
  if (cached) return cached;

  try {
    const response = await axios.post(`${PYTHON_AI_BASE}/predict`, {
      features,
      years
    }, {
      timeout: 10000
    });

    const predictions = response.data?.predictions || {};
    aiCache.set(cacheKey, predictions);
    return predictions;
  } catch (err) {
    console.warn('Prediction error:', err.message);
    // Fallback prediction
    const basePopulation = features?.population_density || 50000;
    const growthRate = 0.025; // 2.5% annually

    const predictions = {};
    for (let i = 1; i <= Math.min(years, 10); i++) {
      predictions[`year_${2024 + i}`] = {
        population: Math.floor(basePopulation * Math.pow(1 + growthRate, i)),
        density_increase: (Math.pow(1 + growthRate, i) - 1) * 100
      };
    }

    return predictions;
  }
};

/**
 * Clear AI cache
 */
export const clearCache = (key = null) => {
  if (key) {
    aiCache.del(key);
  } else {
    aiCache.flushAll();
  }
};

export default {
  computeFeatures,
  computeScores,
  generateInsights,
  predictFuture,
  clearCache,
  safe
};

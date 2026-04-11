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

  if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
    return res.status(400).json({ error: 'lat and lng query params required' });
  }

  const key = cacheKeyCity(lat, lng);
  const cached = await cacheGet(key);
  if (cached) {
    return res.json({ ...cached, cached: true });
  }

  const ac = new AbortController();
  const to = setTimeout(() => ac.abort(), 55_000);
  const signal = ac.signal;

  try {
    const geo = await reverseGeocode(lat, lng, signal);
    const rawData = await fetchAll(lat, lng, signal);

    const intel = await runIntelligence(geo, rawData, signal);

    let insights = intel.insights;
    if (!insights) {
      insights = await generateInsightsLLM(
        { features: intel.features, scores: intel.scores, geo },
        signal
      );
    }

    const payload = {
      geo,
      rawDataSummary: {
        aqi: rawData.aqi,
        populationEstimate: rawData.populationEstimate,
        osmCount: rawData.osm?.length ?? 0,
        hasClimo: rawData.climo?.tAvgC != null,
      },
      features: intel.features,
      scores: intel.scores,
      insights: insights || 'LLM not configured — use scores and features client-side.',
      predictions: intel.predictions,
      source: intel.source,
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

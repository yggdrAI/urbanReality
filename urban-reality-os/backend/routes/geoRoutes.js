import express from 'express';
import { runSpatialQuery } from '../services/geoService.js';

const router = express.Router();

router.post('/query', async (req, res) => {
  try {
    const { type, payload } = req.body || {};
    if (!type) {
      return res.status(400).json({ error: 'Query type is required' });
    }

    const results = await runSpatialQuery(type, payload || {});
    return res.status(200).json({ type, count: Array.isArray(results) ? results.length : 1, results });
  } catch (err) {
    console.error('[geoRoutes] spatial query failed:', err.message);
    return res.status(500).json({ error: err.message || 'Spatial query failed' });
  }
});

router.get('/health', (_req, res) => {
  res.status(200).json({ ok: true, service: 'geo', postgis: true });
});

export default router;

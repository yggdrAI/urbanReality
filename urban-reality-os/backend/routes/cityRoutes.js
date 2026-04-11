/**
 * City Routes
 * API endpoints for urban intelligence data
 */

import { Router } from 'express';
import * as cityController from '../controllers/cityController.js';

const router = Router();

/**
 * Main endpoint: Get comprehensive city data
 * GET /api/city?lat=X&lng=Y&radius=5000&include_predictions=true
 */
router.get('/', cityController.getCityData);

/**
 * Health check
 * GET /api/city/health
 */
router.get('/health', cityController.healthCheck);

/**
 * Search by city name (future implementation)
 * GET /api/city/search/:city
 */
router.get('/search/:city', cityController.searchCity);

/**
 * Compare multiple locations
 * POST /api/city/compare
 * Body: { locations: [{ lat, lng }, ...] }
 */
router.post('/compare', cityController.compareLocations);

/**
 * Analyze with custom parameters
 * POST /api/city/analyze-custom
 * Body: { lat, lng, custom_features: {...} }
 */
router.post('/analyze-custom', cityController.analyzeCustom);

export default router;

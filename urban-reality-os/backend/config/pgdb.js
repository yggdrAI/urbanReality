/**
 * PostgreSQL Database Connection
 * Handles connection pooling and query execution
 */

import pg from 'pg';
import dotenv from 'dotenv';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.join(__dirname, '../../.env') });

const { Pool } = pg;

const pool = new Pool({
  user: process.env.DB_USER || 'postgres',
  host: process.env.DB_HOST || 'localhost',
  database: process.env.DB_NAME || 'urban_intelligence',
  password: process.env.DB_PASSWORD || 'password',
  port: process.env.DB_PORT || 5432,
  max: 20,
  idleTimeoutMillis: 30000,
  connectionTimeoutMillis: 2000,
});

pool.on('error', (err, client) => {
  console.error('Unexpected error on idle client', err);
});

/**
 * Query helper with error handling
 */
export const query = async (text, params = []) => {
  try {
    const result = await pool.query(text, params);
    return result;
  } catch (err) {
    console.error('Database query error:', err.message);
    throw err;
  }
};

/**
 * Get a client for transactions
 */
export const getClient = async () => {
  return await pool.connect();
};

/**
 * Insert location
 */
export const insertLocation = async (data) => {
  const { name, latitude, longitude, country, state_province, city, grid_cell_id } = data;
  const result = await query(
    `INSERT INTO locations (name, latitude, longitude, geom, country, state_province, city, grid_cell_id)
     VALUES ($1, $2, $3, ST_SetSRID(ST_MakePoint($3, $2), 4326), $4, $5, $6, $7)
     RETURNING id`,
    [name, latitude, longitude, country, state_province, city, grid_cell_id]
  );
  return result.rows[0];
};

/**
 * Insert city metrics
 */
export const insertMetrics = async (locationId, data) => {
  const {
    aqi, pm25, temperature, humidity, wind_speed,
    hospitals, schools, emergency_services, parking_areas,
    population_estimate, population_density, urban_percentage,
    hospital_density, education_index, environmental_quality, climate_stress,
    infrastructure_index, livability_baseline,
    healthcare_score, environment_score, infrastructure_score, livability_score,
    economic_potential, growth_probability, resilience_score, overall_score,
    data_sources, confidence_level
  } = data;

  const result = await query(
    `INSERT INTO city_metrics (
      location_id, timestamp, aqi, pm25, temperature, humidity, wind_speed,
      hospitals, schools, emergency_services, parking_areas, 
      population_estimate, population_density, urban_percentage,
      hospital_density, education_index, environmental_quality, climate_stress,
      infrastructure_index, livability_baseline,
      healthcare_score, environment_score, infrastructure_score, livability_score,
      economic_potential, growth_probability, resilience_score, overall_score,
      data_sources, confidence_level
    ) VALUES (
      $1, CURRENT_TIMESTAMP, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
      $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29
    ) RETURNING id`,
    [
      locationId, aqi, pm25, temperature, humidity, wind_speed,
      hospitals, schools, emergency_services, parking_areas,
      population_estimate, population_density, urban_percentage,
      hospital_density, education_index, environmental_quality, climate_stress,
      infrastructure_index, livability_baseline,
      healthcare_score, environment_score, infrastructure_score, livability_score,
      economic_potential, growth_probability, resilience_score, overall_score,
      data_sources, confidence_level
    ]
  );
  return result.rows[0];
};

/**
 * Get latest metrics for location
 */
export const getLatestMetrics = async (locationId) => {
  const result = await query(
    `SELECT * FROM city_metrics 
     WHERE location_id = $1 
     ORDER BY timestamp DESC 
     LIMIT 1`,
    [locationId]
  );
  return result.rows[0];
};

/**
 * Get metrics history for location
 */
export const getMetricsHistory = async (locationId, days = 30) => {
  const result = await query(
    `SELECT * FROM city_metrics 
     WHERE location_id = $1 
     AND timestamp >= NOW() - INTERVAL '${days} days'
     ORDER BY timestamp DESC`,
    [locationId]
  );
  return result.rows;
};

/**
 * Find locations in bounding box
 */
export const getLocationsInBBox = async (north, south, east, west) => {
  const result = await query(
    `SELECT *, ST_Y(geom) as lat, ST_X(geom) as lng
     FROM locations
     WHERE latitude >= $1 AND latitude <= $2
     AND longitude >= $3 AND longitude <= $4
     LIMIT 100`,
    [south, north, west, east]
  );
  return result.rows;
};

/**
 * Find nearest locations
 */
export const getNearestLocations = async (latitude, longitude, radiusKm = 50, limit = 10) => {
  const result = await query(
    `SELECT *, 
            ST_Y(geom) as lat, 
            ST_X(geom) as lng,
            ST_Distance(geom, ST_SetSRID(ST_MakePoint($2, $1), 4326)) * 111 as distance_km
     FROM locations
     WHERE ST_DWithin(geom, ST_SetSRID(ST_MakePoint($2, $1), 4326), $3 / 111.0)
     ORDER BY geom <-> ST_SetSRID(ST_MakePoint($2, $1), 4326)
     LIMIT $4`,
    [latitude, longitude, radiusKm, limit]
  );
  return result.rows;
};

/**
 * Search locations
 */
export const searchLocations = async (query_str, limit = 20) => {
  const result = await query(
    `SELECT *, ST_Y(geom) as lat, ST_X(geom) as lng
     FROM locations
     WHERE city ILIKE $1 OR name ILIKE $1 OR state_province ILIKE $1
     LIMIT $2`,
    [`%${query_str}%`, limit]
  );
  return result.rows;
};

/**
 * Insert prediction
 */
export const insertPrediction = async (locationId, data) => {
  const {
    forecast_year, scenario,
    predicted_population, population_growth_rate, density_increase_pct,
    hospitals_needed, schools_needed, parking_spaces_needed, water_capacity_mld, power_capacity_mw, buses_needed,
    environmental_pressure, residual_environmental_quality,
    gdp_growth_index, fiscal_capacity, investment_attractiveness
  } = data;

  const result = await query(
    `INSERT INTO predictions (
      location_id, forecast_year, scenario,
      predicted_population, population_growth_rate, density_increase_pct,
      hospitals_needed, schools_needed, parking_spaces_needed, water_capacity_mld, power_capacity_mw, buses_needed,
      environmental_pressure, residual_environmental_quality,
      gdp_growth_index, fiscal_capacity, investment_attractiveness
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17)
    RETURNING id`,
    [
      locationId, forecast_year, scenario,
      predicted_population, population_growth_rate, density_increase_pct,
      hospitals_needed, schools_needed, parking_spaces_needed, water_capacity_mld, power_capacity_mw, buses_needed,
      environmental_pressure, residual_environmental_quality,
      gdp_growth_index, fiscal_capacity, investment_attractiveness
    ]
  );
  return result.rows[0];
};

/**
 * Get predictions for location
 */
export const getPredictions = async (locationId, scenario = null) => {
  let query_text = `SELECT * FROM predictions 
                    WHERE location_id = $1`;
  let params = [locationId];

  if (scenario) {
    query_text += ` AND scenario = $2`;
    params.push(scenario);
  }

  query_text += ` ORDER BY forecast_year ASC`;

  const result = await query(query_text, params);
  return result.rows;
};

/**
 * Save analysis report
 */
export const saveAnalysisReport = async (locationId, data) => {
  const { title, description, features, scores, insights, recommendations, is_public } = data;

  const result = await query(
    `INSERT INTO analysis_reports (location_id, title, description, features, scores, insights, recommendations, is_public)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING id`,
    [locationId, title, description, JSON.stringify(features), JSON.stringify(scores), JSON.stringify(insights), JSON.stringify(recommendations), is_public || false]
  );
  return result.rows[0];
};

/**
 * Get analysis reports
 */
export const getAnalysisReports = async (locationId) => {
  const result = await query(
    `SELECT id, title, description, created_at, is_public FROM analysis_reports
     WHERE location_id = $1
     ORDER BY created_at DESC`,
    [locationId]
  );
  return result.rows;
};

/**
 * Log event
 */
export const logEvent = async (eventType, locationId, details) => {
  await query(
    `INSERT INTO audit_log (event_type, location_id, details)
     VALUES ($1, $2, $3)`,
    [eventType, locationId, JSON.stringify(details)]
  );
};

/**
 * Get database statistics
 */
export const getDatabaseStats = async () => {
  const result = await query(`
    SELECT
      (SELECT COUNT(*) FROM locations) as total_locations,
      (SELECT COUNT(*) FROM city_metrics) as total_metrics,
      (SELECT COUNT(*) FROM predictions) as total_predictions,
      (SELECT MAX(timestamp) FROM city_metrics) as latest_update
  `);
  return result.rows[0];
};

/**
 * Close pool (use on app shutdown)
 */
export const closePool = async () => {
  await pool.end();
  console.log('Database pool closed');
};

export default { query, getClient, insertLocation, insertMetrics, getLatestMetrics, getNearestLocations, closePool };

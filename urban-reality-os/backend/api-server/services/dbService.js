import pg from 'pg';
import { safeNumber } from '../utils/safe.js';
import { createLogger } from './logger.js';

const log = createLogger('db');

const { Pool } = pg;
/** @type {pg.Pool | null | false} */
let pool = null;

function getPool() {
  if (pool === false) return null;
  if (pool) return pool;
  const conn = process.env.DATABASE_URL;
  if (!conn) {
    pool = false;
    return null;
  }
  try {
    pool = new Pool({ connectionString: conn, max: 6, idleTimeoutMillis: 30_000 });
    return pool;
  } catch (e) {
    log.warn('PG pool failed:', e.message);
    pool = false;
    return null;
  }
}

/**
 * Persist a snapshot (non-blocking best-effort).
 * @param {object} row
 */
export async function saveAnalysisSnapshot(row) {
  const p = getPool();
  if (!p) return;

  const q = `
    INSERT INTO analysis_snapshots (lat, lng, place_name, state, features, scores, predictions, source)
    VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7::jsonb, $8)
  `;
  try {
    await p.query(q, [
      safeNumber(row.lat),
      safeNumber(row.lng),
      row.placeName || null,
      row.state || null,
      JSON.stringify(row.features || {}),
      JSON.stringify(row.scores || {}),
      JSON.stringify(row.predictions || []),
      row.source || 'unknown',
    ]);
  } catch (e) {
    log.warn('Insert snapshot failed:', e.message);
  }
}

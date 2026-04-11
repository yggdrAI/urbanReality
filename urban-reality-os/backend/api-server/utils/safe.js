/**
 * @param {unknown} val
 * @param {number} fallback
 * @returns {number}
 */
export function safeNumber(val, fallback = 0) {
  if (val === null || val === undefined) return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * @param {unknown} val
 * @param {string} fallback
 * @returns {string}
 */
export function safeString(val, fallback = '') {
  if (val === null || val === undefined) return fallback;
  const s = String(val);
  return s.length ? s : fallback;
}

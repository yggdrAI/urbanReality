/**
 * India National AQI (CPCB) sub-index from particulate concentrations (µg/m³).
 * Breakpoints from CPCB's National Air Quality Index (2014). CPCB uses 24-hour
 * averages; applying them to an hourly or modelled value gives an estimate,
 * which callers must label as such.
 */
const BANDS = {
  pm25: [[0, 30, 0, 50], [31, 60, 51, 100], [61, 90, 101, 200], [91, 120, 201, 300], [121, 250, 301, 400], [251, 500, 401, 500]],
  pm10: [[0, 50, 0, 50], [51, 100, 51, 100], [101, 250, 101, 200], [251, 350, 201, 300], [351, 430, 301, 400], [431, 800, 401, 500]],
};

export function subIndex(pollutant, c) {
  const bands = BANDS[pollutant];
  if (!bands || !Number.isFinite(c) || c < 0) return null;
  const v = Math.round(c);
  for (const [lo, hi, ilo, ihi] of bands) {
    if (v <= hi) return Math.round(ilo + ((ihi - ilo) * (Math.max(v, lo) - lo)) / (hi - lo));
  }
  return 500;
}

/** AQI = the highest available sub-index. Returns null when nothing is known. */
export function indiaAqi({ pm25, pm10 } = {}) {
  const parts = [subIndex('pm25', pm25), subIndex('pm10', pm10)].filter((x) => x != null);
  return parts.length ? Math.max(...parts) : null;
}

// ================================================
// Rule-based actionable recommendations + merge with CityBrain
// ================================================

import { safeNumber, clamp100 } from '../utils/urbanIntelligence';

/**
 * @param {Record<string, unknown>} features
 * @param {{ id: string, priority: number, text: string }[]} [brainRecs]
 */
export function buildActionRecommendations(features, brainRecs = []) {
  const out = [];
  const h = safeNumber(features.hospitalDensity, 0);
  const green = safeNumber(features.greenCover, 0);
  const flood = safeNumber(features.floodRisk01, 0);
  const water = safeNumber(features.waterProximity, 0);
  const roads = safeNumber(features.roadDensity, 0);

  if (h < 1.0) {
    out.push({
      id: 'add-hospitals',
      priority: 1,
      icon: '🏥',
      text: `Healthcare access is thin (~${h.toFixed(2)} hospitals/100k). Target 2–3 new facilities within a 5 km catchment or mobile diagnostic hubs.`,
    });
  }
  if (green < 22) {
    out.push({
      id: 'green-cover',
      priority: 2,
      icon: '🌳',
      text: `Green cover is near ${green}%. Plan ~${clamp100(22 - green + 8)}% additional urban forest / bioswales to cut heat and stormwater peaks.`,
    });
  }
  if (flood > 0.55 || water > 0.55) {
    out.push({
      id: 'flood-barriers',
      priority: 1,
      icon: '🌊',
      text: 'Flood exposure is elevated — prioritize retention ponds, upgraded storm drains, and no-build buffers along water-adjacent parcels.',
    });
  }
  if (roads < 0.35) {
    out.push({
      id: 'roads',
      priority: 3,
      icon: '🚧',
      text: 'Road / civic-node density looks low for the modeled population — audit north/east periphery grid connectivity and last-mile access.',
    });
  }

  const seen = new Set(out.map((r) => r.id));
  for (const r of brainRecs) {
    if (!seen.has(r.id)) {
      out.push({ id: r.id, priority: safeNumber(r.priority, 5), icon: '•', text: r.text });
    }
  }

  out.sort((a, b) => a.priority - b.priority);
  return out.slice(0, 8);
}

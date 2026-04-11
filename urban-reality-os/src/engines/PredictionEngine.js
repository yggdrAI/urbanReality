// ================================================
// PredictionEngine — disaster trajectory hints for NASA / EONET layer
// (Separate from UrbanScenarioEngine — urban 2030/2040 forecasts.)
// ================================================

import { createLogger } from '../core/Logger';

const log = createLogger('PredictionEngine');

function hashDir(id) {
  const s = String(id ?? '0');
  let h = 0;
  for (let i = 0; i < s.length; i += 1) h = (h * 31 + s.charCodeAt(i)) % 6283;
  return (h / 6283) * Math.PI * 2;
}

const SPEED = {
  wildfires: 0.05,
  floods: 0.035,
  severeStorms: 0.12,
  volcanoes: 0.012,
  drought: 0.008,
};

const PredictionEngine = {
  async initialize() {
    log.info('PredictionEngine ready');
  },

  /**
   * @param {GeoJSON.Feature[]} disasters
   * @returns {{ points: GeoJSON.FeatureCollection, paths: GeoJSON.FeatureCollection }}
   */
  predictAll(disasters) {
    if (!Array.isArray(disasters) || disasters.length === 0) {
      return {
        points: { type: 'FeatureCollection', features: [] },
        paths: { type: 'FeatureCollection', features: [] },
      };
    }

    const pointFeatures = [];
    const lineFeatures = [];

    for (const f of disasters) {
      const [lng, lat] = f.geometry?.coordinates || [0, 0];
      const cat = f.properties?.category || 'unknown';
      const speed = SPEED[cat] ?? 0.04;
      const dir = hashDir(f.properties?.id);
      const steps = 6;
      const coords = [[lng, lat]];

      for (let i = 1; i <= steps; i += 1) {
        const nl = lng + Math.cos(dir) * speed * i * 0.12;
        const na = lat + Math.sin(dir) * speed * i * 0.12;
        coords.push([nl, na]);
        pointFeatures.push({
          type: 'Feature',
          geometry: { type: 'Point', coordinates: [nl, na] },
          properties: {
            step: i,
            category: cat,
            id: f.properties?.id,
            kind: 'prediction',
          },
        });
      }

      lineFeatures.push({
        type: 'Feature',
        geometry: { type: 'LineString', coordinates: coords },
        properties: { category: cat, id: f.properties?.id, kind: 'prediction-path' },
      });
    }

    return {
      points: { type: 'FeatureCollection', features: pointFeatures },
      paths: { type: 'FeatureCollection', features: lineFeatures },
    };
  },
};

export default PredictionEngine;

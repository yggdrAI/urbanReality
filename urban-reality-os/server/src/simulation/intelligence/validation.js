/**
 * Event validation. Replays the current flood model against an event's filed
 * rainfall and scores it against the event's observations.
 *
 * Nothing here changes the production model. A score is "validated for this
 * event" only when every acceptance criterion declared at registration is met.
 */
import { pointInGeometry, kmPerDegree } from './geo.js';
import { areaContains, rainfallAt } from './events.js';

export const FLOOD_MODEL_VERSION = 'Flood / drainage model v1 (rational method, screening drainage)';
export const FLOODED_DEFINITION = 'A zone is predicted flooded when modeled runoff exceeds modeled drain capacity (ponding above 0 mm).';
const CLOSURE_CAPACITY_MULT = 0.65;
const MAX_SAMPLES = 40000;

function bboxOf(fc) {
  let w = Infinity; let s = Infinity; let e = -Infinity; let n = -Infinity;
  const walk = (c) => {
    if (typeof c[0] === 'number') {
      w = Math.min(w, c[0]); e = Math.max(e, c[0]); s = Math.min(s, c[1]); n = Math.max(n, c[1]);
    } else c.forEach(walk);
  };
  for (const f of fc?.features || []) walk(f.geometry.coordinates);
  return { w, s, e, n };
}

function zoneTouchesArea(event, z) {
  if (areaContains(event, z.centroid)) return true;
  const ring = z.geometry?.coordinates?.[0] || [];
  return ring.some(([lng, lat]) => areaContains(event, { lng, lat }));
}

export function areaZones(model, event) {
  return model.zones.filter((z) => zoneTouchesArea(event, z));
}

function popWeighted(model, zones, key) {
  let s = 0; let p = 0;
  for (const z of zones) {
    const m = model.metrics(z.id);
    if (m?.[key] == null) continue;
    s += m[key] * m.population;
    p += m.population;
  }
  return p ? s / p : null;
}

/**
 * What the current model predicts for one replay hour, driven only by the
 * rainfall intensity filed for that hour. No rainfall filed → no prediction.
 */
export function predictAt(baseModel, event, hour) {
  const rain = rainfallAt(event, hour);
  if (!rain) {
    return { hour, available: false, reason: 'No rainfall observation was filed for this hour, so the model is not run.' };
  }
  const zones0 = areaZones(baseModel, event);
  if (!zones0.length) return { hour, available: false, reason: 'The event area does not overlap any analysis zone in this region.' };

  const dry = baseModel.clone();
  dry.env = { ...dry.env, designStormMmHr: 0 };
  dry.invalidate();

  const wet = baseModel.clone();
  wet.env = { ...wet.env, designStormMmHr: rain.mmHr };
  wet.invalidate();
  const ids = new Set(zones0.map((z) => z.id));
  const flooded = wet.zones.filter((z) => ids.has(z.id) && (wet.metrics(z.id)?.pondingMm || 0) > 0);
  const floodedIds = new Set(flooded.map((z) => z.id));
  const exposedPop = wet.zones.filter((z) => ids.has(z.id)).reduce((s, z) => s + (wet.metrics(z.id)?.floodExposedPop || 0), 0);
  const closed = new Set(flooded.flatMap((z) => z.corridors || []));

  for (const z of wet.zones) {
    if (floodedIds.has(z.id)) z.modifiers = { ...z.modifiers, closureCapacityMult: (z.modifiers.closureCapacityMult ?? 1) * CLOSURE_CAPACITY_MULT };
  }
  wet.invalidate();
  const inArea = (m) => m.zones.filter((z) => ids.has(z.id));
  const vcDry = popWeighted(dry, inArea(dry), 'vc');
  const vcWet = popWeighted(wet, inArea(wet), 'vc');
  const emDry = popWeighted(dry, inArea(dry), 'emergencyMinutes');
  const emWet = popWeighted(wet, inArea(wet), 'emergencyMinutes');

  return {
    hour,
    available: true,
    rainfallMmHr: rain.mmHr,
    zoneCount: zones0.length,
    floodedZoneIds: [...floodedIds],
    predictedExtent: { type: 'FeatureCollection', features: flooded.map((z) => ({ type: 'Feature', geometry: z.geometry, properties: { id: z.id } })) },
    exposedPop,
    closedCorridors: [...closed],
    trafficDeltaPct: vcDry ? ((vcWet - vcDry) / vcDry) * 100 : null,
    emergencyMinutes: emWet,
    emergencyMinutesDry: emDry,
  };
}

/** Sample-grid confusion matrix of predicted vs observed extent, inside the event area only. */
export function spatialScore(predicted, observed, area) {
  const b = bboxOf(area);
  if (!Number.isFinite(b.w)) return null;
  const span = Math.max(b.e - b.w, b.n - b.s);
  let step = 0.0025;
  while (((b.e - b.w) / step) * ((b.n - b.s) / step) > MAX_SAMPLES) step *= 1.5;
  const inAny = (fc, p) => (fc?.features || []).some((f) => pointInGeometry(p, f.geometry));
  let tp = 0; let fp = 0; let fn = 0; let tn = 0;
  for (let lat = b.s + step / 2; lat < b.n; lat += step) {
    for (let lng = b.w + step / 2; lng < b.e; lng += step) {
      const p = { lng, lat };
      if (!inAny(area, p)) continue;
      const pr = inAny(predicted, p);
      const ob = inAny(observed, p);
      if (pr && ob) tp += 1; else if (pr) fp += 1; else if (ob) fn += 1; else tn += 1;
    }
  }
  const k = kmPerDegree((b.s + b.n) / 2);
  const cellKm2 = step * k.lng * step * k.lat;
  const ratio = (a, d) => (d ? a / d : null);
  return {
    samples: tp + fp + fn + tn,
    stepDeg: step,
    spanDeg: span,
    tp, fp, fn, tn,
    iou: ratio(tp, tp + fp + fn),
    precision: ratio(tp, tp + fp),
    recall: ratio(tp, tp + fn),
    falsePositiveKm2: fp * cellKm2,
    falseNegativeKm2: fn * cellKm2,
    overlapKm2: tp * cellKm2,
  };
}

function norm(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

/** Match observed closure names to schematic corridor ids. Unmatched names are reported, not dropped. */
export function roadScore(predictedIds, observedNames, corridors = []) {
  const observedIds = new Set();
  const unmatched = [];
  for (const name of observedNames) {
    const n = norm(name);
    const c = corridors.find((k) => norm(k.id) === n || norm(k.name).includes(n) || (n.length > 3 && n.includes(norm(k.id))));
    if (c) observedIds.add(c.id); else unmatched.push(name);
  }
  const pred = new Set(predictedIds);
  const tp = [...pred].filter((id) => observedIds.has(id)).length;
  return {
    predicted: [...pred],
    observed: [...observedIds],
    unmatched,
    precision: pred.size ? tp / pred.size : null,
    recall: observedIds.size ? tp / observedIds.size : null,
  };
}

/**
 * Score one event at its observation hour. Each cascade stage is compared
 * only where the event carries an observation for it.
 */
export function evaluateEvent(model, event) {
  const o = event.observed || {};
  const hour = o.atHour ?? 0;
  const pred = predictAt(model, event, hour);
  const c = event.criteria || {};
  const stages = [];

  stages.push({
    id: 'rainfall', label: 'Rainfall', observed: Boolean(rainfallAt(event, hour)),
    detail: pred.available ? `${pred.rainfallMmHr} mm/hr filed from ${event.rainfall.dataset}` : pred.reason,
    criterion: null, met: null, input: true,
  });

  let spatial = null;
  if (pred.available && o.floodExtent) spatial = spatialScore(pred.predictedExtent, o.floodExtent, event.area);
  stages.push({
    id: 'flood', label: 'Flooding', observed: Boolean(o.floodExtent),
    detail: spatial ? `IoU ${(spatial.iou ?? 0).toFixed(2)} · precision ${spatial.precision == null ? '—' : spatial.precision.toFixed(2)} · recall ${spatial.recall == null ? '—' : spatial.recall.toFixed(2)}` : 'No observed flood extent filed.',
    criterion: c.iouMin != null ? `IoU ≥ ${c.iouMin}` : null,
    met: c.iouMin != null && spatial?.iou != null ? spatial.iou >= c.iouMin : null,
  });

  let popErrorPct = null;
  if (pred.available && o.populationAffected) popErrorPct = ((pred.exposedPop - o.populationAffected) / o.populationAffected) * 100;
  stages.push({
    id: 'population', label: 'Population exposure', observed: o.populationAffected != null,
    detail: popErrorPct != null ? `Predicted ${Math.round(pred.exposedPop)} vs observed ${o.populationAffected} (${popErrorPct >= 0 ? '+' : ''}${popErrorPct.toFixed(0)}%)` : 'No observed affected-population figure filed.',
    criterion: c.popErrorMaxPct != null ? `|error| ≤ ${c.popErrorMaxPct}%` : null,
    met: c.popErrorMaxPct != null && popErrorPct != null ? Math.abs(popErrorPct) <= c.popErrorMaxPct : null,
  });

  let roads = null;
  if (pred.available && o.roadClosures?.length) roads = roadScore(pred.closedCorridors, o.roadClosures, model.meta.corridors || []);
  stages.push({
    id: 'roads', label: 'Road closure', observed: Boolean(o.roadClosures?.length),
    detail: roads ? `Recall ${roads.recall == null ? '—' : roads.recall.toFixed(2)} · precision ${roads.precision == null ? '—' : roads.precision.toFixed(2)}${roads.unmatched.length ? ` · ${roads.unmatched.length} observed names not in the corridor set` : ''}. Matched against schematic corridors.` : 'No observed road-closure list filed.',
    criterion: c.roadRecallMin != null ? `recall ≥ ${c.roadRecallMin}` : null,
    met: c.roadRecallMin != null && roads?.recall != null ? roads.recall >= c.roadRecallMin : null,
  });

  const trafficErr = pred.available && o.trafficDelayPct != null && pred.trafficDeltaPct != null ? pred.trafficDeltaPct - o.trafficDelayPct : null;
  stages.push({
    id: 'traffic', label: 'Traffic redistribution', observed: o.trafficDelayPct != null,
    detail: trafficErr != null ? `Modeled v/c change ${pred.trafficDeltaPct.toFixed(1)}% vs observed delay ${o.trafficDelayPct}%. These are different measures; the gap is reported, not scored.` : 'No observed traffic change filed.',
    criterion: null, met: null,
  });

  const emErr = pred.available && o.emergencyMinutes != null && pred.emergencyMinutes != null ? pred.emergencyMinutes - o.emergencyMinutes : null;
  stages.push({
    id: 'emergency', label: 'Hospital accessibility', observed: o.emergencyMinutes != null,
    detail: emErr != null ? `Predicted ${pred.emergencyMinutes.toFixed(1)} min vs observed ${o.emergencyMinutes} min (${emErr >= 0 ? '+' : ''}${emErr.toFixed(1)})` : 'No observed emergency travel time filed.',
    criterion: c.emergencyErrorMaxMin != null ? `|error| ≤ ${c.emergencyErrorMaxMin} min` : null,
    met: c.emergencyErrorMaxMin != null && emErr != null ? Math.abs(emErr) <= c.emergencyErrorMaxMin : null,
  });

  const declared = stages.filter((s) => s.criterion);
  let status;
  if (!pred.available) status = 'NOT EVALUATED';
  else if (!stages.some((s) => s.observed && !s.input)) status = 'NOT EVALUATED';
  else if (!declared.length) status = 'EVALUATED — NO ACCEPTANCE CRITERIA DECLARED';
  else if (declared.every((s) => s.met === true)) status = 'VALIDATED FOR THIS EVENT';
  else status = 'NOT VALIDATED FOR THIS EVENT';

  return {
    eventId: event.id,
    eventHash: event.hash,
    modelVersion: FLOOD_MODEL_VERSION,
    hour,
    prediction: pred.available ? { ...pred, predictedExtent: undefined } : pred,
    predictedExtent: pred.available ? pred.predictedExtent : null,
    spatial,
    popErrorPct,
    roads,
    trafficErr,
    emErr,
    stages,
    status,
  };
}

function pct(v) {
  return v == null ? '—' : `${(v * 100).toFixed(0)}%`;
}

export function validationReport(event, ev, { regionName = 'Delhi NCR', limitations = [] } = {}) {
  if (!event || !ev) return '';
  const o = event.observed || {};
  const sources = [
    `Rainfall: ${event.rainfall.dataset}`,
    o.floodExtentSource && `Flood extent: ${o.floodExtentSource}`,
    o.roadClosureSource && `Road closures: ${o.roadClosureSource}`,
    o.populationSource && `Population: ${o.populationSource}`,
  ].filter(Boolean);
  const fp = ev.spatial ? `${ev.spatial.falsePositiveKm2.toFixed(2)} km² predicted flooded but not observed` : 'Not computed — no observed extent.';
  const fn = ev.spatial ? `${ev.spatial.falseNegativeKm2.toFixed(2)} km² observed flooded but not predicted` : 'Not computed — no observed extent.';
  const criteria = ev.stages.filter((s) => s.criterion).map((s) => `- ${s.label}: ${s.criterion} → ${s.met == null ? 'not measurable' : s.met ? 'met' : 'not met'}`);
  return [
    'URBANREALITY',
    'EVENT VALIDATION REPORT',
    '',
    `Event: ${event.name} (${event.id})`,
    `Snapshot hash: ${event.hash}`,
    `Region: ${regionName}`,
    `Reporting agency: ${event.agency}`,
    `Prediction window: T${ev.hour >= 0 ? '+' : '−'}${Math.abs(ev.hour)}h relative to ${event.occurredAt}`,
    'Observed sources:',
    ...sources.map((s) => `- ${s}`),
    '',
    '────────────────────',
    'SPATIAL PERFORMANCE',
    `Flood extent IoU: ${pct(ev.spatial?.iou)}`,
    `Precision: ${pct(ev.spatial?.precision)} · Recall: ${pct(ev.spatial?.recall)}`,
    `Population exposure error: ${ev.popErrorPct == null ? '—' : `${ev.popErrorPct.toFixed(0)}%`}`,
    `Road closure recall: ${pct(ev.roads?.recall)} (schematic corridors)`,
    `Hospital access error: ${ev.emErr == null ? '—' : `${ev.emErr.toFixed(1)} min`}`,
    ev.spatial ? `Sample grid: ${ev.spatial.samples} points at ${ev.spatial.stepDeg.toFixed(4)}°` : null,
    '',
    '────────────────────',
    'FALSE POSITIVES',
    fp,
    '',
    'FALSE NEGATIVES',
    fn,
    '',
    'ACCEPTANCE CRITERIA (declared at registration)',
    ...(criteria.length ? criteria : ['- None declared. This report cannot mark the event validated.']),
    '',
    'DATA LIMITATIONS',
    ...(limitations.length ? limitations.map((l) => `- ${l}`) : ['- None recorded']),
    `- ${FLOODED_DEFINITION}`,
    '',
    'MODEL VERSION',
    ev.modelVersion,
    '',
    '────────────────────',
    'STATUS',
    ev.status,
    ev.status === 'VALIDATED FOR THIS EVENT' ? 'This applies to this event and area only. It is not a universal validation.' : null,
    'Recording this evaluation does not retrain or modify the model.',
  ].filter((l) => l != null).join('\n');
}

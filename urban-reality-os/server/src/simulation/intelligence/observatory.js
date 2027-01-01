/**
 * Model Observatory (#17) + data-status registry (#16).
 *
 * Reports offline test skill, live error from a forecast ledger (predictions logged at
 * issue time and scored when the observation arrives), data freshness, and an honest
 * validation status for every model in the platform.
 */
import { DATA_KINDS, FRESHNESS, classifyFreshness, makeProvenance } from './provenance.js';

const LEDGER_KEY = 'urbanReality.forecastLedger.v1';
const LEDGER_MAX = 4000;

/** Rolling log of issued forecasts, scored against later observations. */
export class ForecastLedger {
  constructor(storage = null) {
    this.storage = storage;
    this.entries = [];
    this._load();
  }

  _load() {
    try {
      const raw = this.storage?.getItem?.(LEDGER_KEY);
      if (raw) this.entries = JSON.parse(raw);
    } catch { this.entries = []; }
  }

  _save() {
    try { this.storage?.setItem?.(LEDGER_KEY, JSON.stringify(this.entries.slice(-LEDGER_MAX))); } catch { /* quota */ }
  }

  /** Record h-step forecasts from an ncr-map-surface payload. */
  recordSurface(stations = [], horizons = [1, 6, 12, 24]) {
    let added = 0;
    for (const s of stations) {
      for (const h of horizons) {
        const f = s.forecasts?.[`h${h}`];
        if (!f || !Number.isFinite(f.predicted_aqi) || !f.timestamp) continue;
        const key = `${s.station_id}|${h}|${f.timestamp}`;
        if (this.entries.some((e) => e.key === key)) continue;
        this.entries.push({ key, station: s.station_id, horizon: h, target: f.timestamp, predicted: f.predicted_aqi, lower: f.lower_bound, upper: f.upper_bound, issuedAt: s.forecast_origin || null });
        added += 1;
      }
    }
    if (added) this._save();
    return added;
  }

  /** Score entries whose target time matches an observation. */
  scoreObservations(stations = []) {
    let scored = 0;
    for (const s of stations) {
      if (!Number.isFinite(s.current_aqi) || !s.timestamp) continue;
      const t = new Date(s.timestamp).getTime();
      for (const e of this.entries) {
        if (e.observed != null || e.station !== s.station_id) continue;
        if (Math.abs(new Date(e.target).getTime() - t) <= 30 * 60000) {
          e.observed = s.current_aqi;
          e.error = e.predicted - s.current_aqi;
          e.covered = Number.isFinite(e.lower) && Number.isFinite(e.upper) ? s.current_aqi >= e.lower && s.current_aqi <= e.upper : null;
          scored += 1;
        }
      }
    }
    if (scored) this._save();
    return scored;
  }

  liveStats() {
    const byH = {};
    for (const e of this.entries) {
      if (e.observed == null) continue;
      const b = (byH[e.horizon] ||= { n: 0, abs: 0, bias: 0, covered: 0, coverN: 0 });
      b.n += 1;
      b.abs += Math.abs(e.error);
      b.bias += e.error;
      if (e.covered != null) {
        b.coverN += 1;
        if (e.covered) b.covered += 1;
      }
    }
    return Object.fromEntries(Object.entries(byH).map(([h, b]) => [h, {
      n: b.n, mae: b.abs / b.n, bias: b.bias / b.n, coverage: b.coverN ? b.covered / b.coverN : null,
    }]));
  }

  pending() {
    return this.entries.filter((e) => e.observed == null).length;
  }
}

/**
 * @param {object} p { metrics: array from /api/v1/metrics, modelInfo, freshness, surfaceMeta, ledger }
 */
export function buildObservatory({ metrics = null, modelInfo = null, freshness = null, surfaceMeta = null, ledger = null } = {}) {
  const rows = Array.isArray(metrics) ? metrics : (metrics?.value || metrics?.metrics || []);
  const horizons = [...new Set(rows.map((r) => r.horizon))].sort((a, b) => a - b);
  const live = ledger?.liveStats?.() || {};
  const perHorizon = horizons.map((h) => {
    const lgb = rows.find((r) => r.horizon === h && r.model === 'lightgbm' && r.split === 'test');
    const pers = rows.find((r) => r.horizon === h && r.model === 'persistence' && r.split === 'test');
    const liveH = live[h] || null;
    const drift = liveH && lgb && liveH.n >= 20 ? liveH.mae / lgb.mae : null;
    return {
      horizon: h,
      mae: lgb?.mae ?? null,
      rmse: lgb?.rmse ?? null,
      r2: lgb?.r2 ?? null,
      persistenceMae: pers?.mae ?? null,
      skillVsPersistence: lgb && pers ? 1 - lgb.mae / pers.mae : null,
      n: lgb?.n ?? null,
      live: liveH,
      driftRatio: drift,
      driftLevel: drift == null ? 'NOT_ENOUGH_DATA' : drift < 1.25 ? 'LOW' : drift < 1.6 ? 'MEDIUM' : 'HIGH',
    };
  });

  const art = freshness?.sources?.forecast_artifact;
  const hist = freshness?.sources?.pollution_historical;
  const artFresh = art?.data_age_seconds != null
    ? classifyFreshness(makeProvenance({ source: 'forecast artifact', kind: DATA_KINDS.FORECAST, updatedAt: new Date(Date.now() - art.data_age_seconds * 1000).toISOString(), maxAgeMinutes: 60 * 24 }))
    : { status: FRESHNESS.UNKNOWN, label: 'Unknown', warn: true };

  const liveFresh = surfaceMeta?.updatedAt
    ? classifyFreshness(makeProvenance({ source: 'AQI live', kind: DATA_KINDS.LIVE, updatedAt: surfaceMeta.updatedAt, maxAgeMinutes: 90 }))
    : { status: FRESHNESS.UNKNOWN, label: 'No live observations', warn: true };

  const reg = modelInfo || {};
  const range = Array.isArray(reg.dataset_range) ? reg.dataset_range : null;
  const aqiModel = {
    id: 'aqi_lightgbm',
    name: 'AQI forecast model',
    family: reg.production_model || 'lightgbm',
    version: reg.version || null,
    trainedAt: reg.training_date || null,
    features: reg.n_features ?? null,
    dataRange: range ? `${String(range[0]).slice(0, 10)} → ${String(range[1]).slice(0, 10)}` : (hist ? `${hist.start} → ${hist.end}` : null),
    validation: reg.split?.method ? `${reg.split.method} split (train ≤ ${String(reg.split.train_end).slice(0, 10)}, valid ≤ ${String(reg.split.valid_end).slice(0, 10)})` : 'Chronological train/valid/test split',
    caveat: reg.note || null,
    horizons: perHorizon,
    maxHorizonH: horizons.length ? Math.max(...horizons) : null,
    dataFreshness: liveFresh,
    artifactFreshness: artFresh,
    cpcbStatus: surfaceMeta?.cpcbStatus || null,
    ledger: { scored: Object.values(live).reduce((s, x) => s + x.n, 0), pending: ledger?.pending?.() ?? 0 },
    status: 'validated',
  };

  const heuristic = (id, name, method, needs) => ({
    id, name, family: 'Mechanistic planning model', version: 'v1', method, validation: 'Not validated against observations', status: 'unvalidated', needs,
  });

  return {
    generatedAt: new Date().toISOString(),
    models: [
      aqiModel,
      heuristic('traffic', 'Traffic / congestion', 'Trip generation + BPR on schematic network', 'TomTom/Google speed probes or ATCC counts for calibration'),
      heuristic('flood', 'Flood / drainage', 'Rational method vs drain capacity + susceptibility', 'Historical waterlogging incidents, drain survey (I&FC/PWD)'),
      heuristic('heat', 'Urban heat', 'Imperviousness/vegetation UHI + heat index', 'Landsat/MODIS LST and ground AWS temperatures'),
      heuristic('water', 'Water balance', 'CPHEEO norms vs plant capacity allocation', 'DJB zonal supply & metering data'),
      heuristic('exposure', 'Population exposure', 'Kernel population × hazard surfaces', 'Ward census / WorldPop 100 m grid'),
    ],
  };
}

/** Data-status cards for every layer the intelligence core consumes (#16). */
export function dataStatus(model, { surfaceMeta = null, freshness = null } = {}) {
  const aqiProv = model.provenance().aqi;
  const aqiFresh = classifyFreshness(aqiProv);
  const hist = freshness?.sources?.pollution_historical;
  return [
    {
      id: 'aqi_live',
      layer: 'aqi',
      title: 'Air quality (current)',
      source: surfaceMeta?.cpcbStatus === 'unavailable' ? 'Open-Meteo CAMS nowcast (CPCB unavailable)' : aqiProv.source,
      kind: aqiProv.kind,
      updatedAt: aqiProv.updatedAt,
      freshness: aqiFresh,
      coverage: `${model.meta.aqi?.stationCount || 0} stations → ${model.meta.aqi?.zonesCovered || 0}/${model.zones.length} zones`,
      completeness: model.meta.aqi?.completeness ?? null,
      model: null,
      warn: aqiFresh.warn || surfaceMeta?.cpcbStatus === 'unavailable',
      note: surfaceMeta?.cpcbStatus === 'unavailable' ? 'Primary CPCB feed unavailable — values are CAMS model nowcasts, not station measurements.' : null,
    },
    {
      id: 'aqi_forecast',
      layer: 'aqi',
      title: 'AQI forecast',
      source: 'AQI API (LightGBM)',
      kind: DATA_KINDS.FORECAST,
      updatedAt: null,
      freshness: freshness?.sources?.forecast_artifact?.status === 'stale'
        ? { status: FRESHNESS.STALE, label: 'Batch forecast artifact stale — live per-station forecasts only', warn: true }
        : { status: FRESHNESS.RECENT, label: 'On-demand per station', warn: false },
      coverage: surfaceMeta ? `${surfaceMeta.withForecast ?? '?'} of ${surfaceMeta.stations ?? '?'} stations warmed` : 'Unknown',
      completeness: surfaceMeta?.stations ? (surfaceMeta.withForecast || 0) / surfaceMeta.stations : null,
      model: 'LightGBM · 72 h horizon · chronological validation',
      warn: freshness?.sources?.forecast_artifact?.status === 'stale',
    },
    {
      id: 'aqi_history',
      layer: 'aqi',
      title: 'AQI training archive',
      source: 'CPCB NCR hourly archive',
      kind: DATA_KINDS.OBSERVED,
      updatedAt: hist?.end || null,
      freshness: { status: FRESHNESS.STATIC, label: hist ? `${String(hist.start).slice(0, 10)} → ${String(hist.end).slice(0, 10)}` : 'Unknown', warn: false },
      coverage: hist?.n_rows ? `${Number(hist.n_rows).toLocaleString()} rows` : null,
      completeness: null,
      model: null,
      note: hist?.note || null,
      warn: false,
    },
    {
      id: 'zones',
      layer: 'population',
      title: 'Population & wards',
      source: model.provenance().zones.source,
      kind: model.provenance().zones.kind,
      freshness: { status: FRESHNESS.STATIC, label: 'Modeled distribution (not census)', warn: true },
      coverage: `${model.zones.length} zones`,
      completeness: 1,
      model: 'Zone model v1',
      note: model.provenance().zones.note,
      warn: true,
    },
    {
      id: 'infrastructure',
      layer: 'infrastructure',
      title: 'Critical infrastructure',
      source: 'NCR reference set (approximate public locations) + simulation assets',
      kind: DATA_KINDS.REFERENCE,
      freshness: { status: FRESHNESS.STATIC, label: 'Reference data (approx.)', warn: false },
      coverage: `${model.facilities.length} assets`,
      completeness: null,
      model: null,
      warn: false,
    },
    ...['traffic', 'flood', 'heat', 'water'].map((id) => ({
      id,
      layer: id,
      title: { traffic: 'Traffic', flood: 'Flood risk', heat: 'Urban heat', water: 'Water balance' }[id],
      source: 'Zone model v1',
      kind: DATA_KINDS.MODELED,
      freshness: { status: FRESHNESS.STATIC, label: 'Modeled estimate — unvalidated', warn: false },
      coverage: `${model.zones.length} zones`,
      completeness: 1,
      model: 'Mechanistic planning model',
      warn: false,
    })),
  ];
}

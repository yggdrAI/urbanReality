import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
  alertSeverityColor,
  buildPriorityZones,
  buildSituationRecommendations,
  buildWhyHereNarrative,
  buildPopulationExposureEstimate,
  buildDataHealth,
} from '../adapters/aqiIntelligence';
import {
  categoryColorFromAqi,
  fetchNasaFireImpact,
  safeAqiNumber,
} from '../adapters/aqiForecastAdapter';
import { buildAqiDecisionContext } from '../adapters/aqiDecisionContext';
import {
  whyHereWithGemini,
  explainForecastWithGemini,
  priorityWithGemini,
  dataQualityWithGemini,
  recommendationsWithGemini,
} from '../adapters/aqiGeminiClient';
import DataEngine from '../engines/DataEngine';
import useMapStore from '../store/useMapStore';

function formatAqi(v) {
  const n = safeAqiNumber(v);
  return n == null ? '—' : String(Math.round(n));
}

function Collapsible({ id, title, badge, open, onToggle, children }) {
  return (
    <div style={{ marginTop: 10, borderTop: '1px solid rgba(148,163,184,0.14)', paddingTop: 8 }}>
      <button
        type="button"
        onClick={() => onToggle(id)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 8,
          border: 'none',
          background: 'transparent',
          color: '#e2e8f0',
          fontSize: 10,
          fontWeight: 700,
          letterSpacing: '0.08em',
          cursor: 'pointer',
          padding: 0,
          textAlign: 'left',
        }}
      >
        <span>{title} {open ? '▾' : '▸'}</span>
        {badge != null ? (
          <span style={{ fontSize: 9, color: '#94a3b8', fontWeight: 600, letterSpacing: 0 }}>{badge}</span>
        ) : null}
      </button>
      {open ? <div style={{ marginTop: 8 }}>{children}</div> : null}
    </div>
  );
}

/**
 * Unified intelligence sections for the AQI forecast panel.
 * Consumes station view + optional NCR surface (from store summary / props).
 */
const AqiIntelligenceHub = memo(function AqiIntelligenceHub({
  view,
  surface = null,
  hotspot = null,
  onSelectStation,
  onOpenSimulation,
}) {
  const horizon = useMapStore((s) => s.aqiMapHorizon) || 'current';
  const fireImpactStore = useMapStore((s) => s.aqiFireImpact);
  const [open, setOpen] = useState({
    why: true,
    fireWhy: true,
    exposure: false,
    priority: false,
    reco: true,
    health: false,
    sources: false,
  });
  const toggle = (id) => setOpen((s) => ({ ...s, [id]: !s[id] }));
  const [geminiBusy, setGeminiBusy] = useState(null);
  const [geminiCards, setGeminiCards] = useState({});
  const [fireWhy, setFireWhy] = useState(null);

  const facilities = useMemo(() => {
    try {
      return DataEngine.getFacilityData?.() || null;
    } catch {
      return null;
    }
  }, []);

  const decisionContext = useMemo(
    () => buildAqiDecisionContext({
      view,
      surface,
      hotspot,
      facilityData: facilities,
      horizon,
    }),
    [view, surface, hotspot, facilities, horizon],
  );

  const runGemini = useCallback(async (key, runner) => {
    setGeminiBusy(key);
    try {
      const result = await runner(decisionContext);
      setGeminiCards((prev) => ({
        ...prev,
        [key]: {
          data: result?.data || null,
          fallback: Boolean(result?.meta?.fallback || result?.data?.fallback),
          message: result?.message || null,
          at: result?.data?.generated_at || new Date().toISOString(),
        },
      }));
    } finally {
      setGeminiBusy(null);
    }
  }, [decisionContext]);

  const why = useMemo(
    () => buildWhyHereNarrative(view?.localExplain, view?.forecastDrivers, {
      aqi: hotspot?.aqi ?? view?.currentAqi,
      trendPct: view?.decision?.trendPct ?? hotspot?.trendPct,
    }),
    [view, hotspot],
  );

  // Station-specific NASA fire influence → WHY AQI IS HIGH panel
  useEffect(() => {
    const sid = view?.stationId || hotspot?.station_id;
    if (!sid) {
      setFireWhy(null);
      return undefined;
    }
    const fromStore = fireImpactStore?.stations?.find((s) => s.station_id === sid)?.why_aqi_high
      || fireImpactStore?.stations?.[0]?.why_aqi_high;
    if (fromStore && fireImpactStore?.stations?.[0]?.station_id === sid) {
      setFireWhy(fromStore);
      return undefined;
    }
    let cancelled = false;
    fetchNasaFireImpact({ station: sid, dayRange: 3, includeAerosol: true, timeoutMs: 90000 })
      .then((data) => {
        if (cancelled) return;
        const panel = data?.stations?.[0]?.why_aqi_high || null;
        setFireWhy(panel);
      })
      .catch(() => {
        if (!cancelled) setFireWhy(null);
      });
    return () => { cancelled = true; };
  }, [view?.stationId, hotspot?.station_id, fireImpactStore]);

  const exposure = useMemo(
    () => buildPopulationExposureEstimate(surface, 'current'),
    [surface],
  );

  const priority = useMemo(() => {
    const seeds = Array.isArray(view?.relatedHotspots) && view.relatedHotspots.length
      ? view.relatedHotspots
      : hotspot
        ? [hotspot]
        : [];
    return buildPriorityZones(seeds, facilities, { topN: 5 });
  }, [view, hotspot, facilities]);

  const reco = useMemo(
    () => buildSituationRecommendations({
      hotspot,
      peak: view?.decision?.peak || hotspot?.peak,
      currentAqi: view?.currentAqi,
      category: view?.aqiCategory,
      trendPct: view?.decision?.trendPct ?? hotspot?.trendPct,
    }),
    [view, hotspot],
  );

  const health = useMemo(
    () => buildDataHealth(surface, view?.dataFreshness || null),
    [surface, view?.dataFreshness],
  );

  const maxBar = (why?.rows || []).reduce((m, r) => {
    if (r.pct != null) return Math.max(m, r.pct);
    if (r.value != null) return Math.max(m, Math.abs(r.value));
    return m;
  }, 1);

  const geminiBtn = (label, key, onClick) => (
    <button
      type="button"
      onClick={onClick}
      disabled={geminiBusy === key}
      style={{
        marginTop: 8,
        width: '100%',
        border: '1px solid rgba(56,189,248,0.4)',
        background: 'rgba(14,165,233,0.14)',
        color: '#e0f2fe',
        borderRadius: 8,
        padding: '7px 10px',
        fontSize: 10,
        fontWeight: 700,
        letterSpacing: '0.04em',
        cursor: geminiBusy === key ? 'wait' : 'pointer',
        opacity: geminiBusy && geminiBusy !== key ? 0.55 : 1,
      }}
    >
      {geminiBusy === key ? 'GENERATING…' : label}
    </button>
  );

  const renderGeminiCard = (key) => {
    const card = geminiCards[key];
    if (!card?.data) return null;
    const d = card.data;
    return (
      <div
        style={{
          marginTop: 8,
          padding: 10,
          borderRadius: 10,
          background: 'rgba(8,15,32,0.72)',
          border: '1px solid rgba(56,189,248,0.28)',
        }}
      >
        <div style={{ fontSize: 9, color: card.fallback ? '#fbbf24' : '#7dd3fc', letterSpacing: '0.08em', fontWeight: 700 }}>
          AI INSIGHT{card.fallback ? ' · FALLBACK' : ''}
        </div>
        {d.summary ? <div style={{ fontSize: 11, color: '#e2e8f0', marginTop: 6, lineHeight: 1.4 }}>{d.summary}</div> : null}
        {d.answer ? <div style={{ fontSize: 11, color: '#e2e8f0', marginTop: 6, lineHeight: 1.4 }}>{d.answer}</div> : null}
        {d.priority ? (
          <div style={{ fontSize: 13, fontWeight: 800, color: d.priority === 'CRITICAL' ? '#ef4444' : '#fbbf24', marginTop: 6 }}>
            {d.priority}{d.score_echo != null ? ` · score ${d.score_echo}` : ''}
          </div>
        ) : null}
        {d.reliability_label ? (
          <div style={{ fontSize: 12, fontWeight: 700, marginTop: 4 }}>{d.reliability_label}</div>
        ) : null}
        {(d.primary_drivers || []).map((x) => (
          <div key={x} style={{ fontSize: 10, color: '#cbd5e1', marginTop: 4 }}>• {x}</div>
        ))}
        {(d.contributing_factors || []).map((x) => (
          <div key={x} style={{ fontSize: 10, color: '#cbd5e1', marginTop: 4 }}>• {x}</div>
        ))}
        {(d.recommended_actions || d.recommended_authority_action || []).map((x) => (
          <div key={x} style={{ fontSize: 10, color: '#86efac', marginTop: 4 }}>→ {x}</div>
        ))}
        {(d.items || []).map((it) => (
          <div key={it.title} style={{ fontSize: 10, color: '#cbd5e1', marginTop: 4 }}>
            <strong>{it.title}</strong> — {it.detail}
          </div>
        ))}
        {d.why_this_zone_matters ? (
          <div style={{ fontSize: 10, color: '#cbd5e1', marginTop: 6 }}>{d.why_this_zone_matters}</div>
        ) : null}
        {d.uncertainty ? <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 6 }}>{d.uncertainty}</div> : null}
        {(d.reasons || []).map((x) => (
          <div key={x} style={{ fontSize: 10, color: '#94a3b8', marginTop: 3 }}>• {x}</div>
        ))}
        <div style={{ fontSize: 8, color: '#64748b', marginTop: 8 }}>
          Based on system AQI · forecast · explainability · exposure · data health · {card.at}
        </div>
      </div>
    );
  };

  return (
    <div data-testid="aqi-intelligence-hub">
      <Collapsible
        id="why"
        title="WHY HERE?"
        badge={why.available ? (why.method || 'model') : 'unavailable'}
        open={open.why}
        onToggle={toggle}
      >
        {why.aqi != null && (
          <div style={{ fontSize: 11, color: '#cbd5e1', marginBottom: 6 }}>
            AQI {formatAqi(why.aqi)}
            {why.trendPct != null ? (
              <span style={{ color: why.trendPct >= 0 ? '#fbbf24' : '#86efac' }}>
                {' · '}{why.trendPct >= 0 ? '↑' : '↓'} {Math.abs(why.trendPct).toFixed(0)}%
              </span>
            ) : null}
          </div>
        )}
        {!why.available ? (
          <div style={{ fontSize: 11, color: '#64748b' }}>{why.disclaimer}</div>
        ) : (
          <>
            {(why?.rows || []).map((row) => {
              const mag = row.pct != null ? row.pct : Math.abs(row.value || 0);
              const width = Math.min(100, Math.max(4, (mag / maxBar) * 100));
              return (
                <div
                  key={row.label}
                  style={{
                    display: 'grid',
                    gridTemplateColumns: 'minmax(0, 1fr) minmax(0, 1.2fr) 40px',
                    gap: 6,
                    alignItems: 'center',
                    marginBottom: 4,
                  }}
                >
                  <div style={{ fontSize: 10, color: '#cbd5e1', textTransform: 'capitalize', overflowWrap: 'anywhere' }}>
                    {row.label}
                  </div>
                  <div style={{ height: 6, borderRadius: 3, background: 'rgba(51,65,85,0.8)', overflow: 'hidden' }}>
                    <div
                      style={{
                        width: `${width}%`,
                        height: '100%',
                        background: row.direction === 'down'
                          ? 'linear-gradient(90deg,#34d399,#86efac)'
                          : 'linear-gradient(90deg,#38bdf8,#818cf8)',
                      }}
                    />
                  </div>
                  <div style={{ fontSize: 10, color: '#94a3b8', textAlign: 'right' }}>
                    {row.pct != null
                      ? `${Math.round(row.pct)}%`
                      : `${row.value >= 0 ? '+' : ''}${Math.round(row.value)}`}
                  </div>
                </div>
              );
            })}
            {why.summary ? (
              <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 6, lineHeight: 1.4 }}>{why.summary}</div>
            ) : null}
            <div style={{ fontSize: 9, color: '#64748b', marginTop: 4 }}>{why.disclaimer}</div>
          </>
        )}
        {geminiBtn('ASK GEMINI — WHY HERE?', 'why', () => runGemini('why', whyHereWithGemini))}
        {geminiBtn('EXPLAIN FORECAST', 'forecast', () => runGemini('forecast', explainForecastWithGemini))}
        {renderGeminiCard('why')}
        {renderGeminiCard('forecast')}
      </Collapsible>

      <Collapsible
        id="fireWhy"
        title="WHY AQI IS HIGH"
        badge={fireWhy?.fire_influence || 'fire'}
        open={open.fireWhy}
        onToggle={toggle}
      >
        {!fireWhy ? (
          <div style={{ fontSize: 11, color: '#64748b' }}>
            Loading estimated fire influence from NASA FIRMS…
          </div>
        ) : (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, fontSize: 10 }}>
              <div style={{ color: '#94a3b8' }}>Fire activity</div>
              <div style={{ color: '#e2e8f0', fontWeight: 700, textAlign: 'right' }}>{fireWhy.fire_activity}</div>
              <div style={{ color: '#94a3b8' }}>Upwind fire detections</div>
              <div style={{ color: '#e2e8f0', fontWeight: 700, textAlign: 'right' }}>{fireWhy.upwind_fire_detections}</div>
              <div style={{ color: '#94a3b8' }}>Weighted fire intensity</div>
              <div style={{ color: '#e2e8f0', fontWeight: 700, textAlign: 'right' }}>
                {fireWhy.weighted_fire_intensity != null ? Number(fireWhy.weighted_fire_intensity).toFixed(1) : '—'}
              </div>
              <div style={{ color: '#94a3b8' }}>Wind</div>
              <div style={{ color: '#e2e8f0', fontWeight: 700, textAlign: 'right' }}>{fireWhy.wind}</div>
              <div style={{ color: '#94a3b8' }}>NASA aerosol signal</div>
              <div style={{ color: '#e2e8f0', fontWeight: 700, textAlign: 'right' }}>{fireWhy.nasa_aerosol_signal}</div>
              <div style={{ color: '#94a3b8' }}>Fire influence</div>
              <div style={{
                color: fireWhy.fire_influence === 'HIGH' ? '#f87171' : fireWhy.fire_influence === 'MODERATE' ? '#fbbf24' : '#94a3b8',
                fontWeight: 800,
                textAlign: 'right',
              }}
              >
                {fireWhy.fire_influence}
              </div>
            </div>
            <div style={{ fontSize: 11, color: '#cbd5e1', marginTop: 8, lineHeight: 1.4 }}>
              {fireWhy.explanation}
            </div>
            <div style={{ fontSize: 9, color: '#64748b', marginTop: 6 }}>{fireWhy.disclaimer}</div>
          </>
        )}
      </Collapsible>

      <Collapsible
        id="reco"
        title="AI RECOMMENDATIONS"
        badge={reco.available ? reco.headline.split('—')[0].trim() : '—'}
        open={open.reco}
        onToggle={toggle}
      >
        {!reco.available ? (
          <div style={{ fontSize: 11, color: '#64748b' }}>No recommendation context yet.</div>
        ) : (
          <>
            <div style={{ fontSize: 12, fontWeight: 700, color: '#e2e8f0' }}>{reco.headline}</div>
            {reco.expectedPeak ? (
              <div style={{ fontSize: 11, color: categoryColorFromAqi(reco.expectedPeak.aqi), marginTop: 4 }}>
                Expected peak {formatAqi(reco.expectedPeak.aqi)} at +{reco.expectedPeak.hour}h
              </div>
            ) : null}
            {(reco?.items || []).map((item) => (
              <div
                key={item.action}
                style={{
                  marginTop: 8,
                  padding: 8,
                  borderRadius: 8,
                  background: 'rgba(15,23,42,0.55)',
                  border: '1px solid rgba(148,163,184,0.15)',
                }}
              >
                <div style={{ fontSize: 11, color: '#e2e8f0', fontWeight: 600 }}>• {item.action}</div>
                <div style={{ fontSize: 10, color: '#94a3b8', marginTop: 4 }}>Reason: {item.reason}</div>
                <div style={{ fontSize: 9, color: '#64748b', marginTop: 2 }}>
                  Target: {item.targetArea} · Time: {item.recommendedTime} · {item.effectLabel}
                </div>
              </div>
            ))}
            <div style={{ fontSize: 9, color: '#64748b', marginTop: 6 }}>{reco.note}</div>
            {typeof onOpenSimulation === 'function' ? (
              <button
                type="button"
                onClick={onOpenSimulation}
                style={{
                  marginTop: 8,
                  width: '100%',
                  border: '1px solid rgba(56,189,248,0.4)',
                  background: 'rgba(14,165,233,0.12)',
                  color: '#e0f2fe',
                  borderRadius: 8,
                  padding: '7px 10px',
                  fontSize: 11,
                  fontWeight: 700,
                  cursor: 'pointer',
                }}
              >
                OPEN SIMULATION TO TEST INTERVENTION
              </button>
            ) : null}
          </>
        )}
        <div style={{ display: 'flex', gap: 6, marginTop: 8 }}>
          {['CITIZEN', 'MUNICIPAL_AUTHORITY', 'EMERGENCY_RESPONSE'].map((role) => (
            <button
              key={role}
              type="button"
              disabled={Boolean(geminiBusy)}
              onClick={() => runGemini(`reco-${role}`, (ctx) => recommendationsWithGemini(ctx, role))}
              style={{
                flex: 1,
                border: '1px solid rgba(148,163,184,0.28)',
                background: 'rgba(15,23,42,0.55)',
                color: '#e2e8f0',
                borderRadius: 8,
                padding: '6px 4px',
                fontSize: 8,
                fontWeight: 700,
                cursor: 'pointer',
              }}
            >
              {role === 'CITIZEN' ? 'CITIZEN' : role === 'MUNICIPAL_AUTHORITY' ? 'AUTHORITY' : 'EMERGENCY'}
            </button>
          ))}
        </div>
        {renderGeminiCard('reco-CITIZEN')}
        {renderGeminiCard('reco-MUNICIPAL_AUTHORITY')}
        {renderGeminiCard('reco-EMERGENCY_RESPONSE')}
      </Collapsible>

      <Collapsible
        id="exposure"
        title="POPULATION EXPOSURE"
        badge={exposure.available ? exposure.label : 'unavailable'}
        open={open.exposure}
        onToggle={toggle}
      >
        {!exposure.available ? (
          <div style={{ fontSize: 11, color: '#64748b' }}>{exposure.note}</div>
        ) : (
          <>
            <div style={{ fontSize: 9, color: '#fbbf24', marginBottom: 6 }}>{exposure.label} · {exposure.note}</div>
            {exposure.bands.map((b) => (
              <div key={b.id} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, marginBottom: 4 }}>
                <span style={{ color: '#94a3b8' }}>{b.label}</span>
                <span style={{ fontWeight: 700, color: '#e2e8f0' }}>{b.peopleLabel}</span>
              </div>
            ))}
            <div style={{ fontSize: 11, marginTop: 6, color: '#fecaca' }}>
              High-risk (AQI&gt;300): <strong>{exposure.highRiskLabel}</strong>
            </div>
            <div style={{ fontSize: 9, color: '#64748b', marginTop: 4 }}>
              Based on {exposure.stationsUsed} stations · city pop {(exposure.totalPopulation / 1e6).toFixed(1)}M profile
            </div>
          </>
        )}
      </Collapsible>

      <Collapsible
        id="priority"
        title="PRIORITY ZONES"
        badge={priority.available ? `${priority.zones.length}` : '—'}
        open={open.priority}
        onToggle={toggle}
      >
        {!priority.available || !priority.zones.length ? (
          <div style={{ fontSize: 11, color: '#64748b' }}>{priority.note || 'Select a hotspot to prioritize.'}</div>
        ) : (
          <>
            <div style={{ fontSize: 9, color: '#64748b', marginBottom: 6 }}>{priority.note}</div>
            {priority.zones.map((z) => (
              <button
                key={z.id}
                type="button"
                onClick={() => onSelectStation?.(z.id)}
                style={{
                  display: 'block',
                  width: '100%',
                  textAlign: 'left',
                  border: '1px solid rgba(148,163,184,0.18)',
                  background: 'rgba(15,23,42,0.5)',
                  color: '#e2e8f0',
                  borderRadius: 8,
                  padding: 8,
                  marginBottom: 6,
                  cursor: onSelectStation ? 'pointer' : 'default',
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                  <span style={{ fontSize: 11, fontWeight: 700 }}>#{z.rank} {z.name}</span>
                  <span style={{ fontSize: 10, color: z.priority === 'CRITICAL' ? '#ef4444' : z.priority === 'HIGH' ? '#f97316' : '#eab308' }}>
                    {z.priority}
                  </span>
                </div>
                <div style={{ fontSize: 11, color: categoryColorFromAqi(z.aqi), marginTop: 2 }}>
                  AQI {formatAqi(z.aqi)} · Exposure {z.exposureHint}
                </div>
                <div style={{ fontSize: 9, color: '#94a3b8', marginTop: 2 }}>
                  {z.facilitiesAvailable
                    ? `Schools ${z.nearbySchools ?? 0} · Hospitals ${z.nearbyHospitals ?? 0}`
                    : 'Facilities not loaded'}
                </div>
                <div style={{ fontSize: 9, color: '#64748b', marginTop: 4 }}>{z.why.slice(0, 2).join(' · ')}</div>
              </button>
            ))}
          </>
        )}
        {geminiBtn('AI PRIORITY ANALYSIS', 'priority', () => runGemini('priority', priorityWithGemini))}
        {renderGeminiCard('priority')}
      </Collapsible>

      <Collapsible
        id="health"
        title="DATA HEALTH"
        badge={health.overall}
        open={open.health}
        onToggle={toggle}
      >
        <div style={{ fontSize: 11, marginBottom: 6 }}>
          Stations online:{' '}
          <strong>
            {health.stationsOnline ?? '—'} / {health.stationsTotal ?? '—'}
          </strong>
          {health.coveragePct != null ? ` · Coverage ${health.coveragePct}%` : ''}
        </div>
        {health.missingPct != null ? (
          <div style={{ fontSize: 10, color: '#94a3b8' }}>Missing current: {health.missingPct}%</div>
        ) : null}
        {health.sources.map((s) => (
          <div key={s.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 10, marginTop: 4 }}>
            <span style={{ color: '#cbd5e1' }}>
              <span style={{ color: alertSeverityColor(s.status === 'HEALTHY' ? 'INFO' : s.status === 'WARNING' ? 'MODERATE' : 'HIGH') }}>●</span>
              {' '}{s.name}
            </span>
            <span style={{ color: '#94a3b8' }}>{s.status}</span>
          </div>
        ))}
        {!health.freshnessAvailable ? (
          <div style={{ fontSize: 9, color: '#64748b', marginTop: 6 }}>
            Pipeline freshness endpoint not loaded — showing map-surface status only.
          </div>
        ) : null}
        {health.note ? <div style={{ fontSize: 9, color: '#64748b', marginTop: 4 }}>{health.note}</div> : null}
        {geminiBtn('EXPLAIN RELIABILITY', 'health', () => runGemini('health', dataQualityWithGemini))}
        {renderGeminiCard('health')}
      </Collapsible>

      <Collapsible
        id="sources"
        title="DATA SOURCES"
        badge="provenance"
        open={open.sources}
        onToggle={toggle}
      >
        <div style={{ fontSize: 10, color: '#94a3b8', lineHeight: 1.45 }}>
          <div><strong style={{ color: '#e2e8f0' }}>OBSERVED</strong> — NASA FIRMS VIIRS fire detections · meteorological wind · NASA OMPS AI / AOD proxy</div>
          <div style={{ marginTop: 4 }}><strong style={{ color: '#e2e8f0' }}>DERIVED</strong> — upwind fire count · Fire Influence Score · potential crop-residue classification</div>
          <div style={{ marginTop: 4 }}><strong style={{ color: '#e2e8f0' }}>PREDICTED</strong> — LightGBM AQI forecast (production model does not yet use live NASA fire features)</div>
          {(fireWhy?.data_sources || []).map((s) => (
            <div key={`${s.field}-${s.source}`} style={{ marginTop: 4, color: '#64748b' }}>
              {s.field}: {s.source} ({s.kind})
            </div>
          ))}
        </div>
      </Collapsible>
    </div>
  );
});

export default AqiIntelligenceHub;

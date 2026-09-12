import { memo, useMemo, useState } from 'react';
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
  safeAqiNumber,
} from '../adapters/aqiForecastAdapter';
import DataEngine from '../engines/DataEngine';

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
  const [open, setOpen] = useState({
    why: true,
    exposure: false,
    priority: false,
    reco: true,
    health: false,
  });
  const toggle = (id) => setOpen((s) => ({ ...s, [id]: !s[id] }));

  const why = useMemo(
    () => buildWhyHereNarrative(view?.localExplain, view?.forecastDrivers, {
      aqi: hotspot?.aqi ?? view?.currentAqi,
      trendPct: view?.decision?.trendPct ?? hotspot?.trendPct,
    }),
    [view, hotspot],
  );

  const exposure = useMemo(
    () => buildPopulationExposureEstimate(surface, 'current'),
    [surface],
  );

  const facilities = useMemo(() => {
    try {
      return DataEngine.getFacilityData?.() || null;
    } catch {
      return null;
    }
  }, []);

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
      </Collapsible>
    </div>
  );
});

export default AqiIntelligenceHub;

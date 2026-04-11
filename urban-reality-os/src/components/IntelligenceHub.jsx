import { memo, useMemo, useState, useCallback } from 'react';

const TAB = {
  INSIGHTS: 'insights',
  PREDICT: 'predict',
  RECS: 'recs',
};

function BarRow({ label, value, max = 100, color = '#60a5fa' }) {
  const pct = Math.min(100, Math.max(0, (value / max) * 100));
  return (
    <div style={{ marginBottom: 8 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#94a3b8', marginBottom: 2 }}>
        <span>{label}</span>
        <span>{typeof value === 'number' ? Math.round(value) : value}</span>
      </div>
      <div style={{ height: 5, borderRadius: 3, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
        <div style={{ width: `${pct}%`, height: '100%', background: color, borderRadius: 3 }} />
      </div>
    </div>
  );
}

const IntelligenceHub = memo(function IntelligenceHub({
  locationData,
  urbanAnalysis,
  analysisLoading,
  activeLocation,
}) {
  const [tab, setTab] = useState(TAB.INSIGHTS);
  const features = locationData?.intelligenceFeatures;
  const projections = locationData?.scenarioProjections;
  const recs = locationData?.intelligenceRecommendations;
  const conf = locationData?.intelligenceConfidenceScore;

  const confLabel = useMemo(() => {
    if (conf == null) return '—';
    if (conf >= 0.72) return '🟢 High';
    if (conf >= 0.42) return '🟡 Medium';
    return '🔴 Estimated';
  }, [conf]);

  const onFeedback = useCallback((helpful) => {
    try {
      const key = 'ur-intel-feedback';
      const prev = JSON.parse(localStorage.getItem(key) || '[]');
      const row = {
        t: Date.now(),
        helpful,
        lat: locationData?.lat,
        lng: locationData?.lng,
        place: locationData?.placeName,
      };
      localStorage.setItem(key, JSON.stringify([row, ...prev].slice(0, 200)));
    } catch {
      /* ignore */
    }
  }, [locationData?.lat, locationData?.lng, locationData?.placeName]);

  if (!activeLocation || activeLocation.isInitialLoading) return null;

  const tabs = [
    { id: TAB.INSIGHTS, label: 'Insights' },
    { id: TAB.PREDICT, label: 'Predictions' },
    { id: TAB.RECS, label: 'Actions' },
  ];

  return (
    <section
      style={{
        position: 'fixed',
        top: 76,
        right: 16,
        width: 340,
        maxHeight: 'min(72vh, 640px)',
        zIndex: 19,
        pointerEvents: 'auto',
        borderRadius: 16,
        border: '1px solid rgba(255,255,255,0.1)',
        background: 'rgba(8, 12, 28, 0.92)',
        backdropFilter: 'blur(14px)',
        boxShadow: '0 20px 50px rgba(0,0,0,0.35)',
        color: '#e2e8f0',
        fontFamily: 'Inter, system-ui, sans-serif',
        display: 'flex',
        flexDirection: 'column',
        overflow: 'hidden',
      }}
    >
      <header style={{ padding: '12px 14px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
        <div style={{ fontSize: 10, fontWeight: 700, letterSpacing: '0.2em', color: '#818cf8', textTransform: 'uppercase' }}>
          AI Intelligence Hub
        </div>
        <div style={{ fontSize: 13, fontWeight: 700, marginTop: 4 }}>
          {locationData?.placeName || activeLocation?.placeName || 'Selected area'}
        </div>
        <div style={{ fontSize: 10, color: '#64748b', marginTop: 4 }}>
          Model confidence: {confLabel}
          {conf != null && ` (${Math.round(conf * 100)}%)`}
        </div>
        <div style={{ display: 'flex', gap: 6, marginTop: 10 }}>
          {tabs.map((x) => (
            <button
              key={x.id}
              type="button"
              onClick={() => setTab(x.id)}
              style={{
                flex: 1,
                padding: '6px 4px',
                borderRadius: 8,
                border: tab === x.id ? '1px solid rgba(129,140,248,0.55)' : '1px solid rgba(255,255,255,0.08)',
                background: tab === x.id ? 'rgba(99,102,241,0.2)' : 'rgba(255,255,255,0.04)',
                color: tab === x.id ? '#e0e7ff' : '#94a3b8',
                fontSize: 11,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {x.label}
            </button>
          ))}
        </div>
      </header>

      <div className="custom-scrollbar" style={{ padding: 12, overflow: 'auto', flex: 1 }}>
        {tab === TAB.INSIGHTS && (
          <div>
            {features && (
              <div style={{ marginBottom: 12, padding: 10, borderRadius: 12, background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.06)' }}>
                <div style={{ fontSize: 10, color: '#94a3b8', marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.15em' }}>Feature snapshot</div>
                <BarRow label="Green cover %" value={features.greenCover} max={100} color="#34d399" />
                <BarRow label="Hospital density /100k" value={features.hospitalDensity * 20} max={100} color="#22d3ee" />
                <BarRow label="Night lights (proxy)" value={features.nightLightIntensity * 100} max={100} color="#fbbf24" />
                <div style={{ fontSize: 10, color: '#64748b', marginTop: 6 }}>
                  Satellite: {features.satelliteSource || '—'}
                  {features.avgTemperature != null && ` · ~${features.avgTemperature}°C`}
                </div>
              </div>
            )}
            {analysisLoading && (
              <div style={{ fontSize: 12, color: '#94a3b8' }}>Generating LLM narrative…</div>
            )}
            {!analysisLoading && urbanAnalysis && (
              <div style={{ fontSize: 12, lineHeight: 1.55, color: '#cbd5e1', whiteSpace: 'pre-wrap' }}>
                {urbanAnalysis}
              </div>
            )}
            {!analysisLoading && !urbanAnalysis && (
              <div style={{ fontSize: 12, color: '#64748b' }}>No narrative yet — select a location on the map.</div>
            )}
            <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
              <button type="button" onClick={() => onFeedback(true)} style={fbBtn}>👍 Helpful</button>
              <button type="button" onClick={() => onFeedback(false)} style={fbBtn}>👎 Off</button>
            </div>
            <div style={{ fontSize: 9, color: '#475569', marginTop: 6 }}>Feedback stored locally for product learning.</div>
          </div>
        )}

        {tab === TAB.PREDICT && (
          <div>
            {!projections?.length && (
              <div style={{ fontSize: 12, color: '#64748b' }}>Projections appear after a map click.</div>
            )}
            {projections?.map((p) => (
              <div
                key={p.year}
                style={{
                  marginBottom: 12,
                  padding: 10,
                  borderRadius: 12,
                  background: 'rgba(255,255,255,0.04)',
                  border: '1px solid rgba(255,255,255,0.06)',
                }}
              >
                <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 8 }}>{p.year}</div>
                <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 8 }}>
                  Population (model):{' '}
                  <strong style={{ color: '#e2e8f0' }}>{p.population?.toLocaleString?.() ?? p.population}</strong>
                  {' '}
                  <span style={{ color: '#a78bfa' }}>
                    ({p.populationDeltaPct >= 0 ? '+' : ''}
                    {p.populationDeltaPct}%)
                  </span>
                </div>
                <BarRow label="Livability" value={p.livability} color="#4ade80" />
                <BarRow label="Risk" value={p.risk} color="#f87171" />
                <div style={{ fontSize: 10, color: '#64748b', marginTop: 6 }}>
                  Flood stress {Math.round(p.floodRiskIndex)} · Heat stress {Math.round(p.heatStressIndex)} · Temp ~{p.avgTempC}°C
                </div>
              </div>
            ))}
          </div>
        )}

        {tab === TAB.RECS && (
          <div>
            {!recs?.length && <div style={{ fontSize: 12, color: '#64748b' }}>Recommendations load after intelligence fusion.</div>}
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12, color: '#cbd5e1', lineHeight: 1.5 }}>
              {recs?.map((r) => (
                <li key={r.id} style={{ marginBottom: 10 }}>
                  <span style={{ marginRight: 6 }}>{r.icon}</span>
                  {r.text}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </section>
  );
});

const fbBtn = {
  flex: 1,
  padding: '8px 10px',
  borderRadius: 10,
  border: '1px solid rgba(255,255,255,0.12)',
  background: 'rgba(255,255,255,0.06)',
  color: '#cbd5e1',
  fontSize: 11,
  cursor: 'pointer',
};

export default IntelligenceHub;

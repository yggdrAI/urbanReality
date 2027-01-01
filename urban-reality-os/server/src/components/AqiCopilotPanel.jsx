import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import useMapStore from '../store/useMapStore';
import { buildAqiDecisionContext } from '../adapters/aqiDecisionContext';
import {
  chatAqiCopilot,
  fetchAqiGeminiStatus,
} from '../adapters/aqiGeminiClient';
import { summarize } from '../ui/workspace/metrics';
import DataEngine from '../engines/DataEngine';

const SUGGESTIONS = [
  'Which stations rank highest?',
  'Why is AQI high here?',
  'What will happen over the next 24 hours?',
  'What are the main pollution drivers?',
  'How reliable is this forecast?',
  'Which nearby areas need attention?',
  'What should citizens do?',
  'What should authorities do?',
  'Which hotspot should be prioritized?',
];

const chipStyle = (active) => ({
  border: active ? '1px solid rgba(56,189,248,0.55)' : '1px solid rgba(148,163,184,0.22)',
  background: active ? 'rgba(14,165,233,0.18)' : 'rgba(15,23,42,0.55)',
  color: '#e2e8f0',
  borderRadius: 8,
  padding: '5px 8px',
  fontSize: 10,
  fontWeight: 600,
  cursor: 'pointer',
  textAlign: 'left',
});

/**
 * Compact AI Air Quality Copilot — grounded on selected station / surface context.
 */
const AqiCopilotPanel = memo(function AqiCopilotPanel({ view, surface = null, hotspot = null }) {
  const stationId = useMapStore((s) => s.aqiForecastStationId);
  const horizon = useMapStore((s) => s.aqiMapHorizon) || 'current';
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState({ configured: null });
  const [messages, setMessages] = useState([]);
  const [error, setError] = useState(null);
  const listRef = useRef(null);
  const generation = useRef(0);

  const facilities = useMemo(() => {
    try {
      return DataEngine.getFacilityData?.() || null;
    } catch {
      return null;
    }
  }, []);

  const context = useMemo(
    () => buildAqiDecisionContext({
      view,
      surface,
      hotspot,
      facilityData: facilities,
      horizon,
    }),
    [view, surface, hotspot, facilities, horizon],
  );

  useEffect(() => {
    let alive = true;
    fetchAqiGeminiStatus().then((s) => {
      if (alive) setStatus(s);
    });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    generation.current++;
    setBusy(false);
    setMessages([]);
    setError(null);
  }, [stationId,horizon]);

  useEffect(() => {
    if (listRef.current) {
      listRef.current.scrollTop = listRef.current.scrollHeight;
    }
  }, [messages, busy]);

  const ask = useCallback(async (question) => {
    const q = String(question || '').trim();
    if (!q || busy) return;
    setBusy(true);
    setError(null);
    setMessages((m) => [...m, { role: 'user', text: q }]);
    setInput('');
    const history = messages.slice(-6);
    const ticket = generation.current;
    if (/rank highest|most polluted|highest (aqi|pollution)/i.test(q)) {
      const {rows}=summarize(surface,horizon);
      const lines=rows.slice(0,5).map(r=>[r.station.name,r.value.toFixed(1)+' AQI',r.kind,r.source,r.date?.toISOString() || 'Unknown time'].join(' · '));
      setMessages(m=>[...m,{role:'assistant',local:true,text:lines.length?
        'Delhi NCR · '+(horizon==='current'?'latest available':'+'+horizon+' h')+' · descending station AQI. Times may differ.':'No station readings available at this horizon.',bullets:lines}]);
      setBusy(false);
      return;
    }
    const result = await chatAqiCopilot(context, q, history).catch(()=>null);
    if (generation.current !== ticket) return;
    const data = result?.data;
    const answer = data?.answer
      || result?.message
      || 'AI insights are temporarily unavailable.';
    setMessages((m) => [
      ...m,
      {
        role: 'assistant',
        text: answer,
        bullets: data?.bullets || [],
        caveats: Array.isArray(data?.caveats) ? data.caveats : [],
        evidence: [view?.stationName || stationId,view?.currentSource || 'Source unavailable',view?.currentTimestamp || 'Time unavailable',horizon==='current'?'latest available':'+'+horizon+'h forecast'].join(' · '),
        fallback: Boolean(result?.meta?.fallback || data?.fallback),
        generated_at: data?.generated_at || null,
      },
    ]);
    if (result?.meta?.fallback) {
      setError(result.message || 'AI insights are temporarily unavailable.');
    }
    setBusy(false);
  }, [busy, context, messages, horizon, surface, stationId, view]);

  const contextChips = [
    context.station?.name || stationId || 'Station',
    context.current?.aqi != null ? `AQI ${Math.round(context.current.aqi)}` : null,
    horizon === 'current' ? 'NOW' : `+${horizon}h`,
  ].filter(Boolean);

  return (
    <div
      data-testid="aqi-copilot"
      style={{
        marginTop: 12,
        borderTop: '1px solid rgba(148,163,184,0.14)',
        paddingTop: 10,
      }}
    >
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        style={{
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          border: 'none',
          background: 'transparent',
          color: '#e2e8f0',
          fontSize: 10,
          fontWeight: 800,
          letterSpacing: '0.08em',
          cursor: 'pointer',
          padding: 0,
        }}
      >
        <span>AI AIR QUALITY COPILOT {open ? '▾' : '▸'}</span>
        <span style={{ fontSize: 9, color: status.configured ? '#86efac' : '#fbbf24', fontWeight: 600 }}>
          {status.configured == null ? '…' : status.configured ? 'LIVE' : 'FALLBACK'}
        </span>
      </button>

      {open ? (
        <div style={{ marginTop: 8 }}>
          <div style={{ fontSize: 11, color: '#94a3b8', marginBottom: 6 }}>Ask about this area…</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, marginBottom: 8 }}>
            {contextChips.map((c) => (
              <span
                key={c}
                style={{
                  fontSize: 9,
                  color: '#cbd5e1',
                  background: 'rgba(15,23,42,0.65)',
                  border: '1px solid rgba(148,163,184,0.2)',
                  borderRadius: 999,
                  padding: '2px 7px',
                }}
              >
                {c}
              </span>
            ))}
          </div>

          <div style={{ fontSize: 9, color: '#64748b', marginBottom: 6, lineHeight: 1.35 }}>
            Grounded on: current AQI · forecast · explainability · hotspots · exposure (estimated) · data health.
            Numbers come from the ML engine — Gemini only interprets.
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 8 }}>
            {SUGGESTIONS.slice(0, 5).map((s) => (
              <button key={s} type="button" style={chipStyle(false)} disabled={busy} onClick={() => ask(s)}>
                {s}
              </button>
            ))}
          </div>

          <div
            ref={listRef}
            style={{
              maxHeight: 180,
              overflowY: 'auto',
              overflowX: 'hidden',
              marginBottom: 8,
              paddingRight: 2,
            }}
          >
            {messages.length === 0 && !busy ? (
              <div style={{ fontSize: 11, color: '#64748b' }}>
                Try a suggested question, or type your own about the selected station.
              </div>
            ) : null}
            {messages.map((m, i) => (
              <div
                key={`${m.role}-${i}`}
                style={{
                  marginBottom: 8,
                  padding: 8,
                  borderRadius: 10,
                  background: m.role === 'user' ? 'rgba(14,165,233,0.12)' : 'rgba(15,23,42,0.65)',
                  border: '1px solid rgba(148,163,184,0.16)',
                }}
              >
                <div style={{ fontSize: 9, color: '#64748b', marginBottom: 4, letterSpacing: '0.06em' }}>
                  {m.role === 'user' ? 'YOU' : m.local ? 'STATION DATA' : m.fallback ? 'AI · FALLBACK' : 'AI INTERPRETATION'}
                </div>
                <div style={{ fontSize: 11, color: '#e2e8f0', lineHeight: 1.4, whiteSpace: 'pre-wrap' }}>{m.text}</div>
                {(m.bullets || []).map((b) => (
                  <div key={b} style={{ fontSize: 10, color: '#cbd5e1', marginTop: 4 }}>• {b}</div>
                ))}
                {m.evidence && <small>{m.evidence}</small>}
                {m.caveats?.map((c,i)=><p key={i}>{String(c)}</p>)}
                {m.generated_at ? (
                  <div style={{ fontSize: 8, color: '#64748b', marginTop: 6 }}>Generated {m.generated_at}</div>
                ) : null}
              </div>
            ))}
            {busy ? (
              <div style={{ fontSize: 11, color: '#93c5fd' }}>Analyzing grounded context…</div>
            ) : null}
          </div>

          {error ? (
            <div style={{ fontSize: 10, color: '#fbbf24', marginBottom: 6 }}>{error}</div>
          ) : null}

          <form
            onSubmit={(e) => {
              e.preventDefault();
              ask(input);
            }}
            style={{ display: 'flex', gap: 6 }}
          >
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask the copilot…"
              disabled={busy}
              style={{
                flex: 1,
                minWidth: 0,
                borderRadius: 8,
                border: '1px solid rgba(148,163,184,0.28)',
                background: 'rgba(15,23,42,0.9)',
                color: '#e2e8f0',
                padding: '8px 10px',
                fontSize: 12,
              }}
            />
            <button
              type="submit"
              disabled={busy || !input.trim()}
              style={{
                border: 'none',
                borderRadius: 8,
                padding: '8px 12px',
                background: 'linear-gradient(135deg,#0ea5e9,#14b8a6)',
                color: '#04111f',
                fontWeight: 800,
                fontSize: 11,
                cursor: busy ? 'wait' : 'pointer',
                opacity: busy || !input.trim() ? 0.6 : 1,
              }}
            >
              Ask
            </button>
          </form>
        </div>
      ) : null}
    </div>
  );
});

export default AqiCopilotPanel;

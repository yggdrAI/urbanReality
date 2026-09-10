import React, { useEffect, useState } from 'react';
import useMapStore from '../../store/useMapStore';
import TemporalSimulationEngine from '../../engines/TemporalSimulationEngine';
import { SIMULATION_TIMELINE_MARKS } from '../../constants/geospatialConstants';

export default function SimulationTimeline() {
  const setTimelineState = useMapStore((s) => s.setTimelineState);
  const [state, setState] = useState(() => TemporalSimulationEngine.getState());

  useEffect(() => {
    TemporalSimulationEngine.initialize();
    return TemporalSimulationEngine.subscribe((next) => {
      setState(next);
      setTimelineState({
        currentMinute: next.currentMinute,
        playing: next.playing,
      });
    });
  }, [setTimelineState]);

  const frame = state.frame || {};

  return (
    <div style={{
      padding: '12px 14px',
      borderRadius: 14,
      background: 'rgba(15,23,42,0.88)',
      border: '1px solid rgba(148,163,184,0.18)',
      color: '#f8fafc',
      minWidth: 320,
    }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
        <div style={{ fontSize: 11, letterSpacing: '0.12em', textTransform: 'uppercase', color: '#94a3b8' }}>
          Simulation Timeline
        </div>
        <div style={{ fontFamily: 'monospace', fontSize: 16, fontWeight: 700 }}>
          T+{state.currentMinute} min
        </div>
      </div>

      <input
        type="range"
        min={0}
        max={180}
        step={30}
        value={state.currentMinute}
        onChange={(event) => TemporalSimulationEngine.seek(Number(event.target.value))}
        style={{ width: '100%', marginBottom: 10 }}
      />

      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 10, color: '#94a3b8', marginBottom: 12 }}>
        {SIMULATION_TIMELINE_MARKS.map((mark) => (
          <span key={mark}>{mark}m</span>
        ))}
      </div>

      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        <button type="button" onClick={() => TemporalSimulationEngine.play()} style={btnStyle}>Play</button>
        <button type="button" onClick={() => TemporalSimulationEngine.pause()} style={btnStyle}>Pause</button>
        <button type="button" onClick={() => TemporalSimulationEngine.reset()} style={btnStyle}>Reset</button>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8, fontSize: 12 }}>
        <Metric label="Flooded" value={frame.floodedKm2 != null ? `${frame.floodedKm2} km²` : '—'} />
        <Metric label="Affected" value={frame.affectedPopulation != null ? frame.affectedPopulation.toLocaleString() : '—'} />
        <Metric label="Traffic" value={frame.trafficLoad != null ? `${Math.round(frame.trafficLoad * 100)}%` : '—'} />
      </div>
    </div>
  );
}

function Metric({ label, value }) {
  return (
    <div style={{ padding: '8px 10px', borderRadius: 10, background: 'rgba(30,41,59,0.72)' }}>
      <div style={{ color: '#94a3b8', fontSize: 10, textTransform: 'uppercase' }}>{label}</div>
      <div style={{ fontWeight: 600 }}>{value}</div>
    </div>
  );
}

const btnStyle = {
  flex: 1,
  padding: '8px 10px',
  borderRadius: 10,
  border: '1px solid rgba(148,163,184,0.24)',
  background: 'rgba(30,41,59,0.85)',
  color: '#f8fafc',
  cursor: 'pointer',
};

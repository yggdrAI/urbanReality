import { memo, useMemo, useState, useEffect } from 'react';
import { List } from 'react-window';
import usePerformanceTelemetry from '../hooks/usePerformanceTelemetry';
import useMapStore from '../store/useMapStore';

const panelStyle = {
  position: 'fixed',
  top: 12,
  right: 12,
  width: 360,
  height: 380,
  zIndex: 10030,
  borderRadius: 12,
  border: '1px solid rgba(148,163,184,0.3)',
  background: 'rgba(2, 6, 23, 0.9)',
  backdropFilter: 'blur(10px)',
  color: '#e2e8f0',
  boxShadow: '0 10px 30px rgba(2,6,23,0.5)',
  display: 'flex',
  flexDirection: 'column',
  overflow: 'hidden',
  fontFamily: "'Inter', system-ui, sans-serif",
};

function Stat({ label, value, tone = '#e2e8f0' }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}>
      <span style={{ color: '#94a3b8' }}>{label}</span>
      <span style={{ color: tone, fontWeight: 700 }}>{value}</span>
    </div>
  );
}

function EventRow({ index, style, data }) {
  const item = data[index];
  if (!item) return null;
  const time = new Date(item.ts).toLocaleTimeString();
  const text = `${time}  ${item.type}`;
  return (
    <div style={{ ...style, fontSize: 11, color: '#cbd5e1', padding: '2px 6px', borderBottom: '1px solid rgba(148,163,184,0.08)' }}>
      {text}
    </div>
  );
}

function RenderRow({ index, style, data }) {
  const [name, count] = data[index] || [];
  return (
    <div style={{ ...style, fontSize: 11, color: '#cbd5e1', padding: '2px 6px', borderBottom: '1px solid rgba(148,163,184,0.08)', display: 'flex', justifyContent: 'space-between' }}>
      <span style={{ color: '#93c5fd' }}>{name}</span>
      <span>{count}</span>
    </div>
  );
}

const PerformanceOverlay = memo(function PerformanceOverlay() {
  const [activeTab, setActiveTab] = useState('system');
  const [open, setOpen] = useState(false);
  const snapshot = usePerformanceTelemetry(open);
  const debugMode = useMapStore((s) => s.debugMode);

  useEffect(() => {
    const onKeyDown = (event) => {
      if (event.key.toLowerCase() === 'p' && event.shiftKey) {
        event.preventDefault();
        setOpen((prev) => !prev);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (debugMode && !open) {
      setOpen(true);
    }
  }, [debugMode, open]);

  const fpsTone = snapshot.fps >= 55 ? '#4ade80' : snapshot.fps >= 40 ? '#fbbf24' : '#f87171';
  const topRenderers = useMemo(() => {
    const rows = Object.entries(snapshot.renderCounts || {});
    rows.sort((a, b) => b[1] - a[1]);
    return rows.slice(0, 80);
  }, [snapshot.renderCounts]);

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        style={{
          position: 'fixed',
          top: 12,
          right: 12,
          zIndex: 10030,
          borderRadius: 10,
          border: '1px solid rgba(148,163,184,0.3)',
          background: 'rgba(2, 6, 23, 0.82)',
          color: '#cbd5e1',
          padding: '8px 10px',
          fontSize: 12,
          cursor: 'pointer',
        }}
      >
        Perf HUD (Shift+P)
      </button>
    );
  }

  return (
    <div style={panelStyle}>
      <div style={{ padding: '10px 12px', borderBottom: '1px solid rgba(148,163,184,0.2)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div style={{ fontWeight: 700, fontSize: 13, color: '#7dd3fc' }}>Runtime Performance</div>
          <div style={{ fontSize: 11, color: '#94a3b8' }}>FPS, long tasks, memory, API, render churn</div>
        </div>
        <button onClick={() => setOpen(false)} style={{ background: 'transparent', color: '#94a3b8', border: 'none', cursor: 'pointer', fontSize: 16 }}>x</button>
      </div>

      <div style={{ display: 'flex', gap: 6, padding: '8px 10px' }}>
        {['system', 'events', 'renders'].map((tab) => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            style={{
              borderRadius: 8,
              border: activeTab === tab ? '1px solid #38bdf8' : '1px solid rgba(148,163,184,0.2)',
              background: activeTab === tab ? 'rgba(56,189,248,0.2)' : 'rgba(15,23,42,0.6)',
              color: activeTab === tab ? '#e0f2fe' : '#cbd5e1',
              fontSize: 11,
              padding: '6px 8px',
              cursor: 'pointer',
              textTransform: 'capitalize',
            }}
          >
            {tab}
          </button>
        ))}
      </div>

      <div style={{ flex: 1, padding: '0 10px 10px 10px', minHeight: 0 }}>
        {activeTab === 'system' && (
          <div>
            <Stat label="FPS" value={snapshot.fps} tone={fpsTone} />
            <Stat label="Frame (ms)" value={snapshot.frameTimeMs} />
            <Stat label="CPU est" value={`${snapshot.cpuUsagePct}%`} tone={snapshot.cpuUsagePct <= 75 ? '#4ade80' : '#fbbf24'} />
            <Stat label="Dropped Frames" value={snapshot.droppedFrames} tone={snapshot.droppedFrames < 80 ? '#4ade80' : '#f87171'} />
            <Stat label="Jank Events" value={snapshot.jankEvents} tone={snapshot.jankEvents < 30 ? '#4ade80' : '#f87171'} />
            <Stat label="Long Tasks" value={snapshot.longTaskCount} tone={snapshot.longTaskCount < 20 ? '#4ade80' : '#f87171'} />
            <Stat label="Memory" value={snapshot.memoryMB != null ? `${snapshot.memoryMB} / ${snapshot.memoryTotalMB || '-'} MB` : 'N/A'} />
            <Stat label="Peak Spike" value={`${snapshot.memorySpikeMB || 0} MB`} />
            <Stat label="Active Layers" value={snapshot.activeLayers} />
            <Stat label="Active Panel" value={snapshot.activePanel || '-'} />
            <Stat label="API latency" value={`${snapshot.apiLatencyMs} ms`} tone={snapshot.apiLatencyMs <= 300 ? '#4ade80' : '#fbbf24'} />
            <Stat label="Pending API" value={snapshot.pendingApiRequests} />
          </div>
        )}

        {activeTab === 'events' && (
          <List
            width={336}
            height={246}
            itemCount={snapshot.events.length}
            itemSize={24}
            itemData={snapshot.events.slice().reverse()}
          >
            {EventRow}
          </List>
        )}

        {activeTab === 'renders' && (
          <List
            width={336}
            height={246}
            itemCount={topRenderers.length}
            itemSize={24}
            itemData={topRenderers}
          >
            {RenderRow}
          </List>
        )}
      </div>
    </div>
  );
});

export default PerformanceOverlay;

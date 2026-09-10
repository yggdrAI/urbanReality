import React from 'react';
import useMapStore from '../../store/useMapStore';
import DrawEngine from '../../engines/DrawEngine';
import GeospatialBootstrap from '../../engines/GeospatialBootstrap';

const MODES = [
  { id: 'simple_select', label: 'Select' },
  { id: 'draw_point', label: 'Point' },
  { id: 'draw_line_string', label: 'Line' },
  { id: 'draw_polygon', label: 'Polygon' },
];

export default function DrawToolbar({ onRequireDraw }) {
  const drawMode = useMapStore((s) => s.geo.drawMode);
  const setDrawMode = useMapStore((s) => s.setDrawMode);
  const setDrawnFeatures = useMapStore((s) => s.setDrawnFeatures);
  const featureCount = useMapStore((s) => s.geo.drawnFeatures?.features?.length || 0);

  const ensureDraw = () => {
    onRequireDraw?.();
    GeospatialBootstrap.ensureDraw(undefined, {
      onChange: (collection) => setDrawnFeatures(collection),
    });
  };

  return (
    <div style={{
      display: 'flex',
      gap: 6,
      flexWrap: 'wrap',
      padding: '10px 12px',
      borderRadius: 12,
      background: 'rgba(15,23,42,0.88)',
      border: '1px solid rgba(148,163,184,0.18)',
    }}
    >
      {MODES.map((mode) => (
        <button
          key={mode.id}
          type="button"
          onClick={() => {
            ensureDraw();
            setDrawMode(mode.id);
            DrawEngine.setMode(mode.id);
          }}
          style={{
            padding: '6px 10px',
            borderRadius: 999,
            border: '1px solid rgba(148,163,184,0.24)',
            background: drawMode === mode.id ? 'rgba(59,130,246,0.28)' : 'rgba(30,41,59,0.72)',
            color: '#f8fafc',
            cursor: 'pointer',
            fontSize: 12,
          }}
        >
          {mode.label}
        </button>
      ))}
      <button
        type="button"
        onClick={() => {
          ensureDraw();
          DrawEngine.clear();
        }}
        style={{
          padding: '6px 10px',
          borderRadius: 999,
          border: '1px solid rgba(248,113,113,0.35)',
          background: 'rgba(127,29,29,0.35)',
          color: '#fecaca',
          cursor: 'pointer',
          fontSize: 12,
        }}
      >
        Clear
      </button>
      <span style={{ marginLeft: 'auto', alignSelf: 'center', fontSize: 12, color: '#94a3b8' }}>
        {featureCount} feature{featureCount === 1 ? '' : 's'}
      </span>
    </div>
  );
}

/**
 * Minimal sim-asset inspector — reads WorldState only.
 * Phase 4: functional, not a visual redesign.
 */
import { memo } from 'react';
import { useSimulationInteraction } from '../simulation/useSimulationInteraction.js';
import KPIRegistry from '../simulation/kpi/KPIRegistry.js';
import { getBuildingByType } from '../core/building/BuildingRegistry.js';

const SimAssetInspector = memo(function SimAssetInspector() {
  const {
    selectedEntity,
    selectedEntityId,
    isInspecting,
    clearSelection,
    deleteSelected,
    mode,
  } = useSimulationInteraction();

  if (mode !== 'INSPECTING' && mode !== 'SELECTING') return null;
  if (!selectedEntityId) return null;

  const entity = selectedEntity;
  const def = entity ? getBuildingByType(entity.type) : null;
  const loc = entity?.location || entity?.position;
  const budgetKpi = KPIRegistry.get('budget');

  return (
    <aside
      className="sim-asset-inspector"
      aria-label="Selected simulation asset"
      style={{
        position: 'fixed',
        right: 16,
        top: 96,
        zIndex: 40,
        width: 280,
        maxWidth: 'calc(100vw - 32px)',
        padding: '12px 14px',
        borderRadius: 10,
        background: 'rgba(8, 15, 32, 0.94)',
        border: '1px solid rgba(148,163,184,0.28)',
        color: '#e2e8f0',
        font: '12px/1.4 system-ui, sans-serif',
        boxShadow: '0 12px 28px rgba(0,0,0,0.4)',
      }}
    >
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
        <div>
          <div style={{ fontSize: 10, letterSpacing: '0.08em', color: '#94a3b8', fontWeight: 700 }}>
            {def?.category?.toUpperCase() || 'ASSET'}
          </div>
          <div style={{ fontSize: 16, fontWeight: 800, marginTop: 2 }}>
            {def?.name || entity?.type || 'Unknown'}
          </div>
        </div>
        <button
          type="button"
          onClick={() => clearSelection()}
          aria-label="Close inspector"
          style={{
            background: 'transparent',
            border: 'none',
            color: '#94a3b8',
            cursor: 'pointer',
            fontSize: 16,
          }}
        >
          ×
        </button>
      </div>

      <div style={{ marginTop: 10, fontSize: 11, color: '#94a3b8' }}>ID</div>
      <div style={{ fontFamily: 'ui-monospace, monospace', fontSize: 11 }}>{selectedEntityId}</div>

      <div style={{ marginTop: 10, fontSize: 11, color: '#94a3b8' }}>LOCATION</div>
      <div>
        {loc && Number.isFinite(Number(loc.lng))
          ? `${Number(loc.lat).toFixed(4)}, ${Number(loc.lng).toFixed(4)}`
          : 'Model unavailable'}
      </div>

      <div style={{ marginTop: 10, fontSize: 11, color: '#94a3b8' }}>COST</div>
      <div>{entity?.cost != null ? `$${Number(entity.cost).toLocaleString()}` : 'Model unavailable'}</div>

      <div style={{ marginTop: 10, fontSize: 11, color: '#94a3b8' }}>BUDGET (city)</div>
      <div>{budgetKpi.available ? `$${Number(budgetKpi.value).toLocaleString()}` : 'Model unavailable'}</div>

      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        <button
          type="button"
          onClick={() => deleteSelected()}
          style={{
            flex: 1,
            padding: '8px 10px',
            borderRadius: 8,
            border: '1px solid rgba(239,68,68,0.45)',
            background: 'rgba(239,68,68,0.12)',
            color: '#fecaca',
            cursor: 'pointer',
            fontWeight: 700,
          }}
        >
          Delete
        </button>
      </div>
      {!isInspecting && null}
    </aside>
  );
});

export default SimAssetInspector;

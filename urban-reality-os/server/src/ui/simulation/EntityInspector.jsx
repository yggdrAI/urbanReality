import FloatingPanel from './FloatingPanel.jsx';
import { getBuildingByType } from '../../core/building/BuildingRegistry.js';
import { useSimulationInteraction } from '../../simulation/useSimulationInteraction.js';
import KPIRegistry from '../../simulation/kpi/KPIRegistry.js';

/**
 * Contextual inspector — WorldState only, no fabricated impact.
 */
export default function EntityInspector() {
  const {
    selectedEntity,
    selectedEntityId,
    clearSelection,
    deleteSelected,
    mode,
  } = useSimulationInteraction();

  if (mode !== 'INSPECTING' && mode !== 'SELECTING') return null;
  if (!selectedEntityId) return null;

  const entity = selectedEntity;
  const def = entity ? getBuildingByType(entity.type) : null;
  const loc = entity?.location || entity?.position;
  const budget = KPIRegistry.get('budget');

  return (
    <div className="sim-inspector-wrap">
      <FloatingPanel
        title={def?.category || 'Asset'}
        subtitle={def?.name || entity?.type || 'Unknown'}
        size="md"
        onClose={() => clearSelection()}
        aria-label="Selected entity"
        footer={(
          <>
            <button type="button" className="sim-btn" disabled title="Move requires Phase 6 API">
              Move
            </button>
            <button type="button" className="sim-btn" disabled title="Rotate requires Phase 6 API">
              Rotate
            </button>
            <button type="button" className="sim-btn sim-btn--danger" onClick={() => deleteSelected()}>
              Delete
            </button>
          </>
        )}
      >
        <div className="sim-insp-block">
          <div className="sim-insp-label">ID</div>
          <div className="sim-insp-mono">{selectedEntityId}</div>
        </div>
        <div className="sim-insp-block">
          <div className="sim-insp-label">Location</div>
          <div>
            {loc && Number.isFinite(Number(loc.lat))
              ? `${Number(loc.lat).toFixed(4)}°N · ${Number(loc.lng).toFixed(4)}°E`
              : 'Model unavailable'}
          </div>
        </div>
        <div className="sim-insp-block">
          <div className="sim-insp-label">Cost</div>
          <div>{entity?.cost != null ? `$${Number(entity.cost).toLocaleString()}` : 'Model unavailable'}</div>
        </div>
        <div className="sim-insp-block">
          <div className="sim-insp-label">City budget</div>
          <div>{budget.available ? `$${Number(budget.value).toLocaleString()}` : 'Model unavailable'}</div>
        </div>
        <div className="sim-insp-block">
          <div className="sim-insp-label">Impact</div>
          <div className="sim-text-muted">Model unavailable</div>
        </div>
        <div className="sim-insp-block">
          <div className="sim-insp-label">✦ AI insight</div>
          <div className="sim-text-muted">No analysis run for this asset.</div>
        </div>
      </FloatingPanel>
    </div>
  );
}

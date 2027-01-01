import { getBuildingByType } from '../../core/building/BuildingRegistry.js';
import { useSimulationInteraction } from '../../simulation/useSimulationInteraction.js';

/**
 * Placement / confirming chrome — presentation only.
 * Confirm still goes through SimulationInteraction.confirmPlacement → CommandBus.
 */
export default function PlacementHUD({ onApply, onCancelConfirm }) {
  const {
    isPlacing,
    mode,
    tool,
    interaction,
  } = useSimulationInteraction();

  const def = tool ? getBuildingByType(tool) : null;
  const preview = interaction.placementPreview || interaction.ephemeralPreview;
  const confirming = mode === 'CONFIRMING';

  if (!isPlacing && !confirming) return null;

  const checks = [];
  if (preview) {
    const valid = Boolean(preview.valid ?? preview.isValid);
    checks.push({
      ok: valid,
      warn: false,
      text: valid ? 'Buildable location' : (preview.reason || 'Invalid location'),
    });
    checks.push({ ok: null, warn: false, text: 'Road access — Not evaluated' });
    checks.push({ ok: null, warn: false, text: 'Utilities — Not evaluated' });
    checks.push({ ok: null, warn: true, text: 'Flood / slope — Not evaluated' });
  }

  return (
    <div className="sim-placement-hud" role="status">
      <div className="sim-placement-hud__banner">
        <strong>{confirming ? 'CONFIRM' : 'PLACING'}</strong>
        <span>· {def?.name || tool || 'Asset'}</span>
        <span className="sim-placement-hud__hint">
          {confirming
            ? 'Apply to commit via CommandBus'
            : 'Click map to preview · ESC cancel · R rotate'}
        </span>
      </div>

      {preview && (
        <div className={`sim-validation ${preview.valid || preview.isValid ? 'is-ok' : 'is-bad'}`}>
          <div className="sim-validation__title">Placement</div>
          <ul className="sim-validation__list">
            {checks.map((c) => (
              <li key={c.text}>
                <span className="sim-validation__mark">
                  {c.ok === true ? '✓' : c.ok === false ? '✕' : '·'}
                </span>
                {c.text}
              </li>
            ))}
          </ul>
          {def?.cost != null && (
            <div className="sim-validation__cost">
              Estimated cost{' '}
              <strong>${Number(def.cost).toLocaleString()}</strong>
            </div>
          )}
        </div>
      )}

      {confirming && (
        <div className="sim-confirm-bar">
          <button type="button" className="sim-btn sim-btn--primary" onClick={onApply}>
            Apply
          </button>
          <button type="button" className="sim-btn" onClick={onCancelConfirm}>
            Cancel
          </button>
        </div>
      )}
    </div>
  );
}

/**
 * DEV-only interaction debug strip.
 */
import { memo } from 'react';
import { useSimulationInteraction } from '../simulation/useSimulationInteraction.js';
import CommandBus from '../simulation/CommandBus.js';
import WorldState from '../simulation/WorldState.js';

const isDev = typeof import.meta !== 'undefined' && import.meta.env?.DEV;

const DevInteractionOverlay = memo(function DevInteractionOverlay() {
  const { mode, tool, selectedEntityId, isPlacing } = useSimulationInteraction();
  if (!isDev) return null;

  const last = CommandBus.getLastResult();
  const clock = WorldState.getSnapshot().simulation.clock;
  const preview = WorldState.getSnapshot().simulation.interaction.placementPreview;
  const running = WorldState.getSnapshot().simulation.running;

  return (
    <div
      aria-hidden="true"
      style={{
        position: 'fixed',
        left: 12,
        bottom: 72,
        zIndex: 50,
        padding: '8px 10px',
        borderRadius: 8,
        background: 'rgba(2,6,23,0.88)',
        border: '1px solid rgba(56,189,248,0.35)',
        color: '#bae6fd',
        font: '10px/1.45 ui-monospace, monospace',
        pointerEvents: 'none',
        maxWidth: 320,
      }}
    >
      <div>MODE {mode}{isPlacing ? ' · placing' : ''}</div>
      <div>ASSET {tool || '—'}</div>
      <div>PREVIEW {preview ? (preview.valid ? 'VALID' : 'INVALID') : '—'}</div>
      <div>SELECT {selectedEntityId || '—'}</div>
      <div>CMD {CommandBus.getLastCommand()?.type || '—'} {last?.success === false ? 'FAIL' : last?.success ? 'OK' : ''}</div>
      <div>TIME D{clock.day} {String(Math.floor(clock.hour)).padStart(2, '0')}:00 {running ? 'RUN' : 'PAUSE'}</div>
    </div>
  );
});

export default DevInteractionOverlay;

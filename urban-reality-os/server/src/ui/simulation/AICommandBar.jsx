import { useEffect, useState } from 'react';
import UrbanAI, { AI_UI_STATES } from '../../simulation/ai/UrbanAI.js';
import { useSimulationInteraction } from '../../simulation/useSimulationInteraction.js';

/**
 * Wired AI command bar — NL → UrbanAI → ProposalTransaction (no direct WorldState writes).
 */
export default function AICommandBar({ onProposal }) {
  const [value, setValue] = useState('');
  const [status, setStatus] = useState(null);
  const [aiState, setAiState] = useState(AI_UI_STATES.IDLE);
  const { selectedEntityId } = useSimulationInteraction();

  useEffect(() => UrbanAI.subscribe(({ state }) => setAiState(state)), []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    window.__UR_SIMULATION__ = {
      ...(window.__UR_SIMULATION__ || {}),
      UrbanAI,
    };
    window.UR_SIMULATION = window.__UR_SIMULATION__;
  }, []);

  const submit = async (e) => {
    e?.preventDefault?.();
    const q = value.trim();
    if (!q) return;
    setValue('');
    setStatus(null);
    const result = await UrbanAI.handleCommand(q, { selectedEntityId });
    if (!result.ok) {
      setStatus(result.fallback || result.errors?.join(' ') || 'Urban AI unavailable.');
      return;
    }
    setStatus(`Proposal ready · ${result.proposal?.title || 'OK'}`);
    onProposal?.(result.proposal);
  };

  const stateLabel = {
    [AI_UI_STATES.IDLE]: null,
    [AI_UI_STATES.THINKING]: 'Thinking…',
    [AI_UI_STATES.RETRIEVING_DATA]: 'Retrieving data…',
    [AI_UI_STATES.ANALYZING]: 'Analyzing…',
    [AI_UI_STATES.PROPOSAL_READY]: 'Proposal ready',
    [AI_UI_STATES.ERROR]: 'Error',
    [AI_UI_STATES.UNAVAILABLE]: 'Urban AI unavailable',
  }[aiState];

  return (
    <form className="sim-ai-bar" onSubmit={submit} aria-label="Urban AI command">
      <span className="sim-ai-bar__mark" aria-hidden="true">✦</span>
      <input
        id="sim-ai-command-input"
        className="sim-ai-bar__input"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder='Ask Urban AI — e.g. "Build a hospital for this neighborhood…"'
        autoComplete="off"
      />
      <kbd className="sim-ai-bar__kbd">Ctrl K</kbd>
      {(status || stateLabel) && (
        <div className="sim-ai-bar__status" role="status">
          {stateLabel && aiState !== AI_UI_STATES.PROPOSAL_READY ? stateLabel : status}
        </div>
      )}
    </form>
  );
}

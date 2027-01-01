import { useEffect, useState } from 'react';
import UrbanAI, { AI_UI_STATES } from '../../simulation/ai/UrbanAI.js';
import ProposalTransaction from '../../simulation/ai/ProposalTransaction.js';

/**
 * Compact contextual AI insight — not a chatbot window.
 */
export default function AIInsightPanel() {
  const [aiState, setAiState] = useState(AI_UI_STATES.IDLE);
  const [proposal, setProposal] = useState(null);

  useEffect(() => {
    const u1 = UrbanAI.subscribe(({ state }) => setAiState(state));
    const u2 = ProposalTransaction.subscribe(setProposal);
    return () => { u1(); u2(); };
  }, []);

  if (aiState === AI_UI_STATES.IDLE && !proposal) return null;
  if (proposal) return null; // AIProposalCard owns the surface while active

  const label = {
    [AI_UI_STATES.THINKING]: 'Thinking…',
    [AI_UI_STATES.RETRIEVING_DATA]: 'Retrieving simulation context…',
    [AI_UI_STATES.ANALYZING]: 'Analyzing population and infrastructure…',
    [AI_UI_STATES.ERROR]: 'Urban AI error — simulation continues.',
    [AI_UI_STATES.UNAVAILABLE]: 'Urban AI unavailable.',
  }[aiState];

  if (!label) return null;

  return (
    <div className="sim-ai-insight" role="status" aria-live="polite">
      <span className="sim-ai-insight__mark" aria-hidden="true">✦</span>
      <span>{label}</span>
    </div>
  );
}

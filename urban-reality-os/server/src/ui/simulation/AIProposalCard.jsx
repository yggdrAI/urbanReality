import { useEffect, useState } from 'react';
import ProposalTransaction from '../../simulation/ai/ProposalTransaction.js';
import UrbanIntelligence from '../../simulation/intelligence/UrbanIntelligence.js';
import { approvalPlan } from '../../simulation/intelligence/approval.js';
import { getSessionRole, subscribeSessionRole } from '../../simulation/intelligence/sessionRole.js';
import FloatingPanel from './FloatingPanel.jsx';
import { EvidenceList } from './intel/common.jsx';

const ANALYSIS_TAB = {
  sites: 'sites', whatif: 'whatif', green: 'heat', explain: 'why', incident: 'incident', policy: 'policy', budget: 'budget', ward: 'ward', graph: 'graph',
};

function overlayPatch(overlay = {}) {
  const patch = { ...overlay };
  if (overlay.incident?.center) patch.clickedAt = overlay.incident.center;
  if (overlay.cascade) delete patch.cascade;
  return patch;
}

/**
 * AI proposal approval card — Apply goes through ProposalTransaction → CommandBus only.
 */
export default function AIProposalCard({ buildEngine, onPreview, onOpenIntel }) {
  const [proposal, setProposal] = useState(() => ProposalTransaction.getCurrent());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState(null);
  const [role, setRole] = useState(getSessionRole);

  useEffect(() => ProposalTransaction.subscribe(setProposal), []);
  useEffect(() => subscribeSessionRole(setRole), []);

  const analysis = proposal?.analysis || null;
  useEffect(() => {
    if (analysis?.overlay) UrbanIntelligence.setOverlay(overlayPatch(analysis.overlay));
  }, [analysis]);

  if (!proposal) return null;

  const apply = async () => {
    setBusy(true);
    setMessage(null);
    const result = await ProposalTransaction.apply({ buildEngine });
    setBusy(false);
    if (!result.ok) {
      setMessage(result.errors?.join(' ') || 'Apply failed');
      return;
    }
    if (result.informational) setMessage('Informational proposal dismissed.');
  };

  const dismiss = () => {
    ProposalTransaction.reject('User dismissed');
    setMessage(null);
  };

  const openIntel = () => {
    const tab = ANALYSIS_TAB[analysis?.kind] || 'ward';
    onOpenIntel?.(tab, analysis?.overlay ? overlayPatch(analysis.overlay) : null);
  };

  const modern = proposal.evidence?.length > 0 && proposal.evidence.every((e) => e && e.kind);

  return (
    <div className="sim-ai-proposal">
      <FloatingPanel
        title="✦ Urban AI"
        subtitle={proposal.title}
        size="md"
        onClose={dismiss}
        aria-label="AI proposal"
        footer={(
          <>
            {proposal.actions?.some((a) => a.commandType === 'PlaceAsset') && (
              <button
                type="button"
                className="sim-btn"
                onClick={() => onPreview?.(proposal)}
                disabled={busy}
              >
                Preview
              </button>
            )}
            {analysis && onOpenIntel && (
              <button type="button" className="sim-btn" onClick={openIntel} disabled={busy}>
                Open analysis
              </button>
            )}
            <button
              type="button"
              className="sim-btn"
              disabled={busy}
              onClick={() => {
                const rec = UrbanIntelligence.fileDecision({
                  question: proposal.intent?.query || proposal.title,
                  title: proposal.title,
                  summary: proposal.description,
                  proposalId: proposal.proposalId,
                  status: 'FILED',
                  stage: 'SIMULATE',
                  models: [...new Set((proposal.evidence || []).map((e) => e.model || e.source).filter(Boolean))].slice(0, 6),
                  impacts: proposal.expectedImpacts || [],
                  evidence: proposal.evidence || [],
                  scenario: proposal.analysis?.kind || null,
                  dataSnapshotAt: new Date().toISOString(),
                });
                setMessage(`Filed ${rec.id}`);
              }}
            >
              File decision
            </button>
            {proposal.actions?.length > 0 && proposal.requiresApproval !== false && (
              <>
                <p className="sim-hint">{approvalPlan(proposal).label} Unsigned workspace: {role}.</p>
                {proposal.approvals && Object.keys(proposal.approvals).length > 0 && (
                  <p className="sim-hint">Recorded: {Object.entries(proposal.approvals).map(([k, v]) => `${k} (${v.role})`).join(', ')}.</p>
                )}
                <button
                  type="button"
                  className="sim-btn sim-btn--primary"
                  onClick={apply}
                  disabled={busy}
                >
                  {busy ? 'Applying…' : 'Approve & apply'}
                </button>
              </>
            )}
            <button type="button" className="sim-btn" onClick={dismiss} disabled={busy}>
              Dismiss
            </button>
          </>
        )}
      >
        <p className="sim-ai-proposal__desc">{proposal.description}</p>

        {proposal.actions?.length > 0 && proposal.requiresApproval !== false && (
          <div className="sim-insp-block">
            <div className="sim-insp-label">Commands on approval ({proposal.actions.length})</div>
            <ol className="sim-ai-proposal__warnings">
              {proposal.actions.map((a, i) => <li key={`${a.commandType}-${i}`}>{a.label || a.commandType}</li>)}
            </ol>
          </div>
        )}

        {proposal.expectedImpacts?.length > 0 && (
          <div className="sim-insp-block">
            <div className="sim-insp-label">Estimated impact</div>
            <ul className="sim-ai-proposal__impacts">
              {proposal.expectedImpacts.map((imp) => (
                <li key={imp.metric}>
                  <span>{imp.metric}</span>
                  <strong>{imp.available ? imp.label : 'Model unavailable'}</strong>
                </li>
              ))}
            </ul>
          </div>
        )}

        {modern ? (
          <EvidenceList items={proposal.evidence} />
        ) : proposal.evidence?.length > 0 && (
          <div className="sim-insp-block">
            <div className="sim-insp-label">Evidence</div>
            <ul className="sim-ai-proposal__evidence">
              {proposal.evidence.map((e, i) => (
                <li key={`${e.source}-${i}`}>
                  {e.source}: {e.detail}
                  {e.available === false ? ' (unavailable)' : ''}
                </li>
              ))}
            </ul>
          </div>
        )}

        {proposal.warnings?.length > 0 && (
          <div className="sim-insp-block">
            <div className="sim-insp-label">Warnings</div>
            <ul className="sim-ai-proposal__warnings">
              {proposal.warnings.map((w) => <li key={w}>{w}</li>)}
            </ul>
          </div>
        )}

        {proposal.audit?.comparison && (
          <div className="sim-insp-block">
            <div className="sim-insp-label">Scenario delta</div>
            <pre className="sim-ai-proposal__cmp">
              {JSON.stringify(proposal.audit.comparison.deltas || {}, null, 2)}
            </pre>
          </div>
        )}

        {proposal.errors?.length > 0 && (
          <p className="sim-ai-proposal__err" role="alert">{proposal.errors.join(' ')}</p>
        )}
        {message && <p className="sim-hint">{message}</p>}
        <p className="sim-hint">Uncertainty: {proposal.uncertainty || 'Model unavailable'}</p>
      </FloatingPanel>
    </div>
  );
}

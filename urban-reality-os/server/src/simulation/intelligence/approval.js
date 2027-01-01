/**
 * Action policy for proposals. This is not authentication.
 * The workspace role is an unsigned browser setting. "All workspaces" cannot dispatch.
 */
const EMERGENCY = new Set(['DeclareIncident', 'CloseRoad', 'OpenEvacuationRoute', 'DeployResources', 'ResolveIncident']);
const STRATEGIC = new Set(['PlaceAsset', 'RemoveAsset', 'EnactPolicy', 'PaintZone', 'EraseZone']);

export function approvalPlan(proposal) {
  const commands = (proposal?.actions || []).map((a) => a.commandType).filter(Boolean);
  if (!commands.length) {
    return { levels: [], label: 'No command. Nothing is sent to CommandBus.' };
  }
  if (commands.some((c) => EMERGENCY.has(c))) {
    return { levels: ['disaster'], label: 'Emergency dispatch requires a disaster officer. A commissioner click does not substitute.' };
  }
  if (commands.some((c) => STRATEGIC.has(c))) {
    return { levels: ['planner', 'commissioner'], label: 'Major intervention requires planner review, then commissioner approval.' };
  }
  return { levels: ['planner'], label: 'Planner approval.' };
}

export function roleCan(role, level) {
  if (level === 'planner') return role === 'planner' || role === 'administrator';
  if (level === 'disaster') return role === 'disaster';
  if (level === 'commissioner') return role === 'executive' || role === 'administrator';
  return false;
}

/**
 * Record the next required approval if this role is allowed to give it.
 * ready means every required level is present and CommandBus may run.
 */
export function reviewApproval(proposal, role) {
  const plan = approvalPlan(proposal);
  const granted = { ...(proposal?.approvals || {}) };
  const pending = plan.levels.filter((l) => !granted[l]);
  if (!pending.length) return { ready: true, plan, pending: [], proposal };
  const next = pending[0];
  if (!roleCan(role, next)) {
    return {
      ready: false,
      plan,
      pending,
      error: `Needs ${next} approval. This unsigned workspace is “${role || 'unset'}”. Switching workspace is not a login.`,
      proposal,
    };
  }
  granted[next] = { role, at: new Date().toISOString() };
  const still = plan.levels.filter((l) => !granted[l]);
  const nextProposal = { ...proposal, approvals: granted };
  if (still.length) {
    return {
      ready: false,
      plan,
      pending: still,
      recorded: next,
      error: `${next} review recorded. Still needs ${still.join(', ')} before CommandBus.`,
      proposal: nextProposal,
    };
  }
  return { ready: true, plan, pending: [], recorded: next, proposal: nextProposal };
}

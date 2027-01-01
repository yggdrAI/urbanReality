/**
 * Incident command + policy commands (write WorldState incidents / roads / policies).
 *
 * Every mutation is undoable: the handler records the previous lists in `inverse`
 * and restores them on undo (CommandBus undo is strictly LIFO).
 */
import { INCIDENT_TYPES } from '../intelligence/incident.js';
import { POLICIES, POLICY_SCOPES } from '../intelligence/policy.js';

export const DECLARE_INCIDENT = 'DeclareIncident';
export const CLOSE_ROAD = 'CloseRoad';
export const OPEN_EVACUATION_ROUTE = 'OpenEvacuationRoute';
export const DEPLOY_RESOURCES = 'DeployResources';
export const RESOLVE_INCIDENT = 'ResolveIncident';
export const ENACT_POLICY = 'EnactPolicy';
export const REVOKE_POLICY = 'RevokePolicy';

export const INTELLIGENCE_COMMAND_TYPES = Object.freeze([
  DECLARE_INCIDENT, CLOSE_ROAD, OPEN_EVACUATION_ROUTE, DEPLOY_RESOURCES,
  RESOLVE_INCIDENT, ENACT_POLICY, REVOKE_POLICY,
]);

const ok = (warnings = []) => ({ valid: true, errors: [], warnings, metrics: {} });
const fail = (code, message) => ({ valid: false, errors: [{ code, message }], warnings: [], metrics: {} });

function lists(world) {
  const s = world.getSnapshot();
  return {
    incidents: s.incidents || [],
    roads: s.roads || [],
    policies: s.policies || [],
  };
}

function write(world, patch) {
  world.commit((s) => ({ ...s, ...patch, updatedAt: new Date().toISOString() }));
}

function activeIncident(world, id) {
  return lists(world).incidents.find((i) => i.id === id && i.status !== 'RESOLVED') || null;
}

function isCoord(c) {
  return c && Number.isFinite(Number(c.lng)) && Number.isFinite(Number(c.lat));
}

function withUndo(handler) {
  return {
    ...handler,
    async undo(entry, ctx) {
      const prev = entry?.inverse?.previous;
      if (!prev) return;
      write(ctx.world, prev);
      ctx.world.pushEvent({ type: 'COMMAND_UNDONE', payload: { command: entry.type } });
    },
  };
}

export function createDeclareIncidentHandler() {
  return withUndo({
    async validate(payload, ctx) {
      const inc = payload?.incident;
      if (!inc?.id) return fail('INVALID_INCIDENT', 'incident.id required');
      if (!INCIDENT_TYPES[inc.type]) return fail('INVALID_INCIDENT', `Unknown incident type: ${inc.type}`);
      if (!isCoord(inc.center)) return fail('INVALID_INCIDENT', 'incident.center requires lng/lat');
      if (activeIncident(ctx.world, inc.id)) return fail('DUPLICATE_INCIDENT', `${inc.id} is already active`);
      return ok();
    },
    async execute(payload, ctx) {
      const before = lists(ctx.world);
      const record = {
        ...payload.incident,
        center: { lng: Number(payload.incident.center.lng), lat: Number(payload.incident.center.lat) },
        status: 'ACTIVE',
        declaredAt: new Date().toISOString(),
        log: [{ at: new Date().toISOString(), text: 'Incident declared' }],
        evacuationRoutes: [],
        deployments: [],
      };
      write(ctx.world, { incidents: [...before.incidents.filter((i) => i.id !== record.id), record] });
      ctx.world.pushEvent({ type: 'INCIDENT_DECLARED', payload: { id: record.id, type: record.type, severity: record.severity } });
      return { affectedEntities: [record.id], events: ['INCIDENT_DECLARED'], incident: record, inverse: { previous: { incidents: before.incidents } } };
    },
  });
}

function patchIncident(incidents, id, fn) {
  return incidents.map((i) => (i.id === id ? fn(i) : i));
}

export function createCloseRoadHandler() {
  return withUndo({
    async validate(payload, ctx) {
      if (!payload?.roadId) return fail('INVALID_ROAD', 'roadId required');
      const already = lists(ctx.world).roads.find((r) => r.roadId === payload.roadId && r.status === 'CLOSED');
      if (already) return fail('ALREADY_CLOSED', `${payload.roadId} is already closed`);
      if (payload.incidentId && !activeIncident(ctx.world, payload.incidentId)) {
        return ok([`Incident ${payload.incidentId} is not active — closing road without incident link`]);
      }
      return ok();
    },
    async execute(payload, ctx) {
      const before = lists(ctx.world);
      const closure = {
        id: `closure_${payload.roadId}_${Date.now().toString(36)}`,
        roadId: payload.roadId,
        corridorId: payload.corridorId || String(payload.roadId).split('#')[0],
        incidentId: payload.incidentId || null,
        reason: payload.reason || '',
        status: 'CLOSED',
        at: new Date().toISOString(),
      };
      const incidents = closure.incidentId
        ? patchIncident(before.incidents, closure.incidentId, (i) => ({ ...i, log: [...(i.log || []), { at: closure.at, text: `Road closed: ${closure.roadId}` }] }))
        : before.incidents;
      write(ctx.world, { roads: [...before.roads, closure], incidents });
      ctx.world.pushEvent({ type: 'ROAD_CLOSED', payload: { roadId: closure.roadId, incidentId: closure.incidentId } });
      return { affectedEntities: [closure.roadId], events: ['ROAD_CLOSED'], closure, inverse: { previous: { roads: before.roads, incidents: before.incidents } } };
    },
  });
}

export function createOpenEvacuationRouteHandler() {
  return withUndo({
    async validate(payload, ctx) {
      if (!payload?.incidentId) return fail('INVALID_ROUTE', 'incidentId required');
      if (!activeIncident(ctx.world, payload.incidentId)) return fail('NO_INCIDENT', `Incident ${payload.incidentId} is not active`);
      if (!isCoord(payload.route?.from) || !isCoord(payload.route?.to)) return fail('INVALID_ROUTE', 'route.from and route.to need lng/lat');
      return ok();
    },
    async execute(payload, ctx) {
      const before = lists(ctx.world);
      const at = new Date().toISOString();
      const route = { ...payload.route, id: `evac_${Date.now().toString(36)}`, openedAt: at };
      const incidents = patchIncident(before.incidents, payload.incidentId, (i) => ({
        ...i,
        evacuationRoutes: [...(i.evacuationRoutes || []), route],
        log: [...(i.log || []), { at, text: `Evacuation route opened to ${route.hospital || 'safe zone'}` }],
      }));
      write(ctx.world, { incidents });
      ctx.world.pushEvent({ type: 'EVACUATION_ROUTE_OPENED', payload: { incidentId: payload.incidentId, to: route.hospital } });
      return { affectedEntities: [payload.incidentId], events: ['EVACUATION_ROUTE_OPENED'], route, inverse: { previous: { incidents: before.incidents } } };
    },
  });
}

export function createDeployResourcesHandler() {
  return withUndo({
    async validate(payload, ctx) {
      if (!payload?.incidentId) return fail('INVALID_DEPLOYMENT', 'incidentId required');
      if (!activeIncident(ctx.world, payload.incidentId)) return fail('NO_INCIDENT', `Incident ${payload.incidentId} is not active`);
      if (!Array.isArray(payload.resources) || !payload.resources.length) return fail('INVALID_DEPLOYMENT', 'resources[] required');
      if (payload.resources.some((r) => !(Number(r.qty) > 0))) return fail('INVALID_DEPLOYMENT', 'each resource needs qty > 0');
      return ok();
    },
    async execute(payload, ctx) {
      const before = lists(ctx.world);
      const at = new Date().toISOString();
      const deployment = { id: `dep_${Date.now().toString(36)}`, at, resources: payload.resources.map((r) => ({ ...r, qty: Number(r.qty) })) };
      const incidents = patchIncident(before.incidents, payload.incidentId, (i) => ({
        ...i,
        deployments: [...(i.deployments || []), deployment],
        log: [...(i.log || []), { at, text: `Deployed ${deployment.resources.map((r) => `${r.qty} ${r.label || r.type}`).join(', ')}` }],
      }));
      write(ctx.world, { incidents });
      ctx.world.pushEvent({ type: 'RESOURCES_DEPLOYED', payload: { incidentId: payload.incidentId, count: deployment.resources.length } });
      return { affectedEntities: [payload.incidentId], events: ['RESOURCES_DEPLOYED'], deployment, inverse: { previous: { incidents: before.incidents } } };
    },
  });
}

export function createResolveIncidentHandler() {
  return withUndo({
    async validate(payload, ctx) {
      if (!payload?.incidentId) return fail('INVALID_INCIDENT', 'incidentId required');
      if (!activeIncident(ctx.world, payload.incidentId)) return fail('NO_INCIDENT', `Incident ${payload.incidentId} is not active`);
      return ok();
    },
    async execute(payload, ctx) {
      const before = lists(ctx.world);
      const at = new Date().toISOString();
      const incidents = patchIncident(before.incidents, payload.incidentId, (i) => ({
        ...i,
        status: 'RESOLVED',
        resolvedAt: at,
        log: [...(i.log || []), { at, text: payload.note ? `Resolved — ${payload.note}` : 'Incident resolved' }],
      }));
      const roads = before.roads.map((r) => (r.incidentId === payload.incidentId && r.status === 'CLOSED' ? { ...r, status: 'REOPENED', reopenedAt: at } : r));
      write(ctx.world, { incidents, roads });
      ctx.world.pushEvent({ type: 'INCIDENT_RESOLVED', payload: { id: payload.incidentId } });
      return { affectedEntities: [payload.incidentId], events: ['INCIDENT_RESOLVED'], inverse: { previous: { incidents: before.incidents, roads: before.roads } } };
    },
  });
}

export function createEnactPolicyHandler() {
  return withUndo({
    async validate(payload, ctx) {
      const policyId = payload?.policyId;
      if (!POLICIES[policyId]) return fail('INVALID_POLICY', `Unknown policy: ${policyId}`);
      const scope = payload.scope || POLICIES[policyId].defaultScope;
      if (!POLICY_SCOPES[scope]) return fail('INVALID_POLICY', `Unknown scope: ${scope}`);
      const dup = lists(ctx.world).policies.find((p) => p.policyId === policyId && p.scope === scope && p.status === 'ACTIVE');
      if (dup) return fail('DUPLICATE_POLICY', `${POLICIES[policyId].label} is already active (${scope})`);
      const intensity = Number(payload.intensity ?? 1);
      if (!(intensity >= 0.25 && intensity <= 2)) return fail('INVALID_POLICY', 'intensity must be between 0.25 and 2');
      return ok(['Enacted policies modify the modeled city only — they are not real-world orders.']);
    },
    async execute(payload, ctx) {
      const before = lists(ctx.world);
      const record = {
        id: payload.instanceId || `pol_${payload.policyId}_${Date.now().toString(36)}`,
        policyId: payload.policyId,
        label: POLICIES[payload.policyId].label,
        scope: payload.scope || POLICIES[payload.policyId].defaultScope,
        intensity: Number(payload.intensity ?? 1),
        status: 'ACTIVE',
        enactedAt: new Date().toISOString(),
        source: payload.source || 'user',
      };
      write(ctx.world, { policies: [...before.policies, record] });
      ctx.world.pushEvent({ type: 'POLICY_ENACTED', payload: { id: record.id, policyId: record.policyId, scope: record.scope } });
      return { affectedEntities: [record.id], events: ['POLICY_ENACTED'], policy: record, inverse: { previous: { policies: before.policies } } };
    },
  });
}

export function createRevokePolicyHandler() {
  return withUndo({
    async validate(payload, ctx) {
      const id = payload?.id;
      if (!lists(ctx.world).policies.find((p) => p.id === id && p.status === 'ACTIVE')) return fail('NO_POLICY', `No active policy ${id}`);
      return ok();
    },
    async execute(payload, ctx) {
      const before = lists(ctx.world);
      const at = new Date().toISOString();
      write(ctx.world, { policies: before.policies.map((p) => (p.id === payload.id ? { ...p, status: 'REVOKED', revokedAt: at } : p)) });
      ctx.world.pushEvent({ type: 'POLICY_REVOKED', payload: { id: payload.id } });
      return { affectedEntities: [payload.id], events: ['POLICY_REVOKED'], inverse: { previous: { policies: before.policies } } };
    },
  });
}

export function registerIntelligenceCommands(bus) {
  bus.register(DECLARE_INCIDENT, createDeclareIncidentHandler());
  bus.register(CLOSE_ROAD, createCloseRoadHandler());
  bus.register(OPEN_EVACUATION_ROUTE, createOpenEvacuationRouteHandler());
  bus.register(DEPLOY_RESOURCES, createDeployResourcesHandler());
  bus.register(RESOLVE_INCIDENT, createResolveIncidentHandler());
  bus.register(ENACT_POLICY, createEnactPolicyHandler());
  bus.register(REVOKE_POLICY, createRevokePolicyHandler());
}

export const declareIncidentCommand = (incident) => ({ type: DECLARE_INCIDENT, payload: { incident } });
export const closeRoadCommand = (payload) => ({ type: CLOSE_ROAD, payload });
export const openEvacuationRouteCommand = (payload) => ({ type: OPEN_EVACUATION_ROUTE, payload });
export const deployResourcesCommand = (payload) => ({ type: DEPLOY_RESOURCES, payload });
export const resolveIncidentCommand = (incidentId, note) => ({ type: RESOLVE_INCIDENT, payload: { incidentId, note } });
export const enactPolicyCommand = (payload) => ({ type: ENACT_POLICY, payload });
export const revokePolicyCommand = (id) => ({ type: REVOKE_POLICY, payload: { id } });

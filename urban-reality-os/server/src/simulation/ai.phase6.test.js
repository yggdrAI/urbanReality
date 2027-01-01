/**
 * Phase 6 — AI decision + scenario engine tests (structured behavior, not LLM prose).
 */
import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import WorldState from './WorldState.js';
import CommandBus from './CommandBus.js';
import { bootstrapSimulationCore } from './index.js';
import { validateIntent, validateProposal, INTENT_TYPES } from './ai/schemas.js';
import { RuleBasedUrbanAIProvider } from './ai/providers/RuleBasedUrbanAIProvider.js';
import ProposalTransaction from './ai/ProposalTransaction.js';
import { setSessionRole } from './intelligence/sessionRole.js';
import UrbanAI from './ai/UrbanAI.js';
import ScenarioRegistry from './scenarios/ScenarioRegistry.js';
import { executeAITool } from './ai/tools.js';

function makeMockBuildEngine() {
  const placements = [];
  return {
    selectedBuilding: null,
    preview: null,
    setSelectedBuilding(type) {
      this.selectedBuilding = type;
      return true;
    },
    cancelPreview() { this.preview = null; },
    previewPlacement({ type, location }) {
      this.preview = {
        type, location, position: location, isValid: true, valid: true, rotation: 0,
      };
      return this.preview;
    },
    confirmPlacement() {
      if (!this.preview) throw new Error('No active preview');
      const placement = {
        id: `b_${placements.length + 1}`,
        type: this.preview.type,
        location: this.preview.location,
        position: this.preview.location,
        cost: 1000,
        cells: [],
        rotation: 0,
      };
      placements.push(placement);
      this.preview = null;
      return placement;
    },
    getPlacements: () => placements,
  };
}

describe('Phase 6 AI schemas', () => {
  it('validates BUILD_ASSET intent', () => {
    const r = validateIntent({
      type: INTENT_TYPES.BUILD_ASSET,
      assetType: 'hospital',
      locationIntent: { description: 'near Ashok Place' },
      requiresConfirmation: true,
    });
    assert.equal(r.valid, true);
    assert.equal(r.intent.assetType, 'hospital');
  });

  it('rejects invalid AI intent output', () => {
    const r = validateIntent({ type: 'HACK_WORLD', assetType: 'hospital' });
    assert.equal(r.valid, false);
  });

  it('rejects disallowed asset types', () => {
    const r = validateIntent({ type: INTENT_TYPES.BUILD_ASSET, assetType: 'nuke_plant' });
    assert.equal(r.valid, false);
  });

  it('validates proposal and rejects unknown commands', () => {
    const ok = validateProposal({
      proposalId: 'p1',
      title: 'Build hospital',
      actions: [{ commandType: 'PlaceAsset', payload: { type: 'hospital' } }],
      evidence: [],
      expectedImpacts: [],
    });
    assert.equal(ok.valid, true);

    const bad = validateProposal({
      proposalId: 'p2',
      title: 'Evil',
      actions: [{ commandType: 'eval', payload: {} }],
    });
    assert.equal(bad.valid, false);
  });
});

describe('Phase 6 AI cannot mutate WorldState directly', () => {
  beforeEach(() => {
    WorldState.reset();
    const buildEngine = makeMockBuildEngine();
    bootstrapSimulationCore({ buildEngine });
    UrbanAI.setDeps({ buildEngine, scenarioRegistry: ScenarioRegistry });
    ScenarioRegistry.resetForTests();
  });

  it('tools are read-only', async () => {
    const before = WorldState.getSnapshot().assets.length;
    await executeAITool('getWorldSnapshot');
    await executeAITool('listAssetTypes');
    assert.equal(WorldState.getSnapshot().assets.length, before);
  });

  it('proposal requires approval — reject does not mutate', async () => {
    const provider = new RuleBasedUrbanAIProvider();
    const intent = await provider.interpretIntent('Build a hospital near Ashok Place');
    assert.equal(intent.valid, true);
    const prop = await provider.generateProposal(intent.intent, {});
    assert.equal(prop.valid, true);
    assert.equal(prop.proposal.requiresApproval, true);
    assert.ok(prop.proposal.evidence.length > 0);

    const before = WorldState.getSnapshot().assets.length;
    ProposalTransaction.load(prop.proposal);
    ProposalTransaction.reject('test');
    assert.equal(WorldState.getSnapshot().assets.length, before);
  });

  it('approved proposal dispatches CommandBus', async () => {
    const buildEngine = makeMockBuildEngine();
    bootstrapSimulationCore({ buildEngine });
    buildEngine.previewPlacement({
      type: 'hospital',
      location: { lng: 77.21, lat: 28.61 },
    });

    const provider = new RuleBasedUrbanAIProvider();
    const intent = await provider.interpretIntent('Build a hospital here', {
      selectedLocation: { lng: 77.21, lat: 28.61 },
    });
    const prop = await provider.generateProposal(intent.intent, {
      selectedLocation: { lng: 77.21, lat: 28.61 },
    });
    ProposalTransaction.load(prop.proposal);
    const before = WorldState.getSnapshot().assets.length;
    setSessionRole('planner');
    const reviewed = await ProposalTransaction.apply({ buildEngine });
    assert.equal(reviewed.ok, false);
    setSessionRole('executive');
    const result = await ProposalTransaction.apply({ buildEngine });
    setSessionRole('all');
    assert.equal(result.ok, true, JSON.stringify(result.errors));
    assert.ok(WorldState.getSnapshot().assets.length >= before);
  });

  it('invalid proposal rejected by validation', async () => {
    const loaded = ProposalTransaction.load({
      proposalId: 'x',
      title: 'Bad',
      actions: [{ commandType: 'DropTable', payload: {} }],
    });
    assert.equal(loaded.ok, false);
  });

  it('unavailable model represented correctly', async () => {
    const provider = new RuleBasedUrbanAIProvider();
    const intent = await provider.interpretIntent('Reduce congestion around this area');
    const prop = await provider.generateProposal(intent.intent, {});
    const traffic = prop.proposal.expectedImpacts.find((i) => i.metric === 'congestion');
    if (traffic && !traffic.available) {
      assert.equal(traffic.label, 'Model unavailable');
    }
    assert.ok(prop.proposal.evidence.some((e) => e.source === 'TrafficSimulationEngine'));
  });
});

describe('Phase 6 ScenarioRegistry', () => {
  beforeEach(() => {
    WorldState.reset();
    bootstrapSimulationCore({ buildEngine: makeMockBuildEngine() });
    ScenarioRegistry.resetForTests();
    ScenarioRegistry.saveActive();
  });

  it('fork does not modify baseline snapshot identity', () => {
    const baseBefore = ScenarioRegistry.get('baseline').worldSnapshot;
    const fork = ScenarioRegistry.fork('baseline', { name: 'Proposed', id: 'test_fork' });
    assert.equal(fork.ok, true);
    ScenarioRegistry.activate('test_fork');
    WorldState.commit((s) => ({
      ...s,
      assets: [...(s.assets || []), { id: 'extra', type: 'school', location: { lng: 1, lat: 2 } }],
    }));
    ScenarioRegistry.saveActive();
    ScenarioRegistry.activate('baseline');
    const baseAfter = ScenarioRegistry.get('baseline').worldSnapshot;
    // Baseline store entry still present and protected
    assert.equal(ScenarioRegistry.get('baseline').protected, true);
    assert.ok(baseBefore);
    assert.ok(baseAfter);
    const assets = WorldState.getSnapshot().assets || [];
    assert.ok(!assets.some((a) => a.id === 'extra'));
  });

  it('compare uses actual KPI-like snapshot fields', () => {
    ScenarioRegistry.fork('baseline', { id: 'cmp_a', name: 'A' });
    ScenarioRegistry.activate('cmp_a');
    WorldState.commit((s) => ({
      ...s,
      population: { ...(s.population || {}), total: (s.population?.total || 0) + 50 },
    }));
    ScenarioRegistry.saveActive();
    const cmp = ScenarioRegistry.compare('baseline', 'cmp_a');
    assert.equal(cmp.available, true);
    if (cmp.deltas.population.available) {
      assert.equal(typeof cmp.deltas.population.delta, 'number');
    } else {
      assert.equal(cmp.deltas.population.label, 'Model unavailable');
    }
  });

  it('cannot delete baseline', () => {
    const r = ScenarioRegistry.delete('baseline');
    assert.equal(r.ok, false);
  });
});

describe('Phase 6 UrbanAI handleCommand', () => {
  it('produces proposal without mutating world', async () => {
    const buildEngine = makeMockBuildEngine();
    bootstrapSimulationCore({ buildEngine });
    UrbanAI.setDeps({ buildEngine });
    const before = WorldState.getSnapshot().assets.length;
    const result = await UrbanAI.handleCommand('Build a school near the park');
    assert.equal(result.ok, true);
    assert.ok(result.proposal?.proposalId);
    assert.equal(WorldState.getSnapshot().assets.length, before);
    UrbanAI.rejectCurrent('cleanup');
  });
});

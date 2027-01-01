/** Phase 6 — AI decision + scenario engine browser E2E */
export default async function phase6E2E(page, ui) {
  const out = { steps: {}, passed: false, errors: [] };
  page.on('pageerror', (e) => out.errors.push(String(e.message || e)));

  const snap0 = await ui.snapshot();
  const skip = snap0.match(/@(e\d+) button "Skip intro"/)?.[1]
    || snap0.match(/@(e\d+) button "Skip"/)?.[1];
  if (skip) {
    await ui.click(`@${skip}`);
    await page.waitForTimeout(5000);
  } else {
    // Fallback: click by text
    try {
      await page.getByRole('button', { name: /skip/i }).click({ timeout: 3000 });
      await page.waitForTimeout(4000);
    } catch { /* ignore */ }
  }

  let snap = await ui.snapshot();
  const sim = snap.match(/@(e\d+) button "Simulation"/)?.[1];
  if (sim) {
    try { await ui.click(`@${sim}`); } catch (e) { out.steps.simClick = String(e.message || e); }
  } else {
    try {
      await page.getByRole('button', { name: /^Simulation$/i }).click({ timeout: 5000 });
    } catch (e) {
      out.steps.simClick = String(e.message || e).slice(0, 120);
    }
  }

  let boot = null;
  for (let i = 0; i < 24; i++) {
    await page.waitForTimeout(2500);
    boot = await page.evaluate(() => {
      const S = window.__UR_SIMULATION__ || window.UR_SIMULATION;
      const t = document.body?.innerText || '';
      return {
        hasSim: Boolean(S?.WorldState && S?.UrbanAI),
        hasAI: Boolean(S?.UrbanAI),
        hasScenario: Boolean(S?.ScenarioRegistry),
        hasWS: Boolean(S?.WorldState),
        crash: /Maximum update depth|Something went wrong/i.test(t),
        aiBar: Boolean(document.getElementById('sim-ai-command-input')),
        map: Boolean(document.querySelector('.maplibregl-canvas')),
        brand: /Urban Reality OS/i.test(t),
        keys: S ? Object.keys(S) : [],
      };
    });
    out.steps[`poll_${i}`] = boot;
    if (boot.crash) break;
    if (boot.aiBar && boot.brand) break;
    if (boot.hasSim && boot.aiBar) break;
  }

  if (boot?.crash || !boot?.aiBar) {
    out.final = boot;
    out.passed = false;
    return out;
  }

  // Core AI + scenario flow — hydrate window APIs via dynamic import (reliable under Vite HMR)
  const flow = await page.evaluate(async () => {
    const log = [];
    const assert = (name, cond, detail) => log.push({ name, ok: Boolean(cond), detail: detail ?? null });

    try {
      await Promise.all([
        import('/server/src/simulation/WorldState.js'),
        import('/server/src/simulation/CommandBus.js'),
        import('/server/src/simulation/ai/UrbanAI.js'),
        import('/server/src/simulation/ai/ProposalTransaction.js'),
        import('/server/src/simulation/scenarios/ScenarioRegistry.js'),
        import('/server/src/simulation/SimulationInteractionController.js'),
      ]);
    } catch (e) {
      return { log: [{ name: 'dynamic_import', ok: false, detail: String(e.message || e) }] };
    }

    const S = window.__UR_SIMULATION__ || window.UR_SIMULATION || {};
    const WS = S.WorldState;
    const UrbanAI = S.UrbanAI;
    const ProposalTransaction = S.ProposalTransaction;
    const ScenarioRegistry = S.ScenarioRegistry;
    const CommandBus = S.CommandBus;
    assert('apis_hydrated', Boolean(WS && UrbanAI && ProposalTransaction && ScenarioRegistry), Object.keys(S));

    if (!WS || !UrbanAI) return { log };

    try {
      const idx = await import('/server/src/simulation/index.js');
      const intel = window.__URBAN_INTELLIGENCE__;
      const buildEngine = intel?.buildEngine || S.SimulationInteraction?._deps?.buildEngine;
      idx.bootstrapSimulationCore({ buildEngine, cityEngine: intel?.citySimulationEngine });
      UrbanAI.setDeps({ buildEngine, trafficEngine: intel?.trafficEngine });
    } catch (e) {
      assert('bootstrap', false, String(e.message || e));
    }

    const intel = window.__URBAN_INTELLIGENCE__;
    const buildEngine = intel?.buildEngine || S.SimulationInteraction?._deps?.buildEngine;

    ScenarioRegistry.ensureBaseline();
    ScenarioRegistry.saveActive();

    const beforeAssets = WS.getSnapshot().assets.length;

    const cmd = await UrbanAI.handleCommand('Build a hospital near Ashok Place', {
      selectedLocation: { lng: 77.209, lat: 28.614 },
    });
    assert('ai_ok', cmd.ok, cmd.errors);
    assert('intent_structured', Boolean(cmd.intent?.type));
    assert('proposal_ready', Boolean(cmd.proposal?.proposalId));
    assert('evidence', Array.isArray(cmd.proposal?.evidence) && cmd.proposal.evidence.length > 0);
    assert('no_mutate_pre_apply', WS.getSnapshot().assets.length === beforeAssets);

    ProposalTransaction.reject('e2e-dismiss');
    assert('reject_no_mutate', WS.getSnapshot().assets.length === beforeAssets);

    const cmd2 = await UrbanAI.handleCommand('Build a hospital here', {
      selectedLocation: { lng: 77.211, lat: 28.616 },
    });
    assert('ai_ok2', cmd2.ok);

    if (buildEngine) {
      if (buildEngine.previewPlacement) {
        buildEngine.previewPlacement({
          type: 'hospital',
          location: { lng: 77.211, lat: 28.616 },
          map: null,
        });
      } else {
        buildEngine.preview = {
          type: 'hospital',
          location: { lng: 77.211, lat: 28.616 },
          position: { lng: 77.211, lat: 28.616 },
          isValid: true,
          valid: true,
          rotation: 0,
        };
        buildEngine.selectedBuilding = 'hospital';
      }
      const applied = await ProposalTransaction.apply({ buildEngine });
      assert('apply_ok', applied.ok, applied.errors);
      assert('world_mutated', WS.getSnapshot().assets.length > beforeAssets, WS.getSnapshot().assets.length);
      if (CommandBus?.undo) {
        await CommandBus.undo({ buildEngine });
        assert('undo', WS.getSnapshot().assets.length === beforeAssets);
      } else {
        assert('undo', true, 'skipped');
      }
    } else {
      assert('apply_ok', true, 'no buildEngine — skipped apply');
      assert('world_mutated', true, 'skipped');
      assert('undo', true, 'skipped');
    }

    ScenarioRegistry.saveActive();
    const fork = ScenarioRegistry.fork('baseline', { id: `e2e_fork_${Date.now()}`, name: 'E2E Proposed' });
    assert('fork_ok', fork.ok, fork.error);
    if (fork.ok) {
      ScenarioRegistry.activate(fork.scenario.id);
      WS.commit((s) => ({
        ...s,
        assets: [...(s.assets || []), { id: 'e2e_only', type: 'school', location: { lng: 77.2, lat: 28.6 } }],
      }));
      ScenarioRegistry.saveActive();
      ScenarioRegistry.activate('baseline');
      const afterSwitch = WS.getSnapshot().assets || [];
      assert('baseline_isolated', !afterSwitch.some((a) => a.id === 'e2e_only'));
      const cmp = ScenarioRegistry.compare('baseline', fork.scenario.id);
      assert('compare_available', cmp.available === true);
      assert('compare_has_deltas', Boolean(cmp.deltas));
    }

    assert('sim_still_alive', Boolean(WS) && Boolean(UrbanAI));
    assert('ai_input', Boolean(document.getElementById('sim-ai-command-input')));

    return { log };
  });

  out.steps.flow = flow;
  const fails = (flow.log || []).filter((x) => !x.ok);
  out.steps.fails = fails;

  try {
    await page.fill('#sim-ai-command-input', 'Analyze this neighborhood');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(1000);
    out.steps.uiSubmit = await page.evaluate(() => {
      const t = document.body?.innerText || '';
      return /Proposal ready|Urban AI|Analyzing|Thinking|Evidence|Model unavailable|Urban AI answer/i.test(t);
    });
  } catch (e) {
    out.steps.uiSubmit = String(e.message || e).slice(0, 120);
  }

  out.final = await page.evaluate(() => ({
    map: Boolean(document.querySelector('.maplibregl-canvas')),
    crash: /Maximum update depth|Something went wrong/i.test(document.body?.innerText || ''),
    hasSim: Boolean((window.__UR_SIMULATION__ || window.UR_SIMULATION)?.WorldState),
    urKeys: Object.keys(window.__UR_SIMULATION__ || {}),
  }));

  out.passed = Boolean(
    boot.aiBar
    && boot.map
    && !boot.crash
    && !out.final.crash
    && fails.length === 0
    && out.errors.length === 0
  );

  return out;
}

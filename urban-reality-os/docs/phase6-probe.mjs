/** Quick probe: skip intro → simulation → check window globals */
export default async function probe(page, ui) {
  const out = { steps: [] };
  let snap = await ui.snapshot();
  const skip = snap.match(/@(e\d+) button "Skip intro"/)?.[1] || snap.match(/@(e\d+) button "Skip"/)?.[1];
  if (skip) {
    await ui.click(`@${skip}`);
    await page.waitForTimeout(6000);
  }
  snap = await ui.snapshot();
  const sim = snap.match(/@(e\d+) button "Simulation"/)?.[1];
  if (sim) await ui.click(`@${sim}`);
  else {
    try { await page.getByRole('button', { name: /^Simulation$/i }).click({ timeout: 8000 }); } catch (e) {
      out.steps.push({ simClickFail: String(e.message).slice(0, 100) });
    }
  }

  for (let n = 0; n < 20; n++) {
    await page.waitForTimeout(2000);
    const st = await page.evaluate(() => {
      const S = window.__UR_SIMULATION__;
      return {
        textLen: (document.body?.innerText || '').length,
        brand: /Urban Reality OS/i.test(document.body?.innerText || ''),
        aiBar: Boolean(document.getElementById('sim-ai-command-input')),
        urExists: Boolean(S),
        urKeys: S ? Object.keys(S) : [],
        hasUrbanAI: Boolean(S?.UrbanAI),
        hasWS: Boolean(S?.WorldState),
        intelKeys: window.__URBAN_INTELLIGENCE__ ? Object.keys(window.__URBAN_INTELLIGENCE__) : [],
      };
    });
    out.steps.push({ n, ...st });
    if (st.aiBar && st.hasWS) break;
  }

  out.dynamic = await page.evaluate(async () => {
    try {
      const mod = await import('/server/src/simulation/WorldState.js');
      return { ok: true, keys: Object.keys(mod), urAfter: Object.keys(window.__UR_SIMULATION__ || {}) };
    } catch (e) {
      return { ok: false, error: String(e.message || e).slice(0, 200) };
    }
  });

  out.snapshot = (await ui.snapshot()).slice(0, 1500);
  return out;
}

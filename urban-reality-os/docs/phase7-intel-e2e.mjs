/** Phase 7 — Urban Intelligence workspace browser E2E */
export default async function phase7IntelE2E(page) {
  const out = { steps: {}, passed: false, errors: [], consoleErrors: [] };
  page.on('pageerror', (e) => out.errors.push(String(e.message || e).slice(0, 300)));
  page.on('console', (m) => { if (m.type() === 'error') out.consoleErrors.push(m.text().slice(0, 200)); });

  try { await page.getByRole('button', { name: /skip/i }).first().click({ timeout: 8000 }); } catch { /* no intro */ }
  await page.waitForTimeout(3000);
  try { await page.getByRole('button', { name: /^Simulation$/i }).first().click({ timeout: 8000 }); } catch (e) { out.steps.simClick = String(e.message).slice(0, 120); }

  try {
    await page.getByRole('button', { name: /^Intelligence$/ }).first().click({ timeout: 30000 });
  } catch (e) {
    out.steps.intelClick = String(e.message).slice(0, 160);
    return out;
  }
  await page.waitForSelector('.ui-workspace', { timeout: 20000 });
  await page.waitForTimeout(2500);

  const readPanel = () => page.evaluate(() => {
    const p = document.querySelector('.ui-tabpanel');
    const t = document.body.innerText || '';
    return {
      chars: p ? p.innerText.length : 0,
      head: p ? p.innerText.slice(0, 90).replace(/\s+/g, ' ') : null,
      crash: /Maximum update depth|Something went wrong/i.test(t),
    };
  });

  const tabs = {};
  const groups = await page.locator('.ui-groups__btn').count();
  for (let g = 0; g < groups; g++) {
    await page.locator('.ui-groups__btn').nth(g).click();
    await page.waitForTimeout(400);
    const n = await page.locator('.ui-tabs__btn').count();
    for (let i = 0; i < n; i++) {
      const btn = page.locator('.ui-tabs__btn').nth(i);
      const label = (await btn.innerText()).trim();
      await btn.click();
      await page.waitForTimeout(900);
      tabs[label] = await readPanel();
    }
  }
  out.steps.tabs = tabs;

  await page.locator('.ui-groups__btn').nth(3).click();
  await page.locator('.ui-tabs__btn').first().click();
  await page.waitForTimeout(600);

  const target = await page.evaluate(async () => {
    const hub = window.__UR_SIMULATION__?.UrbanIntelligence;
    const map = window.__URBAN_REALITY_MAP_DEVTOOLS__?.map;
    if (!hub || !map) return { hub: !!hub, map: !!map };
    const z = hub.getModel().zones.find((x) => /rohini/i.test(x.name)) || hub.getModel().zones[0];
    map.jumpTo({ center: [z.centroid.lng, z.centroid.lat], zoom: 12.5, pitch: 0 });
    await new Promise((r) => setTimeout(r, 1500));
    const pt = map.project([z.centroid.lng, z.centroid.lat]);
    const rect = map.getCanvas().getBoundingClientRect();
    return {
      hub: true, map: true, zone: z.name,
      x: rect.left + pt.x, y: rect.top + pt.y,
      layers: map.getStyle().layers.filter((l) => l.id.startsWith('ur-intel')).length,
    };
  });
  out.steps.target = target;
  if (target.x) {
    await page.mouse.click(target.x, target.y);
    await page.waitForTimeout(1200);
  }
  out.steps.wardSelected = await readPanel();

  out.steps.flow = await page.evaluate(async () => {
    const log = [];
    const ok = (name, cond, detail) => log.push({ name, ok: Boolean(cond), detail: detail ?? null });
    const hub = window.__UR_SIMULATION__?.UrbanIntelligence;
    ok('hub_global', hub);
    if (!hub) return log;
    ok('map_click_selects_zone', hub.overlay.selectedZoneId, hub.overlay.selectedZoneId);
    const model = hub.getModel();
    ok('zones', model.zones.length > 50, model.zones.length);
    const z = model.byId.get(hub.overlay.selectedZoneId) || model.zones[0];
    const inc = hub.assessIncident({ type: 'flood', center: z.centroid, radiusKm: 2, intensity: 0.7 });
    ok('incident_assess', inc?.severity, inc?.severity?.level);

    const ai = window.__UR_SIMULATION__?.UrbanAI;
    if (ai) {
      const r = await ai.handleCommand('what if population increases 20% in Rohini', {});
      ok('ai_whatif', r.ok && r.proposal, r.errors || r.proposal?.analysis?.type);
      const r2 = await ai.handleCommand('where should we build a hospital near Dwarka', {});
      ok('ai_sites', r2.ok && r2.proposal, r2.errors || r2.proposal?.analysis?.type);
    }
    for (let i = 0; i < 40 && hub.live.status === 'loading'; i++) await new Promise((r) => setTimeout(r, 1500));
    ok('live_settled', hub.live.status !== 'loading', { status: hub.live.status, stations: hub.live.surfaceMeta?.stations, errors: hub.live.errors });
    return log;
  });
  out.steps.legend = await page.evaluate(() => document.querySelector('.ui-legend')?.innerText.slice(0, 160) || null);
  out.steps.proposalCard = await page.evaluate(() => /Open analysis/.test(document.body.innerText));
  if (out.steps.proposalCard) {
    await page.getByRole('button', { name: /^Open analysis$/ }).first().click();
    await page.waitForTimeout(1200);
    out.steps.openedAnalysis = await page.evaluate(() => ({
      subtitle: document.querySelector('.ui-workspace .sim-floating-panel__subtitle, .ui-workspace [class*="subtitle"]')?.innerText || null,
      tab: document.querySelector('.ui-tabs__btn.is-active')?.innerText || null,
    }));
  }

  await page.locator('.ui-groups__btn').nth(3).click();
  for (const label of ['Models', 'Data']) {
    await page.getByRole('tab', { name: label, exact: true }).click();
    await page.waitForTimeout(700);
    out.steps[`after_${label}`] = await page.evaluate(() => document.querySelector('.ui-tabpanel')?.innerText.slice(0, 260).replace(/\s+/g, ' '));
  }
  out.steps.statusLine = await page.evaluate(() => document.querySelector('.ui-status')?.innerText || null);

  const tabFails = Object.entries(tabs).filter(([, v]) => v.crash || v.chars < 20).map(([k]) => k);
  const flowFails = out.steps.flow.filter((x) => !x.ok);
  out.steps.tabFails = tabFails;
  out.steps.flowFails = flowFails;
  out.passed = tabFails.length === 0 && flowFails.length === 0 && out.errors.length === 0;
  return out;
}

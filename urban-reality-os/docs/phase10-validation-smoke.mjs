/**
 * Browser check for event registration, replay, spatial validation, modes, and data requests.
 * Registers a SMOKE FIXTURE event (not real data) and removes it at the end.
 */
export default async function validationSmoke(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 400)));
  try { await page.getByRole('button', { name: /skip/i }).first().click({ timeout: 8000 }); } catch { /* no intro */ }
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: /^Simulation$/i }).first().click({ timeout: 20000 });
  await page.getByRole('button', { name: /^Intelligence$/ }).first().click({ timeout: 30000 });
  await page.waitForSelector('.ui-workspace', { timeout: 20000 });
  await page.waitForTimeout(2500);

  const out = {};
  const ws = () => page.locator('.ui-workspace');
  const panel = () => page.locator('.ui-tabpanel');
  out.envProduction = (await page.locator('.ui-envstatus').innerText()).replace(/\s+/g, ' ').slice(0, 260);

  const groups = page.getByRole('tablist', { name: 'Workspace sections' });
  await groups.getByRole('tab', { name: 'Proof', exact: true }).click();
  const tools = () => page.getByRole('tablist', { name: 'Proof tools' });

  await tools().getByRole('tab', { name: 'Events', exact: true }).click();
  await page.waitForTimeout(300);
  out.eventsEmpty = /No event is registered/.test(await panel().innerText());
  await page.getByRole('button', { name: 'Register event snapshot' }).click();
  await page.waitForTimeout(300);
  out.registerRefused = /Reporting agency is required/.test(await panel().innerText());

  const sq = (x, y, d) => ({ type: 'Polygon', coordinates: [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]] });
  const fc = (g) => JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: g, properties: {} }] });
  const field = (label, tag = 'input') => panel().locator('label.ui-field', { hasText: label }).locator(tag).first();
  await field('Event name').fill('SMOKE FIXTURE — not a real event');
  await field('Reporting agency').fill('Smoke test');
  await field('Event date / T0').fill('2024-07-01T06:00');
  await field('Registered by').fill('Smoke test');
  await field('Geographic area', 'textarea').fill(fc(sq(77.18, 28.58, 0.06)));
  await field('Rainfall dataset').fill('Smoke fixture');
  await field('Rainfall observations', 'textarea').fill('-6,5\n0,90');
  await field('Observed flood extent', 'textarea').fill(fc(sq(77.19, 28.59, 0.03)));
  await field('Flood extent source').fill('Smoke fixture');
  await field('Flood extent IoU').fill('0.5');
  await field('Criteria declared by').fill('Smoke test');
  await page.getByRole('button', { name: 'Register event snapshot' }).click();
  await page.waitForTimeout(800);
  const evText = await panel().innerText();
  const id = evText.match(/EVENT-\d{4}/)?.[0] || null;
  const reg = { ok: Boolean(id) && /SMOKE FIXTURE/.test(evText), id, errors: evText.match(/.*required.*/g) || [] };
  out.registered = reg;
  if (!reg.ok) { out.errors = errors; out.panel = evText.slice(-900); return out; }

  await tools().getByRole('tab', { name: 'Replay', exact: true }).click();
  await panel().locator('select').first().selectOption(reg.id);
  await page.getByRole('tab', { name: 'T−12h', exact: true }).click();
  await page.waitForTimeout(300);
  out.replayNoRain = /No rainfall observation was filed/.test(await panel().innerText());
  await page.getByRole('tab', { name: 'T0', exact: true }).click();
  await page.waitForTimeout(500);
  const replayText = await panel().innerText();
  out.replayPredicts = /Flooded zones/.test(replayText) && /What actually happened/i.test(replayText);
  await page.getByRole('button', { name: 'Show on map' }).click();
  await page.waitForTimeout(800);
  if (!out.replayPredicts) out.replayText = replayText.slice(-900);
  await page.waitForTimeout(2500);
  out.mapLegend = /Predicted flooded/.test(await page.locator('body').innerText()) && /Observed extent/.test(await page.locator('body').innerText());
  await page.screenshot({ path: 'docs/phase10-validation-map.png' });

  await tools().getByRole('tab', { name: 'Validation', exact: true }).click();
  await panel().locator('select').first().selectOption(reg.id);
  await page.getByRole('button', { name: 'Run evaluation' }).click();
  await page.waitForTimeout(800);
  const val = await panel().innerText();
  out.validation = val.replace(/\s+/g, ' ').slice(0, 420);
  out.reportShown = /EVENT VALIDATION REPORT/.test(val) && /does not retrain/.test(val);

  await tools().getByRole('tab', { name: 'Causal', exact: true }).click();
  await page.waitForTimeout(300);
  out.causalAllHypothesis = ((await panel().innerText()).match(/· HYPOTHESIS/g) || []).length;

  await tools().getByRole('tab', { name: 'Data gaps', exact: true }).click();
  out.gapLabels = (await panel().locator('.ui-chain button').allInnerTexts()).slice(0, 12);
  await panel().locator('.ui-chain button', { hasText: /drain/i }).first().click();
  await page.getByRole('button', { name: 'Generate data request' }).click();
  await page.waitForTimeout(300);
  out.dataRequest = /DATA REQUEST/.test(await panel().innerText()) && /design_capacity_m3s/.test(await panel().innerText());

  await ws().locator('select').first().selectOption('demonstration');
  await page.waitForTimeout(600);
  out.demoHeader = (await page.locator('.ui-mode').innerText()).split('\n')[0];
  out.envDemo = (await page.locator('.ui-envstatus').innerText()).replace(/\s+/g, ' ').slice(0, 200);
  await ws().locator('select').first().selectOption('validation');
  await page.waitForTimeout(300);
  out.validationBlocked = /Freeze a data snapshot/.test(await page.locator('.ui-mode').innerText());
  await ws().locator('select').first().selectOption('production');
  await page.waitForTimeout(2500);
  out.envBack = (await page.locator('.ui-envstatus').innerText()).replace(/\s+/g, ' ').slice(0, 120);

  await page.evaluate(() => {
    for (const k of ['ur-events-v2', 'ur-evaluations-v1', 'ur-data-requests-v1', 'ur-data-mode-v1']) localStorage.removeItem(k);
  });

  out.errors = errors;
  out.passed = errors.length === 0 && out.eventsEmpty && out.registerRefused && reg.ok && out.replayNoRain && out.replayPredicts
    && out.mapLegend && out.reportShown && out.causalAllHypothesis === 5 && out.dataRequest && /DEMONSTRATION/.test(out.demoHeader)
    && /OFFLINE BY DESIGN/.test(out.envDemo) && out.validationBlocked;
  return out;
}

/**
 * Probe: register a SMOKE FIXTURE event through the UI, press "Show on map", then inspect MapLibre in the
 * page's main world (patchright's page.evaluate runs in an isolated world and cannot see app globals).
 */
async function mainWorld(page, body) {
  await page.evaluate(() => { document.documentElement.removeAttribute('data-probe'); });
  await page.addScriptTag({ type: 'module', content: `
    const put = (v) => document.documentElement.setAttribute('data-probe', JSON.stringify(v));
    try { put(await (async () => { ${body} })()); } catch (e) { put({ error: String(e && e.message || e) }); }
  ` });
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-probe'), null, { timeout: 15000 });
  return page.evaluate(() => JSON.parse(document.documentElement.getAttribute('data-probe')));
}

export default async function mapProbe(page) {
  try { await page.getByRole('button', { name: /skip/i }).first().click({ timeout: 8000 }); } catch { /* no intro */ }
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: /^Simulation$/i }).first().click({ timeout: 20000 });
  await page.getByRole('button', { name: /^Intelligence$/ }).first().click({ timeout: 30000 });
  await page.waitForSelector('.ui-workspace', { timeout: 20000 });
  await page.waitForTimeout(2500);

  const panel = () => page.locator('.ui-tabpanel');
  await page.getByRole('tablist', { name: 'Workspace sections' }).getByRole('tab', { name: 'Proof', exact: true }).click();
  const tools = () => page.getByRole('tablist', { name: 'Proof tools' });
  await tools().getByRole('tab', { name: 'Events', exact: true }).click();
  const sq = (x, y, d) => ({ type: 'Polygon', coordinates: [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]] });
  const fc = (g) => JSON.stringify({ type: 'FeatureCollection', features: [{ type: 'Feature', geometry: g, properties: {} }] });
  const field = (label, tag = 'input') => panel().locator('label.ui-field', { hasText: label }).locator(tag).first();
  await field('Event name').fill('SMOKE FIXTURE — not a real event');
  await field('Reporting agency').fill('Smoke test');
  await field('Event date / T0').fill('2024-07-01T06:00');
  await field('Geographic area', 'textarea').fill(fc(sq(77.18, 28.58, 0.06)));
  await field('Rainfall dataset').fill('Smoke fixture');
  await field('Rainfall observations', 'textarea').fill('0,90');
  await field('Observed flood extent', 'textarea').fill(fc(sq(77.19, 28.59, 0.03)));
  await field('Flood extent source').fill('Smoke fixture');
  await page.getByRole('button', { name: 'Register event snapshot' }).click();
  await page.waitForTimeout(800);
  await tools().getByRole('tab', { name: 'Replay', exact: true }).click();
  await panel().locator('select').first().selectOption({ index: 1 });
  await page.getByRole('tab', { name: 'T0', exact: true }).click();
  await page.getByRole('button', { name: 'Show on map' }).click();
  await page.waitForTimeout(3000);

  const state = await mainWorld(page, `
    const map = window.__URBAN_REALITY_MAP_DEVTOOLS__?.map || (await import('/server/src/engines/MapEngine.js')).default.getMap();
    const hub = window.__UR_SIMULATION__?.UrbanIntelligence;
    if (!map) return { error: 'no map handle in main world', hasHub: Boolean(hub) };
    const layer = (id) => { const l = map.getLayer(id); return l ? (map.getLayoutProperty(id, 'visibility') ?? 'visible') : null; };
    const count = async (id) => { const s = map.getSource(id); if (!s) return 'no source'; const d = await Promise.race([s.getData(), new Promise((r) => setTimeout(() => r(null), 2000))]); return d?.features?.length ?? 'n/a'; };
    const ids = ['ur-intel-val-pred', 'ur-intel-val-obs', 'ur-intel-val-area'].filter((id) => map.getLayer(id));
    const c = map.getCenter();
    return {
      overlayVisible: hub?.overlay?.visible, hasValidation: Boolean(hub?.overlay?.validation),
      vis: { pred: layer('ur-intel-val-pred'), obs: layer('ur-intel-val-obs'), zones: layer('ur-intel-zones-line') },
      counts: { pred: await count('ur-intel-val-pred'), obs: await count('ur-intel-val-obs'), area: await count('ur-intel-val-area') },
      rendered: map.queryRenderedFeatures({ layers: ids }).length,
      zoom: +map.getZoom().toFixed(2), center: [+c.lng.toFixed(4), +c.lat.toFixed(4)],
    };
  `);
  await page.screenshot({ path: 'docs/phase10-validation-map.png' });
  await page.evaluate(() => { for (const k of ['ur-events-v2', 'ur-evaluations-v1']) localStorage.removeItem(k); });
  return state;
}

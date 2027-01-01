export default async function probe3(page, ui) {
  const snap = await ui.snapshot();
  const skip = snap.match(/@(e\d+) button "Skip intro"/)?.[1];
  if (skip) {
    await ui.click(`@${skip}`);
    await page.waitForTimeout(3000);
  }

  // Force-import the store module in page context via dynamic script evaluation
  const viaImport = await page.evaluate(async () => {
    try {
      const mod = await import('/server/src/store/useMapStore.js');
      return {
        ok: true,
        keys: Object.keys(mod),
        hasDefault: Boolean(mod.default),
        windowAfterImport: typeof window.__UR_MAP_STORE__,
        same: mod.default === window.__UR_MAP_STORE__,
      };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });

  let after = await ui.snapshot();
  const sim = after.match(/@(e\d+) button "Simulation"/)?.[1]
    || after.match(/@(e\d+) button "Exit Simulation"/)?.[1];
  if (sim && after.includes('Simulation') && !after.includes('Exit Simulation')) {
    await ui.click(`@${sim}`);
  }

  // Wait up to 45s for city builder / simulation HUD
  const waited = await page.waitForFunction(() => {
    const t = document.body?.innerText || '';
    return t.includes('City Builder') || t.includes('Day ') || typeof window.__UR_SIMULATION__ !== 'undefined';
  }, { timeout: 45000 }).then(() => true).catch(() => false);

  const post = await page.evaluate(() => ({
    hasStore: typeof window.__UR_MAP_STORE__,
    hasSim: typeof window.__UR_SIMULATION__,
    textHasBuilder: (document.body?.innerText || '').includes('City Builder'),
    textHasDay: /Day\s+\d+/.test(document.body?.innerText || ''),
    textHasMode: (document.body?.innerText || '').includes('MODE'),
    appMode: window.__UR_MAP_STORE__?.getState?.()?.appMode,
  }));

  const full = await ui.snapshot({ full: true });
  return { viaImport, waited, post, full: full.slice(0, 3000) };
}

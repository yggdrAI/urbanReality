export default async function probe5(page, ui) {
  page.on('console', (msg) => {
    const t = msg.text();
    if (/Urban Intelligence|Engines|mapReady|Error|Maximum/i.test(t)) {
      // stash on window via evaluate later — collect in closure
      if (!globalThis.__probeLogs) globalThis.__probeLogs = [];
      // can't use node global from page; use page expose
    }
  });

  const logs = [];
  page.on('console', (msg) => {
    const t = msg.text();
    if (/Urban Intelligence|Engines|UI\]|SIMULATION|Direct mutation|ErrorBoundary|Maximum|mapReady/i.test(t)) {
      logs.push(`[${msg.type()}] ${t.slice(0, 240)}`);
    }
  });
  page.on('pageerror', (err) => logs.push(`[pageerror] ${err.message}`));

  const snap = await ui.snapshot();
  const skip = snap.match(/@(e\d+) button "Skip intro"/)?.[1];
  if (skip) {
    await ui.click(`@${skip}`);
    await page.waitForTimeout(6000);
  }

  let after = await ui.snapshot();
  const sim = after.match(/@(e\d+) button "Simulation"/)?.[1];
  if (sim) {
    await ui.click(`@${sim}`);
    await page.waitForTimeout(15000);
  }

  // Read live store via React's own window assignment IF present; else scan modules
  const state = await page.evaluate(async () => {
    // Prefer already-set debug handles
    const out = {
      mapStoreType: typeof window.__UR_MAP_STORE__,
      simType: typeof window.__UR_SIMULATION__,
      intelType: typeof window.__URBAN_INTELLIGENCE__,
      mapEngine: typeof window.__URBAN_ENGINE__,
    };

    // Hook into MapEngine singleton if importable
    try {
      const me = await import('/server/src/engines/MapEngine.js');
      const map = me.default?.getMap?.();
      out.mapExists = Boolean(map);
      out.styleLoaded = Boolean(map?.isStyleLoaded?.());
    } catch (e) {
      out.mapEngineImportError = String(e);
    }

    try {
      const st = await import('/server/src/store/useMapStore.js');
      // This may be a duplicate instance — still useful
      out.dupStore = {
        mapReady: st.default.getState().mapReady,
        appMode: st.default.getState().appMode,
      };
      // Force mapReady on BOTH by also toggling via EventBus? can't reach React store.
    } catch (e) {
      out.storeImportError = String(e);
    }

    out.bodySnippet = (document.body?.innerText || '').slice(0, 500);
    return out;
  });

  after = await ui.snapshot({ full: true });
  return { logs: logs.slice(0, 40), state, after: after.slice(0, 2500) };
}

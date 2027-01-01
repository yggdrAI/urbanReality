export default async function probe4(page, ui) {
  const snap = await ui.snapshot();
  const skip = snap.match(/@(e\d+) button "Skip intro"/)?.[1];
  if (skip) {
    await ui.click(`@${skip}`);
    await page.waitForTimeout(5000);
  }

  // Click Simulation via UI
  let after = await ui.snapshot();
  const sim = after.match(/@(e\d+) button "Simulation"/)?.[1];
  if (sim) await ui.click(`@${sim}`);

  // Poll console-ish state via React fiber is hard; use DOM + forced import of SAME pathname MapView uses
  const status = await page.evaluate(async () => {
    // Try multiple import path spellings to find the live store
    const paths = [
      '/server/src/store/useMapStore.js',
      '/server/src/store/useMapStore',
    ];
    const found = [];
    for (const p of paths) {
      try {
        const mod = await import(p);
        found.push({
          p,
          appMode: mod.default?.getState?.()?.appMode,
          mapReady: mod.default?.getState?.()?.mapReady,
          urban: typeof window.__URBAN_INTELLIGENCE__,
          sim: typeof window.__UR_SIMULATION__,
        });
      } catch (e) {
        found.push({ p, error: String(e) });
      }
    }

    // Wait up to 30s for intel
    let intel = false;
    for (let i = 0; i < 30; i++) {
      if (window.__URBAN_INTELLIGENCE__ || window.__UR_SIMULATION__) {
        intel = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 1000));
    }

    return {
      found,
      intel,
      hasIntel: typeof window.__URBAN_INTELLIGENCE__,
      hasSim: typeof window.__UR_SIMULATION__,
      initWarn: (document.body?.innerText || '').includes('Urban Intelligence initializing'),
      builder: (document.body?.innerText || '').includes('City Builder'),
      exitSim: (document.body?.innerText || '').includes('Exit Simulation'),
    };
  });

  const logs = [];
  // Can't get past console easily; snapshot UI
  const full = await ui.snapshot({ full: true });
  return { status, full: full.slice(0, 3500) };
}

export default async function probe2(page, ui) {
  const snap = await ui.snapshot();
  const skip = snap.match(/@(e\d+) button "Skip intro"/)?.[1];
  if (skip) {
    await ui.click(`@${skip}`);
    await page.waitForTimeout(4000);
  }

  const writeTest = await page.evaluate(() => {
    window.__TEST_PROBE__ = 42;
    return {
      probe: window.__TEST_PROBE__,
      own: Object.getOwnPropertyNames(window).filter((k) => k.includes('UR') || k.includes('TEST') || k.includes('URBAN')),
      storeDesc: Object.getOwnPropertyDescriptor(window, '__UR_MAP_STORE__'),
    };
  });

  let after = await ui.snapshot();
  const sim = after.match(/@(e\d+) button "Simulation"/)?.[1];
  if (sim) {
    await ui.click(`@${sim}`);
    await page.waitForTimeout(8000);
  }

  after = await ui.snapshot({ full: true });
  const post = await page.evaluate(() => ({
    own: Object.getOwnPropertyNames(window).filter((k) => /UR|URBAN|TEST|SIM/i.test(k)),
    hasStore: typeof window.__UR_MAP_STORE__,
    hasSim: typeof window.__UR_SIMULATION__,
    hasIntel: typeof window.__URBAN_INTELLIGENCE__,
    bodyHasBuilder: (document.body?.innerText || '').includes('City Builder'),
    bodyHasMode: (document.body?.innerText || '').includes('MODE'),
    bodyHasInspector: (document.body?.innerText || '').includes('ASSET'),
  }));

  return {
    writeTest,
    post,
    after: after.slice(0, 2500),
  };
}

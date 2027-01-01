export default async function probe(page, ui) {
  // Click skip if present
  const snap = await ui.snapshot();
  const skip = snap.match(/@(e\d+) button "Skip intro"/)?.[1];
  if (skip) {
    await ui.click(`@${skip}`);
    await page.waitForTimeout(5000);
  }

  await page.waitForTimeout(8000);

  const info = await page.evaluate(() => {
    const keys = Object.keys(window).filter((k) => /UR_|URBAN|maplibregl/i.test(k));
    return {
      keys,
      hasStore: typeof window.__UR_MAP_STORE__,
      href: location.href,
      canvas: !!document.querySelector('.maplibregl-canvas'),
      rootText: (document.body?.innerText || '').slice(0, 300),
      scripts: [...document.scripts].slice(0, 5).map((s) => s.src || 'inline').slice(0, 5),
    };
  });

  const after = await ui.snapshot();
  return { snap0: snap.slice(0, 400), after: after.slice(0, 800), info };
}

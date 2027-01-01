/** Phase 5 command-center browser verification */
export default async function phase5E2E(page, ui) {
  const out = { steps: {}, passed: false, errors: [] };
  page.on('pageerror', (e) => out.errors.push(String(e.message || e)));

  const snap0 = await ui.snapshot();
  const skip = snap0.match(/@(e\d+) button "Skip intro"/)?.[1];
  if (skip) {
    await ui.click(`@${skip}`);
    await page.waitForTimeout(4000);
  }

  let snap = await ui.snapshot();
  const sim = snap.match(/@(e\d+) button "Simulation"/)?.[1];
  if (sim) {
    try { await ui.click(`@${sim}`); } catch (e) { out.steps.simClick = String(e.message || e); }
  }

  let shell = null;
  for (let i = 0; i < 18; i++) {
    await page.waitForTimeout(2500);
    shell = await page.evaluate(() => {
      const t = document.body?.innerText || '';
      const crash = /Maximum update depth|Something went wrong/i.test(t);
      return {
        crash,
        brand: /Urban Reality OS/i.test(t) && /Digital Twin/i.test(t),
        modes: /\bBuild\b/i.test(t) && /\bSimulate\b/i.test(t) && /\bAnalyze\b/i.test(t),
        dock: /Infrastructure|Civic|Amenities|Zones/i.test(t),
        timeline: /\bPlay\b|\bPause\b|Step/i.test(t),
        ai: /Ask Urban AI|Urban AI/i.test(t),
        noCos: !/Digital twin command layer/i.test(t),
        noGiantBuilder: !/City Builder/i.test(t),
        map: Boolean(document.querySelector('.maplibregl-canvas')),
        kpis: /Population|Budget|Assets/i.test(t),
      };
    });
    out.steps[`poll_${i}`] = shell;
    if (shell.crash) break;
    if (shell.brand && shell.modes && shell.map) break;
  }

  if (shell && !shell.crash) {
    snap = await ui.snapshot();
    const hospital = snap.match(/@(e\d+) button "[^"]*Hospital[^"]*"/)?.[1];
    if (hospital) {
      try {
        await ui.click(`@${hospital}`);
        await page.waitForTimeout(700);
        out.steps.hospital = true;
      } catch (e) {
        out.steps.hospital = String(e.message || e).slice(0, 120);
      }
    }

    const placing = await page.evaluate(() => /PLACING|CONFIRM/i.test(document.body?.innerText || ''));
    out.steps.placingBanner = placing;

    snap = await ui.snapshot();
    const simulate = snap.match(/@(e\d+) button "Simulate"/)?.[1];
    if (simulate) {
      try { await ui.click(`@${simulate}`); await page.waitForTimeout(500); } catch { /* ignore */ }
    }
    snap = await ui.snapshot();
    const analyze = snap.match(/@(e\d+) button "Analyze"/)?.[1];
    if (analyze) {
      try { await ui.click(`@${analyze}`); await page.waitForTimeout(500); } catch { /* ignore */ }
    }
    out.steps.analyzeLayers = await page.evaluate(() => /AQI|Traffic|Flood/i.test(document.body?.innerText || ''));
  }

  out.final = await page.evaluate(() => ({
    map: Boolean(document.querySelector('.maplibregl-canvas')),
    crash: /Maximum update depth|Something went wrong/i.test(document.body?.innerText || ''),
    text: (document.body?.innerText || '').slice(0, 500),
  }));

  out.passed = Boolean(
    shell
    && !shell.crash
    && !out.final.crash
    && shell.brand
    && shell.modes
    && shell.map
    && shell.noCos
    && out.errors.length === 0,
  );

  try {
    out.snapshot = (await ui.snapshot({ full: true })).slice(0, 2000);
  } catch {
    out.snapshot = null;
  }
  return out;
}

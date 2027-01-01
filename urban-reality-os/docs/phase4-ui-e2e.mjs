/** Phase 4 UI gesture smoke: place mode enter/cancel via Build panel */
export default async function phase4Ui(page, ui) {
  const out = { steps: [], passed: false };

  const snap0 = await ui.snapshot();
  const skip = snap0.match(/@(e\d+) button "Skip intro"/)?.[1];
  if (skip) {
    await ui.click(`@${skip}`);
    await page.waitForTimeout(4000);
  }

  let snap = await ui.snapshot();
  const sim = snap.match(/@(e\d+) button "Simulation"/)?.[1];
  if (sim) await ui.click(`@${sim}`);

  // Wait for builder
  for (let i = 0; i < 20; i++) {
    await page.waitForTimeout(2500);
    const text = await page.evaluate(() => document.body?.innerText || '');
    if (/City Builder|Residential/i.test(text)) {
      out.steps.push({ wait: i + 1, builder: true });
      break;
    }
  }

  snap = await ui.snapshot();
  // Prefer a building asset over zone brush if present
  const residential = snap.match(/@(e\d+) button "Residential[^"]*"/)?.[1]
    || snap.match(/@(e\d+) button "[^"]*Residential[^"]*"/)?.[1];
  out.steps.push({ residentialRef: residential || null, snapHead: snap.slice(0, 600) });

  if (residential) {
    await ui.click(`@${residential}`);
    await page.waitForTimeout(1000);
    const afterSelect = await page.evaluate(() => document.body?.innerText || '');
    out.steps.push({
      afterSelectHasCancel: /Cancel|Esc|placing|Position/i.test(afterSelect),
      modeLine: (afterSelect.match(/MODE[^\n]*/i) || [])[0] || null,
    });

    await page.keyboard.press('Escape');
    await page.waitForTimeout(500);
    out.steps.push({ pressedEsc: true });
  }

  // Play / pause via HUD
  snap = await ui.snapshot();
  const play = snap.match(/@(e\d+) button "▶▶"/)?.[1] || snap.match(/@(e\d+) button "▶"/)?.[1];
  const pause = snap.match(/@(e\d+) button "⏸"/)?.[1];
  if (play) {
    await ui.click(`@${play}`);
    await page.waitForTimeout(800);
    out.steps.push({ playClicked: true });
  }
  if (pause) {
    await ui.click(`@${pause}`);
    await page.waitForTimeout(400);
    out.steps.push({ pauseClicked: true });
  }

  // AQI forecast button
  snap = await ui.snapshot();
  const aqi = snap.match(/@(e\d+) button "AQI Forecast"/)?.[1];
  if (aqi) {
    await ui.click(`@${aqi}`);
    await page.waitForTimeout(1500);
    out.steps.push({ aqiClicked: true });
  }

  // Back to simulation
  snap = await ui.snapshot();
  const back = snap.match(/@(e\d+) button "Simulation"/)?.[1]
    || snap.match(/@(e\d+) button "Exit Simulation"/)?.[1];
  if (back && snap.includes('Simulation') && !snap.includes('Exit Simulation')) {
    await ui.click(`@${back}`);
    await page.waitForTimeout(1000);
  }

  const finalText = await page.evaluate(() => document.body?.innerText || '');
  out.final = {
    hasBuilder: /City Builder|Build/i.test(finalText),
    hasMap: await page.evaluate(() => Boolean(document.querySelector('.maplibregl-canvas'))),
    hasDay: /Day\s*\d+/i.test(finalText),
  };
  out.passed = Boolean(out.final.hasMap && (out.final.hasBuilder || out.final.hasDay || residential));
  return out;
}

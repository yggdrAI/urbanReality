export default async function (page, ui) {
  await page.addInitScript(() => {
    localStorage.setItem('introSeen', 'true');
    localStorage.setItem('introVersion', 'v2');
  });

  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'commit', timeout: 60000 });

  // Dismiss intro if present
  for (let i = 0; i < 20; i++) {
    const skip = page.getByRole('button', { name: /skip/i });
    if (await skip.count()) {
      try {
        await skip.click({ timeout: 1000 });
      } catch {
        /* ignore */
      }
    }
    const ready = await page.evaluate(() => (document.body?.innerText || '').includes('NCR AQI Forecast')).catch(() => false);
    if (ready) break;
    await page.waitForTimeout(1000);
  }

  await page.waitForFunction(
    () => (document.body?.innerText || '').includes('NCR AQI Forecast'),
    null,
    { timeout: 120000 },
  );

  // Wait for either numeric current AQI or error banner
  await page.waitForFunction(
    () => {
      const text = document.body?.innerText || '';
      if (text.includes('Loading forecast')) return false;
      return /\bCurrent AQI\b[\s\S]{0,120}\b\d{2,3}\b/.test(text) || /unavailable|API offline|timed out|Forecast unavailable/i.test(text);
    },
    null,
    { timeout: 90000 },
  );

  const read = async () => page.evaluate(() => document.body.innerText);
  let body = await read();

  let switchedTo = null;
  const select = page.locator('select').first();
  if (await select.count()) {
    const values = await select.locator('option').evaluateAll((opts) => opts.map((o) => o.value));
    const other = values.find((v) => v && v !== 'DEL_AV');
    if (other) {
      await select.selectOption(other);
      await page.waitForTimeout(3500);
      switchedTo = other;
      body = await read();
    }
  }

  const proxyOk = await page.evaluate(async () => {
    try {
      const r = await fetch('/aqi-api/api/v1/health');
      return r.ok;
    } catch {
      return false;
    }
  });
  const card = await page.evaluate(async () => {
    try {
      const r = await fetch('/aqi-api/api/v1/station-card?station=DEL_AV');
      const d = await r.json();
      return {
        ok: r.ok,
        current: d.current_aqi,
        h1: d.forecasts?.h1?.predicted_aqi,
        h24: d.forecasts?.h24?.predicted_aqi,
      };
    } catch (e) {
      return { ok: false, error: String(e) };
    }
  });

  return {
    hasPanel: body.includes('NCR AQI Forecast'),
    hasCurrent: body.includes('Current AQI'),
    hasNumericCurrent: /\bCurrent AQI\b[\s\S]{0,120}\b\d{2,3}\b/.test(body),
    hasHorizons: ['1h', '6h', '12h', '24h'].every((h) => body.includes(h)),
    hasDelAvOrOther: /DEL_|Anand Vihar|ITO|Rohini|Pusa/.test(body),
    switchedTo,
    afterIncludesSwitched: switchedTo ? body.includes(switchedTo) : null,
    proxyOk,
    card,
    snippet: body.slice(0, 1800),
  };
}

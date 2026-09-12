export default async function (page) {
  await page.addInitScript(() => {
    window.__stacks = [];
    const capture = (label, err) => {
      const msg = err?.message || String(err);
      const stack = err?.stack || '';
      if (/Maximum call stack|RangeError/i.test(msg + stack)) {
        window.__stacks.push(`${label}: ${msg}\n${stack}`.slice(0, 12000));
      }
    };
    window.addEventListener('error', (e) => capture('error', e.error || e));
    window.addEventListener('unhandledrejection', (e) => capture('rejection', e.reason));
    const ce = console.error;
    console.error = (...args) => {
      args.forEach((a) => capture('console', a instanceof Error ? a : { message: String(a), stack: a?.stack }));
      // Also stringify component stacks
      const joined = args.map(String).join('\n');
      if (/Maximum call stack/i.test(joined)) window.__stacks.push(`console-join: ${joined.slice(0, 12000)}`);
      ce.apply(console, args);
    };
  });

  await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded', timeout: 90000 });
  try { await page.getByRole('button', { name: /Skip intro/i }).click({ timeout: 15000 }); } catch (_) {}
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: /AQI Forecast/i }).waitFor({ timeout: 90000 });

  // Enter AQI
  await page.evaluate(() => {
    [...document.querySelectorAll('button')].find((b) => /AQI Forecast/i.test(b.textContent || ''))?.click();
  });
  await page.waitForTimeout(8000);

  // Force expand + open intelligence path
  await page.evaluate(() => {
    [...document.querySelectorAll('button')].find((b) => /OPEN INTELLIGENCE/i.test(b.textContent || ''))?.click();
    [...document.querySelectorAll('button')].find((b) => /Expand/i.test(b.textContent || ''))?.click();
  });
  await page.waitForTimeout(5000);

  // Toggle horizons rapidly (stress mapHorizon / loadView)
  await page.evaluate(() => {
    const labels = ['+6h', '+12h', '+24h', 'NOW', '+48h'];
    for (const label of labels) {
      const b = [...document.querySelectorAll('button')].find((el) => (el.textContent || '').trim() === label);
      b?.click();
    }
  });
  await page.waitForTimeout(3000);

  return await page.evaluate(() => ({
    hasError: /AQI panel failed|Maximum call stack/i.test(document.body?.innerText || ''),
    text: (document.body?.innerText || '').slice(0, 600),
    stacks: window.__stacks || [],
  }));
}

export default async function (page, ui) {
  await page.addInitScript(() => {
    window.__errs = [];
    window.addEventListener('error', (e) => {
      window.__errs.push({ type: 'error', msg: e.message, stack: e.error?.stack || null });
    });
    window.addEventListener('unhandledrejection', (e) => {
      window.__errs.push({ type: 'rejection', msg: String(e.reason?.message || e.reason), stack: e.reason?.stack || null });
    });
    const orig = console.error;
    console.error = (...args) => {
      try {
        window.__errs.push({
          type: 'console.error',
          msg: args.map((a) => (a && a.stack) ? a.stack : String(a)).join('\n').slice(0, 2000),
        });
      } catch (_) {}
      orig.apply(console, args);
    };
  });

  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'domcontentloaded', timeout: 90000 });
  try {
    await page.getByRole('button', { name: /Skip intro/i }).click({ timeout: 20000 });
  } catch (_) {}

  await page.getByRole('button', { name: /Simulation/i }).waitFor({ timeout: 90000 });
  await page.waitForTimeout(1500);

  // Path user described: simulation then AQI
  await page.getByRole('button', { name: /^Simulation$/i }).click();
  await page.waitForTimeout(1500);
  const mid = await page.evaluate(() => ({
    rootLen: document.getElementById('root')?.innerHTML?.length || 0,
    text: (document.body?.innerText || '').slice(0, 300),
  }));

  await page.getByRole('button', { name: /AQI Forecast/i }).click();
  await page.waitForTimeout(3000);

  const after = await page.evaluate(() => ({
    rootLen: document.getElementById('root')?.innerHTML?.length || 0,
    text: (document.body?.innerText || '').slice(0, 500),
    errs: (window.__errs || []).filter((e) => !/CORS|Failed to load resource|net::|WebSocket|loopback/i.test(e.msg || '')).slice(0, 40),
  }));

  await page.screenshot({ path: 'F:/urbanReality/urban-reality-os/.tmp-sim-aqi.png', fullPage: true });
  return { mid, after, blank: after.rootLen < 500 };
}

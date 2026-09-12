export default async function (page, ui) {
  await page.addInitScript(() => {
    window.__errs = [];
    window.addEventListener('error', (e) => {
      window.__errs.push({ type: 'error', msg: e.message, stack: e.error?.stack || null });
    });
    window.addEventListener('unhandledrejection', (e) => {
      window.__errs.push({ type: 'rejection', msg: String(e.reason?.message || e.reason), stack: e.reason?.stack || null });
    });
    const ce = console.error;
    console.error = (...args) => {
      window.__errs.push({ type: 'console.error', msg: args.map((a) => (a && a.stack) || String(a)).join(' | ').slice(0, 2500) });
      ce.apply(console, args);
    };
  });

  await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded', timeout: 90000 });
  try { await page.getByRole('button', { name: /Skip intro/i }).click({ timeout: 20000 }); } catch (_) {}
  await page.getByRole('button', { name: /Open navigation|Menu/i }).waitFor({ timeout: 90000 });
  await page.waitForTimeout(1500);

  // Enter simulation first
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Simulation');
    btn?.click();
  });
  await page.waitForTimeout(1500);

  // Open menu and click AQI Forecast nav item
  await page.getByRole('button', { name: /Open navigation/i }).click();
  await page.waitForTimeout(800);
  await page.getByText('AQI Forecast', { exact: true }).last().click({ timeout: 10000 });
  await page.waitForTimeout(4000);

  const result = await page.evaluate(() => ({
    rootLen: document.getElementById('root')?.innerHTML?.length || 0,
    text: (document.body?.innerText || '').slice(0, 700),
    errs: (window.__errs || []).filter((e) => !/CORS|Failed to load resource|net::|WebSocket|loopback|openaq|MapLibre/i.test(e.msg || '')).slice(0, 40),
  }));

  await page.screenshot({ path: 'F:/urbanReality/urban-reality-os/.tmp-menu-aqi.png', fullPage: true });
  return { ...result, blank: result.rootLen < 500 };
}

export default async function (page, ui) {
  await page.addInitScript(() => {
    window.__errs = [];
    window.addEventListener('error', (e) => {
      window.__errs.push({ type: 'error', msg: e.message, stack: e.error?.stack || null });
    });
    window.addEventListener('unhandledrejection', (e) => {
      window.__errs.push({ type: 'rejection', msg: String(e.reason), stack: e.reason?.stack || null });
    });
    const orig = console.error;
    console.error = (...args) => {
      window.__errs.push({ type: 'console.error', msg: args.map(String).join(' ') });
      orig.apply(console, args);
    };
  });

  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'domcontentloaded', timeout: 60000 });

  try {
    await page.getByRole('button', { name: /Skip intro/i }).click({ timeout: 15000 });
  } catch (_) {}

  await page.getByRole('button', { name: /AQI Forecast/i }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(800);

  const urlBefore = page.url();
  await page.getByRole('button', { name: /AQI Forecast/i }).click();
  await page.waitForTimeout(2500);

  return await page.evaluate((urlBefore) => ({
    urlBefore,
    urlAfter: location.href,
    rootLen: document.getElementById('root')?.innerHTML?.length || 0,
    bodyText: (document.body?.innerText || '').slice(0, 500),
    errs: (window.__errs || []).filter((e) => !/CORS|Failed to load resource|net::/i.test(e.msg || '')).slice(0, 30),
  }), urlBefore);
}

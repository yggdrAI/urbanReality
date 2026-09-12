export default async function (page, ui) {
  await page.addInitScript(() => {
    window.__errs = [];
    const push = (type, msg, stack) => {
      window.__errs.push({ type, msg: String(msg || '').slice(0, 2000), stack: stack ? String(stack).slice(0, 3000) : null });
    };
    window.addEventListener('error', (e) => push('error', e.message, e.error?.stack));
    window.addEventListener('unhandledrejection', (e) => push('rejection', e.reason?.message || e.reason, e.reason?.stack));
    const ce = console.error;
    console.error = (...args) => {
      push('console.error', args.map((a) => (a && a.stack) || a).join(' | '));
      ce.apply(console, args);
    };
    // Patch React to surface render errors if possible
    const orig = window.onerror;
    window.onerror = function (m, s, l, c, e) {
      push('onerror', m, e?.stack);
      return orig ? orig.apply(this, arguments) : false;
    };
  });

  await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded', timeout: 90000 });
  try {
    await page.getByRole('button', { name: /Skip intro/i }).click({ timeout: 20000 });
  } catch (_) {}

  await page.getByRole('button', { name: /AQI Forecast/i }).waitFor({ state: 'visible', timeout: 90000 });
  await page.waitForTimeout(2000);

  // Click via DOM to avoid overlay interception issues
  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => /AQI Forecast/i.test(b.textContent || ''));
    if (!btn) throw new Error('AQI Forecast button missing');
    btn.click();
  });

  await page.waitForTimeout(4000);

  return await page.evaluate(() => {
    const root = document.getElementById('root');
    return {
      rootLen: root?.innerHTML?.length || 0,
      rootChildren: root?.childElementCount || 0,
      bodyBg: getComputedStyle(document.body).backgroundColor,
      text: (document.body?.innerText || '').slice(0, 600),
      errs: (window.__errs || []).filter((e) => !/CORS|Failed to load resource|net::|WebSocket|loopback|openaq/i.test(e.msg || '')).slice(0, 30),
    };
  });
}

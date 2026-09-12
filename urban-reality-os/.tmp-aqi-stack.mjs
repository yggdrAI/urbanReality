export default async function (page) {
  await page.addInitScript(() => {
    window.__stacks = [];
    const orig = console.error;
    console.error = (...args) => {
      const text = args.map((a) => (a && a.stack) || (a && a.message) || String(a)).join('\n');
      if (/Maximum call stack|RangeError|AqiUi/i.test(text)) {
        window.__stacks.push(text.slice(0, 8000));
      }
      orig.apply(console, args);
    };
    window.addEventListener('error', (e) => {
      if (/Maximum call stack|RangeError/i.test(e.message || '')) {
        window.__stacks.push(`${e.message}\n${e.error?.stack || ''}`);
      }
    });
  });

  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'domcontentloaded', timeout: 90000 });
  try { await page.getByRole('button', { name: /Skip intro/i }).click({ timeout: 15000 }); } catch (_) {}
  await page.getByRole('button', { name: /AQI Forecast|Exit AQI/i }).waitFor({ timeout: 90000 });
  await page.waitForTimeout(1500);

  await page.evaluate(() => {
    const btn = [...document.querySelectorAll('button')].find((b) => /AQI Forecast/i.test(b.textContent || ''));
    btn?.click();
  });
  await page.waitForTimeout(6000);

  return await page.evaluate(() => ({
    text: (document.body?.innerText || '').slice(0, 800),
    stacks: window.__stacks || [],
    hasErrorPanel: /AQI panel failed/i.test(document.body?.innerText || ''),
  }));
}

export default async function (page) {
  await page.addInitScript(() => {
    window.__reactErrors = [];
    const wrap = (label) => {
      const orig = console[label];
      console[label] = (...args) => {
        const text = args.map((a) => {
          if (a instanceof Error) return a.stack || a.message;
          if (a && typeof a === 'object' && a.message) return `${a.message}\n${a.stack || ''}`;
          return String(a);
        }).join('\n');
        if (/Error|TypeError|ReferenceError|Cannot read|Minified|React/i.test(text)) {
          window.__reactErrors.push({ label, text: text.slice(0, 4000) });
        }
        return orig.apply(console, args);
      };
    };
    wrap('error');
    wrap('warn');
  });

  await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded', timeout: 90000 });
  try { await page.getByRole('button', { name: /Skip intro/i }).click({ timeout: 20000 }); } catch (_) {}
  await page.waitForTimeout(2500);
  await page.getByRole('button', { name: /AQI Forecast/i }).waitFor({ timeout: 90000 });

  // Force store toggle repeatedly to stress
  for (let i = 0; i < 3; i++) {
    await page.evaluate(() => {
      const btn = [...document.querySelectorAll('button')].find((b) => /AQI Forecast|Exit AQI/i.test(b.textContent || ''));
      btn?.click();
    });
    await page.waitForTimeout(2000);
  }

  return await page.evaluate(() => ({
    rootLen: document.getElementById('root')?.innerHTML?.length || 0,
    text: (document.body?.innerText || '').slice(0, 400),
    reactErrors: window.__reactErrors || [],
  }));
}

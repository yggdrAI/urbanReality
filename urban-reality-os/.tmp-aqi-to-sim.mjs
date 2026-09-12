export default async function (page) {
  await page.addInitScript(() => {
    window.__reactErrors = [];
    const orig = console.error;
    console.error = (...args) => {
      window.__reactErrors.push(args.map((a) => (a && a.stack) || String(a)).join('\n').slice(0, 4000));
      orig.apply(console, args);
    };
    window.addEventListener('error', (e) => {
      window.__reactErrors.push(`error:${e.message}\n${e.error?.stack || ''}`);
    });
  });

  await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded', timeout: 90000 });
  try { await page.getByRole('button', { name: /Skip intro/i }).click({ timeout: 20000 }); } catch (_) {}
  await page.getByRole('button', { name: /AQI Forecast/i }).waitFor({ timeout: 90000 });
  await page.waitForTimeout(1000);

  await page.evaluate(() => {
    [...document.querySelectorAll('button')].find((b) => /AQI Forecast/i.test(b.textContent || ''))?.click();
  });
  await page.waitForTimeout(5000);

  // Expand panel content and click OPEN SIMULATION if present
  const clicked = await page.evaluate(() => {
    const expand = [...document.querySelectorAll('button')].find((b) => /Expand/i.test(b.textContent || ''));
    expand?.click();
    const sim = [...document.querySelectorAll('button')].find((b) => /OPEN SIMULATION/i.test(b.textContent || ''));
    if (sim) {
      sim.click();
      return 'OPEN SIMULATION';
    }
    // fallback: enter simulation from toolbar while in AQI
    const s = [...document.querySelectorAll('button')].find((b) => (b.textContent || '').trim() === 'Simulation');
    s?.click();
    return s ? 'Simulation toolbar' : null;
  });

  await page.waitForTimeout(3000);

  return await page.evaluate((clicked) => ({
    clicked,
    rootLen: document.getElementById('root')?.innerHTML?.length || 0,
    text: (document.body?.innerText || '').slice(0, 500),
    reactErrors: (window.__reactErrors || []).filter((t) => !/CORS|WebSocket|openaq|net::/i.test(t)).slice(0, 20),
    blank: (document.getElementById('root')?.innerHTML?.length || 0) < 500,
  }), clicked);
}

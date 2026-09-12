export default async function (page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('introSeen', 'true');
      localStorage.setItem('introVersion', 'v2');
    } catch (_) {}
    window.__errors = [];
    window.addEventListener('error', (e) => {
      window.__errors.push({
        message: e.message,
        stack: e.error?.stack || null,
        filename: e.filename,
        lineno: e.lineno,
      });
    });
    window.addEventListener('unhandledrejection', (e) => {
      window.__errors.push({
        message: String(e.reason?.message || e.reason),
        stack: e.reason?.stack || null,
      });
    });
  });

  await page.goto('http://localhost:5173/', { waitUntil: 'networkidle', timeout: 120000 }).catch(() => {});
  await page.waitForTimeout(5000);

  const skip = page.getByRole('button', { name: /^Skip$/i });
  if (await skip.count()) {
    await skip.first().click({ force: true }).catch(() => {});
    await page.waitForTimeout(3000);
  }

  await page.waitForTimeout(8000);

  return page.evaluate(() => ({
    title: document.title,
    bodyText: (document.body?.innerText || '').slice(0, 800),
    errors: window.__errors || [],
    aqiActive: document.documentElement.classList.contains('aqi-mode-active'),
    hasLeft: !!document.querySelector('.aqi-left-dock'),
    hasLayers: !!document.querySelector('.layer-hover-control'),
    buttons: [...document.querySelectorAll('button')].slice(0, 30).map((b) => (b.textContent || '').trim()).filter(Boolean),
  }));
}

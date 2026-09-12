export default async function (page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('introSeen', 'true');
      localStorage.setItem('introVersion', 'v2');
    } catch (_) {}
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(2000);
  await page.evaluate(() => {
    [...document.querySelectorAll('button')].find((b) => /^Skip$/i.test((b.textContent || '').trim()))?.click();
  });
  await page.waitForTimeout(1500);
  await page.evaluate(() => {
    [...document.querySelectorAll('button')].find((b) => /AQI Forecast/i.test(b.textContent || ''))?.click();
  });
  await page.waitForSelector('.layer-hover-control', { timeout: 45000 });
  await page.waitForTimeout(800);

  // Open layers tray
  await page.locator('.layer-trigger').click({ force: true }).catch(() => {});
  await page.waitForTimeout(500);

  return page.evaluate(() => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: +r.top.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1) };
    };
    const overlaps = (a, b) => a && b && !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
    const lat = rect('.latlng-box');
    const layers = rect('.layer-hover-control');
    const tray = rect('.layer-expand-panel.is-open') || rect('.layer-expand-panel');
    const issues = [];
    if (!lat) issues.push('latlng missing');
    if (lat && layers && overlaps(lat, layers)) issues.push('latlng∩layers-fab');
    if (lat && tray && tray.width > 10 && overlaps(lat, tray)) issues.push('latlng∩layers-tray');
    if (lat && layers && Math.abs(lat.left - layers.left) > 8) issues.push(`latlng not left-aligned delta=${(lat.left - layers.left).toFixed(0)}`);
    if (lat && layers && lat.bottom > layers.top - 4) issues.push('latlng not above layers');
    return { lat, layers, tray, issues, ok: issues.length === 0 };
  });
}

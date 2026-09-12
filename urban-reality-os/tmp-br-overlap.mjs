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
  await page.waitForSelector('.aqi-right-panel', { timeout: 45000 });
  await page.waitForTimeout(2500);

  // Force custom location tooltip visible if possible
  await page.evaluate(() => {
    const store = window.__ZUSTAND__ || null;
  });

  return page.evaluate(() => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return null;
      return { top: +r.top.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1), h: +r.height.toFixed(1) };
    };
    const overlaps = (a, b, pad = 2) => a && b && !(a.right <= b.left + pad || a.left >= b.right - pad || a.bottom <= b.top + pad || a.top >= b.bottom - pad);
    const right = rect('.aqi-right-panel');
    const br = rect('.aqi-br-dock');
    const custom = rect('.aqi-custom-location');
    const zoomTop = rect('.maplibregl-ctrl-top-right');
    const zoomBot = document.querySelector('.maplibregl-ctrl-bottom-right');
    const zoomBotVisible = zoomBot && getComputedStyle(zoomBot).display !== 'none' && getComputedStyle(zoomBot).visibility !== 'hidden';
    const issues = [];
    if (right && br && overlaps(right, br)) issues.push('right∩BR');
    if (right && custom && overlaps(right, custom)) issues.push('right∩custom');
    if (br && custom && overlaps(br, custom)) issues.push('BR∩custom');
    if (zoomBotVisible) issues.push('bottom-right zoom still visible');
    if (zoomTop && zoomTop.top > 24) issues.push(`zoom not top top=${zoomTop.top}`);
    return {
      ok: issues.length === 0,
      issues,
      right,
      br,
      custom,
      zoomTop,
      gapRightToBr: right && br ? +(br.top - right.bottom).toFixed(1) : null,
    };
  });
}

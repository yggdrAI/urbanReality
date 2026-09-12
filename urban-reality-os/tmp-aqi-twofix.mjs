export default async function (page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('introSeen', 'true');
      localStorage.setItem('introVersion', 'v2');
    } catch (_) {}
  });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(2500);
  await page.evaluate(() => {
    [...document.querySelectorAll('button')].find((b) => /^Skip$/i.test((b.textContent || '').trim()))?.click();
  });
  await page.waitForTimeout(2000);
  await page.evaluate(() => {
    [...document.querySelectorAll('button')].find((b) => /AQI Forecast/i.test(b.textContent || ''))?.click();
  });
  await page.waitForSelector('.aqi-left-dock', { timeout: 45000 });
  await page.waitForTimeout(1200);

  return page.evaluate(() => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { top: +r.top.toFixed(1), left: +r.left.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1) };
    };
    const overlaps = (a, b) => a && b && !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
    const left = rect('.aqi-left-dock');
    const layers = rect('.layer-hover-control');
    const zoom = rect('.maplibregl-ctrl-top-right');
    const right = rect('.aqi-right-panel');
    const w = window.innerWidth;
    return {
      left, layers, zoom, right,
      layersClear: left && layers ? left.bottom < layers.top - 4 : null,
      layersOnTop: (() => {
        const l = document.querySelector('.layer-hover-control');
        return l ? Number(getComputedStyle(l).zIndex) > 400 : null;
      })(),
      zoomNearRightEdge: zoom ? w - zoom.right < 40 : null,
      zoomOverlapsRight: overlaps(zoom, right),
      leftOverlapsLayers: overlaps(left, layers),
    };
  });
}

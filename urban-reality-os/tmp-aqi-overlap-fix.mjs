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
  await page.waitForTimeout(2000);
  await page.evaluate(() => {
    [...document.querySelectorAll('button')].find((b) => /AQI Forecast/i.test(b.textContent || ''))?.click();
  });
  await page.waitForSelector('.aqi-left-dock, .aqi-right-panel', { timeout: 45000 });
  await page.waitForTimeout(1000);

  const measure = async (label) => page.evaluate((label) => {
    const rect = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      const cs = getComputedStyle(el);
      if (cs.visibility === 'hidden' || cs.display === 'none') return null;
      return {
        top: +r.top.toFixed(1), left: +r.left.toFixed(1),
        right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1),
      };
    };
    const overlaps = (a, b) => a && b && !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
    const zoom = rect('.maplibregl-ctrl-top-right');
    const topnav = rect('.aqi-topnav');
    const menu = rect('.ui-aqi-menu-btn');
    const left = rect('.aqi-left-dock');
    const right = rect('.aqi-right-panel');
    const drawer = rect('.aqi-nav-drawer');
    const layers = rect('.layer-hover-control');
    const w = window.innerWidth;
    const issues = [];
    if (!zoom) issues.push('zoom missing');
    else {
      if (zoom.top > 20) issues.push(`zoom not screen-top top=${zoom.top}`);
      if (w - zoom.right > 20) issues.push(`zoom not screen-right gap=${(w - zoom.right).toFixed(0)}`);
    }
    if (topnav && left && overlaps(topnav, left)) issues.push('topnav∩left');
    if (topnav && menu && overlaps(topnav, menu)) issues.push('topnav∩menu');
    if (topnav && zoom && overlaps(topnav, zoom)) issues.push('topnav∩zoom');
    if (zoom && right && overlaps(zoom, right)) issues.push('zoom∩right');
    if (drawer && topnav && overlaps(drawer, topnav)) issues.push('drawer∩topnav');
    if (drawer && menu && overlaps(drawer, menu)) issues.push('drawer∩menu');
    if (left && layers && overlaps(left, layers)) issues.push('left∩layers');
    return { label, zoom, topnav, menu, left, right, drawer, layers, issues, navOpen: document.documentElement.getAttribute('data-aqi-nav-open') };
  }, label);

  const closed = await measure('drawer-closed');

  await page.evaluate(() => document.querySelector('.ui-aqi-menu-btn')?.click());
  await page.waitForTimeout(600);
  const open = await measure('drawer-open');

  await page.evaluate(() => document.querySelector('.aqi-nav-drawer button[aria-label="Close navigation"]')?.click());
  await page.waitForTimeout(400);
  const reclosed = await measure('drawer-reclosed');

  return {
    ok: ![closed, open, reclosed].some((r) => r.issues.length),
    closed, open, reclosed,
  };
}

/** AQI map layout collision QA */
export default async function (page) {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('introSeen', 'true');
      localStorage.setItem('introVersion', 'v2');
    } catch (_) {}
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('http://127.0.0.1:5173/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(1500);

  // Dismiss intro if still present
  const skip = page.getByRole('button', { name: /^Skip$/i });
  if (await skip.count()) {
    await skip.first().click({ force: true }).catch(() => {});
    await page.waitForTimeout(1500);
  }
  await page.evaluate(() => {
    const hit = [...document.querySelectorAll('button')].find((b) => /^Skip$/i.test((b.textContent || '').trim()));
    hit?.click();
  });
  await page.waitForTimeout(2000);

  // Wait for map chrome
  await page.waitForSelector('button:has-text("AQI Forecast"), button:has-text("Exit AQI"), .layer-hover-control', {
    timeout: 90000,
  }).catch(() => null);
  await page.waitForTimeout(1500);

  const ensureAqi = async () => {
    const active = await page.evaluate(() => document.documentElement.classList.contains('aqi-mode-active'));
    if (active) return true;
    await page.evaluate(() => {
      const hit = [...document.querySelectorAll('button')].find((b) => /AQI Forecast/i.test(b.textContent || ''));
      hit?.click();
    });
    await page.waitForTimeout(2000);
    return page.evaluate(() => document.documentElement.classList.contains('aqi-mode-active'));
  };

  if (!(await ensureAqi())) {
    const texts = await page.evaluate(() =>
      [...document.querySelectorAll('button')].slice(0, 40).map((b) => (b.textContent || '').trim()).filter(Boolean),
    );
    return { ok: false, reason: 'Could not enter AQI mode', buttons: texts };
  }

  await page.waitForSelector('.aqi-left-dock, .aqi-br-dock', { timeout: 45000 }).catch(() => null);
  await page.waitForTimeout(1500);

  const measureAt = async (w, h, label) => {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(500);
    return page.evaluate(({ w, h, label }) => {
      const rect = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return {
          top: +r.top.toFixed(1),
          left: +r.left.toFixed(1),
          right: +r.right.toFixed(1),
          bottom: +r.bottom.toFixed(1),
          width: +r.width.toFixed(1),
          height: +r.height.toFixed(1),
        };
      };
      const overlaps = (a, b, pad = 2) => {
        if (!a || !b) return false;
        return !(
          a.right <= b.left + pad ||
          a.left >= b.right - pad ||
          a.bottom <= b.top + pad ||
          a.top >= b.bottom - pad
        );
      };
      const left = rect(document.querySelector('.aqi-left-dock'));
      const reopen = rect(document.querySelector('.aqi-left-reopen'));
      const right = rect(document.querySelector('.aqi-right-panel'));
      const layers = rect(document.querySelector('.layer-hover-control'));
      const br = rect(document.querySelector('.aqi-br-dock'));
      const timeline = rect(document.querySelector('.aqi-timeline-dock'));
      const topnav = rect(document.querySelector('.aqi-topnav'));
      const zoom = rect(document.querySelector('.maplibregl-ctrl-top-right'));
      const custom = rect(document.querySelector('.aqi-custom-location'));
      const stationCard = rect(document.querySelector('.aqi-station-card'));
      const menu = rect(document.querySelector('.ui-aqi-menu-btn'));
      const popupWhite = [...document.querySelectorAll('.maplibregl-popup-content')].some((el) => {
        const cs = getComputedStyle(el);
        const r = el.getBoundingClientRect();
        return cs.backgroundColor.includes('255, 255, 255') && r.width > 40 && r.height > 20;
      });

      const issues = [];
      if (!layers) issues.push('layers missing');
      else {
        if (layers.left > 40) issues.push(`layers left=${layers.left}`);
        if (h - layers.bottom > 48) issues.push(`layers bottom-gap=${(h - layers.bottom).toFixed(0)}`);
      }
      if (!zoom) issues.push('zoom missing');
      else if (zoom.top > 160) issues.push(`zoom not top-ish top=${zoom.top}`);
      if (!br) issues.push('BR dock missing');
      else if (w - br.right > 40) issues.push(`BR not right-aligned gap=${(w - br.right).toFixed(0)}`);
      if (!timeline) issues.push('timeline missing');
      if (left && topnav && overlaps(left, topnav)) issues.push('left∩topnav');
      if (left && menu && overlaps(left, menu)) issues.push('left∩menu');
      if (left && layers && overlaps(left, layers)) issues.push('left∩layers');
      if (zoom && right && overlaps(zoom, right)) issues.push('zoom∩right');
      if (timeline && br && overlaps(timeline, br)) issues.push('timeline∩BR');
      if (timeline && layers && overlaps(timeline, layers)) issues.push('timeline∩layers');
      if (br && custom && overlaps(br, custom)) issues.push('BR∩custom');
      if (popupWhite) issues.push('white maplibre popup visible');

      return {
        label,
        viewport: { w, h },
        positions: { left, reopen, right, layers, br, timeline, topnav, zoom, custom, stationCard, menu },
        issues,
        leftCollapsed: document.documentElement.getAttribute('data-aqi-left-collapsed'),
      };
    }, { w, h, label });
  };

  const results = [];
  for (const [w, h] of [
    [1920, 1080],
    [1600, 900],
    [1440, 900],
    [1366, 768],
    [1280, 720],
  ]) {
    results.push(await measureAt(w, h, `${w}x${h}`));
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.waitForTimeout(300);

  let collapseOk = false;
  const collapseBtn = page.locator('.aqi-left-dock__collapse');
  if (await collapseBtn.count()) {
    await collapseBtn.click();
    await page.waitForTimeout(450);
    const afterCollapse = await measureAt(1440, 900, 'after-collapse');
    results.push(afterCollapse);
    collapseOk = !afterCollapse.positions.left && !!afterCollapse.positions.reopen;

    const reopenBtn = page.locator('.aqi-left-reopen');
    if (await reopenBtn.count()) {
      await reopenBtn.click();
      await page.waitForTimeout(450);
      const afterOpen = await measureAt(1440, 900, 'after-reopen');
      results.push(afterOpen);
      collapseOk = collapseOk && !!afterOpen.positions.left && !afterOpen.positions.reopen;
    }
  }

  await page.evaluate(() => {
    document.querySelector('.aqi-hotspot-row')?.click();
  });
  await page.waitForTimeout(1500);
  results.push(await measureAt(1440, 900, 'after-station-select'));

  const allIssues = results.flatMap((r) => (r.issues || []).map((i) => `${r.label}: ${i}`));
  return { ok: allIssues.length === 0 && collapseOk, collapseOk, allIssues, results };
}

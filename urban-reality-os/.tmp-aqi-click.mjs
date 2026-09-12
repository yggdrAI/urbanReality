export default async function (page, ui) {
  // Dismiss intro if present
  try {
    const skip = page.getByRole('button', { name: /Skip intro/i });
    await skip.click({ timeout: 15000 });
  } catch (_) { /* already past intro */ }

  await page.getByRole('button', { name: /AQI Forecast/i }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);

  const beforeHtml = await page.evaluate(() => document.getElementById('root')?.innerHTML?.length || 0);

  await page.getByRole('button', { name: /AQI Forecast/i }).click();
  await page.waitForTimeout(3000);

  const after = await page.evaluate(() => {
    const root = document.getElementById('root');
    return {
      rootLen: root?.innerHTML?.length || 0,
      bodyText: (document.body?.innerText || '').slice(0, 800),
      hasErrorOverlay: !!document.querySelector('vite-error-overlay'),
      errorText: document.querySelector('vite-error-overlay')?.shadowRoot?.textContent?.slice(0, 1500) || null,
    };
  });

  await page.screenshot({ path: 'F:/urbanReality/urban-reality-os/.tmp-aqi-after-click.png', fullPage: true });

  // Also try Menu → AQI Forecast path in a fresh evaluation if first path blanked
  if (after.rootLen < 500 || /Loading Urban Reality/i.test(after.bodyText) || !after.bodyText.trim()) {
    return { path: 'toolbar', beforeHtml, after, blank: true };
  }

  return { path: 'toolbar', beforeHtml, after, blank: false, snap: (await ui.snapshot()).slice(0, 3000) };
}

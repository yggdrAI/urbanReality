export default async function (page, ui) {
  const pageErrors = [];
  const consoleErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err?.stack || err)));
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });

  try {
    await page.getByRole('button', { name: /Skip intro/i }).click({ timeout: 15000 });
  } catch (_) {}

  await page.getByRole('button', { name: /AQI Forecast/i }).waitFor({ timeout: 60000 });
  await page.waitForTimeout(1000);

  await page.getByRole('button', { name: /AQI Forecast/i }).click();
  await page.waitForTimeout(2000);

  const after = await page.evaluate(() => ({
    rootLen: document.getElementById('root')?.innerHTML?.length || 0,
    bodyText: (document.body?.innerText || '').slice(0, 400),
  }));

  return {
    after,
    pageErrors,
    consoleErrors: consoleErrors.filter((t) => !/CORS|Failed to load resource|net::/i.test(t)).slice(0, 20),
  };
}

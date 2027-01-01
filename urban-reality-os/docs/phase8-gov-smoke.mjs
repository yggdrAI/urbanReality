/** Confirm the government workspace renders authority, readiness, and services. */
export default async function govSmoke(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 300)));
  try { await page.getByRole('button', { name: /skip/i }).first().click({ timeout: 8000 }); } catch { /* no intro */ }
  await page.waitForTimeout(1500);
  await page.getByRole('button', { name: /^Simulation$/i }).first().click({ timeout: 20000 });
  await page.getByRole('button', { name: /^Intelligence$/ }).first().click({ timeout: 30000 });
  await page.waitForSelector('.ui-workspace', { timeout: 20000 });
  const groups = page.getByRole('tablist', { name: 'Workspace sections' });
  await groups.getByRole('tab', { name: 'Govern', exact: true }).click();
  const tabs = {};
  for (const label of ['Authority', 'Readiness', 'Services']) {
    await page.getByRole('tablist', { name: 'Govern tools' }).getByRole('tab', { name: label, exact: true }).click();
    await page.waitForTimeout(700);
    const text = await page.locator('.ui-tabpanel').innerText();
    tabs[label] = text.slice(0, 220).replace(/\s+/g, ' ');
  }
  await groups.getByRole('tab', { name: 'Risk', exact: true }).click();
  await page.getByRole('tablist', { name: 'Risk tools' }).getByRole('tab', { name: 'Cascade', exact: true }).click();
  await page.waitForTimeout(400);
  const cascade = await page.locator('.ui-tabpanel').innerText();
  return {
    passed: errors.length === 0
      && /Screening/.test(tabs.Authority)
      && /Authoritative/.test(tabs.Authority)
      && /Missing/.test(tabs.Authority)
      && /Region readiness/.test(tabs.Readiness)
      && /Digital twin/.test(tabs.Services)
      && /causal hypothesis|Rainfall/.test(cascade),
    tabs,
    cascade: cascade.slice(0, 180).replace(/\s+/g, ' '),
    errors,
  };
}

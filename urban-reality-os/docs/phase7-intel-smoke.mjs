/** Confirm Intelligence workspace tabs, including the knowledge graph, render. */
export default async function intelSmoke(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 240)));
  try { await page.getByRole('button', { name: /skip/i }).first().click({ timeout: 8000 }); } catch { /* no intro */ }
  await page.waitForTimeout(2000);
  await page.getByRole('button', { name: /^Simulation$/i }).first().click({ timeout: 15000 });
  await page.getByRole('button', { name: /^Intelligence$/ }).first().click({ timeout: 30000 });
  await page.waitForSelector('.ui-workspace', { timeout: 20000 });
  const subtitle = await page.locator('.ui-workspace').innerText();
  const tabs = {};
  const groups = page.getByRole('tablist', { name: 'Workspace sections' });
  for (const [group, label] of [['Insight', 'Graph'], ['What-if', 'What-if'], ['Risk', 'Incident'], ['Plan', 'Sites']]) {
    await groups.getByRole('tab', { name: group, exact: true }).click();
    await page.getByRole('tablist', { name: `${group} tools` }).getByRole('tab', { name: label, exact: true }).click();
    await page.waitForTimeout(600);
    const text = await page.locator('.ui-tabpanel').innerText();
    tabs[label] = { chars: text.length, head: text.slice(0, 140).replace(/\s+/g, ' '), crash: /Maximum update depth|Something went wrong/i.test(text) };
  }
  return {
    passed: errors.length === 0 && Object.values(tabs).every((t) => t.chars > 40 && !t.crash) && /Delhi NCR/.test(subtitle),
    region: /Delhi NCR/.test(subtitle),
    tabs,
    errors,
  };
}

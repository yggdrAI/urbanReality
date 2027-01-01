/** Confirm the flood-proof workspace withholds verified-data claims. */
export default async function proofSmoke(page) {
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e.message || e).slice(0, 400)));
  try { await page.getByRole('button', { name: /skip/i }).first().click({ timeout: 8000 }); } catch { /* no intro */ }
  await page.waitForTimeout(1200);
  await page.getByRole('button', { name: /^Simulation$/i }).first().click({ timeout: 20000 });
  await page.getByRole('button', { name: /^Intelligence$/ }).first().click({ timeout: 30000 });
  await page.waitForSelector('.ui-workspace', { timeout: 20000 });

  const groups = page.getByRole('tablist', { name: 'Workspace sections' });
  await groups.getByRole('tab', { name: 'Proof', exact: true }).click();
  const tools = () => page.getByRole('tablist', { name: 'Proof tools' });
  const panel = () => page.locator('.ui-tabpanel');

  await tools().getByRole('tab', { name: 'Flood slice', exact: true }).click();
  await page.waitForTimeout(400);
  const slice = await panel().innerText();

  await tools().getByRole('tab', { name: 'Evidence', exact: true }).click();
  await page.getByRole('button', { name: 'Rainfall' }).click();
  await page.waitForTimeout(200);
  const evidence = await panel().innerText();

  await tools().getByRole('tab', { name: 'Validation', exact: true }).click();
  await page.waitForTimeout(300);
  const validation = await panel().innerText();

  await tools().getByRole('tab', { name: 'Causal', exact: true }).click();
  await page.waitForTimeout(300);
  const causal = await panel().innerText();

  await tools().getByRole('tab', { name: 'Data gaps', exact: true }).click();
  await page.waitForTimeout(300);
  const gaps = await panel().innerText();

  await tools().getByRole('tab', { name: 'Deployment', exact: true }).click();
  await page.waitForTimeout(200);
  const deploy = await panel().innerText();

  await groups.getByRole('tab', { name: 'Govern', exact: true }).click();
  await page.getByRole('tablist', { name: 'Govern tools' }).getByRole('tab', { name: 'Readiness', exact: true }).click();
  await page.waitForTimeout(300);
  const readiness = await panel().innerText();

  await groups.getByRole('tab', { name: 'Risk', exact: true }).click();
  await page.getByRole('tablist', { name: 'Risk tools' }).getByRole('tab', { name: 'Cascade', exact: true }).click();
  await page.getByRole('button', { name: 'Run city cascade' }).click();
  await page.waitForTimeout(500);
  const cascade = await panel().innerText();

  const banner = await page.locator('.ui-workspace').innerText();

  return {
    passed: errors.length === 0
      && /not running against verified regional data/.test(slice)
      && !/This flood scenario is running against verified regional data/.test(slice)
      && /Not loaded/.test(evidence)
      && /IMD station/.test(evidence)
      && /Proof → Causal/.test(evidence)
      && /No registered event/.test(validation)
      && /Nothing here retrains the model/.test(validation)
      && (causal.match(/· HYPOTHESIS/g) || []).length === 5
      && /Reviewer/.test(causal)
      && /Drainage/.test(gaps)
      && /unlocks/.test(gaps)
      && /RBAC/.test(deploy)
      && /does not identify a person/.test(deploy)
      && /Spatial/.test(readiness)
      && /Model calibration/.test(readiness)
      && /Evidence: Modeled/.test(cascade)
      && /Evidence: Causal hypothesis/.test(cascade)
      && /not a login/.test(banner),
    slice: slice.slice(0, 280).replace(/\s+/g, ' '),
    evidence: evidence.slice(0, 220).replace(/\s+/g, ' '),
    validation: validation.slice(0, 180).replace(/\s+/g, ' '),
    causal: causal.slice(0, 220).replace(/\s+/g, ' '),
    gaps: gaps.slice(0, 220).replace(/\s+/g, ' '),
    deploy: deploy.slice(0, 180).replace(/\s+/g, ' '),
    readiness: readiness.slice(0, 220).replace(/\s+/g, ' '),
    cascade: cascade.slice(0, 280).replace(/\s+/g, ' '),
    errors,
  };
}

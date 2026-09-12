export default async function (page) {
  const logs = [];
  page.on('console', (msg) => {
    logs.push({ type: msg.type(), text: msg.text() });
  });
  page.on('pageerror', (err) => {
    logs.push({ type: 'pageerror', text: String(err), stack: err.stack });
  });

  await page.addInitScript(() => {
    try {
      localStorage.setItem('introSeen', 'true');
      localStorage.setItem('introVersion', 'v2');
    } catch (_) {}
  });

  await page.goto('http://localhost:5173/', { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForTimeout(12000);

  return {
    body: (await page.locator('body').innerText()).slice(0, 500),
    logs: logs.filter((l) => l.type === 'error' || l.type === 'pageerror' || /RootErrorBoundary|TypeError|primitive/i.test(l.text)).slice(0, 40),
    allLogCount: logs.length,
  };
}

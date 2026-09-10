export default async (page) => {
  await page.waitForTimeout(8000);
  return page.evaluate(async () => {
    const resources = performance.getEntriesByType('resource').map((r) => r.name);
    return {
      hasUltraLight: resources.some((u) => u.includes('ultra-light-style')),
      hasMaptilerStyle: resources.some((u) => u.includes('streets-v2/style.json')),
      hasOsmTiles: resources.some((u) => u.includes('openstreetmap.org')),
      hasMaptilerPbf: resources.some((u) => u.includes('.pbf')),
      resourceTail: resources.slice(-15).map((u) => u.split('/').slice(-2).join('/')),
    };
  });
};

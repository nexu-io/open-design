import type { Page } from 'puppeteer-core';

export async function openMcpHandbook(page: Page) {
  const toggle = await page.waitForSelector('#dev-drawer .om-mcp-dev-toggle', { visible: true });
  if (await toggle!.evaluate(node => node.getAttribute('aria-expanded') === 'false')) {
    await toggle!.click();
  }
  await page.waitForSelector('#dev-drawer[data-open] .om-mcp-capability-grid', { visible: true });
}

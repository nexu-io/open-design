// Run with node --experimental-strip-types --test tests/game-session-toolbar-browser.ts.
import assert from 'node:assert/strict';
import test from 'node:test';
import puppeteer from 'puppeteer-core';
import { browserExecutable } from '../browser.ts';

test('owned game actions leave room for the selector and wrap on small viewers', async () => {
  const browser = await puppeteer.launch({ executablePath: await browserExecutable(), headless: true });
  try {
    const page = await browser.newPage();
    // Model the occupied widths of an owned game's controls without a trial feed or account API.
    await page.setContent(`
      <style>
        * { box-sizing: border-box; --motion-space-4: 4px; --motion-space-8: 8px; --motion-space-10: 10px; }
        .om-session-actions { display: flex; gap: 6px; }
      </style>
      <div class="om-sa-viewer">
        <header class="om-sa-viewer-toolbar om-sa-game-studio-bar" data-game-studio>
          <div class="om-sa-game-studio-views" style="width:144px">Preview / Code</div>
          <div class="om-sa-game-studio-center">
            <div class="om-sa-game-browser-bar">
              <span style="flex:none;width:36px">View</span>
              <button class="om-sa-game-target-trigger">
                <svg class="om-sa-game-target-icon" width="13" height="13"></svg>
                <span class="om-sa-game-target-label">My long game project title</span>
                <span class="om-sa-game-tab-count">2</span>
                <svg class="om-sa-device-caret" width="13" height="13"></svg>
              </button>
            </div>
          </div>
          <div class="om-sa-game-studio-actions">
            <button style="width:64px">Tuning</button>
            <button class="om-sa-share-trigger" style="width:36px" aria-label="Share"></button>
            <button class="om-sa-share-trigger om-sa-publish-trigger">Publish</button>
            <button class="motion-icon-button" style="width:28px" aria-label="Browser menu"></button>
            <span class="om-sa-toolbar-divider"></span>
            <div class="om-sa-viewer-win-actions">
              <button class="motion-icon-button" aria-label="Expand"></button>
              <button class="motion-icon-button om-sa-close-viewer" aria-label="Close"></button>
              <div class="om-session-actions">
                <a data-layout="header" style="width:90px">Pricing</a>
                <button class="om-header-action om-game-mcp">MCP</button>
                <button style="width:32px" aria-label="Account menu"></button>
              </div>
            </div>
          </div>
        </header>
      </div>`);
    for (const name of ['superAgent', 'gameSessionToolbar']) {
      await page.addStyleTag({ path: `studio/src/super-agent/${name}.css` });
    }
    for (const width of [320, 360, 361, 400, 480, 500, 540, 541, 560, 600, 620, 621, 680, 681, 720, 760, 761, 800, 960]) {
      const layout = await page.$eval('.om-sa-viewer', (viewer, size) => {
        (viewer as HTMLElement).style.width = size + 'px';
        const rect = (selector: string) => viewer.querySelector(selector)!.getBoundingClientRect();
        const actions = rect('.om-sa-game-studio-actions');
        const selector = rect('.om-sa-game-target-trigger');
        const bar = rect('header');
        return {
          wrapped: actions.top >= selector.bottom,
          fits: actions.left >= bar.left && actions.right <= bar.right && actions.bottom <= bar.bottom,
          titleWidth: rect('.om-sa-game-target-label').width,
          triggerWidth: selector.width,
        };
      }, width);
      const detail = `${width}px: ${JSON.stringify(layout)}`;
      assert.ok(layout.fits, detail);
      // At phone widths the existing toolbar deliberately switches to an icon.
      if (width <= 360) assert.ok(layout.triggerWidth >= 24, detail);
      else assert.ok(layout.titleWidth >= 48, detail);
      if (width <= 620) assert.ok(layout.wrapped, detail);
      if (width === 960) assert.ok(!layout.wrapped, detail);
    }
  } finally {
    await browser.close();
  }
});

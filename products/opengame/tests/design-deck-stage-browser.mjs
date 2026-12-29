// Run with node --test tests/design-deck-stage-browser.mjs. All requests stay local.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { chromium } from 'playwright';
import { injectPreviewBridgeHtml } from '../shared/preview-bridge.ts';
import { buildBridgeSrcDoc } from '../studio/src/design/previewBridge.ts';

const template = new URL('../library/design/templates/html-ppt-zhangzara-creative-mode/', import.meta.url);
const preview = 'https://preview.example.test/';
const token = 'omb_deck_stage_test';

test('sandboxed design previews keep the host and deck-stage on the same slide', async t => {
  const html = await readFile(new URL('example.html', template), 'utf8');
  const runtime = await readFile(new URL('assets/deck-stage.js', template));
  const browser = await chromium.launch();
  try {
    for (const source of ['raw', 'srcdoc']) {
      await t.test(source, async () => {
        const page = await browser.newPage();
        page.setDefaultTimeout(5000);
        await page.route('**/*', route => {
          switch (route.request().url()) {
            case 'https://studio.example.test/':
              return route.fulfill({ contentType: 'text/html', body: '<iframe sandbox="allow-scripts"></iframe>' });
            case preview:
              return route.fulfill({ contentType: 'text/html', body: injectPreviewBridgeHtml(html, token, true) });
            case preview + 'assets/deck-stage.js':
              return route.fulfill({ contentType: 'text/javascript', body: runtime });
            default:
              return route.abort();
          }
        });
        await page.goto('https://studio.example.test/');
        const srcdoc = source === 'srcdoc' ? buildBridgeSrcDoc(html, preview, token, false) : null;
        await page.evaluate(({ srcdoc, preview, token }) => {
          const frame = document.querySelector('iframe');
          window.addEventListener('message', ({ source, data }) => {
            if (source !== frame.contentWindow || data?.token !== token) return;
            if (data.type === 'om:design-deck-ready') {
              source.postMessage({ type: 'om:design-deck-mode', token, enabled: true, singlePage: true }, '*');
            } else if (data.type === 'od:slide-state') {
              document.body.dataset.state = (data.active + 1) + '/' + data.count;
            }
          });
          if (srcdoc) frame.srcdoc = srcdoc;
          else frame.src = preview;
        }, { srcdoc, preview, token });

        const stage = page.frameLocator('iframe').locator('deck-stage:defined');
        const checkSlide = async index => {
          await page.waitForFunction(n => document.body.dataset.state === n + '/8', index + 1);
          const visible = await stage.evaluate(el => Array.from(el.children).filter(slide => {
            const style = getComputedStyle(slide);
            return slide.getClientRects().length && style.visibility === 'visible' && Number(style.opacity) > 0;
          }).map(slide => Number(slide.dataset.deckSlide)));
          assert.deepEqual(visible, [index]);
        };
        await checkSlide(0);
        for (const index of [1, 2, 1]) {
          await page.evaluate(index => document.querySelector('iframe').contentWindow.postMessage({
            type: 'od:slide', action: 'go', index,
          }, '*'), index);
          await checkSlide(index);
        }
        await stage.evaluate(el => el.next());
        await checkSlide(2);
        await page.close();
      });
    }
  } finally {
    await browser.close();
  }
});

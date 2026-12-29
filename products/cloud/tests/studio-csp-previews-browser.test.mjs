// Run with node --test tests/studio-csp-previews-browser.test.mjs. All requests are intercepted locally.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { build } from 'esbuild';
import { chromium } from 'playwright';
import { designPreviewBody, designPreviewHeaders } from '../design-projects.ts';
import { buildStudioDocumentSecurityHeaders } from '../src/entrypoints/api.ts';
import { designPreviewBase } from '../src/auth/design-preview-token.ts';
import { preparePreviewFonts } from '../src/studio/engine/preview-font-budget.ts';
import { motionGuidePreview } from '../src/routes/motion-guide-preview.ts';

const app = 'https://studio.example.test';
const preview = 'https://preview.example.test';
const guide = 'https://r.open-design.ai/files/' + 'a'.repeat(64);
const deck = new URL('../library/design/templates/html-ppt-zhangzara-soft-editorial/', import.meta.url);

test('enforced Studio CSP leaves the design deck and Motion guide interactive in opaque frames', { timeout: 45000 }, async () => {
  const { outputFiles } = await build({
    bundle: true, write: false, jsx: 'automatic', format: 'esm', loader: { '.css': 'empty', '.module.css': 'empty', '.svg': 'dataurl' },
    plugins: [{ name: 'english-only', setup(builder) {
      builder.onResolve({ filter: /^virtual:openmotion-i18n/ }, ({ path }) => ({ path, namespace: 'english' }));
      builder.onLoad({ filter: /.*/, namespace: 'english' }, () => ({
        contents: 'export const knownMessageDeltas = [], legacyZhReverse = {}; export default {};',
      }));
    } }],
    define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{"DEV":false}', 'import.meta.glob': 'emptyGlob' },
    banner: { js: 'const emptyGlob = () => ({});' },
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client';
      import { DesignProjectEditor } from './studio/src/design/DesignProjectEditor';
      import { TemplateMotionGuide } from './studio/src/motion/TemplateMotionGuide';
      import { I18nProvider } from './studio/src/i18n/I18n';
      createRoot(document.body).render(<I18nProvider>
        <DesignProjectEditor projectId="project" onBack={() => {}} />
        <TemplateMotionGuide expanded url="${guide}" title="Guide" onEscape={() => window.escaped = true} />
      </I18nProvider>);
    ` },
  });
  const project = {
    id: 'project', entry: 'example.html', title: 'Deck', scenario: 'deck', revision: 'b'.repeat(64),
    files: [{ path: 'example.html', kind: 'html' }], previewBase: designPreviewBase(preview, 'project', 'test'),
  };
  const html = await readFile(new URL('example.html', deck), 'utf8');
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    page.setDefaultTimeout(12000);
    const violations = [];
    // document.open() replaces event listeners. Also check the browser's CSP diagnostics.
    page.on('console', message => {
      if (message.type() === 'error' && /Content Security Policy/i.test(message.text())) violations.push(message.text());
    });
    await page.exposeFunction('reportViolation', detail => violations.push(detail));
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', event => window.reportViolation([event.effectiveDirective, event.blockedURI]));
    });
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if (url.href === app + '/') return route.fulfill({
        headers: buildStudioDocumentSecurityHeaders({ appOrigin: app, previewOrigin: preview, enforce: true }),
        contentType: 'text/html', body: `<!doctype html><meta name="openmotion-preview-origin" content="${preview}"><script type="module" src="/studio.js"></script><body>`,
      });
      if (url.href === app + '/studio.js') return route.fulfill({ contentType: 'text/javascript', body: outputFiles[0].text });
      if (url.origin === app) return route.fulfill({ json: { project, content: html, editors: [], ...project } });
      if (url.origin === preview && url.pathname === '/api/motion-guide-preview.html') {
        const shell = motionGuidePreview(app, url.searchParams.get('file'), false);
        return route.fulfill({ headers: Object.fromEntries(shell.headers), body: await shell.text() });
      }
      if (url.href.startsWith(project.previewBase + 'example.html?')) return route.fulfill({
        headers: designPreviewHeaders('text/html', 'no-store'), body: designPreviewBody(Buffer.from(html), 'text/html', url.searchParams),
      });
      if (url.href === project.previewBase + 'assets/deck-stage.js') return route.fulfill({
        contentType: 'text/javascript', body: await readFile(new URL('assets/deck-stage.js', deck)),
      });
      if (url.hostname === 'fonts.googleapis.com') return route.fulfill({ contentType: 'text/css', body: 'body { --font-loaded: yes }' });
      if (url.href === guide) return route.fulfill({
        headers: { 'access-control-allow-origin': '*' }, contentType: 'text/html',
        body: '<link rel="stylesheet" href="guide.css"><button>Play</button><iframe src="demo.html"></iframe><script src="player.js"></script>',
      });
      if (url.href === new URL('guide.css', guide).href) return route.fulfill({ contentType: 'text/css', body: 'button { --styled: yes }' });
      if (url.href === new URL('player.js', guide).href) return route.fulfill({
        contentType: 'text/javascript', body: 'document.querySelector("button").onclick = () => frames[0].postMessage("play", "*")',
      });
      if (url.href === new URL('demo.html', guide).href) return route.fulfill({
        contentType: 'text/html', body: '<script>onmessage = e => document.body.textContent = e.data</script><body>ready</body>',
      });
      return route.abort();
    });
    await page.goto(app, { waitUntil: 'commit' });
    const design = page.frameLocator('.om-design-iframe');
    const walkthrough = page.frameLocator('iframe[title="Guide"]');
    await design.locator('deck-stage:defined').first().waitFor({ state: 'attached' });
    assert.equal(await design.locator('body').evaluate(el => getComputedStyle(el).getPropertyValue('--font-loaded')), 'yes');
    assert.equal(await design.locator('body').evaluate(() => window.__omPreviewBridgeInstalled), true);
    for (const frame of [design, walkthrough]) assert.equal(await frame.locator('body').evaluate(() => self.origin), 'null');
    const button = walkthrough.getByRole('button', { name: 'Play' });
    const demo = walkthrough.frameLocator('iframe');
    await demo.getByText('ready').waitFor();
    assert.equal(await button.evaluate(el => getComputedStyle(el).getPropertyValue('--styled')), 'yes');
    await walkthrough.locator('html[data-openmotion-guide="dark"]').waitFor();
    await page.setViewportSize({ width: 390, height: 780 });
    await page.evaluate(() => { document.documentElement.dataset.theme = 'paper'; });
    await walkthrough.locator('html[data-openmotion-guide="light"]').waitFor();
    await button.click();
    await demo.getByText('play').waitFor();
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => window.escaped);
    assert.deepEqual(violations, []);
  } finally {
    await browser.close();
  }
});

const url = 'https://fonts.googleapis.com/css2?family=Probe:wght@100;200;300;400;500;600;700;800;900&display=swap';
const stylesheet = Array.from({ length: 9 }, (_, weight) => Array.from({ length: 15 }, (_, subset) =>
  `@font-face { font-family: 'Probe'; font-style: normal; font-weight: ${(weight + 1) * 100};
    font-display: swap; src: url(https://fonts.gstatic.com/s/probe/${subset}.woff2) format('woff2');
    unicode-range: ${subset ? 'U+' + (0x6000 + subset).toString(16) : 'U+0000-00FF'}; }`).join('\n')).join('\n');

test('renders capture text identically with font network access blocked after embedding shared weights', async t => {
  const font = await readFile(new URL('../packages/design-system/fonts/AlbertSans-VariableFont_wght.woff2', import.meta.url));
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const fetchImpl = async input => new Response(String(input).includes('googleapis') ? stylesheet : font);
  const padding = Array.from({ length: 200 }, (_, i) => String.fromCodePoint(0x6000 + i)).join('');
  for (const [source, reference] of Object.entries({
    link: `<link rel="stylesheet" href="${url}">`,
    import: `<style>@import url("${url}");</style>`,
    declaration: '',
  })) {
    const html = `<html><head>${reference}<style>body{font:400 32px Probe}</style></head>
      <body>Preview 400<script>document.body.append(' Dynamic ' + String.fromCodePoint(0x4e2d,0x6587))</script><!--${padding}--></body></html>`;
    const prepared = await preparePreviewFonts(html, fetchImpl, true);
    assert.ok(prepared.tags?.includes('data:font/woff2'));
    const capture = prepared.html.replace('</head>', () => prepared.tags + '</head>');
    const requests = [];
    async function render(document, offline) {
      const page = await browser.newPage({ viewport: { width: 500, height: 100 } });
      await page.route(/^https:/, route => {
        const href = route.request().url();
        if (offline) {
          requests.push(href);
          return route.abort();
        }
        return href.includes('googleapis')
          ? route.fulfill({ contentType: 'text/css', body: stylesheet })
          : route.fulfill({ contentType: 'font/woff2', body: font, headers: { 'Access-Control-Allow-Origin': '*' } });
      });
      await page.setContent(document);
      await page.evaluate(() => document.fonts.ready);
      const pixels = await page.screenshot();
      await page.close();
      return pixels;
    }
    const baseline = await render(html.replace('<head>', () => `<head><style>${stylesheet}</style>`), false);
    const offline = await render(capture, true);
    assert.deepEqual(requests, [], source);
    assert.ok(baseline.equals(offline), source);
  }
});

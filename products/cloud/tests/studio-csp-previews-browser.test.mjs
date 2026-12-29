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
import { HTML_PASTE_PREVIEW_BYTES, HTML_PASTE_PREVIEW_PATH } from '../shared/html-paste-preview.ts';
import { DESIGN_RUNNER_PATH } from '../shared/design-preview-runner.ts';
import { designPreviewRunner } from '../src/routes/design-preview-runner.ts';
import { htmlPastePreview } from '../src/routes/html-community/paste-preview.ts';
import { motionGuidePreview } from '../src/routes/motion-guide-preview.ts';

const app = 'https://studio.example.test';
const preview = 'https://preview.example.test';
const guide = 'https://r.open-design.ai/files/' + 'a'.repeat(64);
const deck = new URL('../library/design/templates/html-ppt-zhangzara-soft-editorial/', import.meta.url);

const studioBuild = {
  bundle: true, write: false, jsx: 'automatic', format: 'esm', loader: { '.css': 'empty', '.module.css': 'empty', '.svg': 'dataurl' },
  plugins: [{ name: 'vite-asset-urls', setup(builder) {
    // Vite turns ?url imports into URLs. esbuild cannot, and these pages never load the target.
    builder.onResolve({ filter: /\?url$/ }, ({ path }) => ({ path, namespace: 'asset-url' }));
    builder.onLoad({ filter: /.*/, namespace: 'asset-url' }, ({ path }) => ({
      contents: `export default ${JSON.stringify(path)};`,
    }));
  } }, { name: 'english-only', setup(builder) {
    builder.onResolve({ filter: /^virtual:openmotion-i18n/ }, ({ path }) => ({ path, namespace: 'english' }));
    builder.onLoad({ filter: /.*/, namespace: 'english' }, () => ({
      contents: 'export const knownMessageDeltas = [], legacyZhReverse = {}; export default {};',
    }));
  } }],
  define: { 'process.env.NODE_ENV': '"production"', 'import.meta.env': '{"DEV":false}', 'import.meta.glob': 'emptyGlob' },
  banner: { js: 'const emptyGlob = () => ({});' },
};

test('enforced Studio CSP leaves the design deck and Motion guide interactive in opaque frames', { timeout: 45000 }, async () => {
  const { outputFiles } = await build({
    ...studioBuild,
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

test('paste preview runs the sample in an opaque frame and stays static without isolation', { timeout: 45000 }, async t => {
  const { outputFiles } = await build({
    ...studioBuild,
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { createRoot } from 'react-dom/client';
      import { HtmlCommunityUploadDialog } from './studio/src/motion/html-community/HtmlCommunityUploadDialog';
      import { I18nProvider } from './studio/src/i18n/I18n';
      createRoot(document.body).render(<I18nProvider><HtmlCommunityUploadDialog open /></I18nProvider>);
    ` },
  });
  const community = new URL('../studio/src/motion/html-community/htmlCommunity.css', import.meta.url);
  const styles = [...(await readFile(community, 'utf8')).matchAll(/@import "([^"]+)"/g)].map(match => new URL(match[1], community));
  const css = (await Promise.all(['packages/design-system/tokens.css', 'packages/design-system/studio/tokens.css',
    ...styles].map(file => readFile(file, 'utf8')))).join('\n');
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  let relayGate;
  const unexpected = [];
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin === app && url.pathname === '/') {
      const origin = url.search ? '' : preview;
      return route.fulfill({
        headers: buildStudioDocumentSecurityHeaders({ appOrigin: app, previewOrigin: origin, enforce: true }),
        contentType: 'text/html', body: `<!doctype html><html data-motion-ui data-motion-studio>
          ${origin ? `<meta name="openmotion-preview-origin" content="${origin}">` : ''}
          <style>${css}</style><script type="module" src="/studio.js"></script><body>`,
      });
    }
    if (url.href === app + '/studio.js') return route.fulfill({ contentType: 'text/javascript', body: outputFiles[0].text });
    if (url.origin === app && url.pathname.endsWith('/workspace-projects')) return route.fulfill({ json: { projects: [] } });
    if (url.href === preview + HTML_PASTE_PREVIEW_PATH && route.request().method() === 'GET') {
      await relayGate;
      const relay = htmlPastePreview(preview, [app], false);
      return route.fulfill({ headers: Object.fromEntries(relay.headers), body: await relay.text() });
    }
    unexpected.push(url.pathname);
    return route.abort();
  });
  // Race the real handshake with an opaque origin and the wrong source window.
  await page.addInitScript(origin => {
    if (window !== top) return;
    document.addEventListener('load', event => {
      if (!event.target.matches?.('iframe[data-variant="paste"]')) return;
      const data = { type: 'html-paste:ready', challenge: crypto.randomUUID() };
      const source = event.target.contentWindow;
      dispatchEvent(new MessageEvent('message', { origin: 'null', source, data }));
      dispatchEvent(new MessageEvent('message', { origin, source: window, data }));
    }, true);
  }, preview);
  const pane = page.frameLocator('.om-html-paste-preview-stage iframe');
  for (const isolated of [true, false]) {
    await page.goto(app + (isolated ? '/' : '/?local'));
    await page.getByRole('button', { name: 'Paste HTML' }).click();
    await page.getByRole('button', { name: 'Load sample page' }).click();
    const content = isolated ? pane.frameLocator('iframe') : pane;
    const count = content.locator('#count');
    assert.equal(await count.textContent(), 'Clicks: 0');
    assert.equal(await count.evaluate(() => self.origin), 'null');
    const blocked = await count.evaluate(() => {
      const reads = [() => document.cookie, () => localStorage, () => parent.document, () => top.document];
      return reads.map(read => {
        try { read(); return false; } catch (error) { return error.name === 'SecurityError'; }
      });
    });
    assert.deepEqual(blocked, [true, true, true, true]);
    if (isolated) {
      const sample = content.getByRole('button', { name: 'Tap to test' });
      assert.ok(await sample.evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
      await sample.click();
      assert.equal(await count.textContent(), 'Clicks: 1');
      await page.locator('.om-html-paste-editor').fill('<button onclick="this.textContent=42">Edited</button>');
      await content.getByText('Edited').click();
      await content.getByText('42').waitFor();
      await page.locator('.om-html-paste-editor').fill(`<main>Checking</main><script>
        fetch('https://outside.example.test/blocked').catch(() => document.body.textContent = 'Blocked');
      </script>`);
      await content.getByText('Blocked').waitFor();

      await t.test('paste preview renders the latest edit when the previous ready message arrives late', async () => {
        await page.evaluate(() => addEventListener('message', function hold(event) {
          if (!event.isTrusted || event.data?.type !== 'html-paste:ready') return;
          event.stopImmediatePropagation();
          removeEventListener('message', hold, true);
          const { data, origin, source } = event;
          window.heldReady = { data, origin, source };
        }, true));
        const editor = page.locator('.om-html-paste-editor');
        await editor.fill('<main>First edit</main>');
        await page.waitForFunction(() => Boolean(window.heldReady));
        // Deliver the stale reply while the next relay document is still loading.
        let release;
        relayGate = new Promise(resolve => { release = resolve; });
        const requested = page.waitForRequest(preview + HTML_PASTE_PREVIEW_PATH);
        await editor.fill('<main>Latest edit</main>');
        await requested;
        await page.evaluate(() => {
          window.nextLoad = new Promise(resolve => document.addEventListener('load', () => resolve(), { capture: true, once: true }));
          // A stopped event cannot be dispatched again.
          dispatchEvent(new MessageEvent('message', window.heldReady));
        });
        release();
        // The outgoing document may briefly show the edit, so check after its replacement loads.
        await page.evaluate(() => window.nextLoad);
        await content.getByText('Latest edit').waitFor();
      });
    } else {
      await content.locator('#btn').evaluate(button => button.click());
      assert.equal(await count.textContent(), 'Clicks: 0');
    }
  }
  assert.deepEqual(unexpected, []);
});

test('paste relay rejects wrong senders, pre-handshake messages, replays and oversized UTF-8', async t => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  const url = preview + HTML_PASTE_PREVIEW_PATH;
  await page.route('**/*', async route => {
    if (route.request().url() === app + '/') return route.fulfill({
      contentType: 'text/html', body: `<iframe src="${url}"></iframe>`,
    });
    if (route.request().url() !== url) return route.abort();
    const relay = htmlPastePreview(preview, [app], false);
    return route.fulfill({ headers: Object.fromEntries(relay.headers), body: await relay.text() });
  });
  for (const oversized of [false, true]) {
    await page.goto(app);
    const relay = page.frame({ url });
    assert.ok(relay);
    await page.evaluate(origin => {
      window.replies = [];
      addEventListener('message', event => {
        if (event.origin === origin && event.source === frames[0]) window.replies.push(event.data);
      });
    }, preview);
    await relay.evaluate(studio => {
      const init = { type: 'html-paste:init' };
      const send = (data, origin = studio, source = parent) =>
        dispatchEvent(new MessageEvent('message', { source, origin, data }));
      send({ type: 'html-paste:render', html: 'too soon' });
      send(init, 'null');
      send(init, studio + '.invalid');
      send(init, studio, window);
      // postMessage preserves order between the same two windows.
      parent.postMessage('before', studio);
      send(init);
      send(init);
      parent.postMessage('after', studio);
    }, app);
    await page.waitForFunction(() => window.replies.includes('after'));
    const replies = await page.evaluate(() => window.replies);
    assert.deepEqual(replies.map(reply => reply.type ?? reply), ['before', 'html-paste:ready', 'after']);
    const rendered = await relay.evaluate(({ studio, challenge, limit, oversized }) => {
      const frame = document.querySelector('iframe');
      const send = (data, origin = studio, source = parent) =>
        dispatchEvent(new MessageEvent('message', { source, origin, data }));
      const valid = { type: 'html-paste:render', challenge, html: 'first' };
      send(valid, 'null');
      send(valid, 'https://other.example.test');
      send(valid, studio, window);
      send({ ...valid, challenge: 'wrong' });
      const before = frame.srcdoc;
      send(oversized ? { ...valid, html: 'é'.repeat(limit / 2 + 1) } : valid);
      send({ ...valid, html: 'replay' });
      return { before, after: frame.srcdoc.slice(0, 20) };
    }, { studio: app, challenge: replies[1].challenge, limit: HTML_PASTE_PREVIEW_BYTES, oversized });
    assert.deepEqual(rendered, { before: '', after: oversized ? '' : 'first' });
  }
});

test('design runner loads, isolates and restarts a project under the enforced Studio CSP', { timeout: 45000 }, async t => {
  const { outputFiles } = await build({
    ...studioBuild,
    stdin: { loader: 'tsx', resolveDir: process.cwd(), contents: `
      import { useRef } from 'react';
      import { createRoot } from 'react-dom/client';
      import { useDesignPreviewRunner } from './packages/opendesign-studio/src/components/cloud/useDesignPreviewRunner';
      window.loads = 0; window.restarts = 0;
      function Preview({ html }) {
        const frame = useRef(null);
        const { runner, failed } = useDesignPreviewRunner(frame, html, 0, () => window.loads++, () => window.restarts++);
        return failed ? <p>Failed</p> : <iframe key={runner.id} ref={frame} src={runner.src} sandbox="allow-scripts" />;
      }
      const root = createRoot(document.body);
      window.show = html => root.render(<Preview html={html} />);
    ` },
  });
  const project = `<p id="state">Not run</p><a href="#end">End</a><button onclick="location.reload()">Retry</button>
    <div style="height:3000px"></div><p id="end">End</p><script>
      const state = document.querySelector('#state');
      state.dataset.hash = location.hash;
      fetch('https://outside.example.test/blocked').then(() => 'Leaked', () => 'Blocked').then(text => { state.textContent = text; });
    </script>`;
  const browser = await chromium.launch();
  t.after(() => browser.close());
  for (const history of ['allowed', 'rejected']) {
    await t.test(`history changes ${history}`, async () => {
      const page = await browser.newPage();
      page.setDefaultTimeout(8000);
      const unexpected = [];
      const violations = [];
      page.on('console', message => {
        if (/Content Security Policy/i.test(message.text())) violations.push(message.text());
      });
      await page.route('**/*', async route => {
        const url = new URL(route.request().url());
        if (url.href === app + '/') return route.fulfill({
          headers: buildStudioDocumentSecurityHeaders({ appOrigin: app, previewOrigin: preview, enforce: true }),
          contentType: 'text/html', body: `<!doctype html><meta name="openmotion-preview-origin" content="${preview}"><body><script type="module" src="/studio.js"></script>`,
        });
        if (url.href === app + '/studio.js') return route.fulfill({ contentType: 'text/javascript', body: outputFiles[0].text });
        if (url.origin + url.pathname === preview + DESIGN_RUNNER_PATH) {
          const runner = designPreviewRunner([app], false);
          return route.fulfill({ headers: Object.fromEntries(runner.headers), body: await runner.text() });
        }
        unexpected.push(url.href);
        return route.abort();
      });
      if (history === 'rejected') await page.addInitScript(() => {
        if (window !== top) History.prototype.replaceState = () => { throw new DOMException('Rejected', 'SecurityError'); };
      });
      await page.goto(app);
      await page.waitForFunction(() => window.show);
      await page.evaluate(html => window.show(html), project);
      const content = page.frameLocator('iframe');
      const state = content.locator('#state');
      await content.getByText('Blocked').waitFor();
      await page.waitForFunction(() => window.loads === 1);
      assert.equal(await state.evaluate(() => self.origin), 'null');
      assert.deepEqual(unexpected, []);
      // The project's own request is the only thing the policy stops.
      assert.ok(violations.length > 0 && violations.every(text => text.includes('outside.example.test')), violations.join('\n'));
      if (history === 'rejected') return;

      assert.equal(await state.getAttribute('data-hash'), '');
      await content.getByRole('link', { name: 'End' }).click();
      await state.evaluate(() => new Promise(resolve => {
        const check = () => scrollY > 1000 ? resolve() : requestAnimationFrame(check);
        check();
      }));
      const before = await page.locator('iframe').getAttribute('src');
      await content.getByRole('button', { name: 'Retry' }).click();
      await page.waitForFunction(() => window.loads === 2);
      await content.getByText('Blocked').waitFor();
      assert.equal(await page.evaluate(() => window.restarts), 1);
      assert.notEqual(await page.locator('iframe').getAttribute('src'), before);
      assert.deepEqual(unexpected, []);
    });
  }
});

// Run from the repository root with node studio/tests/e2e/chunk-recovery.mjs.
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from 'vite';
import { resolveChromeExecutable } from './chrome-executable.mjs';

const { output } = await build({
  configFile: 'studio/vite.config.ts', envDir: false, logLevel: 'error',
  plugins: [{
    name: 'fixture-view',
    enforce: 'pre',
    resolveId(id, importer) {
      if (id === './ExecutionTimeline' && importer?.endsWith('/executionTimelinePreload.ts')) return 'fixture-view';
      if (id === 'fixture-view' || id === 'fixture-view.css') return id;
    },
    load(id) {
      if (id === 'fixture-view') return 'import "fixture-view.css"; export function View() { return "Loaded"; } export { View as ExecutionTimeline };';
      if (id === 'fixture-view.css') return '#root { color: rgb(123, 45, 67); }';
    },
  }],
  build: {
    write: false, sourcemap: false,
    rollupOptions: { input: fileURLToPath(new URL('./chunk-recovery.tsx', import.meta.url)) },
  },
});
const entry = output.find(file => file.isEntry).fileName;
const view = output.find(file => file.facadeModuleId === 'fixture-view');
const script = '/' + view.fileName;
const stylesheet = '/' + [...view.viteMetadata.importedCss][0];
assert.ok(stylesheet.endsWith('.css'));
let missing;
let failures;
let documents;
const server = createServer((request, response) => {
  if (request.url === missing) {
    failures++;
    response.writeHead(404).end();
    return;
  }
  const asset = output.find(file => '/' + file.fileName === request.url);
  if (asset) {
    response.setHeader('Content-Type', asset.type === 'chunk' ? 'application/javascript' : 'text/css');
    response.end(asset.code ?? asset.source);
    return;
  }
  if (request.headers['sec-fetch-dest'] === 'document') documents++;
  response.setHeader('Content-Type', 'text/html');
  response.end(`<button id="open">Open</button><div id="root"></div><script type="module" src="/${entry}"></script>`);
});
const browser = await chromium.launch({ executablePath: resolveChromeExecutable() });
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  for (const scenario of ['shared-script', 'shared-persistent', 'cancel-css', 'cancel-script', 'offline', 'script', 'css', 'concurrent-css']) {
    const page = await browser.newPage();
    page.setDefaultTimeout(9000);
    const errors = [];
    const dialogs = [];
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', async dialog => {
      dialogs.push(dialog.type());
      await dialog.dismiss();
    });
    documents = failures = 0;
    missing = scenario === 'offline' ? null : scenario.includes('css') ? stylesheet : script;
    await page.goto(origin + '/' + scenario);
    if (scenario === 'offline') {
      // Isolate an offline script request from the unchanged stylesheet reload policy.
      await page.addStyleTag({ url: stylesheet });
      await page.context().setOffline(true);
    }
    const transient = scenario === 'concurrent-css' || scenario === 'shared-script';
    const automatic = transient || scenario === 'script' || scenario === 'css' || scenario === 'shared-persistent';
    const loaded = scenario === 'cancel-css' || transient;
    const navigation = automatic && page.waitForEvent('load');
    await page.locator('#open').click();
    if (automatic) {
      await navigation;
      if (transient) missing = null;
      await page.locator('#open').click();
    }
    await page.getByText(loaded ? 'Loaded' : 'Retry', { exact: true }).waitFor();
    assert.equal(documents, automatic ? 2 : 1);
    assert.deepEqual(dialogs, scenario.includes('cancel') ? ['beforeunload'] : []);
    if (scenario !== 'offline') assert.ok(failures > 0);
    assert.deepEqual(errors, []);

    if (scenario === 'css') {
      // A second stylesheet failure during cooldown stays on the boundary.
      await page.getByText('Retry', { exact: true }).click();
      await page.getByText('Retry', { exact: true }).waitFor();
      assert.equal(failures, 2);
    } else if (!loaded) {
      missing = null;
      await page.context().setOffline(false);
      await page.getByText('Retry', { exact: true }).click();
      await page.getByText('Loaded', { exact: true }).waitFor();
      assert.equal(documents, automatic ? 2 : 1);
    }
    const color = await page.locator('#root').evaluate(node => getComputedStyle(node).color);
    if (scenario === 'concurrent-css') assert.equal(failures, 1);
    if (scenario !== 'css' && scenario !== 'cancel-css') assert.equal(color, 'rgb(123, 45, 67)');
    console.log('PASS', scenario, { documents, failures, dialogs, color });
    await page.close();
  }
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}

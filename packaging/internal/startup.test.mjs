import assert from 'node:assert/strict';
import { test } from 'node:test';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { stage } from './stage.mjs';

test('installed entry resolves only after the shell finishes pre-ready setup', async t => {
  const root = mkdtempSync(join(tmpdir(), 'desktop-order-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const desktop = join(root, 'apps/desktop');
  mkdirSync(join(desktop, 'dist'), { recursive: true });
  mkdirSync(join(desktop, 'distributions'));
  mkdirSync(join(root, 'contracts'));
  writeFileSync(join(root, 'contracts/legacy-handoff-v1.json'), '{}');
  writeFileSync(join(desktop, 'package.json'), JSON.stringify({
    main: 'dist/electron.js', devDependencies: { electron: 'test' },
  }));
  writeFileSync(join(desktop, 'dist/electron.js'), `
    import { app } from 'electron';
    await new Promise(resolve => setImmediate(resolve));
    app.setPath('sessionData', 'profile');
  `);
  copyFileSync(join(import.meta.dirname, '../../apps/desktop/dist/next-identity.js'), join(desktop, 'dist/next-identity.js'));
  const dir = join(root, 'app');
  stage(root, dir, 'test');
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json')));
  assert.equal(pkg.productName, 'OpenDesign Next Test');
  assert.equal(pkg.name, 'opendesign-next-test');
  const entry = JSON.parse(readFileSync(join(dir, 'package.json'))).main;
  copyFileSync(join(import.meta.dirname, entry), join(dir, entry));
  const fake = join(dir, 'node_modules/electron');
  mkdirSync(fake, { recursive: true });
  writeFileSync(join(fake, 'index.js'), `
    exports.app = { name: 'OpenDesign Next Test', paths: [], getPath: () => 'base', on(event, fn) { this[event] = fn; }, once(event, fn) { this[event] = fn; },
      setName(name) { this.name = name; }, setAboutPanelOptions(options) { this.about = options; }, getVersion: () => '1', isReady: () => false,
      setPath(key) { this.paths.push(key); } };
  `);
  const { app } = await import(pathToFileURL(join(fake, 'index.js')));
  await import(pathToFileURL(join(dir, entry)));
  assert.equal(app.name, 'OpenDesign Next Test');
  app.ready();
  assert.equal(app.name, 'OpenDesign');
  assert.equal(app.about.applicationName, 'OpenDesign');
  assert.match(app.about.copyright, /测试版、未签名/);
  // The shell owns the initial title. The login window can still set its
  // own domain title without a second packaged load handler overwriting it.
  for (const child of [false, true]) {
    const events = {};
    let icon;
    const win = {
      getParentWindow: () => child ? {} : null,
      setIcon(path) { icon = path; }, setTitle(value) { this.title = value; },
      on(event, callback) { events[event] = callback; },
      webContents: {
        session: { isPersistent: () => !child },
        getURL: () => child ? 'https://open-design.ai/cloud/login' : 'https://open-design.ai/studio/',
        on() { assert.fail('Unexpected packaged page handler'); },
        insertCSS() { assert.fail('Unexpected packaged banner'); },
      },
    };
    const previous = process.resourcesPath;
    try {
      if (process.platform === 'win32') process.resourcesPath = root;
      app['browser-window-created']({}, win);
      if (process.platform === 'win32') assert.equal(icon, join(root, 'icon.png'));
    } finally {
      if (process.platform === 'win32') process.resourcesPath = previous;
    }
    assert.equal(win.title, 'OpenDesign');
    let prevented = false;
    events['page-title-updated']({ preventDefault() { prevented = true; } });
    assert.ok(prevented);
    if (child) win.setTitle('open-design.ai — OpenDesign');
    assert.equal(win.title, child ? 'open-design.ai — OpenDesign' : 'OpenDesign');
  }
  const order = [...app.paths];
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(order, ['userData', 'sessionData']);

  // Load the staged entry in smoke mode with an isolated cwd. Exercise the
  // real profile and partition checks before accepting either screenshot.
  const guest = '12345678-abcd-4321-8765-123456789abc';
  const profile = join(dir, 'smoke-profile', 'unified-v1');
  const partition = join(profile, 'profile', 'Partitions', 'studio-v2-guest-' + guest);
  mkdirSync(partition, { recursive: true });
  const metadata = join(profile, 'studio-profiles.json');
  const run = (args = []) => execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { app } from 'electron';
    app.disableHardwareAcceleration = () => {};
    app.quit = () => console.log('captured');
    app.exit = code => console.log('exit ' + code);
    process.resourcesPath = process.cwd();
    await import('./internal.mjs');
    const events = {};
    const win = {
      setIcon() {}, setTitle(value) { this.title = value; }, getTitle() { return this.title; }, on() {},
      webContents: {
        on(event, fn) { events[event] = fn; },
        getURL: () => 'data:text/html,offline',
        session: { storagePath: process.argv.includes('--wrong-partition') ? process.cwd() : ${JSON.stringify(partition)} },
        capturePage: async () => ({
          isEmpty: () => false,
          toBitmap: () => Buffer.concat([Buffer.alloc(4), Buffer.alloc(400, 255)]),
          toPNG: () => Buffer.from('frame'),
        }),
      },
    };
    app['browser-window-created']({}, win);
    await events['did-finish-load']();
  `, '--', '--internal-install-smoke', ...args], { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim();
  const store = owner => writeFileSync(metadata, JSON.stringify({ data: { guest, owner, active: null } }));
  store('not-a-guest');
  assert.equal(run(), 'exit 1');
  store(null);
  assert.equal(run(['--wrong-partition']), 'exit 1');
  assert.equal(run(), 'captured');
  assert.equal(run(['--smoke-restart']), 'captured');
  for (const file of ['installed.png', 'restart.png']) assert.equal(readFileSync(join(dir, file), 'utf8'), 'frame');
});

test("opens the staged contract and exports a real read-only project outside the source", async t => {
  const root = realpathSync.native(mkdtempSync(join(tmpdir(), "legacy-stage-")));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const app = join(root, "app");
  const repo = join(import.meta.dirname, "../..");
  const { SYNTHETIC_LEGACY_027_SQLITE_GZ_BASE64 } = await import("../../apps/desktop/dist/demo.js");
  stage(repo, app, JSON.parse(readFileSync(join(repo, "apps/desktop/package.json"), "utf8")).devDependencies.electron);
  const { inspectNamespace } = await import(pathToFileURL(join(app, "dist/legacy.js")).href);
  const ns = join(root, "Open Design/namespaces/release-stable");
  const data = join(ns, "data");
  mkdirSync(join(data, "projects/p.demo"), { recursive: true });
  const db = gunzipSync(Buffer.from(SYNTHETIC_LEGACY_027_SQLITE_GZ_BASE64, "base64"));
  writeFileSync(join(data, "app.sqlite"), db);
  writeFileSync(join(data, "projects/p.demo/canvas.txt"), "local");
  const view = inspectNamespace(ns);
  assert.equal(view.projects[0].id, "p.demo");
  assert.throws(() => view.save("p.demo", join(data, "unsafe.json")), /Read-only/);
  view.save("p.demo", join(root, "project.json"));
  assert.match(readFileSync(join(root, "project.json"), "utf8"), /p.demo/);
  assert.deepEqual(readdirSync(data).sort(), ["app.sqlite", "projects"]);
  assert.deepEqual(readFileSync(join(data, "app.sqlite")), db);
});

test('the packaged identity is outside every legacy release channel', async () => {
  const { legacyChannels } = await import('./legacy-channels.mjs');
  const { internalName: product, appId, displayName } = await import('../../apps/desktop/src/next-identity.ts');
  assert.equal(displayName, 'OpenDesign');
  assert.notEqual(displayName.toLowerCase(), 'Open Design'.toLowerCase());
  assert.equal(displayName, 'Open Design'.replaceAll(' ', ''));
  assert.notEqual(appId, 'io.nexu.openmotion.desktop');
  for (const occupied of ['OpenMotion', 'OpenDesign', 'Open Design', 'Open Design Beta']) {
    assert.notEqual(product.toLowerCase().replaceAll(' ', ''), occupied.toLowerCase().replaceAll(' ', ''));
  }
  assert.doesNotMatch(product, /^Open Design( [a-z0-9]{1,12})?$/i);
  assert.doesNotMatch(appId, /^io\.open-design\.desktop(\.[a-z0-9]{1,12})?$/i);
  for (const old of legacyChannels) {
    assert.notEqual(appId.toLowerCase(), old.id.toLowerCase());
    for (const suffix of ['.app', ' Helper']) {
      assert.notEqual((displayName + suffix).toLowerCase(), (old.product + suffix).toLowerCase());
    }
    for (const suffix of ['.exe', ' Safe Storage', '']) {
      assert.notEqual((product + suffix).toLowerCase(), (old.product + suffix).toLowerCase());
    }
    assert.notEqual(product.toLowerCase(), old.uninstall.toLowerCase());
  }
});

test('only a canonical build input for the approved desktop project reaches staging', async t => {
  const repo = join(import.meta.dirname, '../..');
  const root = mkdtempSync(join(tmpdir(), 'report-stage-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const version = JSON.parse(readFileSync(join(repo, 'apps/desktop/package.json'))).devDependencies.electron;
  const dsn = 'https://' + '0'.repeat(32) + '@o4507205453414400.ingest.us.sentry.io/4512643265396736';
  const { parseDesktopDsn } = await import('../../packages/desktop-adapters/src/telemetry/destination.ts');
  for (const invalid of [undefined, '', dsn + '?redirect=1', dsn + '/', dsn + '\n',
    dsn.replace('https:', 'http:'), dsn.replace('.us.', '.de.'), dsn.slice(0, -1), dsn.replace('@', ':x@')]) {
    assert.equal(parseDesktopDsn(invalid), undefined);
  }
  const { reportingInput } = await import('./stage.mjs');
  const beta = { GITHUB_REF: 'refs/heads/next-beta-publish' };
  assert.equal(reportingInput({ ...beta, OD_TEST_DESKTOP_SENTRY_DSN: dsn }).dsn, undefined);
  assert.equal(reportingInput({ OD_BETA_DESKTOP_SENTRY_DSN: dsn }).dsn, undefined);
  assert.equal(reportingInput({ ...beta, OD_BETA_DESKTOP_SENTRY_DSN: dsn }).channel, 'beta');
  assert.equal(reportingInput({ OD_TEST_DESKTOP_SENTRY_DSN: dsn }).channel, 'test');
  for (const [index, value] of [undefined, dsn + '0', dsn, dsn].entries()) {
    const app = join(root, String(index));
    const channel = index === 3 ? 'beta' : 'test';
    stage(repo, app, version, value, channel);
    const path = join(app, 'node_modules/@open-design/desktop-adapters/dist/telemetry/build-destination.js');
    const config = await import(pathToFileURL(path));
    assert.equal(config.desktopDsn, value === dsn ? dsn : undefined);
    assert.equal(config.reportingChannel, value === dsn ? channel : undefined);
  }
});

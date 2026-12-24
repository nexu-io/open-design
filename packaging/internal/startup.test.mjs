import assert from 'node:assert/strict';
import { test } from 'node:test';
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
  const dir = join(root, 'app');
  stage(root, dir, 'test');
  const pkg = JSON.parse(readFileSync(join(dir, 'package.json')));
  assert.equal(pkg.productName, 'Open Design Beta');
  assert.equal(pkg.name, 'open-design-beta');
  const entry = JSON.parse(readFileSync(join(dir, 'package.json'))).main;
  copyFileSync(join(import.meta.dirname, entry), join(dir, entry));
  const fake = join(dir, 'node_modules/electron');
  mkdirSync(fake, { recursive: true });
  writeFileSync(join(fake, 'index.js'), `
    exports.app = { name: 'Open Design Beta', paths: [], getPath: () => 'base', on() {}, isReady: () => false,
      setPath(key) { this.paths.push(key); } };
  `);
  const { app } = await import(pathToFileURL(join(fake, 'index.js')));
  await import(pathToFileURL(join(dir, entry)));
  const order = [...app.paths];
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(order, ['userData', 'sessionData']);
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

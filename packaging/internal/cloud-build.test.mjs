import { execFileSync } from 'node:child_process';
import { isCiBuild } from '../../scripts/ci-env.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { stage } from './stage.mjs';
import { teamBuild, publicModule, teamModule } from './cloud-build.mjs';
import { checkAddition } from './check.mjs';
import { scanTree } from './public-scan.mjs';

const repo = join(import.meta.dirname, '../..');
const version = JSON.parse(readFileSync(join(repo, 'apps/desktop/package.json'))).devDependencies.electron;
const load = (app, name) => import(pathToFileURL(join(app, 'dist', name + '.js')));

test('public staging hard-locks production despite team state, argv, links, environment and local configuration', async t => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'cloud-package-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const team = join(root, 'team');
  stage(repo, team, version, undefined, 'test', true);
  const internal = await load(team, 'cloud');
  assert.deepEqual((await load(team, 'cloud-build')).targets, {
    test: 'https://open-design.powerformer.net/studio/', local: 'http://127.0.0.1:5173/',
  });
  writeFileSync(join(root, 'cloud-environment.json'), JSON.stringify({ data: 'staging', writerVersion: 1, minReaderVersion: 1 }));
  assert.equal(internal.initializeCloud(root, true).current, 'production');
  internal.initializeCloud(root, true).save('test');
  assert.equal(internal.initializeCloud(root, true).current, 'test');
  writeFileSync(join(root, 'preferences.json'), JSON.stringify({ team: true, environment: 'test' }));
  for (const channel of ['test', 'beta']) {
    const app = join(root, channel);
    stage(repo, app, version, undefined, channel);
    assert.equal(readFileSync(join(app, 'dist/cloud-build.js'), 'utf8'), publicModule);
    assert.deepEqual((await load(app, 'cloud-build')).targets, {});
    for (const entry of readdirSync(app, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const bytes = readFileSync(join(entry.parentPath, entry.name));
      for (const address of ['open-design.powerformer.net', 'apps-staging.open-design.ai', '127.0.0.1:5173']) {
        assert.equal(bytes.includes(address), false, entry.name);
      }
    }
    checkAddition(app);
    scanTree(app);
    execFileSync(process.execPath, ['--input-type=module', '-e', `
      import assert from 'node:assert/strict';
      import { initializeCloud, studio } from './dist/cloud.js';
      assert.deepEqual(initializeCloud(process.argv[1], true), { current: 'production' });
      assert.equal(studio, 'https://open-design.ai/studio/');
    `, '--', root, '--cloud-environment=local', '--team', 'opendesign-next://open?env=staging'], {
      cwd: app, env: { OD_CLOUD_ENV: 'test', OD_TEAM_BUILD: '1', NODE_ENV: 'development' },
    });
    const cloud = await load(app, 'cloud');
    for (const packaged of [true, false]) {
      assert.deepEqual(cloud.initializeCloud(root, packaged), { current: 'production' });
      assert.equal(cloud.studio, 'https://open-design.ai/studio/');
      assert.equal((await load(app, 'project-route')).isStudioSite(internal.studio), false);
    }
  }
  assert.equal(internal.readCloud(root, true).current, 'test');
  assert.throws(() => stage(repo, join(root, 'bad'), version, undefined, 'beta', true), /release build/);
});

test('only the exact local team module is accepted at the pinned private path', t => {
  const root = mkdtempSync(join(tmpdir(), 'cloud-scan-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const module = join(root, 'dist/cloud-build.js');
  stage(repo, root, version, undefined, 'test', true);
  assert.equal(readFileSync(module, 'utf8'), teamModule);
  assert.throws(() => scanTree(root), /blocked: domain/);
  assert.throws(() => checkAddition(root), /blocked: domain/);
  scanTree(root, {}, root, module);
  checkAddition(root, module);
  writeFileSync(module, teamModule + ' ');
  assert.throws(() => scanTree(root, {}, root, module), /Unexpected private/);
  assert.throws(() => checkAddition(root, module), /Unexpected private/);
  writeFileSync(module, teamModule);
  writeFileSync(join(root, 'other.js'), teamModule);
  assert.throws(() => scanTree(root, {}, root, module), /blocked: domain/);
  assert.throws(() => checkAddition(root, module), /blocked: domain/);
});

test('Actions installer targets stay public even on the test reporting channel', () => {
  const target = 'darwin-arm64';
  assert.equal(teamBuild(target, target), false);
  assert.throws(() => teamBuild(target, 'team-win32-x64'));
  if (isCiBuild()) {
    assert.throws(() => teamBuild(target, 'team-' + target));
  } else assert.equal(teamBuild(target, 'team-' + target), true);
});

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { clean, installed } from './checks.mjs';

test('refuses stale beta.3 registration and a missing or redirected reinstall handler', () => {
  const empty = { directory: false, registered: false, scheme: false, pending: false,
    autorun: false, running: false, shortcuts: 0 };
  clean(empty);
  for (const key of ['directory', 'registered', 'scheme', 'pending', 'autorun', 'running', 'shortcuts'])
    assert.throws(() => clean({ ...empty, [key]: true }), new RegExp(key));
  const setup = { ...empty, directory: true, registered: true, executable: true, location: true,
    uninstall: true, shortcuts: 2, targets: 2, scheme: true, handler: true };
  installed(setup, true);
  assert.throws(() => installed({ ...setup, handler: false }, true), /handler/);
  assert.throws(() => installed({ ...setup, targets: 1 }, false), /targets/);
});

test('missing host preserves the full plan without installing or fabricating screenshots', () => {
  const dir = mkdtempSync(join(tmpdir(), 'journey-'));
  try {
    for (const shard of ['1/2', '2/2']) {
      const out = join(dir, shard[0]);
      const r = spawnSync(process.execPath, [join(import.meta.dirname, 'run.mjs'), '--out', out,
        '--shard', shard, '--commit', 'a'.repeat(40), '--fixture', '--mutations', '--smoke'],
      { env: { ...process.env, RUNNER_ENVIRONMENT: 'unavailable' }, timeout: 10000 });
      const rows = readFileSync(join(out, 'results.jsonl'), 'utf8').trim().split('\n').filter(Boolean).map(JSON.parse);
      if (shard === '2/2') {
        assert.equal(r.status, 0);
        assert.equal(rows.length, 0);
        continue;
      }
      assert.equal(r.status, 1);
      const plan = JSON.parse(readFileSync(join(out, 'expected.json')));
      assert.deepEqual(rows.map(({id, flow, axes}) => ({id, flow, axes})),
        plan.map(({id, flow, axes}) => ({id, flow, axes})));
      assert.equal(rows.length, new Set(rows.map(row => row.id)).size);
      for (const id of ['install-cjk', 'rollback', 'mutations', 'shell-wake', 'nsis-retry', 'browser-login'])
        assert(rows.some(row => row.id === 'windows.' + id));
      assert(rows.every(row => row.reason && ['blocked', 'not-run'].includes(row.status) && row.steps[0].shot === null));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

import { checksum, releaseCommit } from './releases.mjs';
import { expected } from './plan.mjs';

test('public release selection matches only the exact Windows version and architecture', () => {
  const digest = 'a'.repeat(64);
  const line = digest + '  OpenDesign-1.0.0-beta.3-win32-x64.exe';
  assert.equal(checksum(line + '\r\n', 3), digest);
  assert.equal(checksum(line.replace('win32-x64.exe', 'darwin-x64.dmg'), 3), null);
  assert.equal(checksum(line, 2), null);
  assert.throws(() => checksum(line + '\n' + line, 3), /duplicate/);
  assert.throws(() => checksum(line.slice(1), 3), /checksum/);
});

test('signed and internal plans never share IDs or launch an editor on an unavailable host', () => {
  const dir = mkdtempSync(join(tmpdir(), 'journey-modes-'));
  try {
    const ids = new Set();
    for (const releases of [true, false]) {
      const out = join(dir, String(releases));
      const flags = releases ? ['--releases'] : ['--electron', 'unavailable'];
      const result = spawnSync(process.execPath, [join(import.meta.dirname, 'run.mjs'), '--out', out,
        '--commit', releaseCommit, ...flags], { env: { ...process.env, RUNNER_ENVIRONMENT: 'unavailable' } });
      assert.equal(result.status, 1);
      const rows = readFileSync(join(out, 'results.jsonl'), 'utf8').trim().split('\n').map(JSON.parse);
      assert.deepEqual(rows.map(r => r.id), expected({ releases }).map(r => r.id));
      assert(rows.every(r => r.status !== 'pass' && r.reason && !ids.has(r.id)));
      if (releases) assert(rows.every(r => r.evidence === 'signed'));
      else assert.equal(rows.filter(r => r.evidence === 'electron').length, 10);
      for (const r of rows) ids.add(r.id);
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('editor plan reports the exercised axes and does not claim an editor host for an EXE', () => {
  const editor = expected({ electron: 'stock' });
  const row = name => editor.find(r => r.id === 'windows.' + name);
  assert.equal(editor.filter(r => r.axes.host === 'stock-electron').length, 10);
  assert.equal(row('reconnect').axes.network, 'reconnect');
  assert.equal(row('reauth').axes.login, 'reauth');
  assert.equal(row('second-window').axes.windows, '2');
  assert.equal(row('running-install').axes.host, undefined);
  assert(expected({ releases: true }).every(r => !r.axes.host));
});

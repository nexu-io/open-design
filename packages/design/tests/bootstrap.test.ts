import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test, type TestContext } from 'node:test';

function checkout(t: TestContext, packageManager = 'pnpm@10.33.2') {
  const dir = mkdtempSync(join(tmpdir(), 'design-checkout-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const cwd = join(dir, 'product');
  const calls = join(dir, 'calls');
  mkdirSync(cwd);
  cpSync(join(import.meta.dirname, '../build'), join(cwd, 'packages/design/build'), { recursive: true });
  writeFileSync(join(cwd, 'package.json'), JSON.stringify({ type: 'module', packageManager }));
  writeFileSync(join(cwd, 'pnpm-lock.yaml'), 'lockfileVersion: 9');
  writeFileSync(join(dir, 'npm'), '#!/bin/sh\nprintf "%s\\n" "$@" >> "$CALLS"\n', { mode: 0o755 });
  const git = (...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim();
  git('init', '-q');
  git('add', '.');
  git('-c', 'user.name=fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '--no-gpg-sign', '-qm', 'fixture');
  const source = git('rev-parse', 'HEAD');
  function run(entry: string, expected: string | undefined) {
    return spawnSync(process.execPath, ['packages/design/build/' + entry], {
      cwd, encoding: 'utf8', env: {
        ...process.env, PATH: dir + delimiter + process.env.PATH, CALLS: calls,
        GITHUB_ACTIONS: 'true', GITHUB_SHA: 'platform', SOURCE: expected,
      },
    });
  }
  return { cwd, calls, run, source };
}

test('rejects dirty manifests and lockfiles before invoking npm', t => {
  const { run, calls, cwd, source } = checkout(t);
  for (const name of ['package.json', 'pnpm-lock.yaml']) {
    const path = join(cwd, name);
    const original = readFileSync(path);
    writeFileSync(path, name === 'package.json' ? '{"type":"module","packageManager":"pnpm@1.2.3"}' : 'tampered');
    assert.match(run('install-hosted.mjs', source).stderr, /exact clean Design checkout/);
    assert.equal(existsSync(calls), false);
    writeFileSync(path, original);
  }
});

test('requires the exact product SOURCE in CI for both entrypoints', t => {
  const { run, calls } = checkout(t);
  for (const entry of ['install-hosted.mjs', 'hosted.ts']) {
    for (const expected of [undefined, '', 'a'.repeat(40)]) {
      assert.match(run(entry, expected).stderr, /exact clean Design checkout/);
      assert.equal(existsSync(calls), false);
    }
  }
});

test('rejects a non-pinned package manager before invoking npm', t => {
  const { run, calls, source } = checkout(t, 'pnpm@latest');
  assert.match(run('install-hosted.mjs', source).stderr, /exact pnpm version/);
  assert.equal(existsSync(calls), false);
});

test('disables lifecycle scripts in npm exec and the frozen pnpm install', t => {
  const { run, calls, source } = checkout(t);
  const result = run('install-hosted.mjs', source);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(readFileSync(calls, 'utf8').trim().split('\n'), [
    'exec', '--yes', '--ignore-scripts', '--package', 'pnpm@10.33.2', '--', 'pnpm',
    '--filter', '@open-design/web...', 'install', '--frozen-lockfile', '--ignore-scripts',
  ]);
});

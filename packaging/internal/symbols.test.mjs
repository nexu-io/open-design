import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempDisposableSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { SourceMap } from 'node:module';
import { tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { checkAddition } from './check.mjs';
import { stage } from './stage.mjs';
import { exportMaps } from './private-maps.mjs';
import { indexScripts } from './symbols.mjs';
import { ingestHost, projectId } from '../../packages/desktop-adapters/src/telemetry/destination.ts';

const repo = resolve(import.meta.dirname, '../..');
const electron = JSON.parse(readFileSync(join(repo, 'apps/desktop/package.json'))).devDependencies.electron;
const adapter = 'node_modules/@open-design/desktop-adapters/dist/telemetry/';
const core = 'node_modules/@open-design/desktop-core/dist/';

async function retryJournal(run, timeout = 10_000) {
  const deadline = performance.now() + timeout;
  for (;;) {
    try { return run(); }
    catch (error) {
      const remaining = deadline - performance.now();
      if (error?.code !== 'EBUSY' || remaining <= 0) throw error;
      await delay(Math.min(50, remaining));
      if (performance.now() >= deadline) throw error;
    }
  }
}

test('journal retries only transient lock contention within its deadline', async () => {
  const busy = Object.assign(Error('busy'), { code: 'EBUSY' });
  let attempts = 0;
  assert.equal(await retryJournal(() => {
    if (++attempts === 1) throw busy;
    return 'on';
  }), 'on');
  assert.equal(attempts, 2);
  await assert.rejects(retryJournal(() => { throw busy; }, 0), error => error === busy);
  const other = Error('invalid journal');
  attempts = 0;
  await assert.rejects(retryJournal(() => { attempts++; throw other; }), error => error === other);
  assert.equal(attempts, 1);
});

test('matches a staged exception to the original TypeScript with no message, local paths or source in the app', async () => {
  using dir = mkdtempDisposableSync(join(realpathSync(tmpdir()), 'symbol-test-'));
  const app = join(dir.path, 'app');
  stage(repo, app, electron, 'https://' + '0'.repeat(32) + '@' + ingestHost + '/' + projectId);
  checkAddition(app);
  const load = name => import(pathToFileURL(join(app, name)));
  const { codeFrames } = await load(adapter + 'frames.js');
  const { envelope } = await load(adapter + 'sentry.js');
  const { createJournal } = await load(adapter + 'journal.js');
  const { assertNever, canonicalizeJson } = await load(core + 'index.js');
  const { scripts } = await load(adapter + 'build-frames.js');
  const target = core + 'reducer/types.js';
  const original = Error.prepareStackTrace;
  const sample = () => {
    try { assertNever('https://example.invalid/\n    at fake (' + pathToFileURL(join(app, target)) + ':1:1)'); }
    catch (error) { return codeFrames(error); }
  };
  const frames = sample();
  assert.equal(Error.prepareStackTrace, original);
  assert.equal(frames.length, 1);
  assert.equal(frames[0].id, scripts[target].id);
  assert.deepEqual(codeFrames({ get stack() { return assert.fail('untrusted stack getter'); } }), []);
  assert.deepEqual(codeFrames(Object.assign(Error(), { stack: '    at f (' + pathToFileURL(join(app, target)) + ':1:1)' })), []);
  assert.deepEqual(codeFrames(new Error('external caller')), []);
  const cyclic = [];
  cyclic.push(cyclic);
  const limit = Error.stackTraceLimit;
  try {
    Error.stackTraceLimit = 64;
    let nested = cyclic;
    for (let n = 0; n < 16; n++) nested = [nested];
    assert.throws(() => canonicalizeJson(nested), error => codeFrames(error).length === 8);
  } finally { Error.stackTraceLimit = limit; }

  const instance = { root: dir.path, target: 'a'.repeat(64), platform: 'win32', arch: 'x64', chip: 'x64',
    channel: 'test', version: '1.0.0-beta.10', hourlyLimit: 10 };
  // Staging can exhaust the first SQLite lock budget on slow Windows disks.
  // Replay from empty state since commands mutate memory before persisting.
  // Keep the SQLite lock files so retries don't repeat their cold creation.
  const { journal, packet } = await retryJournal(() => {
    rmSync(join(dir.path, 'health-test-consent.json'), { force: true });
    rmSync(join(dir.path, 'health-test.json'), { force: true });
    const run = createJournal(instance);
    run('allow', 1);
    run({ fault: 'main.crashed', frames }, 2);
    const journal = readFileSync(join(dir.path, 'health-test.json'), 'utf8');
    const reopened = createJournal(instance);
    reopened('open', 3);
    const packet = reopened('next', 4).send;
    return { journal, packet };
  });
  assert.doesNotMatch(journal, /example.invalid|Unhandled|file:|https?:|\.js|assertNever/);
  const wire = envelope(packet, 'test');
  assert.doesNotMatch(wire, /example.invalid|Unhandled|file:|https?:|\\|\.map/);
  const event = JSON.parse(wire.split('\n')[2]);
  const [frame] = event.exception.values[0].stacktrace.frames;
  assert.equal(frame.function, 'assertNever');
  assert.equal(frame.filename, target);
  assert.equal(frame.abs_path, target);
  assert.deepEqual(event.debug_meta.images, [{ type: 'sourcemap', code_file: target, debug_id: frames[0].id }]);
  assert.doesNotMatch(envelope({ ...packet, frames: [{ ...frames[0], id: 'unknown' }] }), /exception|debug_meta/);
  assert.doesNotMatch(envelope({ ...packet, kind: 'renderer.crashed' }), /exception|debug_meta/);
  assert.doesNotMatch(envelope({ ...packet, frames: Array(9).fill(frames[0]) }), /exception|debug_meta/);
  for (const invalid of [Array(9).fill(frames[0]), [{ ...frames[0], name: 'untrusted' }],
    [{ ...frames[0], file: 'extra' }], [{ ...frames[0], line: 0 }]]) {
    const saved = JSON.parse(journal);
    saved.data.queue[0].frames = invalid;
    writeFileSync(join(dir.path, 'health-test.json'), JSON.stringify(saved));
    assert.throws(() => createJournal(instance)('open', 5));
  }

  const exporter = join(repo, 'packaging/internal/symbols.mjs');
  const maps = join(dir.path, 'desktop-symbols');
  execFileSync(process.execPath, [exporter, app, dir.path]);
  assert.throws(() => execFileSync(process.execPath, [exporter, app, app], { stdio: 'ignore' }));
  const file = join(maps, 'packages/desktop-core/dist/reducer/types.js');
  assert.equal(readFileSync(file, 'utf8'), readFileSync(join(app, target), 'utf8'));
  const map = JSON.parse(readFileSync(file + '.map'));
  assert.equal(map.debug_id, frames[0].id);
  const entry = new SourceMap(map).findEntry(frame.lineno - 1, frame.colno - 1);
  assert.equal(entry.originalSource, 'packages/desktop-core/src/reducer/types.ts');
  assert.match(map.sourcesContent[0].split('\n')[entry.originalLine].slice(entry.originalColumn), /^new Error/);
  assert.ok(!readdirSync(app, { recursive: true }).some(file => /\.map$|stability-probe/i.test(file)));
  assert.ok(!readdirSync(maps, { recursive: true }).some(file => /build-destination/.test(file)));
  writeFileSync(join(app, 'dist/electron.js'), 'changed');
  assert.throws(() => indexScripts(repo, app, join(dir.path, 'drift')), /Mismatched packaged script/);
});

test('the public package gate rejects private maps, inline sources and the actual crash fixture', () => {
  using dir = mkdtempDisposableSync(join(realpathSync(tmpdir()), 'probe-test-'));
  const app = join(dir.path, 'app');
  execFileSync(process.execPath, [join(repo, 'packaging/acceptance/crashes.mjs'), 'prepare', app]);
  assert.throws(() => checkAddition(app), /Private diagnostics/);
  const file = join(dir.path, 'ordinary.js');
  for (const content of ['//# sourceMappingURL=data:application/json;base64,AA==',
    '{"version":3,"sources":[],"names":[],"mappings":"AAAA"}', 'process.crash()', 'webContents.forcefullyCrashRenderer()', readFileSync(join(app, 'stability-probe.mjs'))]) {
    writeFileSync(file, content);
    assert.throws(() => checkAddition(file), /Private diagnostics/);
  }
  writeFileSync(file + '.MAP', '{}');
  assert.throws(() => checkAddition(file + '.MAP'), /Private diagnostics/);
});

test('protected export skips unconfigured apps and rejects stale or mismatched maps', () => {
  using dir = mkdtempDisposableSync(join(realpathSync(tmpdir()), 'protected-maps-'));
  const app = join(dir.path, 'app');
  const disabled = join(dir.path, 'disabled');
  stage(repo, disabled, electron);
  assert.equal(exportMaps(disabled, dir.path), false);
  stage(repo, app, electron, 'https://' + '0'.repeat(32) + '@' + ingestHost + '/' + projectId);
  assert.throws(() => exportMaps(app, app), /separate runner/);
  using inside = mkdtempDisposableSync(join(repo, 'symbol-test-'));
  assert.throws(() => execFileSync(process.execPath, [join(repo, 'packaging/internal/symbols.mjs'), app, inside.path],
    { stdio: 'pipe' }), /separate runner/);
  assert.throws(() => exportMaps(app, inside.path), /separate runner/);
  assert.deepEqual(readdirSync(inside.path), []);
  assert.equal(exportMaps(app, dir.path), true);
  assert.throws(() => exportMaps(app, dir.path), /EEXIST/);
  using fresh = mkdtempDisposableSync(join(realpathSync(tmpdir()), 'fresh-maps-'));
  writeFileSync(join(app, 'dist/electron.js'), 'changed');
  assert.throws(() => exportMaps(app, fresh.path), /Mismatched packaged script/);
  assert.deepEqual(readdirSync(fresh.path), []);
});

for (const target of ['repository', 'app']) {
  test('both exporters reject a case alias of the ' + target + ' without creating maps', t => {
    using dir = mkdtempDisposableSync(join(realpathSync(tmpdir()), 'alias-test-'));
    const app = join(dir.path, 'app');
    stage(repo, app, electron, 'https://' + '0'.repeat(32) + '@' + ingestHost + '/' + projectId);
    const parent = target === 'repository' ? repo : app;
    const name = basename(parent);
    const alias = join(dirname(parent), name === name.toUpperCase() ? name.toLowerCase() : name.toUpperCase());
    if (alias === parent) return t.skip('Directory name has no case variant');
    if (!existsSync(alias)) return t.skip('Case-sensitive filesystem has no matching alias');
    const original = statSync(parent, { bigint: true });
    const other = statSync(alias, { bigint: true });
    if (original.dev !== other.dev || original.ino !== other.ino)
      return t.skip('Case-sensitive filesystem resolves the names to distinct directories');

    using inside = mkdtempDisposableSync(join(parent, 'symbol-test-'));
    const destination = join(alias, basename(inside.path));
    assert.throws(() => execFileSync(process.execPath,
      [join(repo, 'packaging/internal/symbols.mjs'), app, destination], { stdio: 'pipe' }), /separate runner/);
    assert.deepEqual(readdirSync(inside.path), []);
    assert.throws(() => exportMaps(app, destination), /separate runner/);
    assert.deepEqual(readdirSync(inside.path), []);
  });
}

import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { access, copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { test } from 'node:test';
import { capabilitiesPath, landingPromptAgentCapability, studioManifest } from '../../src/entrypoints/flow-capabilities.ts';
import { createMergedSiteTestApp, createMergedSiteTestRuntime } from './merged-site-harness.ts';

test('anonymous clients receive only the built Studio manifest or an explicit uncached error', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const file = path.join(root, 'studio/build/flow-capabilities.json');
  const app = createMergedSiteTestApp(root);
  const get = async (status: number) => {
    const res = await app.request(capabilitiesPath);
    assert.equal(res.status, status);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(res.headers.get('content-type')!, /^application\/json/);
    return res.json();
  };
  const manifest = studioManifest('a'.repeat(40));
  assert.deepEqual(manifest, { schemaVersion: 1, site: 'studio', release: 'a'.repeat(40), capabilities: [] });
  for (const raw of [null, '{', '{}', JSON.stringify({ ...manifest, release: 'invalid' }),
    JSON.stringify({ ...manifest, capabilities: [landingPromptAgentCapability] })]) {
    if (raw !== null) await writeFile(file, raw);
    assert.deepEqual(await get(503), { code: 'FLOW_CAPABILITIES_UNAVAILABLE' });
  }
  await writeFile(file, JSON.stringify({ ...manifest, private: true }));
  assert.deepEqual(await get(200), manifest);
});

test('a local container without Git refs removes stale releases and accepts an explicit commit', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const file of ['scripts/build-flow-capabilities.ts', 'src/entrypoints/flow-capabilities.ts',
    'shared/build-info.ts', 'shared/api-paths.ts']) {
    const dest = path.join(root, file);
    await mkdir(path.dirname(dest), { recursive: true });
    await copyFile(new URL('../../' + file, import.meta.url), dest);
  }
  await writeFile(path.join(root, 'shared/build-info.json'), JSON.stringify({ commit: null }));
  // Reproduce a symbolic HEAD without a matching branch ref in the build context.
  execFileSync('git', ['init', '--quiet', '--initial-branch=main'], { cwd: root });
  const artifact = path.join(root, 'studio/build/flow-capabilities.json');
  await writeFile(artifact, JSON.stringify(studioManifest('b'.repeat(40))));
  const build = (commit: string) => execFileSync(process.execPath, ['scripts/build-flow-capabilities.ts', commit],
    { cwd: root, stdio: 'pipe' });
  build('');
  await assert.rejects(access(artifact), { code: 'ENOENT' });
  build('a'.repeat(40));
  assert.deepEqual(JSON.parse(await readFile(artifact, 'utf8')), studioManifest('a'.repeat(40)));
});

test('both Studio API prefixes expose the same built capabilities', async t => {
  const root = await createMergedSiteTestRuntime();
  t.after(() => rm(root, { recursive: true, force: true }));
  const manifest = studioManifest('abcdef0');
  await writeFile(path.join(root, 'studio/build/flow-capabilities.json'), JSON.stringify(manifest));
  const app = createMergedSiteTestApp(root);
  for (const prefix of ['/motion-api', '/cloud-api']) {
    const res = await app.request(prefix + '/capabilities');
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), manifest);
  }
});

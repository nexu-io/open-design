import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it } from 'node:test';
import { candidate, downloadProof, inventory } from './next-candidate.mjs';
import { digest } from './next-store.mjs';
import { plan } from './beta.mjs';

it('binds platform verification to the reviewed publishing run, immutable tag and installer bytes', async t => {
  const directory = mkdtempSync(join(tmpdir(), 'proof-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const data = { version: '1.0.0-beta.4', platforms: ['apple', 'windows'] };
  const { tag, files } = plan(data);
  const commit = 'a'.repeat(40);
  const contents = new Map(files.map(file => [file.name, Buffer.from(file.name)]));
  const checksums = Buffer.from(files.map(({ name }) => digest(contents.get(name)) + '  ' + name + '\n').join(''));
  contents.set('SHA256SUMS', checksums);
  const args = { tag, baseline: 'none', 'candidate-run': '42' };
  const request = { args, commit, sums: digest(checksums) };
  const build = { id: 42, head_sha: commit, path: '.github/workflows/next-beta-publish.yml',
    run_attempt: 1, event: 'push', head_branch: 'next-beta-publish', status: 'completed', conclusion: 'success' };
  const page = { tag_name: tag, prerelease: true, draft: false,
    assets: [...contents].map(([name, bytes]) => ({ name, size: bytes.length, state: 'uploaded', digest: 'sha256:' + digest(bytes) })) };
  const ref = { object: { type: 'commit', sha: commit } };
  const get = path => ({
    ['contents/packaging/release/beta.json?ref=' + commit]: { content: Buffer.from(JSON.stringify(data)).toString('base64') },
    'actions/runs/42': build, ['git/ref/tags/' + tag]: ref, ['releases/tags/' + tag]: page,
  })[path];
  const read = input => inventory(input, get, (url, options) => {
    const bytes = contents.get(url.split('/').at(-1));
    assert.equal(digest(bytes), options.sha256);
    assert.equal(bytes.length, options.size);
    return bytes;
  });
  const proof = { apple: {}, windows: {} };
  for (const group of data.platforms) mkdirSync(join(directory, group));
  for (const { name, group } of files) {
    const hash = digest(contents.get(name));
    if (group === 'windows') proof.windows[name] = hash;
    else {
      const zip = name.replace(/\.dmg$/, '.zip');
      proof.apple[zip] = { dmg: hash, zip: digest(zip) };
      writeFileSync(join(directory, group, zip), zip);
    }
  }
  for (const group of data.platforms) writeFileSync(join(directory, group, group + '.json'), JSON.stringify(proof[group]));
  const load = () => candidate(request, directory, read, () => []);
  const verified = await load();
  assert.equal(verified.verified, true);
  assert.equal(Object.keys(verified.files).length, 6);
  assert.deepEqual(verified.updates, proof.apple);
  await assert.rejects(read({ ...request, sums: '0'.repeat(64) }));
  for (const [object, field, wrong] of [[build, 'run_attempt', 2], [build, 'event', 'pull_request'],
    [ref.object, 'sha', 'b'.repeat(40)], [page, 'draft', true], [page, 'prerelease', false]]) {
    const original = object[field];
    object[field] = wrong;
    await assert.rejects(load());
    object[field] = original;
  }
  writeFileSync(join(directory, 'windows/windows.json'), '{}');
  await assert.rejects(load(), /installer/);
  writeFileSync(join(directory, 'apple', Object.keys(proof.apple)[0]), 'wrong');
  await assert.rejects(load(), /Mac/);
});

it('accepts proof artifacts only from the dedicated first-attempt workflow on the same reviewed branch', () => {
  const branch = 'next-beta-rehearsal', sha = 'c'.repeat(40);
  const proof = { id: 11, path: '.github/workflows/next-updates.yml', head_sha: sha,
    head_branch: branch, run_attempt: 1, event: 'deployment', conclusion: 'success' };
  const calls = [];
  const run = overrides => downloadProof(11, 'evidence', sha, branch, () => ({ ...proof, ...overrides }),
    (...args) => calls.push(args));
  for (const invalid of [{ head_branch: 'next-beta-publish' }, { head_sha: 'b'.repeat(40) },
    { run_attempt: 2 }, { path: 'other.yml' }, { event: 'push' }, { conclusion: 'failure' }]) {
    assert.throws(() => run(invalid));
  }
  assert.equal(calls.length, 0);
  run({});
  assert.equal(calls.length, 2);
  const workflow = readFileSync(new URL('../../.github/workflows/next-updates.yml', import.meta.url), 'utf8');
  assert.match(workflow, /on: deployment/);
  assert.match(workflow, /git merge-base --is-ancestor/);
  assert.match(workflow, /cancel-in-progress: false/);
  assert.deepEqual([...workflow.matchAll(/secrets\.(\w+)/g)].map(m => m[1]), ['R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY']);
});

import { withWriter } from './next-writers.mjs';

it('runs a queued pause even when a third deployment verifies or promotes', async () => {
  const workflow = readFileSync(new URL('../../.github/workflows/next-updates.yml', import.meta.url), 'utf8');
  const group = workflow.match(/^      group: (next-updates-.*)$/m)?.[1];
  assert.ok(group?.includes('${{ github.run_id }}'), 'a shared default concurrency group drops the waiting pause');
  assert.doesNotMatch(workflow, /^concurrency:/m);
  for (const third of ['verify', 'promote']) {
    let state = null;
    const store = {
      get: () => state,
      put(path, bytes, etag) {
        assert.equal(path, 'next/writers.json');
        assert.equal(etag, state?.etag ?? null);
        state = { bytes, etag: digest(bytes) };
      },
    };
    const gate = Promise.withResolvers(), events = [];
    const enter = (id, action) => withWriter(store, id, action === 'pause', () => false, async () => {
      events.push(action);
      if (id === 1) await gate.promise;
    }, () => new Promise(resolve => setImmediate(resolve)));
    const active = enter(1, 'apply');
    const urgent = enter(2, 'pause');
    const next = third === 'verify' ? Promise.resolve(events.push('verify')) : enter(3, third);
    gate.resolve();
    await Promise.all([active, urgent, next]);
    assert.deepEqual(events, third === 'verify' ? ['apply', 'verify', 'pause'] : ['apply', 'pause', 'promote']);
    assert.deepEqual(JSON.parse(state.bytes), []);
    state = { bytes: Buffer.from('[{"run":4,"pause":false}]'), etag: 'old' };
    let clock = 0;
    await assert.rejects(withWriter(store, 5, true, () => false, assert.fail, () => { clock += 900000; }, () => clock), /expired/);
    assert.deepEqual(JSON.parse(state.bytes).map(e => e.run), [4]);
    await withWriter(store, 6, true, id => id === 4, () => events.push('recovered'));
    assert.equal(events.at(-1), 'recovered');
  }
});

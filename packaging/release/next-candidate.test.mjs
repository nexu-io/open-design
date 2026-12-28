import { spawnSync } from 'node:child_process';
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

it('isolates emergency pauses from an active write, a later promotion and read-only runs', t => {
  const workflow = readFileSync(new URL('../../.github/workflows/next-updates.yml', import.meta.url), 'utf8');
  assert.doesNotMatch(workflow, /^concurrency:/m);
  assert.match(workflow, /slot: \$\{\{ steps\.request\.outputs\.slot \}\}/);
  assert.match(workflow, /group: next-updates-\$\{\{ github\.ref \}\}-\$\{\{ needs\.review\.outputs\.slot \}\}/);
  const review = workflow.split("<<'JS'\n")[1].split('\n          JS')[0];
  const directory = mkdtempSync(join(tmpdir(), 'slots-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  let id = 0;
  function slot(action, signed = true, os = 'all', version = '1.0.0-beta.4') {
    const payload = { action, channel: 'test', signed, sha256: 'a'.repeat(64), args: { os, 'bad-version': version } };
    const event = join(directory, 'event'), output = join(directory, String(++id));
    writeFileSync(event, JSON.stringify({ deployment: { payload: id % 2 ? payload : JSON.stringify(payload) } }));
    const result = spawnSync(process.execPath, ['--input-type=module'], { input: review, encoding: 'utf8',
      env: { ...process.env, GITHUB_EVENT_PATH: event, GITHUB_REF_NAME: 'next-beta-rehearsal',
        GITHUB_STEP_SUMMARY: join(directory, 'summary'), GITHUB_OUTPUT: output, GITHUB_RUN_ID: String(id) } });
    assert.equal(result.status, 0, result.stderr);
    return readFileSync(output, 'utf8').match(/^slot=(.+)$/m)[1];
  }
  const active = slot('apply'), emergency = slot('pause'), later = slot('promote');
  assert.equal(active, later);
  assert.equal(slot('pause'), emergency);
  const slots = [active, emergency, slot('pause', true, 'mac'), slot('pause', true, 'windows'),
    slot('pause', true, 'all', '1.0.0-beta.5'), slot('pause', false), slot('promote', false),
    slot('plan', false), slot('verify', false), slot('verify', false)];
  assert.equal(new Set(slots).size, slots.length);
});

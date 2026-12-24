import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { plan } from './beta.mjs';

const workflow = readFileSync(new URL('../../.github/workflows/next-beta-publish.yml', import.meta.url), 'utf8');
const script = fileURLToPath(new URL('beta.mjs', import.meta.url));
const version = '1.0.0-beta.7';
const tag = 'desktop-next-v' + version;
const sha = 'a'.repeat(40);
const request = { version, platforms: ['apple', 'windows'] };

test('only canonical beta versions and platform selections can produce a tag and paths', () => {
  for (const bad of ['', 'stable', 'Latest', 'metadata.json', '../x', '*/', '1.2.3', 'v' + version,
    '01.0.0-beta.1', '1.0.0-BETA.1', '1.0.0-beta.00', version + '/latest.yml', version + '%2f', [version]]) {
    assert.throws(() => plan({ ...request, version: bad }));
  }
  for (const bad of [null, {}, { ...request, tag: 'v1' }, { ...request, name: '../latest.yml' },
    ...[[], ['apple', 'apple'], ['Apple'], ['win32-x64'], ['both'], 'apple'].map(platforms => ({ version, platforms }))]) {
    assert.throws(() => plan(bad));
  }
  assert.equal(plan(request).tag, tag);
  assert.deepEqual(plan(request).files.map(f => f.target), ['darwin-arm64', 'darwin-x64', 'win32-x64']);
});

test('only the dedicated push reaches the draft, signing and publication have separate gates', () => {
  assert.match(workflow, /\non:\n  push:\n    branches: \[next-beta-publish\]\n\npermissions: \{\}/);
  assert.ok(workflow.includes("github.repository == 'nexu-io/open-design' && github.event_name == 'push' && !github.event.deleted && github.ref == 'refs/heads/next-beta-publish'"));
  assert.doesNotMatch(workflow, /workflow_dispatch|upload-artifact|download-artifact|actions: write|CLOUDFLARE|\.cms/);
  const [draft, sign, assemble, publish] = workflow.split(/\n  (?:sign|assemble|publish):\n/);
  assert.doesNotMatch(draft + assemble + publish, /secrets\./);
  assert.match(sign, /environment: next-beta-publish-signing\n/);
  assert.match(publish, /needs: \[draft, sign, assemble\]\n    environment: next-beta-publish\n/);
  assert.equal(sign.split('      - name: ').filter(step => step.includes('secrets.')).length, 2);
  for (const op of ['internal/build.mjs', 'rehearsal/label.mjs', 'rehearsal/mac.mjs cleanup',
    'rehearsal/setup.ps1', 'rehearsal/windows.mjs sign', 'rehearsal/verify.ps1']) {
    assert.ok(sign.includes(op) && sign.indexOf(op) < sign.indexOf('beta.mjs upload'));
  }
  assert.equal(workflow.match(/persist-credentials: false/g).length, 4);
  assert.equal(workflow.match(/ref: \$\{\{ github.sha \}\}\s+fetch-depth: 0/g).length, 4);
});

function temp(t) {
  const dir = mkdtempSync(join(tmpdir(), 'beta-release-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('every job refuses reruns, a different ref/checkout and commits absent from next', t => {
  const cwd = temp(t);
  writeFileSync(join(cwd, 'git'), `#!/bin/sh
case "$*" in
  'rev-parse HEAD') echo "$HEAD_SHA" ;;
  "merge-base --is-ancestor $GITHUB_SHA refs/remotes/origin/next") test "$IN_NEXT" = yes ;;
  *) exit 2 ;;
esac\n`, { mode: 0o700 });
  const gates = [...workflow.matchAll(/run: \|\n(          test "\$GITHUB_RUN_ATTEMPT".*\n(?:          .*\n)+)/g)];
  assert.equal(gates.length, 4);
  for (const [, gate] of gates) {
    const run = patch => spawnSync('/bin/bash', ['-e', '-c', gate], { cwd, env: {
      PATH: cwd, GITHUB_RUN_ATTEMPT: '1', GITHUB_REPOSITORY: 'nexu-io/open-design',
      GITHUB_REF: 'refs/heads/next-beta-publish', GITHUB_SHA: sha, HEAD_SHA: sha, IN_NEXT: 'yes', ...patch,
    } }).status;
    assert.equal(run({}), 0);
    for (const change of [{ GITHUB_RUN_ATTEMPT: '2' }, { GITHUB_REF: 'refs/heads/NEXT-BETA-PUBLISH' },
      { HEAD_SHA: 'different' }, { IN_NEXT: 'no' }]) assert.notEqual(run(change), 0);
  }
});

// Only this fake CLI is on PATH. It stores draft bytes in the disposable fixture.
function fakeGh() {
  const fs = require('node:fs');
  const args = process.argv.slice(2);
  const get = key => args[args.indexOf(key) + 1];
  const method = args.includes('--method') ? get('--method') : 'GET';
  const path = args.find(a => /repos\//.test(a)).replace(/^(https:\/\/uploads.github.com\/)?repos\/nexu-io\/open-design\//, '');
  fs.appendFileSync('calls', method + ' ' + path + '\n');
  const fault = process.env.FAULT;
  const read = () => JSON.parse(fs.readFileSync('state'));
  const save = data => fs.writeFileSync('state', JSON.stringify(data));
  const send = value => console.log(JSON.stringify(value));
  if (fault === 'api') {
    console.error('PRIVATE_REDIRECT'); console.log('PRIVATE_RESPONSE'); process.exit(1);
  }
  if (path.endsWith('/deployment-branch-policies')) {
    send({ total_count: 1, branch_policies: [{ type: 'branch', name: fault === 'policy' ? 'next' : 'next-beta-publish' }] });
  } else if (path.startsWith('environments/')) {
    send({ can_admins_bypass: fault === 'bypass', deployment_branch_policy: { custom_branch_policies: true, protected_branches: false },
      protection_rules: [{ type: 'required_reviewers', prevent_self_review: fault !== 'self', reviewers: [{}] }] });
  } else if (path.startsWith('git/matching-refs/')) {
    send(fault === 'tag' ? [{ ref: 'refs/tags/desktop-next-v1.0.0-beta.7' }] : []);
  } else if (path.startsWith('git/ref/tags/')) {
    send({ object: { type: 'commit', sha: process.env.GITHUB_SHA } });
  } else if (path.startsWith('releases?')) {
    if (fault === 'exists') console.log('desktop-next-v1.0.0-beta.7');
  } else if (path === 'releases' && method === 'POST') {
    const draft = { ...JSON.parse(fs.readFileSync(0)), assets: [], id: 88, author: { login: 'github-actions[bot]' } };
    save(draft); send(draft);
  } else if (path === 'releases/88' && method === 'GET') {
    send(read());
  } else if (path.startsWith('releases/88/assets?name=') && method === 'POST') {
    const draft = read();
    const bytes = fs.readFileSync(get('--input'));
    const id = 300 + draft.assets.length;
    const asset = { id, name: path.split('=')[1], state: 'uploaded', size: bytes.length,
      digest: 'sha256:' + require('node:crypto').createHash('sha256').update(bytes).digest('hex') };
    fs.writeFileSync(String(id), bytes);
    draft.assets.push(asset); save(draft); send(asset);
  } else if (path.startsWith('releases/assets/') && get('-H') === 'Accept: application/octet-stream') {
    process.stdout.write(fs.readFileSync(path.split('/').at(-1)));
  } else if (method === 'PATCH' && path === 'releases/88') {
    const release = { ...read(), ...JSON.parse(fs.readFileSync(0)) };
    save(release); send(release);
  } else process.exit(2);
}

function fixture(t, manifest = request) {
  const cwd = temp(t);
  for (const dir of ['packaging/release', 'packaging/rehearsal', 'apps/desktop', 'out/rehearsal/installer'])
    mkdirSync(join(cwd, dir), { recursive: true });
  const put = (path, value) => writeFileSync(join(cwd, path), JSON.stringify(value));
  const read = path => readFileSync(join(cwd, path), 'utf8');
  put('packaging/release/beta.json', manifest);
  put('packaging/rehearsal/public.json', { appleTeamId: 'ABCDE12345', windowsPublisher: 'Example' });
  put('apps/desktop/package.json', { version: '1.0.0-alpha.0' });
  writeFileSync(join(cwd, 'gh'), '#!' + process.execPath + '\n(' + fakeGh.toString() + ')()', { mode: 0o700 });
  put('event', { deleted: false, ref: 'refs/heads/next-beta-publish', after: sha });
  const env = { PATH: cwd, GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', GH_TOKEN: 'fixture',
    GITHUB_REPOSITORY: 'nexu-io/open-design', GITHUB_REF: 'refs/heads/next-beta-publish', GITHUB_RUN_ATTEMPT: '1',
    GITHUB_EVENT_NAME: 'push', GITHUB_EVENT_PATH: join(cwd, 'event'), GITHUB_RUN_ID: '42', GITHUB_SHA: sha, GITHUB_OUTPUT: join(cwd, 'outputs'),
    GITHUB_STEP_SUMMARY: join(cwd, 'summary') };
  const state = () => JSON.parse(read('state'));
  function run(step, target = '', failure = false, fault = '') {
    const result = spawnSync(process.execPath, [script, step, target], {
      cwd, encoding: 'utf8', env: { ...env, RUNNER_TEMP: temp(t), FAULT: fault },
    });
    assert.equal(result.status, failure ? 1 : 0, step + ' ' + result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /PRIVATE_/);
  }
  const outputs = () => Object.fromEntries(read('outputs').trim().split('\n').map(line => line.split(/=(.*)/s)));
  function assemble() {
    run('draft');
    assert.equal(state().draft, true);
    env.DRAFT_ID = outputs().id;
    for (const file of JSON.parse(outputs().matrix).include) {
      run('prepare', file.target);
      assert.equal(JSON.parse(read('apps/desktop/package.json')).version, version);
      put(file.group === 'apple' ? 'out/rehearsal/OpenDesign.zip' : 'out/rehearsal/installer/OpenDesign-Setup.exe', file.target);
      run('upload', file.target);
    }
    env.SIGNED = JSON.stringify(outputs());
    run('assemble');
    env.SUMS_ID = outputs().sums;
  }
  return { cwd, put, read, run, state, assemble, env };
}

test('a deleted branch, fork, replay, or manual invocation cannot call GitHub', t => {
  for (const patch of [{ GITHUB_REPOSITORY: 'other/open-design' }, { GITHUB_EVENT_NAME: 'workflow_dispatch' },
    { GITHUB_RUN_ATTEMPT: '2' }, { RUNNER_ENVIRONMENT: 'self-hosted' }, { GITHUB_SHA: 'b'.repeat(40) }, {}]) {
    const f = fixture(t);
    Object.assign(f.env, patch);
    if (!Object.keys(patch).length) f.put('event', { deleted: true, ref: f.env.GITHUB_REF, after: sha });
    f.run('draft', '', true);
    assert.ok(!existsSync(join(f.cwd, 'calls')));
  }
});

test('empty manifest or missing signer identity fails before any GitHub operation', t => {
  for (const data of [{}, request]) {
    const f = fixture(t, data);
    f.put('packaging/rehearsal/public.json', {});
    f.run('draft', '', true);
    assert.ok(!existsSync(join(f.cwd, 'calls')));
  }
});

test('no draft on duplicate tag/release, bad protection or CLI error', t => {
  const f = fixture(t);
  for (const fault of ['tag', 'exists', 'bypass', 'self', 'policy', 'api']) f.run('draft', '', true, fault);
  assert.doesNotMatch(f.read('calls'), /POST|PATCH/);
});

for (const platforms of [['apple'], ['windows'], ['apple', 'windows']]) {
  test('verified draft to non-latest prerelease for ' + platforms, t => {
    const f = fixture(t, { version, platforms });
    if (platforms.length === 1) f.put('packaging/rehearsal/public.json', platforms[0] === 'apple'
      ? { appleTeamId: 'ABCDE12345' } : { windowsPublisher: 'Example' });
    f.assemble();
    const draft = f.state();
    assert.equal(draft.draft, true);
    assert.deepEqual(draft.assets.map(a => a.name), [...plan({ version, platforms }).files.map(f => f.name), 'SHA256SUMS']);
    assert.equal(f.read(f.env.SUMS_ID), draft.assets.slice(0, -1).map(a => a.digest.slice(7) + '  ' + a.name + '\n').join(''));
    assert.doesNotMatch(f.read('calls'), /PATCH/);
    f.run('publish');
    const release = f.state();
    assert.equal(release.draft, false);
    assert.equal(release.tag_name, tag);
    assert.equal(release.target_commitish, sha);
    assert.equal(release.prerelease, true);
    assert.equal(release.make_latest, 'false');
    f.run('publish', '', true);
    assert.equal(f.read('calls').match(/PATCH/g).length, 1);
  });
}

test('refuse changed draft, unknown assets, swapped bytes, lost approval or a late tag', t => {
  const f = fixture(t, { version, platforms: ['windows'] });
  f.assemble();
  const draft = f.state();
  f.run('upload', 'win32-x64', true);
  f.run('prepare', 'darwin-arm64', true);
  for (const patch of [{ draft: false }, { tag_name: 'v1' }, { target_commitish: 'b'.repeat(40) },
    { body: 'other run' }, { assets: [...draft.assets, { name: 'latest.yml' }] }, { assets: draft.assets.slice(1) },
    ...[{ size: 1 }, { id: 99 }, { digest: 'sha256:' + 'b'.repeat(64) }].map(change =>
      ({ assets: [{ ...draft.assets[0], ...change }, draft.assets[1]] }))]) {
    f.put('state', { ...draft, ...patch });
    f.run('publish', '', true);
  }
  f.put('state', draft);
  for (const fault of ['self', 'tag']) f.run('publish', '', true, fault);
  for (const id of [f.env.SUMS_ID, '300']) {
    writeFileSync(join(f.cwd, id), 'x'.repeat(f.read(id).length));
    f.run('publish', '', true);
  }
  assert.doesNotMatch(f.read('calls'), /PATCH/);
});

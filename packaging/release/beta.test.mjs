import { checkReporting } from '../rehearsal/reporting-workflow.mjs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { plan, requiresProof } from './beta.mjs';

const workflow = readFileSync(new URL('../../.github/workflows/next-beta-publish.yml', import.meta.url), 'utf8');
const script = fileURLToPath(new URL('beta.mjs', import.meta.url));
const version = '1.0.0-beta.10';
const tag = 'desktop-next-v' + version;
const sha = 'a'.repeat(40);
const notes = '测试版说明。\n\nBeta notes.';
const request = { version, platforms: ['apple', 'windows'] };

test('release notes match the selected installers and signing record', () => {
  const release = plan(JSON.parse(readFileSync(new URL('beta.json', import.meta.url))));
  const text = readFileSync(new URL('NOTES.md', import.meta.url), 'utf8').replaceAll('\r\n', '\n');
  assert.ok(text.startsWith('# OpenDesign ' + release.version + '\n'));
  for (const file of release.files) assert.ok(text.includes('`' + file.name + '`'));
  if (release.files.some(file => file.group === 'windows'))
    assert.ok(text.includes('/blob/' + release.tag + '/packaging/rehearsal/public.json'));
  assert.ok(requiresProof(release.version));
  assert.deepEqual(text.split('\n').filter(line => line.startsWith('gh attestation verify ')), [
    'gh attestation verify FILE -R nexu-io/open-design ' +
    '--signer-workflow nexu-io/open-design/.github/workflows/next-beta-proof.yml ' +
    '--source-ref refs/heads/next-beta-publish --deny-self-hosted-runners',
  ]);
});

test('only canonical beta versions and platform selections can produce a tag and paths', () => {
  for (const bad of ['', 'stable', 'Latest', 'metadata.json', '../x', '*/', '1.2.3', 'v' + version,
    '01.0.0-beta.1', '1.0.0-BETA.1', '1.0.0-beta.00', version + '/latest.yml', version + '%2f', [version]]) {
    assert.throws(() => plan({ ...request, version: bad }));
  }
  for (const bad of [null, {}, { ...request, tag: 'v1' }, { ...request, name: '../latest.yml' },
    ...[[], ['apple', 'apple'], ['Apple'], ['win32-x64'], ['both'], 'apple'].map(platforms => ({ version, platforms }))]) {
    assert.throws(() => plan(bad));
  }
  assert.deepEqual(plan(request).files.map(f => f.name), ['darwin-arm64.dmg', 'darwin-x64.dmg', 'win32-x64.exe']
    .map(suffix => 'OpenDesign-' + version + '-' + suffix));
  assert.equal(plan(request).tag, tag);
  assert.deepEqual(plan(request).files.map(f => f.target), ['darwin-arm64', 'darwin-x64', 'win32-x64']);
});

test('only the dedicated push reaches the draft, signing and publication have separate gates', () => {
  assert.match(workflow, /\non:\n  push:\n    branches: \[next-beta-publish\]\n\npermissions: \{\}/);
  assert.ok(workflow.includes("github.repository == 'nexu-io/open-design' && github.event_name == 'push' && !github.event.deleted && github.ref == 'refs/heads/next-beta-publish'"));
  assert.doesNotMatch(workflow, /workflow_dispatch|upload-artifact|download-artifact|actions: write|CLOUDFLARE|\.cms|recipient/);
  assert.match(workflow, /run: node packaging\/rehearsal\/mac.mjs beta\n/);
  const [draft, apple, windows, assemble, publish] = workflow.split(/\n  (?:sign-apple|sign-windows|assemble|publish):\n/);
  assert.doesNotMatch(draft + assemble + publish, /secrets\./);
  assert.match(draft, /timeout-minutes: 10/);
  assert.match(assemble, /needs: \[draft, sign-apple, sign-windows\]/);
  assert.match(publish, /needs: \[draft, sign-apple, sign-windows, assemble\]/);
  assert.match(publish, /environment: next-beta-publish\n/);
  const secrets = job => [...job.matchAll(/secrets\.(\w+)/g)].map(match => match[1]);
  assert.deepEqual(secrets(apple), ['OD_BETA_DESKTOP_SENTRY_DSN', 'SENTRY_AUTH_TOKEN', 'APPLE_SIGNING_CERTIFICATE_BASE64', 'APPLE_SIGNING_CERTIFICATE_PASSWORD',
    'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD']);
  assert.deepEqual(secrets(windows), ['OD_BETA_DESKTOP_SENTRY_DSN', 'SENTRY_AUTH_TOKEN', 'NEXT_BETA_CERTUM_EMAIL', 'NEXT_BETA_CERTUM_OTP']);
  assert.doesNotMatch(apple, /CERTUM|win32|windows-2025/i);
  assert.doesNotMatch(windows, /APPLE_|darwin|macos-15/i);
  for (const [job, group, operations] of [
    [apple, 'apple', ['rehearsal/mac.mjs cleanup']],
    [windows, 'windows', ['rehearsal/setup.ps1', 'rehearsal/windows.mjs sign', 'rehearsal/verify.ps1']],
  ]) {
    assert.ok(job.includes("    if: github.run_attempt == 1 && needs.draft.outputs." + group + " == 'true'\n"));
    assert.match(job, /environment: next-beta-publish-signing\n/);
    checkReporting(job, true, job === apple);
    for (const op of ['internal/build.mjs', 'rehearsal/label.mjs', ...operations])
      assert.ok(job.includes(op) && job.indexOf(op) < job.indexOf('beta.mjs upload'));
  }
  for (const job of [draft, apple, windows, assemble, publish])
    assert.match(job, /^    if: (?:>-\n      )?github\.run_attempt == 1 && /m);
  assert.equal(workflow.match(/persist-credentials: false/g).length, 5);
  assert.equal(workflow.match(/ref: \$\{\{ github.sha \}\}\s+fetch-depth: 0/g).length, 5);
  const ci = readFileSync(new URL('../../.github/workflows/next-ci.yml', import.meta.url), 'utf8');
  assert.ok(ci.split('\n  next-gate:')[0].includes('run: node --test packaging/release/*.test.mjs'));
});

test('both downstream job conditions allow only intentional skips and require selected signers', () => {
  for (const name of ['assemble', 'publish']) {
    const job = workflow.split('\n  ' + name + ':\n')[1];
    const condition = job.match(/    if: >-\n((?:      .*\n)+)/)[1].trim().replace(/\s+/g, ' ');
    // The explicit status function overrides the default success() on skipped dependencies.
    assert.ok(condition.includes('!cancelled()'));
    function allows(apple, windows, a, w, assembled = 'success', cancelled = false, attempt = 1) {
      const expression = condition.replace('!cancelled()', String(!cancelled) + ' == true')
        .replace('github.run_attempt', String(attempt)).replace('needs.draft.result', 'success')
        .replaceAll('needs.draft.outputs.apple', String(apple)).replaceAll('needs.draft.outputs.windows', String(windows))
        .replaceAll('needs.sign-apple.result', a).replaceAll('needs.sign-windows.result', w)
        .replace('needs.assemble.result', assembled);
      // Only equality, parentheses, AND and OR remain, with the same precedence in Bash.
      assert.match(expression, /^[a-z0-9 '()=&|]+$/);
      const { status } = spawnSync('/bin/bash', ['-c', '[[ ' + expression + ' ]]']);
      assert.ok(status === 0 || status === 1);
      return status === 0;
    }
    assert.ok(allows(true, false, 'success', 'skipped'));
    assert.ok(allows(false, true, 'skipped', 'success'));
    assert.ok(allows(true, true, 'success', 'success'));
    assert.ok(!allows(false, false, 'skipped', 'skipped'));
    assert.ok(!allows(true, true, 'success', 'success', 'success', true));
    assert.ok(!allows(true, true, 'success', 'success', 'success', false, 2));
    for (const result of ['skipped', 'failure', 'cancelled']) {
      assert.ok(!allows(true, true, result, 'success'));
      assert.ok(!allows(true, true, 'success', result));
      if (name === 'publish') assert.ok(!allows(true, true, 'success', 'success', result));
    }
  }
});

test('shared label script updates About without adding a page banner', t => {
  const cwd = temp(t);
  const app = join(cwd, 'out/rehearsal/installer/payload',
    process.platform === 'darwin' ? 'OpenDesign.app/Contents/Resources' : 'resources', 'app');
  mkdirSync(app, { recursive: true });
  const plist = join(app, '../../Info.plist');
  if (process.platform === 'darwin') {
    writeFileSync(join(app, 'package.json'), JSON.stringify({ name: 'opendesign-next-test', version }));
    mkdirSync(join(app, 'distributions'));
    writeFileSync(join(app, 'distributions/opendesign.json'), JSON.stringify({ protocols: ['opendesign-next'] }));
    writeFileSync(plist, '<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>io.open-design.desktop.next.test</string></dict></plist>');
  }
  const file = join(app, 'internal.mjs');
  writeFileSync(file, readFileSync(new URL('../internal/internal.mjs', import.meta.url)));
  const label = fileURLToPath(new URL('../rehearsal/label.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [label], { cwd, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  if (process.platform === 'darwin') {
    assert.match(readFileSync(plist, 'utf8'), /<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>opendesign-next<\/string>/);
  }
  const entry = readFileSync(file, 'utf8');
  assert.ok(entry.includes("const notice = '测试版 · Beta';"));
  assert.match(entry, /setAboutPanelOptions\(\{[^}]*copyright: notice/);
  assert.doesNotMatch(entry, /rehearsal|未签名|unsigned|insertCSS|body::before/i);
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
  assert.equal(gates.length, 5);
  for (const [, gate] of gates) {
    // macOS Bash can treat Node's socketpair as a remote shell and load
    // ~/.bashrc, replacing the fixture-only PATH before it resolves git.
    const run = patch => spawnSync('/bin/bash', ['--norc', '-e', '-c', gate], { cwd, env: {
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
  const first = !fs.existsSync('failed-' + fault);
  if ((first && ['bare-502', 'bare-429'].includes(fault)) || fault === 'bare-404' ||
      (fault === 'bare-post' && method === 'POST')) {
    fs.writeFileSync('failed-' + fault, '');
    console.log('PRIVATE_RESPONSE gh: HTTP 503');
    console.error('gh: HTTP ' + (fault === 'bare-post' ? '502' : fault.slice(5)));
    process.exit(1);
  }
  const list = path.startsWith('releases?') && args.includes('--paginate');
  const transient = first && ((fault === 'page' && list) ||
    (fault === 'download' && path === 'releases/assets/300') || ['network', '429'].includes(fault));
  if (transient || ['404', '502'].includes(fault) || (fault === 'post' && method === 'POST') ||
      (fault === 'patch' && method === 'PATCH')) {
    fs.writeFileSync('failed-' + fault, '');
    if (list) console.log('desktop-next-v1.0.0-beta.10');
    console.log('PRIVATE_RESPONSE');
    console.error(fault === 'network' ? 'Get "https://PRIVATE_URL": connection reset by peer' :
      'gh: PRIVATE_TOKEN https://PRIVATE_URL (HTTP ' + (['404', '429'].includes(fault) ? fault : '502') + ')');
    process.exit(1);
  }
  if (fault === 'api') {
    console.error('PRIVATE_REDIRECT https://PRIVATE_URL/502 gh: HTTP 502'); console.log('gh: HTTP 502'); process.exit(1);
  }
  if (path.endsWith('/deployment-branch-policies')) {
    send({ total_count: 1, branch_policies: [{ type: 'branch', name: fault === 'policy' ? 'next' : 'next-beta-publish' }] });
  } else if (path.startsWith('environments/')) {
    send({ can_admins_bypass: fault === 'bypass', deployment_branch_policy: { custom_branch_policies: true, protected_branches: false },
      protection_rules: [{ type: 'required_reviewers', prevent_self_review: fault !== 'self', reviewers: [{}] }] });
  } else if (path.startsWith('git/matching-refs/')) {
    send(fault === 'tag' ? [{ ref: 'refs/tags/desktop-next-v1.0.0-beta.10' }] : []);
  } else if (path === 'git/ref/tags/desktop-next-v1.0.0-beta.10' && method === 'GET') {
    if (fault === 'missing-tag') process.exit(1);
    const wrong = fault === 'wrong-tag' || (fault === 'moved-tag' && !read().draft);
    send({ ref: 'refs/tags/desktop-next-v1.0.0-beta.10', object: fault.startsWith('annotated')
      ? { type: 'tag', sha: 'c'.repeat(40) }
      : { type: 'commit', sha: wrong ? 'b'.repeat(40) : process.env.GITHUB_SHA } });
  } else if (path === 'git/tags/' + 'c'.repeat(40) && method === 'GET') {
    send({ object: { type: 'commit', sha: fault === 'annotated-wrong' ? 'b'.repeat(40) : process.env.GITHUB_SHA } });
  } else if (path === 'releases/latest') {
    send({ id: fault === 'latest' && !read().draft ? 88 : 77 });
  } else if (path.startsWith('releases?')) {
    if (fault === 'exists') console.log('desktop-next-v1.0.0-beta.10');
  } else if (path === 'releases' && method === 'POST') {
    const input = JSON.parse(fs.readFileSync(0));
    fs.writeFileSync('create-input', JSON.stringify(input));
    const draft = { target_commitish: 'main', ...input, assets: [], id: 88, author: { login: 'github-actions[bot]' } };
    save(draft); send(draft);
  } else if (path === 'releases/88' && method === 'GET') {
    const release = read();
    if (!release.draft && fault === 'public-zip') release.assets[0].name = 'unexpected.zip';
    if (!release.draft && fault === 'public-bytes') fs.writeFileSync('300', 'x'.repeat(release.assets[0].size));
    send(release);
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
    const input = JSON.parse(fs.readFileSync(0));
    fs.writeFileSync('publish-input', JSON.stringify(input));
    const release = { ...read(), ...input };
    if (fault === 'changed-body') release.body = 'changed';
    save(release); send(release);
  } else process.exit(2);
}

function fixture(t, manifest = request) {
  const cwd = temp(t);
  for (const dir of ['packaging/release', 'packaging/rehearsal', 'apps/desktop', 'out/rehearsal/installer'])
    mkdirSync(join(cwd, dir), { recursive: true });
  const put = (path, value) => writeFileSync(join(cwd, path), JSON.stringify(value));
  const read = path => readFileSync(join(cwd, path), 'utf8');
  writeFileSync(join(cwd, 'git'), `#!/bin/sh
test "$1" = show && test "$2" = "$GITHUB_SHA:packaging/release/beta.json" && exec /bin/cat reviewed-beta
test "$1" = show && test "$2" = "$GITHUB_SHA:packaging/release/NOTES.md" && test "$FAULT" != missing-notes && exec /bin/cat reviewed-notes
test "$1" = show && test "$2" = "$GITHUB_SHA:packaging/rehearsal/public.json" && exec /bin/cat reviewed-public
exit 2
`, { mode: 0o700 });
  put('reviewed-beta', manifest);
  writeFileSync(join(cwd, 'reviewed-notes'), notes + '\n');
  writeFileSync(join(cwd, 'packaging/release/NOTES.md'), 'Unreviewed working copy');
  put('reviewed-public', { appleTeamId: 'ABCDE12345', windowsPublisher: 'Example' });
  put('apps/desktop/package.json', { version: '1.0.0-alpha.0', dependencies: {}, devDependencies: { electron: '46.0.0-beta.7' } });
  mkdirSync(join(cwd, 'apps/desktop/node_modules/electron'), { recursive: true });
  put('apps/desktop/node_modules/electron/package.json', { name: 'electron', version: '46.0.0-beta.7' });
  writeFileSync(join(cwd, 'pnpm-lock.yaml'), readFileSync(new URL('../../pnpm-lock.yaml', import.meta.url)));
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
    return result.stderr;
  }
  const outputs = () => Object.fromEntries(read('outputs').trim().split('\n').map(line => line.split(/=(.*)/s)));
  function assemble() {
    run('draft');
    assert.equal(state().draft, true);
    env.DRAFT_ID = outputs().id;
    const jobs = JSON.parse(outputs().matrix).include;
    assert.equal(outputs().apple, String(manifest.platforms.includes('apple')));
    assert.equal(outputs().windows, String(manifest.platforms.includes('windows')));
    assert.ok(jobs.every(file => file.group === 'apple'));
    if (outputs().windows === 'true') jobs.push({ group: 'windows', target: 'win32-x64' });
    for (const file of jobs) {
      run('prepare', file.target);
      assert.equal(JSON.parse(read('apps/desktop/package.json')).version, version);
      put(file.group === 'apple' ? 'out/rehearsal/OpenDesign.dmg' : 'out/rehearsal/installer/OpenDesign-Setup.exe', file.target);
      const payload = 'out/rehearsal/installer/payload/';
      const app = payload + (file.group === 'apple' ? 'OpenDesign.app/Contents/Resources/app' : 'resources/app');
      mkdirSync(join(cwd, app, 'node_modules'), { recursive: true });
      put(app + '/package.json', { version, dependencies: {} });
      writeFileSync(join(cwd, payload, 'runtime'), 'MZ');
      run('upload', file.target);
    }
    env.SIGNED_ARM64 = outputs().arm64;
    env.SIGNED_INTEL = outputs().intel;
    env.SIGNED_WINDOWS = outputs().windows === 'false' ? '' : outputs().windows;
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

for (const reserved of ['1.0.0-beta.999', '1.0.0-beta.1000']) {
  test(reserved + ' cannot create a draft, sign, upload or publish on any platform', t => {
    for (const platforms of [['apple'], ['windows'], ['apple', 'windows']]) {
      const data = { version: reserved, platforms };
      assert.throws(() => plan(data), /never public/);
      const f = fixture(t, data);
      for (const step of ['draft', 'prepare', 'upload', 'assemble', 'publish']) {
        assert.match(f.run(step, 'win32-x64', true), /never public/);
        assert.ok(!existsSync(join(f.cwd, 'calls')));
      }
    }
  });
}

test('empty manifest or missing signer identity fails before any GitHub operation', t => {
  for (const data of [{}, request]) {
    const f = fixture(t, data);
    f.put('reviewed-public', {});
    f.run('draft', '', true);
    assert.ok(!existsSync(join(f.cwd, 'calls')));
  }
});

test('missing or blank committed release notes stop before creating a draft', t => {
  const f = fixture(t);
  assert.match(f.run('draft', '', true, 'missing-notes'), /NOTES\.md/);
  writeFileSync(join(f.cwd, 'reviewed-notes'), ' \n\t');
  assert.match(f.run('draft', '', true), /NOTES\.md/);
  assert.ok(!existsSync(join(f.cwd, 'calls')));
});

test('transient GET failures restart the whole query and discard partial pages', t => {
  for (const fault of ['page', 'network', '429']) {
    const f = fixture(t);
    f.run('draft', '', false, fault);
    const query = fault === 'page' ? /^GET releases\?/gm : /^GET environments\/next-beta-publish-signing$/gm;
    assert.equal(f.read('calls').match(query)?.length, 2);
    assert.equal(f.state().draft, true);
  }
});

for (const status of [502, 429]) {
  test('bare gh HTTP ' + status + ' retries a GET', t => {
    const f = fixture(t);
    f.run('draft', '', false, 'bare-' + status);
    assert.equal(f.read('calls').match(/^GET environments\/next-beta-publish-signing$/gm)?.length, 2);
  });
}

test('bare gh HTTP 404 fails a GET once with its status', t => {
  const f = fixture(t);
  assert.equal(f.run('draft', '', true, 'bare-404').trim(), 'GET environments failed (HTTP 404)');
  assert.equal(f.read('calls').trim().split('\n').length, 1);
});

test('bare gh HTTP 502 never retries a POST', t => {
  const f = fixture(t);
  assert.equal(f.run('draft', '', true, 'bare-post').trim(), 'POST releases failed (HTTP 502)');
  assert.equal(f.read('calls').match(/POST/g).length, 1);
});

test('GET retries stop after three attempts and permanent errors fail immediately', t => {
  for (const [fault, count] of [['502', 3], ['404', 1], ['api', 1]]) {
    const f = fixture(t);
    const error = f.run('draft', '', true, fault);
    assert.equal(f.read('calls').trim().split('\n').length, count);
    assert.equal(error.trim(), 'GET environments failed' + (fault === 'api' ? '' : ' (HTTP ' + fault + ')'));
  }
});

test('a failed asset upload never repeats the POST or prints the upload URL', t => {
  const f = fixture(t, { version, platforms: ['windows'] });
  f.run('draft');
  f.env.DRAFT_ID = '88';
  f.put('out/rehearsal/installer/OpenDesign-Setup.exe', 'win32-x64');
  assert.equal(f.run('upload', 'win32-x64', true, 'post').trim(), 'POST release assets failed (HTTP 502)');
  assert.equal(f.read('calls').match(/POST releases\/88\/assets/g).length, 1);
});

test('POST and PATCH fail once on 502 and asset retries discard partial bytes', t => {
  const f = fixture(t, { version, platforms: ['windows'] });
  assert.equal(f.run('draft', '', true, 'post').trim(), 'POST releases failed (HTTP 502)');
  assert.equal(f.read('calls').match(/POST/g).length, 1);
  f.assemble();
  assert.equal(f.run('publish', '', true, 'patch').trim(), 'PATCH releases failed (HTTP 502)');
  assert.equal(f.read('calls').match(/PATCH/g).length, 1);
  const before = f.read('calls').length;
  f.run('publish', '', false, 'download');
  assert.equal(f.read('calls').slice(before).match(/GET releases\/assets\/300/g).length, 3);
});

test('no draft on duplicate tag/release, bad protection or CLI error', t => {
  const f = fixture(t);
  for (const fault of ['tag', 'exists', 'bypass', 'self', 'policy', 'api']) f.run('draft', '', true, fault);
  assert.doesNotMatch(f.read('calls'), /POST|PATCH/);
});

for (const platforms of [['apple'], ['windows'], ['apple', 'windows']]) {
  test('verified draft to non-latest prerelease for ' + platforms, t => {
    const f = fixture(t, { version, platforms });
    if (platforms.length === 1) f.put('reviewed-public', platforms[0] === 'apple'
      ? { appleTeamId: 'ABCDE12345' } : { windowsPublisher: 'Example' });
    f.assemble();
    const draft = f.state();
    assert.equal(draft.draft, true);
    if (platforms.includes('apple')) {
      for (const file of draft.assets.slice(0, 2)) {
        assert.ok(f.read('summary').includes(file.digest.slice(7) + '  ' + file.name));
      }
      assert.doesNotMatch(f.read(f.env.SUMS_ID), /zip/);
    }
    assert.deepEqual(draft.assets.map(a => a.name), [...plan({ version, platforms }).files.map(f => f.name), 'SHA256SUMS']);
    assert.equal(f.read(f.env.SUMS_ID), draft.assets.slice(0, -1).map(a => a.digest.slice(7) + '  ' + a.name + '\n').join(''));
    assert.doesNotMatch(f.read('calls'), /PATCH/);
    f.run('publish');
    const release = f.state();
    assert.equal(release.draft, false);
    assert.equal(release.tag_name, tag);
    assert.equal(release.target_commitish, 'main');
    for (const path of ['create-input', 'publish-input'])
      assert.ok(!Object.hasOwn(JSON.parse(f.read(path)), 'target_commitish'));
    assert.equal(draft.body, notes + '\n\nOpenDesign desktop beta · ' + sha + ' · run 42');
    assert.equal(release.body, draft.body);
    assert.equal(release.prerelease, true);
    assert.equal(release.make_latest, 'false');
    f.run('publish', '', true);
    assert.equal(f.read('calls').match(/PATCH/g).length, 1);
  });
}

test('publish requires the exact pre-existing tag and follows an annotated tag before and after PATCH', t => {
  const f = fixture(t, { version, platforms: ['windows'] });
  f.assemble();
  for (const fault of ['missing-tag', 'wrong-tag', 'annotated-wrong']) f.run('publish', '', true, fault);
  assert.doesNotMatch(f.read('calls'), /PATCH/);
  const before = f.read('calls').length;
  f.run('publish', '', false, 'annotated');
  const calls = f.read('calls').slice(before).split('\n').filter(line => /git\/|PATCH/.test(line));
  const verify = ['GET git/ref/tags/' + tag, 'GET git/tags/' + 'c'.repeat(40)];
  assert.deepEqual(calls, [...verify, 'PATCH releases/88', ...verify]);
});

test('detect changed tag or release notes after publication', t => {
  for (const fault of ['moved-tag', 'changed-body']) {
    const f = fixture(t, { version, platforms: ['windows'] });
    f.assemble();
    f.run('publish', '', true, fault);
    assert.equal(f.state().draft, false);
  }
});

test('refuse changed draft, unknown assets, swapped bytes or lost approval', t => {
  const f = fixture(t, { version, platforms: ['windows'] });
  f.assemble();
  const draft = f.state();
  f.run('upload', 'win32-x64', true);
  f.run('prepare', 'darwin-arm64', true);
  for (const patch of [{ draft: false }, { tag_name: 'v1' }, { body: draft.body.replace(sha, 'b'.repeat(40)) },
    { body: draft.body.replace(notes, 'Edited notes') },
    { body: 'other run' }, { assets: [...draft.assets, { name: 'latest.yml' }] }, { assets: draft.assets.slice(1) },
    ...[{ size: 1 }, { id: 99 }, { digest: 'sha256:' + 'b'.repeat(64) }].map(change =>
      ({ assets: [{ ...draft.assets[0], ...change }, draft.assets[1]] }))]) {
    f.put('state', { ...draft, ...patch });
    f.run('publish', '', true);
  }
  f.put('state', draft);
  f.run('publish', '', true, 'self');
  for (const id of [f.env.SUMS_ID, '300']) {
    writeFileSync(join(f.cwd, id), 'x'.repeat(f.read(id).length));
    f.run('publish', '', true);
  }
  assert.doesNotMatch(f.read('calls'), /PATCH/);
});

test('read only committed inputs, report missing signing outputs and detect a moved Latest', t => {
  const f = fixture(t, { version, platforms: ['windows'] });
  f.put('packaging/release/beta.json', {});
  f.put('packaging/rehearsal/public.json', {});
  f.assemble();
  const evidence = f.env.SIGNED_WINDOWS;
  f.env.SIGNED_WINDOWS = '';
  assert.match(f.run('publish', '', true), /Missing signing output for win32-x64/);
  assert.doesNotMatch(f.read('calls'), /PATCH/);
  f.env.SIGNED_WINDOWS = evidence;
  assert.match(f.run('publish', '', true, 'latest'), /Latest release ID changed after publication/);
  assert.equal(f.read('calls').match(/GET releases\/latest/g).length, 2);
  assert.equal(f.state().draft, false);
});

for (const fault of ['public-zip', 'public-bytes']) {
  test('fresh public readback rejects ' + fault, t => {
    const f = fixture(t, { version, platforms: ['apple'] });
    f.assemble();
    assert.match(f.run('publish', '', true, fault), /asset/);
    assert.equal(f.state().draft, false);
  });
}

test('historic releases cannot be signed or attested retroactively', t => {
  for (const n of [1, 2, 3, 4]) {
    const f = fixture(t, { ...request, version: '1.0.0-beta.' + n });
    assert.match(f.run('draft', '', true), /historic betas/);
    assert(!existsSync(join(f.cwd, 'calls')));
  }
});

// Keep the real validators and reader. Only the transport sees the fake gh state.
function anonymousFetch(commit) {
  globalThis.fetch = async (url, init) => {
    if (init.credentials !== 'omit' || init.headers.Authorization || Object.keys(init.headers).length !== 1) throw Error();
    const { readFileSync } = await import('node:fs');
    const state = JSON.parse(readFileSync('state'));
    if (url.pathname.includes('/git/ref/')) return Response.json({ object: { type: 'commit', sha: commit } });
    if (url.pathname.includes('/releases/tags/')) return Response.json(state);
    const asset = state.assets.find(a => url.pathname.endsWith('/' + a.name));
    return new Response(readFileSync(String(asset.id)));
  };
}

for (const platforms of [['apple'], ['windows'], request.platforms]) {
  test('published signing records stage only approved public subjects for ' + platforms, t => {
    const manifest = { version, platforms };
    const f = fixture(t, manifest);
    f.put('packaging/release/beta.json', manifest);
    f.assemble();
    f.run('publish');
    const published = f.read('state');
    const calls = f.read('calls');
    const env = { ...f.env, GH_TOKEN: '', GITHUB_OUTPUT: join(f.cwd, 'proof-output') };
    const prepare = patch => spawnSync(process.execPath, ['--import', 'data:text/javascript,' +
      encodeURIComponent('(' + anonymousFetch.toString() + ')(' + JSON.stringify(sha) + ')'), join(script, '../proof.mjs')],
    { cwd: f.cwd, env: { ...env, ...patch }, encoding: 'utf8' });
    const files = plan(manifest).files;
    for (const file of files) {
      const key = 'SIGNED_' + file.slot.toUpperCase();
      for (const missing of ['', JSON.stringify({ ...JSON.parse(env[key]), inventory: '' })]) {
        assert.equal(prepare({ [key]: missing }).status, 1);
        assert(!existsSync(join(f.cwd, 'subjects')));
      }
    }
    const ok = prepare();
    assert.equal(ok.status, 0, ok.stderr);
    const matrix = files.map(({ os, target, name, slot }) => ({ os, target, name, hash: JSON.parse(env['SIGNED_' + slot.toUpperCase()]).hash }));
    assert.equal(f.read('proof-output'), 'matrix=' + JSON.stringify({ include: matrix }) + '\n' +
      files.map(file => file.slot + '=true\n').join(''));
    for (const asset of f.state().assets) assert.equal(f.read('subjects/' + asset.name), f.read(String(asset.id)));
    for (const { slot, target } of files) {
      const bom = JSON.parse(f.read(slot + '.cdx.json'));
      assert.match(bom.serialNumber, /^urn:uuid:/);
      assert.equal(bom.metadata.component.properties[0].value, target);
      assert.equal(bom.metadata.component.hashes[0].content, JSON.parse(env['SIGNED_' + slot.toUpperCase()]).hash);
    }
    assert.equal(f.read('state'), published);
    assert.equal(f.read('calls'), calls);
  });
}

test('publication cannot authorize updates when proofs fail or the reusable workflow skips', t => {
  const [, proof, gate] = workflow.split(/\n  (?:proof|public-check):\n/);
  assert.match(proof, /needs: \[draft, sign-apple, sign-windows, assemble, publish\]/);
  assert.match(proof, /uses: .\/.github\/workflows\/next-beta-proof.yml/);
  assert.match(proof, /contents: read\n      attestations: write\n      id-token: write/);
  assert.doesNotMatch(proof + gate, /continue-on-error|secrets|contents: write/);
  for (const job of [proof, gate])
    assert.match(job, /if: github.run_attempt == 1 && !cancelled\(\) && needs.publish.result == 'success'/);
  assert.match(gate, /needs: \[publish, proof\]/);
  assert.match(gate, /needs.proof.result/);
  assert.match(gate, /needs.proof.outputs.verified/);
  const cwd = temp(t);
  for (const [RESULT, VERIFIED, status] of [['success', 'true', 0], ['failure', 'true', 1],
    ['skipped', '', 1], ['cancelled', '', 1], ['success', '', 1]]) {
    const result = spawnSync('/bin/bash', ['--norc', '-e', '-c', gate.split('run: |\n')[1]], {
      cwd, env: { PATH: cwd, RESULT, VERIFIED, GITHUB_STEP_SUMMARY: join(cwd, 'summary') }, encoding: 'utf8',
    });
    assert.equal(result.status, status);
    if (status) assert.match(result.stdout, /::error::.*Freeze update feeds/);
  }
});

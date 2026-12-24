import assert from 'node:assert/strict';
import { test } from 'node:test';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { notarize } from './mac.mjs';
import { inventory } from "../internal/inventory.mjs";
import { signer, build, prepare, main, uninstall, setup, offset } from './windows.mjs';

function temp(t) {
  const root = mkdtempSync(join(tmpdir(), 'fake-tools-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

test('fixed rehearsal branch, approved next SHA, read-only, sealed uploads only', () => {
  const yaml = readFileSync(new URL('../../.github/workflows/next-signing.yml', import.meta.url), 'utf8');
  assert.match(yaml, /\non:\n  push:\n    branches: \[next-beta-rehearsal\]\n\npermissions:\n  contents: read\n\nconcurrency:/);
  assert.ok(yaml.includes("github.repository == 'nexu-io/open-design' && github.event_name == 'push' && !github.event.deleted && github.ref == 'refs/heads/next-beta-rehearsal'"));
  assert.match(yaml, /sign:\n    needs: preflight/);
  assert.match(yaml, /environment: \$\{\{ matrix.environment \}\}/);
  assert.doesNotMatch(yaml.split('  preflight:')[0], /environment:|secrets\./);
  assert.doesNotMatch(yaml, /vars\.(?!NEXT_BETA_REQUEST_SIGNING)/);
  assert.ok(yaml.indexOf('windows.mjs prepare') < yaml.indexOf('secrets.NEXT_BETA_CERTUM_EMAIL'));
  assert.ok(yaml.includes('ref: refs/heads/next'));
  assert.ok(yaml.includes('test "$(git rev-parse HEAD)" = "$GITHUB_SHA"'));
  assert.ok(yaml.includes('path: ${{ matrix.artifact }}.cms'));
  assert.equal(yaml.match(/secrets\.NEXT_BETA_/g).length, 8);
  assert.doesNotMatch(yaml, /secrets\.(?!NEXT_BETA_)/);
  assert.equal(yaml.match(/\buses:/g).length, 8);
  assert.equal(yaml.match(/uses: [\w/-]+@[a-f0-9]{40}/g).length, 8);
  assert.equal(yaml.match(/-aes-256-gcm -keyid/g).length, 2);
  assert.doesNotMatch(yaml, /: write|pull_request|workflow_dispatch|actions\/cache|GITHUB_ENV/);
});

for (const outcome of ['Accepted', 'Invalid', 'bad staple', 'bad signature']) {
  test('Apple tools ' + outcome, t => {
    const root = temp(t);
    const env = { RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'macOS', RUNNER_TEMP: root,
      APPLE_ID: 'fake', APPLE_TEAM_ID: 'TEAM', APPLE_APP_SPECIFIC_PASSWORD: 'fake',
      APPLE_SIGNING_CERTIFICATE_BASE64: 'ZmFrZQ==', APPLE_SIGNING_CERTIFICATE_PASSWORD: 'fake' };
    const calls = [];
    const run = (tool, args, options) => {
      assert.equal(options.env.APPLE_ID, undefined);
      calls.push(args[0]);
      if (args[0] === 'find-identity') return { status: 0, stdout: 'A'.repeat(40) + ' "Developer ID Application: Fake (TEAM)"' };
      if (args[0] === 'notarytool') return { status: 0, stdout: JSON.stringify({ status: outcome === 'Invalid' ? outcome : 'Accepted' }) };
      if ((args[1] === 'validate' && outcome === 'bad staple') || (args[0] === '--verify' && outcome === 'bad signature'))
        return { status: 1, stderr: 'private diagnostic' };
      return { status: 0 };
    };
    const invoke = () => notarize('Beta.app', 'beta.zip', env, run, (app, sign) => sign(app));
    if (outcome === 'Accepted') {
      invoke();
      assert.deepEqual(calls.slice(-6), ['notarytool', 'stapler', 'stapler', '--assess', '-c', 'delete-keychain']);
    } else {
      assert.throws(invoke, /failed|rejected/);
      assert.ok(calls.filter(arg => arg === '-c').length < 2);
    }
    assert.equal(calls.at(-1), 'delete-keychain');
    assert.deepEqual(readdirSync(root), []);
  });
}

const windows = root => ({ RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'Windows', RUNNER_TEMP: root,
  SESSION: 'od-sign-' + 'a'.repeat(32), CERTUM_EMAIL: 'fake', CERTUM_OTP: 'fake', COMPILER: 'makensis', SIGNTOOL: 'verify' });

test('rotate only on TSA failure and keep diagnostics private', t => {
  const root = temp(t);
  const env = windows(root);
  const urls = [];
  const sign = signer(env, (tool, args, options) => {
    if (tool === 'verify') {
      assert.deepEqual(args.slice(0, 4), ['verify', '/pa', '/all', '/tw']);
      return { status: 0 };
    }
    assert.equal(options.env.CERTUM_OTP, 'fake');
    for (const key of ['TEMP', 'TMP', 'HOME', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'XDG_CACHE_HOME', 'XDG_RUNTIME_DIR']) {
      assert.equal(options.env[key], join(root, env.SESSION, key));
      writeFileSync(join(options.env[key], 'session.json'), 'fake');
    }
    urls.push(args[1]);
    if (urls.length === 1) return { status: 1, stderr: 'Error: signing failed\n\nCaused by:\n    0: timestamping file' };
    mkdirSync(args[5], { recursive: true });
    writeFileSync(join(args[5], basename(args[6])), 'signed');
    return { status: 0 };
  }, () => {});
  sign(join(root, 'beta.exe'));
  assert.equal(env.CERTUM_OTP, undefined);
  assert.equal(readFileSync(join(root, 'beta.exe'), 'utf8'), 'signed');
  assert.equal(new Set(urls).size, 2);
  let attempts = 0;
  const fail = signer(windows(root), () => {
    attempts++;
    return { status: 1, stderr: 'login failed: private diagnostic timestamping' };
  });
  assert.throws(() => fail('beta.exe'), { message: 'Certum signing failed' });
  assert.equal(attempts, 1);
  assert.throws(() => signer({ ...windows(root), CERTUM_OTP: '' }), /configuration/);
});

for (const missing of [main, uninstall, setup, 'elevate.exe', 'test.dll', 'addon.node', null]) {
  test('NSIS must sign and verify every target, invalid=' + missing, t => {
    const root = temp(t);
    mkdirSync(join(root, 'payload'));
    for (const name of [main, 'test.dll', 'elevate.exe', 'vendor.dll', 'addon.node'])
      writeFileSync(join(root, 'payload', name), 'original');
    const signed = [];
    writeFileSync(join(root, 'files.json'), JSON.stringify(inventory(join(root, 'payload'))));
    prepare(root, 'compiler', (tool, args) => {
      if (tool !== 'compiler') writeFileSync(join(root, uninstall), 'uninstaller');
      else if (!args.includes('/DGENERATE')) writeFileSync(join(root, setup), 'stub');
      return { status: 0 };
    });
    const run = (tool, args) => {
      if (tool === 'verify') {
        const path = args.at(-1);
        if (basename(path) === 'vendor.dll') return { status: 0 };
        return { status: path.includes('od-sign-') && basename(path) !== missing ? 0 : 1 };
      }
      if (basename(tool) === 'ssign.exe') {
        mkdirSync(args[5], { recursive: true });
        signed.push(basename(args[6]));
        if (basename(args[6]) === setup) {
          const bytes = readFileSync(args[6]);
          const entries = JSON.parse(readFileSync(join(root, 'identity.json'))).files;
          let pos = offset;
          for (const file of [...entries, uninstall]) {
            const size = bytes.readInt32LE(pos);
            assert.equal(bytes.toString('utf8', pos + 4, pos + 4 + size), file === 'vendor.dll' ? 'original' : 'signed');
            pos += 4 + size;
          }
          assert.equal(pos, bytes.length);
        }
        writeFileSync(join(args[5], basename(args[6])), 'signed');
      }
      return { status: 0 };
    };
    const env = windows(root);
    const invoke = () => build(root, env, signer(env, run), run);
    if (missing) assert.throws(invoke, /verification failed/);
    else {
      invoke();
      assert.deepEqual(signed.sort(), [main, setup, uninstall, 'elevate.exe', 'test.dll', 'addon.node'].sort());
    }
  });
}

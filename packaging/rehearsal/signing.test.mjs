import { checkReporting } from '../rehearsal/reporting-workflow.mjs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { cpSync, symlinkSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { signBundle } from '../internal/adhoc.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { checkPublic, requireProtection, selectPlatform, checkSelectedEnvironment } from './environment.mjs';
import { cleanup, notarize } from './mac.mjs';
import { inventory } from "../internal/inventory.mjs";
import { signer, build, prepare, main, uninstall, setup, offset, receipt } from './windows.mjs';

function temp(t) {
  const root = mkdtempSync(join(tmpdir(), 'fake-tools-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

// Compare source text consistently on LF and CRLF checkouts. Keep fixture bytes intact.
const source = file => readFileSync(new URL(file, import.meta.url), 'utf8').replaceAll('\r\n', '\n');

test('fixed rehearsal branch, approved next SHA, read-only, sealed uploads only', () => {
  const yaml = source('../../.github/workflows/next-signing.yml');
  assert.match(yaml, /\non:\n  push:\n    branches: \[next-beta-rehearsal\]\n\npermissions:\n  contents: read\n\nconcurrency:/);
  assert.ok(yaml.includes("github.repository == 'nexu-io/open-design' && github.event_name == 'push' && !github.event.deleted && github.ref == 'refs/heads/next-beta-rehearsal'"));
  const [preflight, dry, apple, windows] = yaml.split(/\n  (?:dry-run|apple|windows):\n/);
  assert.doesNotMatch(preflight + dry, /environment:|secrets\./);
  assert.deepEqual([...yaml.matchAll(/vars\.(\w+)/g)].map(match => match[1]), [
    'NEXT_BETA_REQUEST_SIGNING', ...Array(2).fill(['OD_TEST_DESKTOP_REPORTING', 'SENTRY_ORG', 'SENTRY_PROJECT']).flat(),
  ]);
  assert.ok(preflight.includes('REQUEST: ${{ vars.NEXT_BETA_REQUEST_SIGNING }}'));
  assert.ok(preflight.includes('platform: ${{ steps.select.outputs.platform }}'));
  assert.ok(preflight.includes('environment.mjs preflight "$REQUEST"'));
  assert.match(dry, /^    needs: preflight\n    if: needs.preflight.outputs.platform == 'none'\n/);
  for (const [job, platform, environment] of [[apple, 'apple', 'next-beta-apple'], [windows, 'windows', 'next-beta-certum']]) {
    assert.ok(job.startsWith("    needs: preflight\n    if: needs.preflight.outputs.platform == '" + platform +
      "'\n    environment: " + environment + "\n"));
    assert.ok(job.includes('environment.mjs prepare ' + platform));
    assert.ok(job.includes('environment.mjs check-recipient ' + platform));
    assert.ok(job.includes('test "$GITHUB_RUN_ATTEMPT" = 1'));
    checkReporting(job, false, job === apple);
  }
  assert.doesNotMatch(apple, /CERTUM|next-beta-certum|windows-2025/);
  assert.doesNotMatch(windows, /APPLE_|next-beta-apple|macos-15/);
  assert.match(apple, /- name: Developer ID, notarization and Gatekeeper\n        if: runner.os == 'macOS'\n        env:\n(?:          .*\n){6}        run: node packaging\/rehearsal\/mac.mjs\n/);
  assert.ok(apple.includes('path: out/rehearsal/OpenDesign.zip.cms'));
  assert.ok(windows.includes('path: out/rehearsal/installer/OpenDesign-Setup.exe.cms'));
  assert.ok(yaml.indexOf('windows.mjs prepare') < yaml.indexOf('secrets.NEXT_BETA_CERTUM_EMAIL'));
  assert.ok(yaml.includes('run-name: OpenDesign rehearsal — review ${{ github.sha }}'));
  assert.equal(yaml.match(/ref: \$\{\{ github.sha \}\}\s+fetch-depth: 0/g).length, 4);
  assert.ok(yaml.includes('test "$(git rev-parse HEAD)" = "$GITHUB_SHA"'));
  assert.deepEqual([...yaml.matchAll(/secrets\.(\w+)/g)].map(match => match[1]), [
    'OD_TEST_DESKTOP_SENTRY_DSN', 'SENTRY_AUTH_TOKEN',
    'APPLE_SIGNING_CERTIFICATE_BASE64', 'APPLE_SIGNING_CERTIFICATE_PASSWORD',
    'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD',
    'OD_TEST_DESKTOP_SENTRY_DSN', 'SENTRY_AUTH_TOKEN', 'NEXT_BETA_CERTUM_EMAIL', 'NEXT_BETA_CERTUM_OTP',
  ]);
  assert.ok(yaml.includes('WINDOWS_SIGNER: ssign'));
  assert.equal(yaml.match(/WINDOWS_PUBLISHER: \$\{\{ steps.reviewed.outputs.publisher \}\}/g).length, 2);
  assert.ok(yaml.includes('APPLE_TEAM_ID: ${{ steps.reviewed.outputs.team }}'));
  assert.ok(yaml.includes('environment.mjs check-recipient'));
  assert.ok(yaml.includes('GH_TOKEN: ${{ github.token }}'));
  assert.equal(yaml.match(/\buses:/g).length, 12);
  assert.equal(yaml.match(/uses: [\w/-]+@[a-f0-9]{40}/g).length, 12);
  assert.equal(yaml.match(/-aes-256-gcm -keyid/g).length, 4);
  assert.doesNotMatch(yaml, /: write|pull_request|workflow_dispatch|actions\/cache|GITHUB_ENV/);
});

const system = '/Library/Keychains/System.keychain';
const login = '/Users/Test User/Library/Keychains/login.keychain-db';
const original = '    "' + login + '"\n';
const submission = '12345678-1234-1234-1234-123456789abc';
const intermediates = {
  'DeveloperIDCA.cer': '7AFC9D01A62F03A2DE9637936D4AFE68090D2DE18D03F29C88CFB0B1BA63587F',
  'DeveloperIDG2CA.cer': 'F16CD3C54C7F83CEA4BF1A3E6A0819C8AAA8E4A1528FD144715F350643D2DF3A',
};

test('only the Apple PKI Developer ID G1 and G2 public intermediates are bundled', () => {
  for (const [file, digest] of Object.entries(intermediates)) {
    const bytes = readFileSync(join(import.meta.dirname, file));
    const cert = new X509Certificate(bytes);
    assert.deepEqual(bytes, cert.raw);
    assert.equal(cert.fingerprint256.replaceAll(':', ''), digest);
    assert.equal(cert.ca, true);
    assert.match(cert.issuer, /CN=Apple Root CA/);
    assert.match(cert.subject, /CN=Developer ID Certification Authority/);
  }
});

const mac = root => ({ MAC_SESSION: 'od-mac-' + 'a'.repeat(32), RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'macOS',
  RUNNER_TEMP: root, HOME: '/Users/Test User', APPLE_ID: 'private@example.org', APPLE_TEAM_ID: 'TEAM',
  APPLE_APP_SPECIFIC_PASSWORD: 'test-app-pass', APPLE_SIGNING_CERTIFICATE_BASE64: 'ZmFrZQ==',
  APPLE_SIGNING_CERTIFICATE_PASSWORD: 'test-cert-pass' });

for (const outcome of ['Accepted', 'Invalid', 'bad staple', 'bad signature', 'bad spctl', 'wrong identity',
  'no identity', 'two identities', 'wrong final team']) {
  test('Apple tools ' + outcome, t => {
    const root = temp(t);
    const env = mac(root);
    const calls = [];
    const lists = [];
    const imports = [];
    const run = (tool, args, options) => {
      assert.equal(options.env.APPLE_ID, undefined);
      assert.equal(options.env.HOME, env.HOME);
      calls.push(args[0]);
      if (args[0] === 'set-keychain-settings')
        assert.deepEqual(args, ['set-keychain-settings', join(root, env.MAC_SESSION, 'temp.keychain-db')]);
      if (args[0] === 'list-keychains') {
        lists.push(args);
        return { status: 0, stdout: original };
      }
      if (args[0] === 'import') imports.push(basename(args[1]));
      if (args[0] === 'find-certificate') return { status: 0, stdout: '' };
      if (args[0] === 'find-identity') {
        assert.equal(existsSync(join(options.env.TMPDIR, 'developer.p12')), false);
        const team = outcome === 'wrong identity' ? 'OTHER' : 'TEAM';
        const line = 'A'.repeat(40) + ' "Developer ID Application: Fake (' + team + ')"\n';
        return { status: 0, stdout: line.repeat(outcome === 'no identity' ? 0 : outcome === 'two identities' ? 2 : 1) };
      }
      if (args[0] === '--force') {
        assert.deepEqual(args.slice(5, 9), ['--timestamp', '--options', 'runtime', '--entitlements']);
        assert.equal(basename(args[9]), 'jit.plist');
      }
      if (args[0] === '--verify') {
        assert.deepEqual(args.slice(1, 5), ['--deep', '--strict', '-R', '=anchor apple generic and certificate leaf[subject.OU] = "TEAM"']);
        if (outcome === 'wrong final team' && calls.includes('stapler')) return { status: 1 };
      }
      if (args[0] === '-c') assert.deepEqual(args.slice(1, 4), ['-k', '--sequesterRsrc', '--keepParent']);
      if (args[0] === '--assess' && outcome === 'bad spctl') return { status: 1, stderr: 'assessment rejected' };
      if (args[0] === 'notarytool') {
        if (args[1] === 'log') {
          assert.equal(args[2], submission);
          return { status: 0, stdout: JSON.stringify({ issues: [{ path: 'Beta.app', message: 'Missing timestamp' }],
            private: 'unfiltered metadata' }) };
        }
        assert.ok(args.includes('--no-s3-acceleration'));
        return { status: 0, stdout: JSON.stringify({ id: submission, status: outcome === 'Invalid' ? outcome : 'Accepted' }) };
      }
      if ((args[1] === 'validate' && outcome === 'bad staple') || (args[0] === '--verify' && outcome === 'bad signature'))
        return { status: 1, stderr: 'invalid ticket or signature' };
      return { status: 0 };
    };
    const invoke = () => notarize('Beta.app', 'beta.zip', env, run, (app, sign) => sign(app));
    if (outcome === 'Accepted') {
      invoke();
      assert.equal(calls.filter(arg => arg === '--verify').length, 2);
      assert.ok(!calls.includes('15'));
      assert.deepEqual(calls.slice(-8), ['notarytool', 'stapler', 'stapler', '--verify', '--assess', '-c', 'list-keychains', 'delete-keychain']);
    } else {
      const expected = {
        Invalid: new RegExp('rejected: Invalid, submission ' + submission + ' Beta.app Missing timestamp$'),
        'bad signature': /codesign failed \(exit 1\): invalid ticket or signature/,
        'bad staple': /stapler failed \(exit 1\): invalid ticket or signature/,
        'bad spctl': /spctl failed \(exit 1\): assessment rejected/,
      };
      assert.throws(invoke, expected[outcome] ?? /failed|Unexpected Developer ID/);
      assert.ok(calls.filter(arg => arg === '-c').length < 2);
    }
    assert.deepEqual(calls.slice(0, 4), ['list-keychains', 'create-keychain', 'set-keychain-settings', 'unlock-keychain']);
    assert.deepEqual(imports, ['developer.p12', ...Object.keys(intermediates)]);
    assert.ok(calls.lastIndexOf('import') < calls.indexOf('list-keychains', 1));
    assert.ok(calls.indexOf('list-keychains', 1) < calls.indexOf('find-identity'));
    assert.deepEqual(lists, [
      ['list-keychains', '-d', 'user'],
      ['list-keychains', '-d', 'user', '-s', join(root, env.MAC_SESSION, 'temp.keychain-db'), login, system],
      ['list-keychains', '-d', 'user', '-s', login],
    ]);
    assert.equal(calls.at(-1), 'delete-keychain');
    assert.deepEqual(readdirSync(root), []);
  });
}

function fakeApple(override) {
  return (tool, args, options) => {
    const result = override(tool, args, options);
    if (result) return result;
    if (args[0] === 'list-keychains') return { status: 0, stdout: original };
    if (args[0] === 'find-identity') return { status: 0, stdout: 'A'.repeat(40) + ' "Developer ID Application: Fake (TEAM)"' };
    if (args[0] === 'notarytool') return { status: 0, stdout: JSON.stringify({ status: 'Accepted', id: submission }) };
    return { status: 0, stdout: '' };
  };
}

test('first codesign failure retains the reason, scrubs stderr and restores the exact search list', t => {
  const env = mac(temp(t));
  const lists = [];
  let generated;
  const run = fakeApple((tool, args) => {
    if (args[0] === 'create-keychain') generated = args[2];
    if (args[0] === 'list-keychains') {
      lists.push(args);
      return { status: 0, stdout: original + '    "' + system + '"\n' };
    }
    if (tool === '/usr/bin/codesign') return { status: 1, stderr: [
      'unable to build chain to self-signed root', 'errSecInternalComponent', env.APPLE_ID,
      env.APPLE_SIGNING_CERTIFICATE_PASSWORD, env.APPLE_APP_SPECIFIC_PASSWORD, generated,
      env.APPLE_SIGNING_CERTIFICATE_BASE64, 'someone@example.org', 'Bearer sensitive',
      'Developer ID Application: Private Name (TEAM)', '-----BEGIN CERTIFICATE-----', 'secretpart', '-----END CERTIFICATE-----',
      'https://example.org/signed-link', 'a useful message '.repeat(250), 'end marker',
    ].join('\n') };
  });
  assert.throws(() => notarize('Beta.app', 'beta.zip', env, run, (app, sign) => sign(app)), error => {
    assert.match(error.message, /codesign failed \(exit 1\): unable to build chain to self-signed root errSecInternalComponent/);
    assert.doesNotMatch(error.message, /example|test-app|test-cert|ZmFrZQ|sensitive|Private Name|CERTIFICATE|secretpart|signed-link|end marker/);
    assert.ok(!error.message.includes(generated) && error.message.length < 1650);
    return true;
  });
  assert.deepEqual(lists[1].slice(5), [login, system]);
  assert.deepEqual(lists.at(-1), ['list-keychains', '-d', 'user', '-s', login, system]);
  assert.deepEqual(readdirSync(env.RUNNER_TEMP), []);
});

for (const failure of ['import', 'submit', 'log']) {
  test('no arguments or raw diagnostics from ' + failure, t => {
    const env = mac(temp(t));
    const run = fakeApple((tool, args) => {
      if (args[0] === failure || args[1] === failure) {
        return { status: 12, stdout: 'confidential', stderr: args.join(' ') + ' confidential' };
      }
      if (args[1] === 'submit') return { status: 1, stdout: JSON.stringify({ status: 'Invalid', id: submission }) };
    });
    const expected = failure === 'log' ? 'Notarization rejected: Invalid, submission ' + submission + ' (notarytool failed (exit 12))'
      : failure === 'import' ? 'security failed (exit 12)' : 'notarytool failed (exit 12): [redacted]';
    assert.throws(() => notarize('Beta.app', 'beta.zip', env, run, (app, sign) => sign(app)), { message: expected });
    assert.deepEqual(readdirSync(env.RUNNER_TEMP), []);
  });
}

for (const marker of ['abortedUpload', 'deadlineExceeded', 'ECONNRESET', 'ETIMEDOUT', 'network connection was lost']) {
  test('retry transient upload failures only, then accept: ' + marker, t => {
    const env = mac(temp(t));
    const waits = [];
    let attempts = 0;
    const run = fakeApple((tool, args) => {
      if (tool === '/bin/sleep') waits.push(args);
      if (args[1] !== 'submit') return;
      assert.ok(args.includes('--no-s3-acceleration'));
      if (++attempts === 1) return { status: 1, stderr: marker };
      if (attempts === 2) return { status: 1, stdout: marker };
    });
    notarize('Beta.app', 'beta.zip', env, run, (app, sign) => sign(app));
    assert.equal(attempts, 3);
    assert.deepEqual(waits, [['15'], ['15']]);
  });
}

for (const [reason, limit] of [['abortedUpload', 3], ['HTTP status code: 401', 1], ['Agreement required', 1]]) {
  test('bound notary retries and sanitize non-JSON errors: ' + reason, t => {
    const env = mac(temp(t));
    const waits = [];
    let attempts = 0;
    const run = fakeApple((tool, args) => {
      if (tool === '/bin/sleep') waits.push(args);
      if (args[1] !== 'submit') return;
      attempts++;
      const message = reason.includes('401') ? reason + '. Incorrect Apple ID or password.' : reason;
      const output = [message, args.join(' '), env.APPLE_ID, env.APPLE_APP_SPECIFIC_PASSWORD,
        'https://example.org/signed-link', 'Bearer sensitive'].join('\n');
      return reason === 'Agreement required' ? { status: 1, stdout: output } : { status: 1, stderr: output };
    });
    assert.throws(() => notarize('Beta.app', 'beta.zip', env, run, (app, sign) => sign(app)), error => {
      assert.ok(error.message.includes(reason));
      assert.doesNotMatch(error.message, /--apple-id|--password|--team-id|example|test-app|signed-link|sensitive/);
      return true;
    });
    assert.equal(attempts, limit);
    assert.deepEqual(waits, Array(limit - 1).fill(['15']));
    assert.deepEqual(readdirSync(env.RUNNER_TEMP), []);
  });
}

test('Apple process errors override exit codes without losing notary submission tracking', t => {
  for (const step of ['codesign', 'Accepted', 'Invalid']) {
    for (const status of [0, 16]) {
      const env = mac(temp(t));
      const calls = [];
      const run = fakeApple((tool, args) => {
        const error = Object.assign(Error('private arguments'), { code: 'ETIMEDOUT' });
        if (step === 'codesign' && tool === '/usr/bin/codesign') return { status, error };
        if (args[0] !== 'notarytool') return;
        calls.push(args[1]);
        if (args[1] === 'submit') return { status, error, stdout: JSON.stringify({ status: step, id: submission }) };
        return { status: 0, stdout: '{"issues":[]}' };
      });
      assert.throws(() => notarize('Beta.app', 'beta.zip', env, run, (app, sign) => sign(app)), error => {
        assert.notEqual(error.status, 16);
        assert.doesNotMatch(error.message, /private arguments/);
        if (step !== 'codesign') assert.ok(error.message.includes(submission));
        return true;
      });
      assert.deepEqual(calls, step === 'codesign' ? [] : step === 'Invalid' ? ['submit', 'log'] : ['submit']);
    }
  }
});

test('a rejected submission is never resubmitted even with a transient warning', t => {
  const env = mac(temp(t));
  const calls = [];
  const run = fakeApple((tool, args) => {
    if (args[0] !== 'notarytool') return;
    calls.push(args[1]);
    if (args[1] === 'submit') return { status: 1, stdout: JSON.stringify({ status: 'Invalid', id: submission }), stderr: 'ETIMEDOUT' };
    return { status: 0, stdout: '{"issues":[]}' };
  });
  assert.throws(() => notarize('Beta.app', 'beta.zip', env, run, (app, sign) => sign(app)), /Notarization rejected: Invalid/);
  assert.deepEqual(calls, ['submit', 'log']);
});

test('stapler preserves stdout errors alongside stderr after the last ticket retry', t => {
  const env = mac(temp(t));
  const waits = [];
  let attempts = 0;
  const run = fakeApple((tool, args) => {
    if (tool === '/bin/sleep') waits.push(args);
    if (args[1] !== 'staple') return;
    attempts++;
    return { status: 65, stderr: 'warning\n' + env.APPLE_ID, stdout: 'Record not found. Error 65.\n' + env.APPLE_APP_SPECIFIC_PASSWORD };
  });
  assert.throws(() => notarize('Beta.app', 'beta.zip', env, run, (app, sign) => sign(app)), {
    message: 'stapler failed (exit 65): warning [redacted] Record not found. Error 65. [redacted]',
  });
  assert.equal(attempts, 7);
  assert.deepEqual(waits, Array(6).fill(['15']));
  assert.deepEqual(readdirSync(env.RUNNER_TEMP), []);
});

test('a cancelled tool restores an initially empty search list and removes the session', t => {
  const env = mac(temp(t));
  const calls = [];
  const run = fakeApple((tool, args) => {
    calls.push(args);
    if (args[0] === 'list-keychains') return { status: 0, stdout: '' };
    if (args[0] === 'create-keychain') assert.equal(readFileSync(join(env.RUNNER_TEMP, env.MAC_SESSION, 'search-list.txt'), 'utf8'), '');
    if (args[0] === '--force') return { status: null, signal: 'SIGTERM' };
  });
  assert.throws(() => notarize('Beta.app', 'beta.zip', { ...env, RUNNER_ENVIRONMENT: 'self-hosted' }, run), /hosted macOS/);
  assert.deepEqual(calls, []);
  assert.throws(() => notarize('Beta.app', 'beta.zip', env, run, (app, sign) => sign(app)), /codesign failed/);
  assert.deepEqual(calls.at(-2), ['list-keychains', '-d', 'user', '-s']);
  assert.equal(calls.at(-1)[0], 'delete-keychain');
  assert.deepEqual(readdirSync(env.RUNNER_TEMP), []);
});

test('a failed restore keeps the private snapshot for the separate cleanup retry', t => {
  const env = mac(temp(t));
  const dir = join(env.RUNNER_TEMP, env.MAC_SESSION);
  const run = fakeApple((tool, args) => {
    if (args[0] === 'list-keychains' && args[4] === login) return { status: 2, stderr: 'confidential' };
    if (args[0] === 'import') return { status: 1 };
  });
  assert.throws(() => notarize('Beta.app', 'beta.zip', env, run), { message: 'security failed (exit 2)' });
  assert.deepEqual(readdirSync(dir), ['search-list.txt']);
  const restored = [];
  cleanup(env, fakeApple((tool, args) => { restored.push(args); }));
  assert.deepEqual(restored, [['list-keychains', '-d', 'user', '-s', login]]);
  assert.deepEqual(readdirSync(env.RUNNER_TEMP), []);
});

test('avoid duplicate imports, sign unmarked Mach-O and Helper apps before parent, retry ticket propagation', t => {
  const root = temp(t);
  const env = mac(root);
  const app = join(root, 'Beta.app');
  const helper = join(app, 'Contents/Frameworks/Test Helper.app');
  const resources = join(app, 'Contents/Resources');
  const native = join(resources, 'native');
  mkdirSync(helper, { recursive: true });
  mkdirSync(resources, { recursive: true });
  writeFileSync(native, Buffer.from('cffaedfe', 'hex'), { mode: 0o600 });
  const imports = [];
  const signatures = [];
  let attempts = 0, waits = 0;
  const run = fakeApple((tool, args) => {
    if (args[0] === 'find-certificate') return { status: 0, stdout: 'SHA-256 hash: ' + intermediates['DeveloperIDG2CA.cer'] + '\n' };
    if (args[0] === 'import') imports.push(basename(args[1]));
    if (tool === '/usr/bin/file') return { status: 0, stdout: 'Mach-O 64-bit bundle arm64' };
    if (args[0] === '--force') signatures.push([args.at(-1), args.includes('--entitlements')]);
    if (args[1] === 'staple') return { status: ++attempts < 7 ? 1 : 0 };
    if (tool === '/bin/sleep') waits++;
  });
  notarize(app, 'beta.zip', env, run);
  assert.deepEqual(imports, ['developer.p12', 'DeveloperIDCA.cer']);
  assert.deepEqual(signatures, [[native, false], [helper, true], [app, true]]);
  assert.equal(attempts, 7);
  assert.equal(waits, 6);
});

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
    if (!existsSync(new URL('../internal/icons/icon.ico', import.meta.url)))
      assert.throws(() => prepare(root, 'compiler'), /Missing packaging\/internal\/icons\/icon.ico/);
    prepare(root, 'compiler', (tool, args) => {
      if (tool.endsWith('csc.exe')) writeFileSync(join(root, 'link.dll'), 'MZfixture');
      else if (tool !== 'compiler') writeFileSync(join(root, uninstall), 'uninstaller');
      else if (!args.includes('/DGENERATE')) writeFileSync(join(root, setup), 'stub');
      return { status: 0 };
    }, { fixture: true });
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
          const length = bytes.readInt32LE(pos);
          assert.deepEqual(bytes.subarray(pos + 4), readFileSync(join(root, receipt)));
          assert.equal(pos + 4 + length, bytes.length);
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

test('nested helpers and frameworks retain the supplied signer inside out', t => {
  const app = join(temp(t), 'Example.app');
  const framework = join(app, 'Frameworks', 'Example.framework');
  const helper = join(framework, 'Helpers', 'Example Helper.app');
  mkdirSync(helper, { recursive: true });
  const calls = [];
  signBundle(app, file => calls.push(file));
  assert.deepEqual(calls, [helper, framework, app]);
});

test('independent Mac cleanup restores the interrupted session before disposing of credentials', t => {
  const root = temp(t);
  const { MAC_SESSION, RUNNER_TEMP, RUNNER_ENVIRONMENT, RUNNER_OS, HOME } = mac(root);
  const env = { MAC_SESSION, RUNNER_TEMP, RUNNER_ENVIRONMENT, RUNNER_OS, HOME };
  const dir = join(root, env.MAC_SESSION);
  mkdirSync(dir);
  for (const name of ['developer.p12', 'temp.keychain-db']) writeFileSync(join(dir, name), 'fake');
  writeFileSync(join(dir, 'search-list.txt'), original + '  "' + system + '"\n');
  const called = [];
  assert.throws(() => cleanup({ ...env, RUNNER_ENVIRONMENT: 'self-hosted' }, fakeApple(() => {})), /hosted macOS/);
  cleanup(env, (tool, args) => {
    assert.equal(tool, '/usr/bin/security');
    called.push(args);
    return { status: 0 };
  });
  assert.deepEqual(called, [['list-keychains', '-d', 'user', '-s', login, system], ['delete-keychain', join(dir, 'temp.keychain-db')]]);
  assert.deepEqual(readdirSync(root), []);
  assert.throws(() => cleanup({ ...env, MAC_SESSION: '..' }), /Invalid Mac session/);
});

test('both environments require independent reviewers and only the exact branch', () => {
  const policy = { total_count: 1, branch_policies: [{ type: 'branch', name: 'next-beta-rehearsal' }] };
  const approval = { type: 'required_reviewers', reviewers: [{}], prevent_self_review: true };
  const info = { can_admins_bypass: false, protection_rules: [approval], deployment_branch_policy: { custom_branch_policies: true, protected_branches: false } };
  requireProtection(info, policy);
  for (const can_admins_bypass of [true, undefined, null])
    assert.throws(() => requireProtection({ ...info, can_admins_bypass }, policy));
  for (const override of [{ reviewers: [] }, { prevent_self_review: false }, { type: 'wait_timer' }])
    assert.throws(() => requireProtection({ ...info, protection_rules: [{ ...approval, ...override }] }, policy));
  for (const invalid of [{}, { ...policy, total_count: 2 }, { ...policy, branch_policies: [{ type: 'tag', name: 'next-beta-rehearsal' }] },
    { ...policy, branch_policies: [{ type: 'branch', name: '*' }] }]) assert.throws(() => requireProtection(info, invalid));
  assert.throws(() => requireProtection({}, policy));
});

test('signed builds show the Beta notice only in About', t => {
  const cwd = temp(t);
  const app = join(cwd, 'out/rehearsal/installer/payload',
    process.platform === 'darwin' ? 'OpenDesign.app/Contents/Resources' : 'resources', 'app');
  mkdirSync(app, { recursive: true });
  const file = join(app, 'internal.mjs');
  cpSync(new URL('../internal/internal.mjs', import.meta.url), file);
  writeFileSync(join(app, 'package.json'), JSON.stringify({ version: '1.0.0-beta.2' }));
  execFileSync(process.execPath, [join(import.meta.dirname, 'label.mjs')], { cwd });
  const entry = readFileSync(file, 'utf8');
  assert.ok(entry.includes("const notice = '测试版 · Beta';"));
  assert.match(entry, /app\.setAboutPanelOptions\(\{[^}]*copyright: notice/);
  assert.doesNotMatch(entry, /insertCSS|body::before/);
  assert.doesNotMatch(entry, /Signing rehearsal|未签名|unsigned/i);
});

test('runner, session cleanup and approval gates cannot be dropped', () => {
  const yaml = source('../../.github/workflows/next-signing.yml');
  assert.match(yaml, /cancel-in-progress: false/);
  assert.equal(yaml.match(/test "\$RUNNER_ENVIRONMENT" = github-hosted/g).length, 4);
  assert.match(yaml, /always\(\) && runner.os == 'Windows'[^]*?Remove-Item -LiteralPath .*SESSION/);
  assert.match(yaml, /always\(\) && runner.os == 'macOS'[^]*?mac.mjs cleanup/);
  assert.match(yaml, /environment.mjs preflight/);
  assert.ok(source('environment.mjs').includes('reviewedConfig(platform);\n      checkSelectedEnvironment(platform, read);'));
  assert.ok(source('environment.mjs').includes('const platform = selectPlatform(request);'));
  assert.doesNotMatch(source('environment.mjs'), /\/variables\//);
  assert.ok(source('environment.mjs').includes('HEAD:packaging/rehearsal/public.json'));
  assert.doesNotMatch(source('environment.mjs'), /process\.env(?!\.(GH_TOKEN|GITHUB_OUTPUT)\b)/);
});

test('official Windows downloads are pinned before extraction and the session is private', () => {
  const script = source('setup.ps1');
  assert.doesNotMatch(script, /choco|winget/i);
  assert.equal(script.match(/Invoke-WebRequest/g).length, 1);
  assert.match(script, /curl\.exe -fL .* -o \$archive 'https:\/\/downloads\.sourceforge\.net/);
  assert.match(script, /if \(\$LASTEXITCODE -ne 0\) \{ throw 'NSIS download failed'/);
  for (const [file, hash] of [
    ['zip', '3f0b435fc705d3ab9009633abb7ea08f8975decafcf36d704c0f0a12efc461e7'],
    ['archive', 'c7d27f780ddb6cffb4730138cd1591e841f4b7edb155856901cdf5f214394fa1'],
  ]) {
    const download = script.indexOf((file === 'archive' ? '-o $' : '-OutFile $') + file);
    const check = script.indexOf("(Get-FileHash -Algorithm SHA256 $" + file + ").Hash -ne '" + hash + "'");
    const extract = script.indexOf('Expand-Archive $' + file);
    assert.ok(download > 0 && download < check && check < extract && script.slice(check, extract).includes('throw'));
  }
  for (const guard of ['SetAccessRuleProtection($true, $false)', 'Set-Acl -LiteralPath', 'AreAccessRulesProtected',
    '$rules.Count -ne 1', 'IdentityReference -ne $sid', 'Microsoft Corporation', 'CN='])
    assert.ok(script.includes(guard), guard);
});

test('installer and installed-file checks require signer, TSA, inventory and real uninstall exit', () => {
  assert.ok(source('beta.nsi').includes('StrCmp $INSTDIR "${ROOT}" +2\n  Abort'));
  assert.ok(source('beta.nsi').includes('Icon "${APP_ICON}"'));
  assert.ok(source('beta.nsi').includes('UninstallIcon "${APP_ICON}"'));
  assert.ok(source('windows.mjs').includes("'/DAPP_ICON=' + icon"));
  const ps = source('verify.ps1');
  assert.doesNotMatch(ps, /function Confirm-Signature[^\n]*\{\s*return/);
  for (const guard of ['verify /pa /all', 'Get-AuthenticodeSignature', 'SignerCertificate', 'TimeStamperCertificate',
    '$cert.Issuer -notlike \'*Certum*\'', "Confirm-Publisher ($cert.GetNameInfo('SimpleName', $false)) $env:WINDOWS_PUBLISHER", '$script:thumbprint -ne $cert.Thumbprint',
    '$tsa.Count -ne 1', "$tsa[0] -cnotin 'Asseco Data Systems S.A.', 'DigiCert, Inc.', 'Sectigo Limited'",
    'Confirm-Signature $setup', 'Confirm-Signature $uninstall', 'Confirm-Inventory $stage $root',
    "'.node', '.ocx', '.sys'", 'vendorCert.Subject', 'vendorCert.Issuer', 'vendorCert.Thumbprint',
    'Copy-Item -LiteralPath $uninstall', '"/S _?=$root" -PassThru -Wait', '$proc.ExitCode -ne 0', 'Test-Path -LiteralPath $root'])
    assert.ok(ps.includes(guard), guard);
});

test('preflight and sign reject reruns and revisions outside next, but allow a reviewed ancestor', t => {
  const cwd = temp(t);
  const git = (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim();
  git('init', '-q');
  function commit(label) {
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
      '-c', 'commit.gpgsign=false', 'commit', '-q', '--allow-empty', '-m', label);
    return git('rev-parse', 'HEAD');
  }
  const base = commit('base');
  const tip = commit('tip');
  git('update-ref', 'refs/remotes/origin/next', tip);
  const other = commit('outside');
  const yaml = source('../../.github/workflows/next-signing.yml');
  const gates = [...yaml.matchAll(/Require first attempt and reviewed next history\n +shell: bash\n +run: \|\n((?: {10}[^\n]+\n)+)/g)];
  assert.equal(gates.length, 4);
  for (const [, script] of gates) {
    function check(sha, attempt) {
      return spawnSync('bash', ['-ec', script], { cwd,
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot, GITHUB_SHA: sha, GITHUB_RUN_ATTEMPT: attempt } }).status;
    }
    assert.equal(check(other, '1'), 1);
    git('checkout', '-q', '--detach', base);
    assert.equal(check(base, '1'), 0);
    assert.equal(check(tip, '1'), 1);
    assert.equal(check(base, '2'), 1);
    git('checkout', '-q', '--detach', other);
  }
});

test('reviewed public pins cannot be supplied by fallback secrets or a replacement recipient', () => {
  // Generate ephemeral test identities. No private key is persisted or printed.
  const cert = () => execFileSync('openssl', ['req', '-new', '-x509', '-newkey', 'rsa:3072',
    '-nodes', '-keyout', process.platform === 'win32' ? 'NUL' : '/dev/null',
    '-days', '1', '-subj', '/CN=fixture'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const recipientCertificate = cert();
  const pins = { recipientCertificate, recipientSha256: new X509Certificate(recipientCertificate).fingerprint256,
    appleTeamId: 'EXAMPLE123', windowsPublisher: 'Fixture Publisher' };
  const replacement = cert();
  for (const [platform, field, unused] of [['apple', 'appleTeamId', 'windowsPublisher'], ['windows', 'windowsPublisher', 'appleTeamId']]) {
    const only = { ...pins, [unused]: '' };
    assert.equal(checkPublic(only, platform)[field], pins[field]);
    assert.equal(checkPublic(pins, platform)[unused], undefined);
    for (const required of ['recipientCertificate', 'recipientSha256', field])
      assert.throws(() => checkPublic({ ...only, [required]: '' }, platform), new RegExp(required));
    assert.throws(() => checkPublic({ ...only, recipientCertificate: replacement }, platform), /mismatch/);
  }
  assert.throws(() => checkPublic({ ...pins, appleTeamId: 'bad' }, 'apple'), /appleTeamId/);
  assert.throws(() => checkPublic({ ...pins, windowsPublisher: '*CN=Fixture*' }, 'windows'), /SimpleName/);
  assert.throws(() => checkPublic(pins, 'both'), /Unexpected signing platform/);
  const fallback = {
    BETA_RECIPIENT_CERT: recipientCertificate, BETA_RECIPIENT_SHA256: pins.recipientSha256,
    WINDOWS_PUBLISHER: pins.windowsPublisher, NEXT_BETA_APPLE_TEAM_ID: pins.appleTeamId,
  };
  const probe = "import { checkPublic } from './packaging/rehearsal/environment.mjs'; checkPublic({}, 'apple');";
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', probe], {
    cwd: new URL('../../', import.meta.url), env: { ...fallback, SystemRoot: process.env.SystemRoot }, encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Missing packaging\/rehearsal\/public.json fields/);
});

test('only exact selectors request one protected environment', () => {
  const info = { can_admins_bypass: false,
    protection_rules: [{ type: 'required_reviewers', reviewers: [{}], prevent_self_review: true }],
    deployment_branch_policy: { custom_branch_policies: true, protected_branches: false } };
  const policies = { total_count: 1, branch_policies: [{ type: 'branch', name: 'next-beta-rehearsal' }] };
  for (const value of [undefined, '', 'true', 'both', 'Apple', 'WINDOWS', 'apple ', ' windows', 'none', 'apple\nwindows']) {
    assert.equal(selectPlatform(value), 'none');
    checkSelectedEnvironment(value, () => assert.fail('Unselected environment was queried'));
  }
  for (const [value, expected] of [['apple', 'next-beta-apple'], ['windows', 'next-beta-certum']]) {
    assert.equal(selectPlatform(value), value);
    const calls = [];
    checkSelectedEnvironment(value, (name, suffix = '') => {
      calls.push(name + suffix);
      return suffix ? policies : info;
    });
    assert.deepEqual(calls, [expected, expected + '/deployment-branch-policies']);
    assert.throws(() => checkSelectedEnvironment(value, () => ({})), /independent approval/);
  }
});

for (const fault of ['', 'busy once', 'create', 'attach', 'layout', 'detach', 'convert', 'sign', 'submit', 'staple',
  'validate', 'verify', 'assess', 'mount', 'shortcut', 'version', 'arch', 'app bytes', 'unmount']) {
  test('beta disk image gates: ' + (fault || 'success'), { skip: process.platform === 'win32' }, t => {
    const root = temp(t);
    const env = mac(root);
    const app = join(root, 'OpenDesign.app');
    const version = '1.0.0-beta.10';
    const image = join(root, 'OpenDesign.dmg');
    mkdirSync(join(app, 'Contents/Resources/app'), { recursive: true });
    writeFileSync(join(app, 'Contents/Resources/app/package.json'), JSON.stringify({ name: 'opendesign-next-test', version }));
    const events = [];
    const run = (path, args) => {
      const tool = basename(path);
      const target = args.at(-1);
      const ok = stdout => ({ status: 0, stdout });
      const gate = step => {
        events.push(step);
        return step === fault ? { status: 1 } : ok('');
      };
      if (args[0] === 'list-keychains') return ok(original);
      if (args[0] === 'find-identity') return ok('A'.repeat(40) + ' "Developer ID Application: Fake (TEAM)"');
      if (args[0] === 'notarytool') {
        if (args[2] === image && gate('submit').status) return { status: 1 };
        return ok('{"status":"Accepted"}');
      }
      if (tool === 'ditto' && args[0] === '-c') events.push('submission');
      if (tool === 'hdiutil') {
        if (args[0] === 'attach') {
          const mount = args.at(-2);
          mkdirSync(mount);
          if (target === image) {
            cpSync(app, join(mount, 'OpenDesign.app'), { recursive: true });
            if (fault === 'app bytes') writeFileSync(join(mount, 'OpenDesign.app/extra'), 'changed');
            symlinkSync(fault === 'shortcut' ? '/' : '/Applications', join(mount, 'Applications'));
            writeFileSync(join(mount, '.DS_Store'), 'layout');
            return gate('mount');
          }
        }
        if (args[0] === 'detach') {
          if (fault === 'busy once' && !events.includes('busy')) {
            events.push('busy');
            return { status: 16 };
          }
          rmSync(target, { recursive: true });
          return gate(events.includes('mount') ? 'unmount' : 'detach');
        }
        return gate(args[0]);
      }
      if (tool === 'sleep') {
        assert.equal(path, '/bin/sleep');
        assert.deepEqual(args, ['1']);
        return gate('wait');
      }
      if (tool === 'osascript') return gate('layout');
      if (tool === 'plutil') return ok(fault === 'version' ? '2.0.0' : '1.0.0');
      if (tool === 'lipo') return ok(fault === 'arch' ? 'arm64' : 'x86_64');
      if (target === image) {
        if (tool === 'codesign') return gate(args[0] === '--force' ? 'sign' : 'verify');
        if (tool === 'spctl') return gate('assess');
        if (args[0] === 'stapler') return gate(args[1]);
      }
      return ok('');
    };
    const invoke = () => notarize(app, join(root, 'update.zip'), env, run, (path, sign) => sign(path),
      { image, version, arch: 'x64' });
    if (fault && fault !== 'busy once') assert.throws(invoke, /failed|Wrong DMG|must match|shortcut/);
    else {
      invoke();
      assert.deepEqual(events, ['submission', 'create', 'attach', 'layout',
        ...(fault === 'busy once' ? ['busy', 'wait'] : []), 'detach', 'convert', 'sign', 'submit',
        'staple', 'validate', 'verify', 'assess', 'mount', 'unmount']);
    }
    if (events.includes('layout')) assert.ok(events.includes('detach'));
    if (events.includes('mount') && fault !== 'mount') assert.ok(events.includes('unmount'));
    assert.ok(!existsSync(join(root, env.MAC_SESSION)));
  });
}

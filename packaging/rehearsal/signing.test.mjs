import assert from 'node:assert/strict';
import { test } from 'node:test';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { signBundle } from '../internal/adhoc.mjs';
import { execFileSync, spawnSync } from 'node:child_process';
import { X509Certificate } from 'node:crypto';
import { checkPublic, requireProtection, selectPlatform, checkSelectedEnvironment } from './environment.mjs';
import { cleanup, notarize } from './mac.mjs';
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
  const [preflight, dry, apple, windows] = yaml.split(/\n  (?:dry-run|apple|windows):\n/);
  assert.doesNotMatch(preflight + dry, /environment:|secrets\./);
  assert.equal(yaml.match(/vars\./g).length, 1);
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
    assert.equal(job.split('      - name: ').filter(step => step.includes('secrets.')).length, 1);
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
    'APPLE_SIGNING_CERTIFICATE_BASE64', 'APPLE_SIGNING_CERTIFICATE_PASSWORD',
    'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'NEXT_BETA_CERTUM_EMAIL', 'NEXT_BETA_CERTUM_OTP',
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

for (const outcome of ['Accepted', 'Invalid', 'bad staple', 'bad signature', 'bad spctl', 'wrong identity',
  'no identity', 'two identities', 'wrong final team']) {
  test('Apple tools ' + outcome, t => {
    const root = temp(t);
    const env = { MAC_SESSION: 'od-mac-' + 'a'.repeat(32), RUNNER_ENVIRONMENT: 'github-hosted', RUNNER_OS: 'macOS', RUNNER_TEMP: root,
      APPLE_ID: 'fake', APPLE_TEAM_ID: 'TEAM', APPLE_APP_SPECIFIC_PASSWORD: 'fake',
      APPLE_SIGNING_CERTIFICATE_BASE64: 'ZmFrZQ==', APPLE_SIGNING_CERTIFICATE_PASSWORD: 'fake' };
    const calls = [];
    const run = (tool, args, options) => {
      assert.equal(options.env.APPLE_ID, undefined);
      calls.push(args[0]);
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
        assert.deepEqual(args.slice(1, 5), ['--deep', '--strict', '-R', 'anchor apple generic and certificate leaf[subject.OU] = "TEAM"']);
        if (outcome === 'wrong final team' && calls.includes('stapler')) return { status: 1 };
      }
      if (args[0] === '--assess' && outcome === 'bad spctl') return { status: 1 };
      if (args[0] === 'notarytool') return { status: 0, stdout: JSON.stringify({ status: outcome === 'Invalid' ? outcome : 'Accepted' }) };
      if ((args[1] === 'validate' && outcome === 'bad staple') || (args[0] === '--verify' && outcome === 'bad signature'))
        return { status: 1, stderr: 'private diagnostic' };
      return { status: 0 };
    };
    const invoke = () => notarize('Beta.app', 'beta.zip', env, run, (app, sign) => sign(app));
    if (outcome === 'Accepted') {
      invoke();
      assert.deepEqual(calls.slice(-7), ['notarytool', 'stapler', 'stapler', '--verify', '--assess', '-c', 'delete-keychain']);
    } else {
      assert.throws(invoke, /failed|rejected|Unexpected Developer ID/);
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
    if (!existsSync(new URL('../internal/icons/icon.ico', import.meta.url)))
      assert.throws(() => prepare(root, 'compiler'), /Missing packaging\/internal\/icons\/icon.ico/);
    prepare(root, 'compiler', (tool, args) => {
      if (tool !== 'compiler') writeFileSync(join(root, uninstall), 'uninstaller');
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

test('nested helpers and frameworks retain the supplied signer inside out', t => {
  const app = join(temp(t), 'Example.app');
  const framework = join(app, 'Frameworks', 'Example.framework');
  const helper = join(framework, 'Helpers', 'Example Helper.app');
  mkdirSync(helper, { recursive: true });
  const calls = [];
  signBundle(app, file => calls.push(file));
  assert.deepEqual(calls, [helper, framework, app]);
});

test('independent Mac cleanup removes an interrupted import', t => {
  const root = temp(t);
  const env = { MAC_SESSION: 'od-mac-' + 'b'.repeat(32), RUNNER_TEMP: root };
  const dir = join(root, env.MAC_SESSION);
  mkdirSync(dir);
  for (const name of ['developer.p12', 'temp.keychain-db']) writeFileSync(join(dir, name), 'fake');
  let called = false;
  cleanup(env, (tool, args) => {
    assert.equal(tool, '/usr/bin/security');
    assert.deepEqual(args, ['delete-keychain', join(dir, 'temp.keychain-db')]);
    called = true;
    return { status: 0 };
  });
  assert.ok(called);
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

const source = file => readFileSync(new URL(file, import.meta.url), 'utf8');

test('signed About panel and window banner share the Beta notice', t => {
  const cwd = temp(t);
  const app = join(cwd, 'out/rehearsal/installer/payload',
    process.platform === 'darwin' ? 'OpenDesign.app/Contents/Resources' : 'resources', 'app');
  mkdirSync(app, { recursive: true });
  const file = join(app, 'internal.mjs');
  writeFileSync(file, source('../internal/internal.mjs'));
  execFileSync(process.execPath, [join(import.meta.dirname, 'label.mjs')], { cwd });
  const entry = readFileSync(file, 'utf8');
  assert.ok(entry.includes("const notice = '测试版 · Beta';"));
  assert.match(entry, /app\.setAboutPanelOptions\(\{[^}]*copyright: notice/);
  assert.ok(entry.includes("JSON.stringify(displayName + ' · ' + notice)"));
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

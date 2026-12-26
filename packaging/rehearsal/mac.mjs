import { displayName } from '../../apps/desktop/src/next-identity.ts';
import { spawnSync } from 'node:child_process';
import { randomBytes, X509Certificate } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildDmg } from './dmg.mjs';
import { signBundle } from '../internal/adhoc.mjs';
import { inventory } from '../internal/inventory.mjs';

const list = ['list-keychains', '-d', 'user'];
const snapshot = 'search-list.txt';

function keychains(output) {
  return output.split('\n').filter(line => line.trim()).map(line => {
    const match = /^\s*"(\/[^"\0\r\n]+)"\s*$/.exec(line);
    if (!match) throw Error('Invalid keychain search list');
    return match[1];
  });
}

function diagnostic(text, secrets) {
  for (const value of secrets) text = text.replaceAll(value, '[redacted]');
  return text.slice(0, 8192).replace(/-----BEGIN [^-]+-----[\s\S]*?(?:-----END [^-]+-----|$)/g, '[redacted]')
    .replace(/Developer ID Application: [^"\r\n]+/g, 'Developer ID Application: [redacted]')
    .replace(/https?:\/\/\S+|\S+@\S+|[A-Za-z0-9+/_=-]{48,}/gi, '[redacted]')
    .replace(/^.*(?:password|token|authorization|apple[-_ ]?id|bearer|private key|api[-_ ]?key).*$/gim,
      line => line.match(/\bHTTP status code: \d{3}\b/i)?.[0] ?? '[redacted]')
    .replace(/[\x00-\x1f\x7f]+/g, ' ').trim().slice(0, 1600);
}

function tools(env, run, secrets) {
  return (tool, ...args) => {
    const name = tool === 'xcrun' ? args[0] : tool;
    const bin = tool === 'spctl' ? '/usr/sbin/' : tool === 'sleep' ? '/bin/' : '/usr/bin/';
    let result;
    try {
      result = run(bin + tool, args, {
        env: { HOME: env.HOME, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: sessionPath(env) },
        encoding: 'utf8', timeout: 1200000,
      });
    } catch { throw Error(name + ' failed to start'); }
    if (name === 'notarytool' && args[1] === 'submit') return result;
    if (result.error) throw Error(name + ' failed to run');
    if (result.status !== 0) {
      const detail = name === 'stapler'
        ? diagnostic([result.stderr, result.stdout].filter(Boolean).join('\n'), secrets)
        : ['codesign', 'spctl'].includes(name) ? diagnostic(result.stderr || '', secrets) : '';
      const error = Error(name + ' failed (exit ' + result.status + ')' + (detail ? ': ' + detail : ''));
      error.status = result.status;
      throw error;
    }
    return result.stdout;
  };
}

function submit(bundle, credentials, checked, secrets) {
  const transient = /abortedUpload|deadlineExceeded|network connection was lost|ECONNRESET|ETIMEDOUT/i;
  let status, id;
  for (let attempt = 1; ; attempt++) {
    const result = checked('xcrun', 'notarytool', 'submit', bundle, ...credentials,
      '--wait', '--output-format', 'json', '--no-s3-acceleration');
    const failure = result.status === 0 ? 'Invalid notarization result' : 'notarytool failed (exit ' + result.status + ')';
    let response;
    try { response = JSON.parse(result.stdout); } catch { /* Upload failures can be plain text. */ }
    status = response?.status;
    id = response?.id;
    const known = typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
    if (['Invalid', 'Rejected'].includes(status) && known) break;
    if (result.error) throw Error('notarytool failed to run' + (known ? ', submission ' + id : ''));
    if (status === 'Accepted' && result.status === 0) return;
    // Never resubmit a known submission or retry a cancelled process.
    if (!id && !status && result.status > 0 && attempt < 3 &&
        (transient.test(result.stderr) || transient.test(result.stdout))) {
      checked('sleep', '15');
      continue;
    }
    const detail = response === undefined ? diagnostic(result.stderr || result.stdout || '', secrets) : '';
    throw Error(failure + (detail ? ': ' + detail : ''));
  }
  const reason = 'Notarization rejected: ' + status + ', submission ' + id;
  let issues;
  try {
    const log = checked('xcrun', 'notarytool', 'log', id, ...credentials);
    issues = JSON.parse(log)?.issues;
  } catch (error) {
    throw Error(reason + ' (' + (error instanceof SyntaxError ? 'invalid log' : error.message) + ')');
  }
  // The full report can include URLs and certificate information.
  const detail = Array.isArray(issues) ? issues.slice(0, 5).map(issue =>
    [issue?.path, issue?.message].filter(value => typeof value === 'string').join(' ')).join(' | ') : '';
  throw Error(reason + ' ' + diagnostic(detail, secrets));
}

function signMacBundle(app, sign, checked) {
  // The ad hoc walker covers executables and common library extensions. Catch
  // unmarked Mach-O files before it seals their enclosing bundles as well.
  for (const file of Object.keys(inventory(app, true))) {
    const path = join(app, file);
    if (file.endsWith('/Electron Framework') || /\.(dylib|so|node)$/.test(file) || (statSync(path).mode & 0o111)) continue;
    if (checked('file', '-b', path).startsWith('Mach-O')) sign(path);
  }
  signBundle(app, sign);
}

export function notarize(app, archive, env, run = spawnSync, walk = signMacBundle, dmg) {
  const { APPLE_SIGNING_CERTIFICATE_BASE64: p12, APPLE_SIGNING_CERTIFICATE_PASSWORD: pass,
    APPLE_ID: id, APPLE_APP_SPECIFIC_PASSWORD: password, APPLE_TEAM_ID: team } = env;
  if (![p12, pass, id, password, team].every(value => value?.trim())) throw Error('Missing Apple configuration');
  const dir = sessionPath(env);
  mkdirSync(dir, { mode: 0o700 });
  const chain = join(dir, 'temp.keychain-db');
  const cert = join(dir, 'developer.p12');
  const key = randomBytes(32).toString('hex');
  const bundle = join(dir, 'submission.zip');
  const secrets = [p12, pass, id, password, key];
  const checked = tools(env, run, secrets);
  const zip = path => checked('ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', app, path);
  let created = false;
  try {
    // create-keychain itself can change the search list. Persist it first so
    // the always() step can restore it even if this process is killed.
    const original = checked('security', ...list);
    const paths = keychains(original);
    writeFileSync(join(dir, snapshot + '.tmp'), original, { mode: 0o600 });
    renameSync(join(dir, snapshot + '.tmp'), join(dir, snapshot));
    writeFileSync(cert, Buffer.from(p12, 'base64'), { mode: 0o600 });
    checked('security', 'create-keychain', '-p', key, chain);
    created = true;
    checked('security', 'set-keychain-settings', chain);
    checked('security', 'unlock-keychain', '-p', key, chain);
    checked('security', 'import', cert, '-k', chain, '-P', pass, '-T', '/usr/bin/codesign');
    rmSync(cert, { force: true });
    // A PKCS#12 can already contain its issuer. Never import a duplicate or
    // install trust settings. Both public intermediates come from Apple PKI.
    const installed = checked('security', 'find-certificate', '-a', '-Z', chain);
    for (const name of ['DeveloperIDCA.cer', 'DeveloperIDG2CA.cer']) {
      const file = join(import.meta.dirname, name);
      const digest = new X509Certificate(readFileSync(file)).fingerprint256.replaceAll(':', '');
      if (!installed.includes('SHA-256 hash: ' + digest)) checked('security', 'import', file, '-k', chain);
    }
    checked('security', ...list, '-s', ...new Set([chain, ...paths, '/Library/Keychains/System.keychain']));
    checked('security', 'set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', key, chain);
    const identities = checked('security', 'find-identity', '-v', '-p', 'codesigning', chain);
    const matches = [...identities.matchAll(/([A-F0-9]{40}) "Developer ID Application: .* \((\w+)\)"/gi)];
    if (matches.length !== 1 || matches[0][2] !== team) throw Error('Unexpected Developer ID');
    const sign = path => checked('codesign', '--force', '--keychain', chain, '--sign', matches[0][1],
      '--timestamp', '--options', 'runtime',
      ...(path.endsWith('.app') ? ['--entitlements', join(import.meta.dirname, 'jit.plist')] : []), path);
    walk(app, sign, checked);
    if (!/^[A-Z0-9]+$/.test(team)) throw Error('Invalid Team ID');
    const verify = () => checked('codesign', '--verify', '--deep', '--strict', '-R',
      '=anchor apple generic and certificate leaf[subject.OU] = "' + team + '"', app);
    verify();
    zip(bundle);
    const ticket = (input, target) => {
      submit(input, ['--apple-id', id, '--team-id', team, '--password', password], checked, secrets);
      for (let attempt = 1; ; attempt++) {
        try { checked('xcrun', 'stapler', 'staple', target); break; }
        catch (error) {
          if (attempt === 7) throw error;
          checked('sleep', '15');
        }
      }
      checked('xcrun', 'stapler', 'validate', target);
    };
    ticket(bundle, app);
    verify();
    checked('spctl', '--assess', '--type', 'execute', '-vv', app);
    if (!dmg) zip(archive);
    else {
      buildDmg({ ...dmg, app, work: dir, run: checked, seal(image) {
        checked('codesign', '--force', '--keychain', chain, '--sign', matches[0][1], '--timestamp', image);
        ticket(image, image);
        checked('codesign', '--verify', '--strict', '-R',
          '=anchor apple generic and certificate leaf[subject.OU] = "' + team + '"', image);
        checked('spctl', '--assess', '-t', 'open', '--context', 'context:primary-signature', '-vv', image);
      } });
    }
  } finally {
    cleanup(env, run, created);
  }
}

function sessionPath(env) {
  if (env.RUNNER_ENVIRONMENT !== 'github-hosted' || env.RUNNER_OS !== 'macOS') throw Error('Expected hosted macOS');
  if (!/^od-mac-[a-f0-9]{32}$/.test(env.MAC_SESSION)) throw Error('Invalid Mac session');
  return join(env.RUNNER_TEMP, env.MAC_SESSION);
}

// A separate process also runs this after cancellation, when finally may not run.
export function cleanup(env, run = spawnSync, created = false) {
  const dir = sessionPath(env);
  const chain = join(dir, 'temp.keychain-db');
  const file = join(dir, snapshot);
  const checked = tools(env, run, []);
  let restored = !existsSync(file);
  try {
    if (!restored) {
      checked('security', ...list, '-s', ...keychains(readFileSync(file, 'utf8')));
      restored = true;
    }
  } finally {
    try {
      if (created || existsSync(chain)) checked('security', 'delete-keychain', chain);
    } finally {
      if (restored) rmSync(dir, { recursive: true, force: true });
      else {
        // Keep only the search list for the independent cleanup retry.
        for (const path of [chain, join(dir, 'developer.p12'), join(dir, 'submission.zip')]) rmSync(path, { force: true });
      }
    }
  }
}

if (import.meta.main && process.argv[2] === 'cleanup') {
  cleanup({ MAC_SESSION: process.env.MAC_SESSION, RUNNER_TEMP: process.env.RUNNER_TEMP, HOME: process.env.HOME,
    RUNNER_ENVIRONMENT: process.env.RUNNER_ENVIRONMENT, RUNNER_OS: process.env.RUNNER_OS });
} else if (import.meta.main) {
  const env = {
    RUNNER_ENVIRONMENT: process.env.RUNNER_ENVIRONMENT,
    RUNNER_OS: process.env.RUNNER_OS,
    RUNNER_TEMP: process.env.RUNNER_TEMP,
    HOME: process.env.HOME,
    MAC_SESSION: process.env.MAC_SESSION,
    APPLE_SIGNING_CERTIFICATE_BASE64: process.env.APPLE_SIGNING_CERTIFICATE_BASE64,
    APPLE_SIGNING_CERTIFICATE_PASSWORD: process.env.APPLE_SIGNING_CERTIFICATE_PASSWORD,
    APPLE_ID: process.env.APPLE_ID,
    APPLE_APP_SPECIFIC_PASSWORD: process.env.APPLE_APP_SPECIFIC_PASSWORD,
    APPLE_TEAM_ID: process.env.APPLE_TEAM_ID,
  };
  delete process.env.APPLE_SIGNING_CERTIFICATE_BASE64;
  delete process.env.APPLE_SIGNING_CERTIFICATE_PASSWORD;
  delete process.env.APPLE_ID;
  delete process.env.APPLE_APP_SPECIFIC_PASSWORD;
  delete process.env.APPLE_TEAM_ID;
  notarize(resolve('out/rehearsal/installer/payload', displayName + '.app'),
    resolve('out/rehearsal/OpenDesign.zip'), env, spawnSync, signMacBundle,
    process.argv[2] === 'beta' ? { image: resolve('out/rehearsal/OpenDesign.dmg'),
      version: JSON.parse(readFileSync('apps/desktop/package.json')).version, arch: process.arch } : undefined);
}

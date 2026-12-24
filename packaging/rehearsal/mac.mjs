import { displayName } from '../../apps/desktop/src/next-identity.ts';
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { signBundle } from '../internal/adhoc.mjs';

export function notarize(app, archive, env, run = spawnSync, walk = signBundle) {
  const { APPLE_SIGNING_CERTIFICATE_BASE64: p12, APPLE_SIGNING_CERTIFICATE_PASSWORD: pass,
    APPLE_ID: id, APPLE_APP_SPECIFIC_PASSWORD: password, APPLE_TEAM_ID: team } = env;
  if (env.RUNNER_ENVIRONMENT !== 'github-hosted' || env.RUNNER_OS !== 'macOS' ||
      ![p12, pass, id, password, team].every(value => value?.trim())) throw Error('Missing Apple configuration');
  const dir = sessionPath(env);
  mkdirSync(dir, { mode: 0o700 });
  const chain = join(dir, 'temp.keychain-db');
  const cert = join(dir, 'developer.p12');
  const key = randomBytes(32).toString('hex');
  const bundle = join(dir, 'submission.zip');
  function checked(tool, ...args) {
    const result = run((tool === 'spctl' ? '/usr/sbin/' : '/usr/bin/') + tool, args, {
      env: { HOME: env.HOME, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', TMPDIR: dir },
      encoding: 'utf8', timeout: 1200000,
    });
    if (result.status !== 0) throw Error(tool + ' failed');
    return result.stdout;
  }
  const zip = path => checked('ditto', '-c', '-k', '--keepParent', app, path);
  let created = false;
  try {
    writeFileSync(cert, Buffer.from(p12, 'base64'), { mode: 0o600 });
    checked('security', 'create-keychain', '-p', key, chain);
    created = true;
    checked('security', 'unlock-keychain', '-p', key, chain);
    checked('security', 'import', cert, '-k', chain, '-P', pass, '-T', '/usr/bin/codesign');
    rmSync(cert, { force: true });
    checked('security', 'set-key-partition-list', '-S', 'apple-tool:,apple:,codesign:', '-s', '-k', key, chain);
    const identities = checked('security', 'find-identity', '-v', '-p', 'codesigning', chain);
    const matches = [...identities.matchAll(/([A-F0-9]{40}) "Developer ID Application: .* \((\w+)\)"/gi)];
    if (matches.length !== 1 || matches[0][2] !== team) throw Error('Unexpected Developer ID');
    walk(app, path => checked('codesign', '--force', '--keychain', chain, '--sign', matches[0][1],
      '--timestamp', '--options', 'runtime',
      ...(path.endsWith('.app') ? ['--entitlements', join(import.meta.dirname, 'jit.plist')] : []), path));
    if (!/^[A-Z0-9]+$/.test(team)) throw Error('Invalid Team ID');
    const verify = () => checked('codesign', '--verify', '--deep', '--strict', '-R',
      'anchor apple generic and certificate leaf[subject.OU] = "' + team + '"', app);
    verify();
    zip(bundle);
    const result = checked('xcrun', 'notarytool', 'submit', bundle, '--apple-id', id,
      '--team-id', team, '--password', password, '--wait', '--output-format', 'json');
    let status;
    try { status = JSON.parse(result).status; } catch { throw Error('Invalid notarization result'); }
    if (status !== 'Accepted') throw Error('Notarization rejected');
    checked('xcrun', 'stapler', 'staple', app);
    checked('xcrun', 'stapler', 'validate', app);
    verify();
    checked('spctl', '--assess', '--type', 'execute', app);
    zip(archive);
  } finally {
    try {
      if (created) checked('security', 'delete-keychain', chain);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }
}

function sessionPath(env) {
  if (!/^od-mac-[a-f0-9]{32}$/.test(env.MAC_SESSION)) throw Error('Invalid Mac session');
  return join(env.RUNNER_TEMP, env.MAC_SESSION);
}

// A separate process also runs this after cancellation, when finally may not run.
export function cleanup(env, run = spawnSync) {
  const dir = sessionPath(env);
  const chain = join(dir, 'temp.keychain-db');
  try {
    if (existsSync(chain) && run('/usr/bin/security', ['delete-keychain', chain], { stdio: 'ignore' }).status !== 0)
      throw Error('Mac keychain cleanup failed');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main && process.argv[2] === 'cleanup') {
  cleanup({ MAC_SESSION: process.env.MAC_SESSION, RUNNER_TEMP: process.env.RUNNER_TEMP });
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
    resolve('out/rehearsal/OpenDesign.zip'), env);
}

import { spawnSync } from 'node:child_process';
import { copyFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { digest } from '../internal/output.mjs';

const main = 'Open Design Beta.exe';
const uninstall = 'Uninstall Open Design Beta.exe';
const setup = 'Open-Design-Beta-Setup.exe';
const servers = ['http://time.certum.pl', 'http://timestamp.digicert.com', 'http://timestamp.sectigo.com'];
// Match only the first cause reported by ssign 0.1.12, never a login response.
const tsaFailure = /^Error: signing failed\r?\n\r?\nCaused by:\r?\n {4}(?:0: )?timestamping /;

export function signer(env, run = spawnSync, pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)) {
  const { CERTUM_EMAIL, CERTUM_OTP, SESSION, RUNNER_TEMP, SIGNTOOL } = env;
  delete env.CERTUM_EMAIL;
  delete env.CERTUM_OTP;
  if (env.RUNNER_ENVIRONMENT !== 'github-hosted' || env.RUNNER_OS !== 'Windows' ||
      !CERTUM_EMAIL?.trim() || !CERTUM_OTP?.trim() || env.CERTUM_TOKEN ||
      !/^od-sign-[a-f0-9]{32}$/.test(SESSION)) throw Error('Invalid Certum configuration');
  const session = join(RUNNER_TEMP, SESSION);
  const output = join(session, 'signed');
  let preferred = 0;
  return file => {
    for (let i = 0; i < servers.length; i++) {
      if (i) pause(5000 * i);
      const index = (preferred + i) % servers.length;
      try {
        const result = run(join(RUNNER_TEMP, 'tools', 'ssign.exe'),
          ['--timestamp-url', servers[index], '--name', 'Open Design Beta', '--output-dir', output, file],
          { env: { ...env, CERTUM_EMAIL, CERTUM_OTP, XDG_RUNTIME_DIR: session },
            stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8', timeout: 180000 });
        if (result.status !== 0) {
          if (tsaFailure.test(result.stderr)) continue;
          throw Error('Certum signing failed');
        }
        const signed = join(output, basename(file));
        if (run(SIGNTOOL, ['verify', '/pa', '/all', '/tw', signed], { stdio: 'ignore' }).status !== 0)
          throw Error('Signature or timestamp verification failed');
        copyFileSync(signed, file);
        preferred = index;
        return;
      } finally {
        rmSync(output, { recursive: true, force: true });
      }
    }
    throw Error('Timestamp servers exhausted');
  };
}

export function build(root, env, sign, run = spawnSync) {
  const payload = join(root, 'payload');
  const vendors = {};
  const remove = [];
  const dirs = new Set();
  const files = readdirSync(payload, { recursive: true, withFileTypes: true });
  sign(join(payload, main));
  for (const item of files) {
    const file = join(item.parentPath, item.name);
    const rel = file.slice(payload.length + 1);
    if (/[$"\r\n]/.test(rel) || (!item.isFile() && !item.isDirectory())) throw Error('Invalid NSIS path');
    if (item.isDirectory()) { dirs.add(rel); continue; }
    remove.push('Delete "$INSTDIR\\' + rel + '"');
    if (rel === main || !/\.(exe|dll)$/i.test(rel)) continue;
    // Preserve a trusted vendor signature even when its timestamp needs review.
    // verify.ps1 reports timestamp warnings against the installed, hash-bound copy.
    if (run(env.SIGNTOOL, ['verify', '/pa', '/all', file], { stdio: 'ignore' }).status === 0) {
      vendors[rel] = digest(file);
    } else sign(file);
  }
  for (const dir of [...dirs].sort().reverse()) remove.push('RMDir "$INSTDIR\\' + dir + '"');
  writeFileSync(join(root, 'remove.nsh'), '\uFEFF' + remove.join('\n'));
  writeFileSync(join(root, 'vendors.json'), JSON.stringify(vendors));
  copyFileSync(join(import.meta.dirname, 'beta.nsi'), join(root, 'beta.nsi'));
  function checked(tool, args) {
    if (run(tool, args, { cwd: root, stdio: 'ignore', timeout: 300000 }).status !== 0)
      throw Error('NSIS packaging failed');
  }
  checked(env.COMPILER, ['/DGENERATE', 'beta.nsi']);
  checked(join(root, 'generate.exe'), []);
  sign(join(root, uninstall));
  checked(env.COMPILER, ['beta.nsi']);
  sign(join(root, setup));
}

if (import.meta.main) {
  const env = {
    RUNNER_ENVIRONMENT: process.env.RUNNER_ENVIRONMENT,
    RUNNER_OS: process.env.RUNNER_OS,
    RUNNER_TEMP: process.env.RUNNER_TEMP,
    SESSION: process.env.SESSION,
    SIGNTOOL: process.env.SIGNTOOL,
    COMPILER: process.env.COMPILER,
    CERTUM_EMAIL: process.env.CERTUM_EMAIL,
    CERTUM_OTP: process.env.CERTUM_OTP,
    CERTUM_TOKEN: process.env.CERTUM_TOKEN,
    SystemRoot: process.env.SystemRoot,
    USERPROFILE: process.env.USERPROFILE,
    TEMP: process.env.TEMP,
    TMP: process.env.TMP,
    LOCALAPPDATA: process.env.LOCALAPPDATA,
    APPDATA: process.env.APPDATA,
  };
  delete process.env.CERTUM_EMAIL;
  delete process.env.CERTUM_OTP;
  delete process.env.CERTUM_TOKEN;
  const sign = signer(env);
  build(resolve('out/rehearsal/installer'), env, sign);
}

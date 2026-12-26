import { spawnSync } from 'node:child_process';
import { lstatSync, appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { digest } from '../internal/output.mjs';

import { displayName, internalName, appId, packageName } from '../../apps/desktop/src/next-identity.ts';
import { inventory, isNative } from '../internal/inventory.mjs';

const systemRoot = process.env.SystemRoot;
export const runnerEnvironment = process.env.RUNNER_ENVIRONMENT;
export const main = internalName + '.exe';
export const uninstall = 'Uninstall ' + main;
export const receipt = 'next-beta-files.json';
export const setup = 'OpenDesign-Setup.exe';
export const offset = 4 * 1024 * 1024;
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
  // ssign-core 0.1.8 session.rs: XDG_RUNTIME_DIR, HOME/.cache, Windows temp_dir().
  const privateEnv = { SystemRoot: env.SystemRoot, CERTUM_EMAIL, CERTUM_OTP };
  for (const name of ['XDG_RUNTIME_DIR', 'XDG_CACHE_HOME', 'HOME', 'USERPROFILE', 'TEMP', 'TMP', 'LOCALAPPDATA', 'APPDATA']) {
    privateEnv[name] = join(session, name);
    mkdirSync(privateEnv[name], { recursive: true });
  }
  const output = join(session, 'signed');
  let preferred = 0;
  return file => {
    for (let i = 0; i < servers.length; i++) {
      if (i) pause(5000 * i);
      const index = (preferred + i) % servers.length;
      try {
        const result = run(join(RUNNER_TEMP, 'tools', 'ssign.exe'),
          ['--timestamp-url', servers[index], '--name', displayName, '--output-dir', output, file],
          { env: privateEnv,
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

export function prepare(root, compiler, run = spawnSync, { fixture = false } = {}) {
  const icon = resolve(import.meta.dirname, '../internal/icons/icon.ico');
  if (!fixture && !existsSync(icon)) throw Error('Missing packaging/internal/icons/icon.ico from #10111');
  const payload = join(root, 'payload');
  const files = [];
  const names = new Set();
  for (const item of readdirSync(payload, { recursive: true, withFileTypes: true })) {
    const rel = join(item.parentPath, item.name).slice(payload.length + 1);
    const key = rel.toLowerCase();
    if (/[$"\r\n:]/.test(rel) || names.has(key) || key === uninstall.toLowerCase() || key === receipt ||
        (!item.isFile() && !item.isDirectory())) throw Error('Invalid NSIS path');
    names.add(key);
    if (item.isFile()) files.push(rel);
  }
  if (!files.includes(main)) throw Error('Unexpected beta payload');
  const metadata = join(payload, 'resources/app/package.json');
  const pkg = fixture && !existsSync(metadata)
    ? { name: packageName, productName: internalName, version: '1.0.0-beta.1' }
    : JSON.parse(readFileSync(metadata, 'utf8'));
  if (pkg.name !== packageName || pkg.productName !== internalName ||
      !/^\d+\.\d+\.\d+-(alpha|beta)\.\d+$/.test(pkg.version)) throw Error('Unexpected package identity');
  const { windowsPublisher: publisher } = JSON.parse(readFileSync(join(import.meta.dirname, 'public.json')));
  if (!fixture) {
    if (!publisher?.trim() || publisher !== publisher.trim() || /[\r\n*?]|^CN=/i.test(publisher))
      throw Error('Invalid Windows publisher');
    const distribution = join(payload, 'resources/app/distributions/opendesign.json');
    const manifest = JSON.parse(readFileSync(distribution));
    manifest.signing.winPublisher = publisher;
    writeFileSync(distribution, JSON.stringify(manifest));
  }
  for (const file of ['beta.nsi', 'setup-files.ps1', 'transaction.ps1', 'registration.ps1', 'link.cs'])
    copyFileSync(join(import.meta.dirname, file), join(root, file));
  function checked(tool, args) {
    if (run(tool, args, { cwd: root, stdio: 'inherit', timeout: 300000 }).status !== 0)
      throw Error('NSIS packaging failed');
  }
  const sourceHash = digest(join(import.meta.dirname, 'link.cs'));
  if (digest(join(root, 'link.cs')) !== sourceHash) throw Error('Unexpected helper source');
  // Windows PowerShell 5.1's CodeDOM compiler can fail before setup starts
  // when TEMP cannot round-trip through the system ANSI code page.
  checked(join(systemRoot ?? '', 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'),
    ['/nologo', '/target:library', '/out:link.dll', 'link.cs']);
  const helper = { source: 'link.cs', sourceHash, output: 'link.dll', sha256: digest(join(root, 'link.dll')) };
  writeFileSync(join(root, 'identity.json'), JSON.stringify({
    internalName, appId, packageName, version: pkg.version, display: displayName,
    files, offset, receipt, fixture, publisher, helper,
  }));
  const args = ['/DDISPLAY=' + displayName, '/DINTERNAL=' + internalName, 'beta.nsi'];
  args.unshift(fixture ? '/DUNSIGNED_FIXTURE' : '/DAPP_ICON=' + icon);
  checkHelpers(root, helper);
  checked(compiler, ['/DGENERATE', ...args]);
  checkHelpers(root, helper, ['generate.exe']);
  checked(join(root, 'generate.exe'), []);
  checkHelpers(root, helper, ['generate.exe', uninstall]);
  checked(compiler, args);
  checkHelpers(root, helper, ['generate.exe', uninstall, setup]);
  if (statSync(join(root, setup)).size > offset) throw Error('NSIS stub too large');
}

// The payload has its own native inventory. Only the locally compiled helper
// may enter the plugin directory. Recheck around both NSIS compilations.
function checkHelpers(root, helper, generated = []) {
  const file = join(root, 'link.dll');
  if (helper.source !== 'link.cs' || helper.output !== 'link.dll' ||
      digest(join(import.meta.dirname, 'link.cs')) !== helper.sourceHash ||
      digest(join(root, 'link.cs')) !== helper.sourceHash ||
      !lstatSync(file).isFile() || !readFileSync(file).subarray(0, 2).equals(Buffer.from('MZ')) ||
      digest(file) !== helper.sha256) throw Error('Unexpected setup helper');
  for (const item of readdirSync(root, { withFileTypes: true })) {
    if (['payload', 'link.dll', ...generated].includes(item.name)) continue;
    const path = join(root, item.name);
    if (item.isDirectory() ? Object.keys(inventory(path, true)).length :
        !item.isFile() || isNative(readFileSync(path))) throw Error('Extra setup binary');
  }
}

export function build(root, env, sign, run = spawnSync) {
  const payload = join(root, 'payload');
  const { files, helper } = JSON.parse(readFileSync(join(root, 'identity.json')));
  checkHelpers(root, helper, ['generate.exe', uninstall, setup]);
  const vendors = {};
  sign(join(payload, main));
  for (const rel of files) {
    const file = join(payload, rel);
    if (rel === main || !/\.(exe|dll|node|ocx|sys)$/i.test(rel)) continue;
    if (run(env.SIGNTOOL, ['verify', '/pa', '/all', file], { stdio: 'ignore' }).status === 0) {
      vendors[rel] = digest(file);
    } else sign(file);
  }
  const uninstaller = join(root, uninstall);
  sign(uninstaller);
  writeFileSync(join(root, 'vendors.json'), JSON.stringify(vendors));
  // Signing and relabelling change hashes. Bind the final install to the build file set.
  const expected = JSON.parse(readFileSync(join(root, 'files.json')));
  const actual = inventory(payload);
  if (JSON.stringify(Object.keys(expected).sort()) !== JSON.stringify(Object.keys(actual).sort()))
    throw Error('Payload file set changed');
  const manifest = join(root, receipt);
  const hashes = { ...actual, [uninstall]: digest(uninstaller) };
  writeFileSync(manifest, JSON.stringify(hashes));
  writeFileSync(join(root, 'files.json'), JSON.stringify({ ...hashes, [receipt]: digest(manifest) }));
  const installer = join(root, setup);
  appendFileSync(installer, Buffer.alloc(offset - statSync(installer).size));
  for (const file of [...files.map(rel => join(payload, rel)), uninstaller, manifest]) {
    const bytes = readFileSync(file);
    const length = Buffer.alloc(4);
    length.writeInt32LE(bytes.length);
    appendFileSync(installer, length);
    appendFileSync(installer, bytes);
  }
  sign(installer);
}

if (import.meta.main) {
  const root = resolve('out/rehearsal/installer');
  if (process.argv[2] === 'prepare') prepare(root, process.env.COMPILER);
  else if (process.argv[2] === 'sign') {
    const env = {
      RUNNER_ENVIRONMENT: runnerEnvironment,
      RUNNER_OS: process.env.RUNNER_OS,
      RUNNER_TEMP: process.env.RUNNER_TEMP,
      SESSION: process.env.SESSION,
      SIGNTOOL: process.env.SIGNTOOL,
      CERTUM_EMAIL: process.env.CERTUM_EMAIL,
      CERTUM_OTP: process.env.CERTUM_OTP,
      CERTUM_TOKEN: process.env.CERTUM_TOKEN,
      SystemRoot: systemRoot,
    };
    delete process.env.CERTUM_EMAIL;
    delete process.env.CERTUM_OTP;
    delete process.env.CERTUM_TOKEN;
    build(root, env, signer(env));
  } else throw Error('Expected prepare or sign');
}

import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, createReadStream, linkSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { appId } from '../../apps/desktop/src/next-identity.ts';
import { inventory } from '../internal/inventory.mjs';
import { checkVersion, mounted } from '../rehearsal/dmg.mjs';
import { plan } from './beta.mjs';

async function digest(path) {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

export function system(tool, ...args) {
  const bin = tool === 'spctl' ? '/usr/sbin/' : tool === 'sleep' ? '/bin/' : '/usr/bin/';
  const result = childProcess.spawnSync(bin + tool, args, { encoding: 'utf8', timeout: 300000,
    env: { HOME: process.env.HOME, TMPDIR: process.env.TMPDIR, PATH: '/usr/bin:/bin:/usr/sbin:/sbin', LC_ALL: 'C' } });
  if (result.error) throw Error(tool + ' failed to run');
  if (result.status !== 0) throw Object.assign(Error(tool + ' failed'), { status: result.status });
  return tool === 'spctl' ? result.stderr : result.stdout;
}

export function verifyMacApp(app, version, arch, run) {
  const { appleTeamId: team } = JSON.parse(readFileSync(new URL('../rehearsal/public.json', import.meta.url)));
  if (!/^[A-Z0-9]{10}$/.test(team) || !lstatSync(app).isDirectory()) throw Error('Unexpected app or team');
  run('codesign', '--verify', '--strict', '--deep', '-R',
    '=anchor apple generic and identifier "' + appId + '" and certificate leaf[subject.OU] = "' + team + '"', app);
  run('xcrun', 'stapler', 'validate', app);
  const assessment = run('spctl', '--assess', '--type', 'execute', '-vv', app);
  if (!/^source=Notarized Developer ID$/m.test(assessment) ||
      !new RegExp('^origin=Developer ID Application: .+ \\(' + team + '\\)$', 'm').test(assessment))
    throw Error('Unexpected Gatekeeper assessment');
  checkVersion(app, version, arch, run);
}

async function inspectUpdate(input, approved, version, arch, run, existingZip) {
  const file = plan({ version, platforms: ['apple'] }).files.find(f => f.target === 'darwin-' + arch);
  if (!file || !/^[a-f0-9]{64}$/.test(approved) || !lstatSync(input).isFile()) throw Error('Invalid update inputs');
  const dir = dirname(resolve(input));
  const output = join(dir, file.name.replace(/\.dmg$/, '.zip'));
  const work = mkdtempSync(join(dir, '.od-update-'));
  const archive = existingZip ?? join(work, 'update.zip');
  const image = join(work, 'approved.dmg');
  const unpacked = join(work, 'check');
  try {
    // Mount the exact snapshot that passed the approved digest check.
    copyFileSync(input, image);
    if (await digest(image) !== approved) throw Error('DMG digest mismatch');
    mounted(run, image, work + '-volume', '-readonly', app => {
      verifyMacApp(app, version, arch, run);
      if (!existingZip) run('ditto', '-c', '-k', '--sequesterRsrc', '--keepParent', app, archive);
      run('ditto', '-x', '-k', archive, unpacked);
      if (!isDeepStrictEqual(readdirSync(unpacked), ['OpenDesign.app'])) throw Error('Unexpected ZIP entries');
      const candidate = join(unpacked, 'OpenDesign.app');
      verifyMacApp(candidate, version, arch, run);
      if (!isDeepStrictEqual(inventory(candidate), inventory(app))) throw Error('ZIP contents differ from DMG');
    });
    if (existingZip) return;
    const size = lstatSync(archive).size;
    if (!size || size > 2 ** 30) throw Error('Invalid update size');
    const hash = await digest(archive);
    linkSync(archive, output); // Publish only after successful detach. Never replace an existing ZIP.
    return { output, hash };
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

export function makeUpdate(input, approved, version, arch, run = system) {
  return inspectUpdate(input, approved, version, arch, run);
}

export function verifyUpdateZip(input, approved, version, arch, archive) {
  if (!archive || !lstatSync(archive).isFile()) throw Error('Expected staged ZIP');
  return inspectUpdate(input, approved, version, arch, system, archive);
}

if (import.meta.main) {
  if (process.platform !== 'darwin' || process.argv.length !== 6)
    throw Error('Usage on macOS: node mac-update.mjs <dmg> <approved-sha256> <version> <arm64|x64>');
  const { output, hash } = await makeUpdate(...process.argv.slice(2));
  console.log(hash + '  ' + output);
}

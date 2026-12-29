import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { packageName } from '../../apps/desktop/src/next-identity.ts';
import { inventory } from '../internal/inventory.mjs';

const name = 'OpenDesign.app';

// Finder can briefly retain either volume. Never force an unmount during layout.
function detach(run, mount) {
  const delays = [1, 2, 4, 8, 12];
  const deadline = performance.now() + 30000;
  for (let attempt = 1; ; attempt++) {
    try {
      run('hdiutil', 'detach', mount);
      return;
    } catch (error) {
      const seconds = delays[attempt - 1];
      if (error?.status !== 16 || !seconds || performance.now() + seconds * 1000 > deadline) {
        console.warn('hdiutil detach failed on attempt ' + attempt);
        throw error;
      }
      console.warn('hdiutil detach busy on attempt ' + attempt + ', retrying in ' + seconds + 's');
      run('sleep', String(seconds));
    }
  }
}

export function mounted(run, image, mount, mode, visit) {
  run('hdiutil', 'attach', '-nobrowse', '-noautoopen', mode, '-mountpoint', mount, image);
  try {
    visit(join(mount, name));
  } catch (error) {
    try { detach(run, mount); }
    catch { console.warn('DMG cleanup also failed. Reporting the original visit error.'); }
    throw error;
  }
  detach(run, mount);
}

export function checkVersion(bundle, version, arch, run) {
  const contents = join(bundle, 'Contents');
  const packaged = JSON.parse(readFileSync(join(contents, 'Resources/app/package.json')));
  const short = run('plutil', '-extract', 'CFBundleShortVersionString', 'raw', '-o', '-', join(contents, 'Info.plist'));
  const cpu = run('lipo', '-archs', join(contents, 'MacOS/OpenDesign'));
  if (packaged.name !== packageName || packaged.version !== version || short.trim() !== version.split('-')[0]) throw Error('Wrong DMG version');
  if (!['arm64', 'x64'].includes(arch) || cpu.trim() !== (arch === 'x64' ? 'x86_64' : 'arm64'))
    throw Object.assign(Error('Wrong DMG architecture'), { code: 'ERR_DMG_ARCH' });
}

export function buildDmg({ app, image, work, version, arch, run, seal, install }) {
  const stage = join(work, 'stage');
  const mount = work + '-volume';
  const writable = join(work, 'layout.dmg');
  mkdirSync(stage);
  run('ditto', app, join(stage, name));
  symlinkSync('/Applications', join(stage, 'Applications'));
  run('hdiutil', 'create', '-fs', 'HFS+', '-format', 'UDRW', '-volname', 'OpenDesign',
    '-srcfolder', stage, '-size', '2g', writable);
  mounted(run, writable, mount, '-readwrite', () => {
    run('osascript', join(import.meta.dirname, 'layout.applescript'), mount);
  });
  run('hdiutil', 'convert', writable, '-format', 'UDZO', '-o', image);
  seal(image);
  const expected = inventory(app);
  mounted(run, image, mount, '-readonly', bundle => {
    if (!statSync(join(mount, '.DS_Store')).size || readlinkSync(join(mount, 'Applications')) !== '/Applications')
      throw Error('Missing Finder layout or Applications shortcut');
    checkVersion(bundle, version, arch, run);
    if (!isDeepStrictEqual(inventory(bundle), expected))
      throw Error('DMG must match the original app');
    install?.(bundle);
  });
}

// Exercise the actual ad hoc bundle without a Developer ID or access to signing environments.
if (import.meta.main) {
  const work = mkdtempSync(join(tmpdir(), 'dmg-smoke-'));
  const app = resolve(process.env.OD_INTERNAL_OUT, 'installer/payload', name);
  const run = (tool, ...args) => execFileSync(tool, args, { encoding: 'utf8' });
  const installed = join(work, 'Applications', name);
  try {
    mkdirSync(join(work, 'Applications'));
    buildDmg({ app, image: join(work, 'unsigned.dmg'), work, run, arch: process.arch,
      version: JSON.parse(readFileSync('apps/desktop/package.json')).version,
      seal: () => {}, install: bundle => {
        run('osascript', '-e', 'on run argv', '-e', 'set src to POSIX file (item 1 of argv) as alias',
          '-e', 'set dest to POSIX file (item 2 of argv) as alias',
          '-e', 'tell application "Finder" to duplicate src to dest', '-e', 'end run',
          bundle, join(work, 'Applications'));
      } });
    execFileSync(join(installed, 'Contents/MacOS/OpenDesign'), ['--internal-install-smoke'], {
      cwd: work, timeout: 60000, env: { HOME: work, TMPDIR: work, PATH: '/usr/bin:/bin:/usr/sbin:/sbin' },
    });
    if (!statSync(join(work, 'installed.png')).size) throw Error('No installed window');
    console.log('Mounted, copied, detached and launched OpenDesign on ' + process.arch);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, cpSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import assert from 'node:assert/strict';

const run = (bin, args) => execFileSync(bin, args, { timeout: 240000, stdio: ['ignore', 'pipe', 'pipe'] });
export function extract(dir, n, platform = process.platform) {
  const win = platform === 'win32' && n === 3;
  const intel = platform === 'darwin' && process.arch === 'x64';
  const suffix = win ? 'win32-x64.exe' : (intel ? 'darwin-x64.' : 'darwin-arm64.') + (n === 1 ? 'zip' : 'dmg');
  const version = '1.0.0-beta.' + n;
  const base = 'https://github.com/nexu-io/open-design/releases/download/desktop-next-v' + version + '/';
  const name = 'OpenDesign-' + version + '-' + suffix;
  const archive = join(process.env.UPGRADE_ARCHIVES || dir, name);
  const curl = ['-qfsSL', '--connect-timeout', '15', '--retry', '3', '--proto', '=https'];
  // SHA256SUMS recorded from each public release. Offline reuse still verifies the entire archive.
  const pinned = win
    ? '6439fe8165645f82d35127aa5958afcee1508569c33c04450ecd3f98ef89e773'
    : intel
      ? [
          '',
          'f53d1bcf1c9598c45f136387b82c7095439703906e62d04a0adcaa1d598b5c14',
          'fef5c558873d8f7cee081ffca88c2bd2d8861cd6065daecfe67f68c3ab72b032',
          '61befc2d7157ae24ec54afed01b03b5e0774612eed180f22e1ef9ca2862434c2',
        ][n]
      : [
          '',
          '33709652a661f9185d854de13ca81ec1509c8107aff780916f0fd426a5e168b3',
          'ee2281af079cdf41203dec40d241591c0fb88093b19858bd6697dee0c0c552d2',
          '604cd5161aeb491857f040ac2bb29bc66f02d7cd05d688139dd1d5777d24fdc7',
        ][n];
  const sums = existsSync(archive) ? pinned + '  ' + name : String(run('curl', [...curl, base + 'SHA256SUMS']));
  const digest = sums
    .split(/\r?\n/)
    .find((line) => line.endsWith('  ' + name))
    ?.slice(0, 64);
  assert.equal(digest, pinned);
  if (!existsSync(archive)) run('curl', [...curl, '-o', archive, base + name]);
  assert.equal(createHash('sha256').update(readFileSync(archive)).digest('hex'), digest);
  console.log(name, digest);
  const out = join(dir, 'v' + n);
  mkdirSync(out);
  const relative = 'OpenDesign.app/Contents/Resources/app';
  if (platform === 'darwin' && n !== 1) {
    const mount = join(out, 'volume');
    run('hdiutil', ['attach', '-readonly', '-nobrowse', '-mountpoint', mount, archive]);
    try {
      cpSync(join(mount, relative), join(out, 'app'), { recursive: true });
    } finally {
      run('hdiutil', ['detach', mount]);
    }
    return join(out, 'app');
  }
  if (platform === 'darwin') run('unzip', ['-q', archive, relative + '/*', '-d', out]);
  else if (win) {
    // NSIS stores uncompressed length-prefixed members after its own plugin archive.
    const bytes = readFileSync(archive);
    const identity = JSON.parse(run('7z', ['x', '-so', archive, '$PLUGINSDIR/identity.json']));
    let cursor = identity.offset;
    for (const member of identity.files) {
      const size = bytes.readUInt32LE(cursor);
      cursor += 4;
      assert(cursor + size <= bytes.length);
      const parts = member.split('\\');
      if (parts[0] === 'resources' && parts[1] === 'app') {
        assert(parts.every((part) => part && !/[/:]/.test(part) && part !== '..'));
        const path = join(out, ...parts);
        mkdirSync(dirname(path), { recursive: true });
        writeFileSync(path, bytes.subarray(cursor, cursor + size), { flag: 'wx' });
      }
      cursor += size;
    }
    return join(out, 'resources/app');
  } else run('7z', ['x', '-y', '-o' + out, archive, (n === 1 ? '' : 'OpenDesign/') + relative + '/*']);
  return join(out, n === 1 ? '' : 'OpenDesign', relative);
}

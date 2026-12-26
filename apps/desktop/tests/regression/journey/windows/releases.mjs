import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

export const releaseCommit = '4044cb239262a4f4537b43b46c7cd9bc20534c19';
const beta3 = '6439fe8165645f82d35127aa5958afcee1508569c33c04450ecd3f98ef89e773';
export function checksum(sums, version) {
  const file = 'OpenDesign-1.0.0-beta.' + version + '-win32-x64.exe';
  const matches = sums.split(/\r?\n/).filter(s => s.endsWith('  ' + file));
  if (!matches.length) return null;
  assert.equal(matches.length, 1, 'duplicate release entry');
  const hash = matches[0].split(' ')[0];
  assert.match(hash, /^[a-f0-9]{64}$/, 'bad checksum');
  return hash;
}
function download(version, file, target) {
  const url = 'https://github.com/nexu-io/open-design/releases/download/desktop-next-v1.0.0-beta.' + version + '/' + file;
  const result = spawnSync('curl.exe', ['-q', '--proto', '=https', '--proto-redir', '=https', '-fsSL',
    '--retry', '2', '-o', target, url], { stdio: 'ignore', timeout: 150000 });
  if (result.status !== 0) throw Error('Release download failed for beta.' + version);
}
export function preparePublic(scratch, target) {
  for (const version of [2, 3]) {
    const manifest = join(scratch, 'sums-' + version);
    download(version, 'SHA256SUMS', manifest);
    const sums = readFileSync(manifest, 'utf8');
    const digest = checksum(sums, version);
    if (version === 2) {
      assert(sums.includes('OpenDesign-1.0.0-beta.2-darwin-arm64.dmg') && digest === null,
        'beta.2 manifest changed, review published platforms');
      continue;
    }
    assert.equal(digest, beta3, 'release checksum changed');
    download(version, 'OpenDesign-1.0.0-beta.3-win32-x64.exe', target);
    assert.equal(createHash('sha256').update(readFileSync(target)).digest('hex'), digest, 'installer checksum');
  }
}

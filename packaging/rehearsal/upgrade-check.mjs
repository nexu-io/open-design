import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const rehearsal = '1.0.0-beta.999';
const compare = value => {
  const parts = /^(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})\.(0|[1-9]\d{0,5})-beta\.(0|[1-9]\d{0,5})$/.exec(value);
  assert(parts, 'Invalid beta version');
  return parts.slice(1).map(Number);
};

function verifyBytes({ path, digest }, suffix) {
  assert(path.endsWith(suffix), 'Unexpected package type');
  assert.match(digest, /^[a-f0-9]{64}$/);
  assert.equal(createHash('sha256').update(readFileSync(path)).digest('hex'), digest, 'Unapproved update bytes');
}

// Both rehearsal and release operators use the isolated drivers. Never infer
// a previous version from Latest or turn a pending Windows stage into a pass.
export function checkUpgrade({ target, mode, previous, candidate }, {
  host = process.platform + '-' + process.arch,
  reviewed = JSON.parse(readFileSync('packaging/release/beta.json')).version,
  run = execFileSync,
} = {}) {
  assert.equal(target, host);
  assert(['darwin-arm64', 'darwin-x64', 'win32-x64'].includes(target));
  assert(['rehearsal', 'release'].includes(mode));
  const version = mode === 'rehearsal' ? rehearsal : reviewed;
  assert(mode !== 'release' || version !== rehearsal);
  assert.equal(candidate.version, version);
  const next = compare(version);
  const windows = target === 'win32-x64';
  verifyBytes(candidate, windows ? '.exe' : '.zip');
  if (previous === null) return { upgrade: 'untested', reason: 'no baseline' };
  const old = compare(previous.version);
  const changed = old.findIndex((part, index) => part !== next[index]);
  assert(changed >= 0 && old[changed] < next[changed] && previous.version !== rehearsal, 'Expected a forward upgrade');
  assert.equal(previous.target, target);
  assert(Number.isSafeInteger(previous.id) && previous.id > 0);
  assert.equal(previous.tag, 'desktop-next-v' + previous.version);
  assert.match(previous.sha, /^[a-f0-9]{40}$/);
  verifyBytes(previous, windows ? '.exe' : '.zip');
  const invoke = (script, args) => run(process.execPath, ['apps/desktop/tests/' + script, ...args],
    { timeout: 600000, stdio: 'inherit' });
  if (windows) {
    assert(['stage', 'verify'].includes(candidate.action));
    invoke('update-windows.mjs', ['--isolated-vm', candidate.action, previous.version,
      resolve(candidate.path), candidate.digest, ...(mode === 'release' ? [version] : [])]);
    return { upgrade: candidate.action === 'stage' ? 'untested' : 'passed', recovery: 'untested' };
  }
  const args = [resolve(previous.path), previous.version, resolve(candidate.path), version];
  invoke('update-mac.mjs', args);
  invoke('update-mac.mjs', [...args, '--fail-before-window']);
  return { upgrade: 'passed', recovery: 'passed' };
}

if (import.meta.main) {
  const input = JSON.parse(readFileSync(process.argv[2]));
  const result = checkUpgrade(input);
  console.log(JSON.stringify(result));
  if (result.upgrade !== 'passed' && input.candidate.action !== 'stage') process.exitCode = 1;
}

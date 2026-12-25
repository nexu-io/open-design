import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkUpgrade } from './upgrade-check.mjs';

test('isolated checks require approved target, bytes, baseline and recovery', t => {
  const dir = mkdtempSync(join(tmpdir(), 'upgrade-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = 'darwin-x64';
  const digest = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
  const previous = { id: 42, target, version: '1.0.0-beta.2', tag: 'desktop-next-v1.0.0-beta.2',
    sha: 'a'.repeat(40), path: join(dir, 'old.zip'), digest };
  const candidate = { version: '1.0.0-beta.3', path: join(dir, 'new.zip'), digest };
  for (const file of [previous, candidate]) writeFileSync(file.path, 'abc');
  const calls = [];
  const input = { target, previous, candidate, mode: 'release' };
  const opts = { host: target, reviewed: candidate.version, run: (_, args) => calls.push(args) };
  assert.equal(checkUpgrade({ ...input, previous: null }, opts).upgrade, 'untested');
  for (const patch of [{ target: 'darwin-arm64' }, { previous: { ...previous, target: 'win32-x64' } },
    { candidate: { ...candidate, digest: '0'.repeat(64) } }, { previous: { ...previous, version: candidate.version } },
    { candidate: { ...candidate, version: '1.0.0-beta.999' } }])
    assert.throws(() => checkUpgrade({ ...input, ...patch }, opts));
  assert.equal(calls.length, 0);
  assert.equal(checkUpgrade(input, opts).recovery, 'passed');
  assert.equal(calls[1].at(-1), '--fail-before-window');
  assert.throws(() => checkUpgrade(input, { ...opts, run: (_, args) => {
    if (args.includes('--fail-before-window')) throw Error('recovery failed');
  } }), /recovery failed/);
  const rehearsal = { ...input, mode: 'rehearsal', candidate: { ...candidate, version: '1.0.0-beta.999' } };
  assert.equal(checkUpgrade(rehearsal, opts).upgrade, 'passed');
  assert.equal(calls[2].at(-1), '1.0.0-beta.999');
  input.target = previous.target = opts.host = 'win32-x64';
  for (const file of [candidate, previous]) {
    file.path += '.exe';
    writeFileSync(file.path, 'abc');
  }
  candidate.action = 'stage';
  assert.equal(checkUpgrade(input, opts).upgrade, 'untested');
  assert.equal(calls.at(-1).at(-1), candidate.version);
  candidate.action = 'verify';
  assert.equal(checkUpgrade(input, opts).upgrade, 'passed');
});

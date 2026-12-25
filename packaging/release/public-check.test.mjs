import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { checkMac, launch } from './public-check.mjs';

test('image and both copies pass verification before first launch', () => {
  const sequence = [];
  const dmg = {
    mounted(run, image, mount, mode, visit) {
      assert.equal(mode, '-readonly');
      visit('mounted');
      sequence.push('detached');
    },
    checkVersion(app, version, arch) {
      assert.equal(version, '1.0.0-beta.3');
      assert.equal(arch, 'arm64');
      sequence.push(app);
    },
  };
  function check(run) {
    checkMac('image', 'work', '1.0.0-beta.3', 'arm64', 'AAAAAAAAAA', dmg, run, () => sequence.push('launch'));
  }
  check(tool => sequence.push(tool));
  assert.deepEqual(sequence, ['codesign', 'xcrun', 'spctl', 'codesign', 'xcrun', 'spctl', 'mounted', 'ditto',
    'detached', 'codesign', 'xcrun', 'spctl', join('work', 'OpenDesign.app'), 'launch']);
  for (let i = 0; i < 10; i++) {
    sequence.length = 0;
    let step = 0;
    assert.throws(() => check(() => { if (step++ === i) throw Error('verification failed'); }), /verification failed/);
    assert(!sequence.includes('launch'));
  }
});

test('first window and restart need separate screenshots and bounded runs', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'launch-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  assert.throws(() => launch('app', cwd, () => { throw Error('timeout'); }), /timeout/);
  assert.throws(() => launch('app', cwd, () => {}), /ENOENT/);
  launch('app', cwd, (_, args, opts) => {
    assert.equal(opts.timeout, 90000);
    writeFileSync(join(cwd, args.includes('--smoke-restart') ? 'restart.png' : 'installed.png'), Buffer.alloc(1025));
  });
});

test('a rejected Windows publisher stops before setup starts', async t => {
  const { checkWindows } = await import('./public-check.mjs');
  const saved = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = tmpdir();
  t.after(() => {
    if (saved === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = saved;
  });
  const commands = [];
  const dir = mkdtempSync(join(tmpdir(), 'publisher-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const setup = join(dir, 'setup.exe');
  writeFileSync(setup, 'abc');
  await assert.rejects(checkWindows(setup, dir, '1.0.0-beta.3',
    'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', tool => {
    commands.push(tool);
    throw Error('wrong publisher');
  }, assert.fail, () => {}), /wrong publisher/);
  assert.deepEqual(commands, ['pwsh']);
});

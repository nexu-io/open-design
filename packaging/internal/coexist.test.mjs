import { installer as renderInstaller } from './installer.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { inventory } from './inventory.mjs';

test('Mac coexistence, wrong identity, busy app, failed promotion and retry', { skip: process.platform === 'win32' }, t => {
  const home = mkdtempSync(join(tmpdir(), 'beta home '));
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const legacy = join(home, 'Applications/Open Design.app');
  const dest = join(home, 'Applications/OpenDesign.app');
  const payload = join(home, 'payload/OpenDesign.app');
  const data = join(home, 'Library/Application Support/Open Design');
  for (const path of [legacy, data, payload]) {
    mkdirSync(path, { recursive: true });
    writeFileSync(join(path, 'version'), path === payload ? 'beta1' : '0.27.4');
  }
  const before = [inventory(legacy), inventory(data)];
  // Exercise the actual transaction with stand-ins for native verification and exclusive move.
  const script = renderInstaller('Install.command')
    .replace(/verify\(\) \{[\s\S]*?\n\}/, 'verify() { grep -q "^beta" "$1/version"; }');
  const run = mode => spawnSync('bash', ['-c', `
    ditto() { cp -R "$1" "$2"; }
    osascript() {
      if [[ "$3" == -e ]]; then echo "$busy"; return; fi
      cat >/dev/null
      if [[ "$fault" == yes && "$4" == */.od-install.*/Open* ]]; then return 1; fi
      [[ ! -e "$5" ]] && mv "$4" "$5"
    }
    ${script}
  `, './Install.command'], { cwd: home, input: 'INSTALL\n',
    env: { HOME: home, PATH: '/usr/bin:/bin', fault: mode, busy: mode === 'busy' ? '1' : '0' },
  }).status;
  symlinkSync(legacy, dest);
  assert.notEqual(run(''), 0);
  rmSync(dest);
  mkdirSync(dest);
  writeFileSync(join(dest, 'version'), 'foreign');
  assert.notEqual(run(''), 0);
  assert.equal(readFileSync(join(dest, 'version'), 'utf8'), 'foreign');
  rmSync(dest, { recursive: true });
  assert.equal(run(''), 0);
  writeFileSync(join(payload, 'version'), 'beta2');
  for (const mode of ['busy', 'yes']) {
    assert.notEqual(run(mode), 0);
    assert.equal(readFileSync(join(dest, 'version'), 'utf8'), 'beta1');
  }
  assert.equal(run(''), 0);
  assert.equal(readFileSync(join(dest, 'version'), 'utf8'), 'beta2');
  assert.deepEqual([inventory(legacy), inventory(data)], before);
});

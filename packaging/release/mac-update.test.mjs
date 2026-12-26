import assert from 'node:assert/strict';
import childProcess from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { makeUpdate } from './mac-update.mjs';

const { appleTeamId: team } = JSON.parse(readFileSync(new URL('../rehearsal/public.json', import.meta.url)));
const hash = value => createHash('sha256').update(value).digest('hex');
const version = '1.0.0-beta.7';

test('a timed-out update tool cannot succeed or report a busy disk', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'update-timeout-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const input = join(dir, 'public.dmg');
  writeFileSync(input, 'approved');
  for (const status of [0, 16]) {
    const spawn = t.mock.method(childProcess, 'spawnSync', () => ({
      status, error: Object.assign(Error('private arguments'), { code: 'ETIMEDOUT' }),
    }));
    await assert.rejects(makeUpdate(input, hash('approved'), version, 'x64'), error => {
      assert.match(error.message, /hdiutil failed/);
      assert.doesNotMatch(error.message, /private arguments/);
      assert.notEqual(error.status, 16);
      return true;
    });
    assert.equal(spawn.mock.callCount(), 1);
    spawn.mock.restore();
  }
});

for (const fault of ['', 'digest', 'attach', 'codesign', 'xcrun', 'spctl', 'source', 'team', 'version',
  'arch', 'compress', 'extract', 'changed', 'lost ticket', 'detach', 'existing']) {
  test('update from public DMG: ' + (fault || 'success'), async t => {
    const dir = mkdtempSync(join(tmpdir(), 'update fixture-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const input = join(dir, 'public.dmg');
    const output = join(dir, 'OpenDesign-' + version + '-darwin-x64.zip');
    writeFileSync(input, 'approved');
    if (fault === 'existing') writeFileSync(output, 'previous');
    let mount;
    const events = [];
    function run(tool, ...args) {
      const step = tool === 'hdiutil' ? args[0] : tool === 'ditto' ? (args[0] === '-c' ? 'compress' : 'extract') : tool;
      events.push(step);
      if (fault === step) throw Error('failed ' + step);
      if (step === 'attach') {
        assert.ok(args.includes('-readonly'));
        mount = args.at(-2);
        const path = join(mount, 'OpenDesign.app/Contents/Resources/app');
        mkdirSync(path, { recursive: true });
        writeFileSync(join(path, 'package.json'), JSON.stringify({ name: 'opendesign-next-test',
          version: fault === 'version' ? '1.0.0-beta.6' : version }));
      }
      if (step === 'detach') rmSync(mount, { recursive: true });
      if (step === 'codesign') {
        assert.ok(args.at(-2).includes(team));
        assert.ok(args.at(-2).includes('io.open-design.desktop.next.test'));
      }
      if (step === 'xcrun' && fault === 'lost ticket' && events.includes('extract')) throw Error('lost ticket');
      if (step === 'spctl') return 'source=' + (fault === 'source' ? '' : 'Notarized ') +
        'Developer ID\norigin=Developer ID Application: Fixture (' + (fault === 'team' ? 'OTHER' : team) + ')\n';
      if (step === 'plutil') return '1.0.0';
      if (step === 'lipo') return fault === 'arch' ? 'arm64' : 'x86_64';
      if (step === 'compress') {
        assert.ok(args.includes('--keepParent'));
        writeFileSync(args.at(-1), 'update');
      }
      if (step === 'extract') {
        cpSync(mount, args.at(-1), { recursive: true });
        if (fault === 'changed') writeFileSync(join(args.at(-1), 'OpenDesign.app/extra'), 'bad');
      }
    }
    const invoke = () => makeUpdate(input, hash(fault === 'digest' ? 'other' : 'approved'), version, 'x64', run);
    if (fault) await assert.rejects(invoke);
    else {
      assert.deepEqual(await invoke(), { output, hash: hash('update') });
      const checks = ['codesign', 'xcrun', 'spctl', 'plutil', 'lipo'];
      assert.deepEqual(events, ['attach', ...checks, 'compress', 'extract', ...checks, 'detach']);
    }
    if (fault === 'digest') assert.deepEqual(events, []);
    if (mount) assert.equal(events.at(-1), 'detach');
    if (fault === 'existing') assert.equal(readFileSync(output, 'utf8'), 'previous');
    assert.equal(readdirSync(dir).length, !fault || ['existing', 'detach'].includes(fault) ? 2 : 1);
  });
}

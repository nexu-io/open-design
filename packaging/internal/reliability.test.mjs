import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const temp = () => mkdtempSync(join(tmpdir(), 'internal-review-'));
const source = file => readFileSync(join(import.meta.dirname, file), 'utf8');

test('source and staged Mac executables require execute permission even in conditional calls',
  { skip: process.platform === 'win32' }, () => {
    const script = source('Install.command');
    const verify = script.slice(script.indexOf('verify() {'), script.indexOf('source_app='));
    for (const name of ['source.app', 'copy.app']) {
      const app = join(temp(), name);
      for (const file of ['MacOS/Open Design Internal', 'Resources/app/internal.cjs',
        'Resources/app/package.json', 'Resources/app/dist/electron.js', 'Resources/app/distributions/opendesign.json']) {
        const path = join(app, 'Contents', file);
        mkdirSync(join(path, '..'), { recursive: true });
        writeFileSync(path, 'fixture');
      }
      // Isolate the mode check from signing. Native CI also exercises the real signed bundle.
      const run = () => spawnSync('bash', ['-c', `set -eu
        plutil() { echo io.open-design.desktop.internal; }
        codesign() { return 0; }
        ${verify}
        if verify "$1"; then exit 0; else exit 1; fi`, 'verify', app]).status;
      const binary = join(app, 'Contents/MacOS/Open Design Internal');
      chmodSync(binary, 0o644);
      assert.equal(run(), 1);
      chmodSync(binary, 0o755);
      assert.equal(run(), 0);
    }
  });

test('workflow uploads one exact verified ZIP and excludes a pre-existing archive', async () => {
  const root = temp();
  writeFileSync(join(root, 'Open-Design-stale.zip'), 'old');
  const workflow = source('../../.github/workflows/next-internal.yml');
  assert.equal(workflow.includes('Open-Design-*.zip'), false);
  assert.ok(workflow.includes('steps.verify.outputs.archive'));
  const { createRun, archivePath, verifiedArchive, digest } = await import('./output.mjs');
  const run = createRun(root);
  assert.notEqual(createRun(root), run);
  const archive = archivePath(run);
  writeFileSync(archive, 'verified bytes');
  const expected = digest(archive);
  assert.equal(verifiedArchive(run, expected), archive);
  writeFileSync(join(run, 'Open-Design-stale.zip'), 'old');
  assert.throws(() => verifiedArchive(run, expected), /exactly one/);
});

test('a truncated archive cannot be uploaded after smoke validation', async () => {
  const { archivePath, verifiedArchive, digest } = await import('./output.mjs');
  const run = temp(), archive = archivePath(run);
  const zip = Buffer.alloc(22);
  zip.writeUInt32LE(0x06054b50); // Empty ZIP end-of-central-directory record.
  writeFileSync(archive, zip);
  const expected = digest(archive);
  truncateSync(archive, 4);
  assert.throws(() => verifiedArchive(run, expected), /changed/);
});

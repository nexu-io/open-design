import { installer as renderInstaller } from './installer.mjs';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

const temp = () => mkdtempSync(join(tmpdir(), 'internal-review-'));
const source = file => readFileSync(join(import.meta.dirname, file), 'utf8');

for (const name of ['source.app', 'copy.app']) {
  test(`${name} requires execute permission on the main binary and all four Helpers`,
    { skip: process.platform === 'win32' }, () => {
      const script = renderInstaller('Install.command');
      const verify = script.slice(script.indexOf('verify() {'), script.indexOf('source_app='));
      const app = join(temp(), name);
      const binaries = [join(app, 'Contents/MacOS/OpenDesign')];
      for (const suffix of [' (Renderer)', '', ' (GPU)', ' (Plugin)']) {
        const helper = 'OpenDesign Helper' + suffix;
        const contents = join(app, 'Contents/Frameworks', helper + '.app', 'Contents');
        mkdirSync(join(contents, 'MacOS'), { recursive: true });
        writeFileSync(join(contents, 'Info.plist'), helper);
        const path = join(contents, 'MacOS', helper);
        writeFileSync(path, 'fixture');
        binaries.push(path);
      }
      for (const file of ['MacOS/OpenDesign', 'Resources/app/internal.mjs',
        'Resources/app/package.json', 'Resources/app/dist/electron.js', 'Resources/app/distributions/opendesign.json']) {
        const path = join(app, 'Contents', file);
        mkdirSync(join(path, '..'), { recursive: true });
        writeFileSync(path, 'fixture');
      }
      // Isolate the mode check from signing. Native CI also exercises the real signed bundle.
      const run = () => spawnSync('bash', ['-c', `set -eu
        plutil() { cat "$6"; }
        codesign() { return 0; }
        ${verify}
        if verify "$1"; then exit 0; else exit 1; fi`, 'verify', app]).status;
      for (const binary of binaries) chmodSync(binary, 0o755);
      // Same executable, same Helpers, even a valid signature cannot confer ownership.
      for (const foreign of ['io.open-design.desktop', 'io.nexu.openmotion.desktop', 'io.open-design.desktop.beta']) {
        writeFileSync(join(app, 'Contents/Info.plist'), foreign);
        assert.equal(run(), 1);
      }
      writeFileSync(join(app, 'Contents/Info.plist'), 'io.open-design.desktop.next.test');
      assert.equal(run(), 0);
      for (const binary of binaries) {
        chmodSync(binary, 0o644);
        assert.equal(run(), 1, binary);
        chmodSync(binary, 0o755);
        assert.equal(run(), 0);
      }
    });
}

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

import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { retainFrame } from '../build/retain-frame.ts';
import { describeHosted, frameDigest } from '../build/inventory.ts';

const source = 'b'.repeat(40);

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'design-inventory-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const write = async (path: string, data: string) => writeFile(join(root, path), data);
  await mkdir(join(root, 'dist/.vite'), { recursive: true });
  const manifest = { name: 'design', od: { app: { mount: { expose: './App' } } } };
  const shared = { react: '^19.2.0', 'react-dom/client': '^19.2.0',
    '@opendesignai/contracts': '0.1.0-alpha.5', '@opendesignai/shell-sdk': '0.1.0-alpha.5' };
  await write('dist/.vite/design.json', JSON.stringify({ manifest, shared }));
  await write('dist/.vite/manifest.json', JSON.stringify({ app: { file: 'App.js', isEntry: true } }));
  await write('dist/open-design.json', JSON.stringify(manifest));
  await mkdir(join(root, 'work'));
  await write('work/index.html', 'hello');
  const { revision } = await frameDigest(join(root, 'work'));
  const frame = 'frames/' + revision;
  await mkdir(join(root, frame), { recursive: true });
  await write(frame + '/index.html', 'hello');
  await write('dist/frame-release.json', JSON.stringify({ revision }));
  await write('dist/App.js', JSON.stringify(revision));
  return { root, write, frame, revision };
}

test('binds the module, hidden metadata and only the selected digest', async t => {
  const { root, revision, write } = await fixture(t);
  const inventory = await describeHosted(root, source);
  assert.equal(inventory.frame.revision, revision);
  assert.equal(inventory.source, source);
  assert.equal(inventory.shared.react, '^19.2.0');
  assert.equal(inventory.files['.vite/design.json']?.length, 64);
  await write('frames/old', 'historic');
  assert.deepEqual(await describeHosted(root, source), inventory);
  await write('dist/App.js', 'wrong revision');
  await assert.rejects(describeHosted(root, source), /bind the frame/);
});

test('rejects a malformed source, changed retained bytes and extra files', async t => {
  const { root, frame, write } = await fixture(t);
  await assert.rejects(describeHosted(root, 'main'), /full source/);
  await write(frame + '/index.html', 'changed');
  await assert.rejects(describeHosted(root, source), /digest mismatch/);
  await write(frame + '/index.html', 'hello');
  await write(frame + '/extra.js', 'extra');
  await assert.rejects(describeHosted(root, source), /digest mismatch/);
});

test('rejects maps and links in a release', async t => {
  const { root, frame, write } = await fixture(t);
  await write('dist/App.js.map', 'map');
  await assert.rejects(describeHosted(root, source), /Unsupported/);
  await rm(join(root, 'dist/App.js.map'));
  await symlink('index.html', join(root, frame, 'link.html'));
  await assert.rejects(describeHosted(root, source), /Unsupported/);
});

test('rejects mismatched manifests and incomplete compatibility data', async t => {
  const { root, write } = await fixture(t);
  await write('dist/open-design.json', '{}');
  await assert.rejects(describeHosted(root, source), /Invalid hosted product/);
  await write('dist/.vite/design.json', '{}');
  await assert.rejects(describeHosted(root, source), /Invalid hosted product/);
});

test('rejects empty hidden directories outside the dist metadata allowlist', async t => {
  const { root, frame } = await fixture(t);
  for (const subdir of ['dist/.hidden', 'dist/assets/.vite', 'dist/.vite/.hidden', frame + '/.vite']) {
    const dir = join(root, subdir);
    await mkdir(dir, { recursive: true });
    await assert.rejects(describeHosted(root, source), /Unsupported/);
    await rm(dir, { recursive: true });
  }
});

test('verifies only a regular inventory file and rejects unexpected root entries', async t => {
  const { root, write } = await fixture(t);
  const verify = () => spawnSync(process.execPath, [join(import.meta.dirname, '../build/verify.ts'), root, source],
    { encoding: 'utf8' });
  const bytes = JSON.stringify(await describeHosted(root, source), null, 2) + '\n';
  await rm(join(root, 'work'), { recursive: true });
  await write('frames/other.json', bytes);
  await symlink('frames/other.json', join(root, 'inventory.json'));
  assert.match(verify().stderr, /regular inventory/);
  await rm(join(root, 'inventory.json'));
  await write('inventory.json', bytes);
  assert.equal(verify().status, 0);
  await write('extra.js', 'unexpected');
  assert.match(verify().stderr, /Unexpected hosted entry/);
});

test('never publishes a partial or corrupt frame and can retry without replacing history', async t => {
  const { root, frame, revision, write } = await fixture(t);
  const output = join(root, 'hosted');
  const retain = () => retainFrame(join(root, 'work'), output, revision);
  await write('work/index.html', 'incomplete');
  await assert.rejects(retain(), /digest mismatch/);
  assert.deepEqual(await readdir(join(output, 'frames')), []);
  assert.equal((await readdir(root)).some(path => path.startsWith('.frame-build-')), false);
  await write('work/index.html', 'hello');
  await retain();
  await write('work/index.html', 'replacement');
  await retain();
  assert.equal(await readFile(join(output, frame, 'index.html'), 'utf8'), 'hello');
});

test('the documented verification requires both attestation and a matching inventory', async t => {
  const { root, write } = await fixture(t);
  await rm(join(root, 'work'), { recursive: true });
  await write('inventory.json', JSON.stringify(await describeHosted(root, source), null, 2) + '\n');
  const cwd = join(import.meta.dirname, '../../..');
  const readme = await readFile(join(cwd, 'apps/web/shell/README.md'), 'utf8');
  const commands = [...readme.matchAll(/```sh\n([\s\S]*?)```/g)]
    .find(match => match[1]?.includes('gh attestation verify'))?.[1];
  assert.ok(commands);
  const verify = (status: number) => spawnSync('sh', ['-c', 'gh() { return ' + status + '; }\n' + commands], {
    cwd, encoding: 'utf8', env: { PATH: process.env.PATH, HOSTED: root, SOURCE: source },
  });
  const unsigned = verify(23);
  assert.equal(unsigned.status, 23);
  assert.doesNotMatch(unsigned.stdout, /Verified hosted Design/);
  const signed = verify(0);
  assert.equal(signed.status, 0, signed.stderr);
  assert.match(signed.stdout, /Verified hosted Design/);
  await write('inventory.json', '{}');
  const tampered = verify(0);
  assert.notEqual(tampered.status, 0);
  assert.match(tampered.stderr, /Hosted inventory mismatch/);
});

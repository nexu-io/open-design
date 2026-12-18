import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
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

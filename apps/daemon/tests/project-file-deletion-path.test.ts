import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { deleteProjectFile, resolveProjectDeletePath, resolveProjectFilePath } from '../src/projects.js';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(root => fs.rm(root, { recursive: true, force: true }))); });
async function root() {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'od-delete-path-'));
  roots.push(directory);
  return fs.realpath(directory);
}

it('delete retry resolves a confined absent descendant while read resolution still requires bytes', async () => {
  const projects = await root();
  await fs.mkdir(path.join(projects, 'p'));
  expect(await resolveProjectDeletePath(projects, 'p', 'pages/missing.html')).toEqual({
    filePath: path.join(projects, 'p', 'pages/missing.html'), name: 'pages/missing.html',
  });
  await expect(resolveProjectFilePath(projects, 'p', 'pages/missing.html')).rejects.toMatchObject({ code: 'ENOENT' });
});

it('delete retry cannot traverse or follow a symlinked existing prefix out of its project', async () => {
  const projects = await root();
  const outside = await root();
  await fs.mkdir(path.join(projects, 'p'));
  await fs.symlink(outside, path.join(projects, 'p', 'escape'));
  await expect(resolveProjectDeletePath(projects, 'p', '../other/missing.html')).rejects.toThrow();
  await expect(resolveProjectDeletePath(projects, 'p', 'escape/missing.html')).rejects.toMatchObject({ code: 'EPATHESCAPE' });
});

it('imported-root delete retries keep the existing hidden-file policy', async () => {
  const projects = await root();
  const imported = await root();
  await expect(resolveProjectDeletePath(projects, 'p', '.private/missing.html', {
    baseDir: imported, importedFrom: 'folder',
  })).rejects.toThrow();
});

function deckManifest(entry: string) {
  return JSON.stringify({ version: 1, kind: 'deck', renderer: 'deck-html', exports: ['html'], entry });
}

it('deletes only the matching nested manifest in an imported folder', async () => {
  const projects = await root();
  const imported = await root();
  const metadata = { baseDir: imported, importedFrom: 'folder' };
  const entry = 'pages/index.html';
  const sibling = 'pages/other.html';
  await fs.mkdir(path.join(imported, 'pages'));
  for (const name of [entry, sibling]) {
    await fs.writeFile(path.join(imported, name), name);
    await fs.writeFile(path.join(imported, name + '.artifact.json'), deckManifest(name));
  }

  await deleteProjectFile(projects, 'p', entry, metadata);

  await expect(fs.stat(path.join(imported, entry + '.artifact.json'))).rejects.toMatchObject({ code: 'ENOENT' });
  expect(await fs.readFile(path.join(imported, sibling), 'utf8')).toBe(sibling);
  expect(await fs.readFile(path.join(imported, sibling + '.artifact.json'), 'utf8')).toBe(deckManifest(sibling));
});

it.each(['{', '{"entry":"index.html"}', deckManifest('other.html')])(
  'preserves an unowned sidecar on deletion (%s)', async raw => {
    const projects = await root();
    const dir = path.join(projects, 'p');
    await fs.mkdir(dir);
    await fs.writeFile(path.join(dir, 'index.html'), 'page');
    const sidecar = path.join(dir, 'index.html.artifact.json');
    await fs.writeFile(sidecar, raw);
    await deleteProjectFile(projects, 'p', 'index.html');
    expect(await fs.readFile(sidecar, 'utf8')).toBe(raw);
  },
);

it.each(['inside', 'outside'])('does not follow a manifest symlink %s the project', async location => {
  const projects = await root();
  const dir = path.join(projects, 'p');
  await fs.mkdir(dir);
  await fs.writeFile(path.join(dir, 'index.html'), 'page');
  const target = path.join(location === 'inside' ? dir : await root(), 'other.json');
  const sidecar = path.join(dir, 'index.html.artifact.json');
  await fs.writeFile(target, deckManifest('index.html'));
  await fs.symlink(target, sidecar);
  await deleteProjectFile(projects, 'p', 'index.html');
  expect(await fs.readlink(sidecar)).toBe(target);
  expect(await fs.readFile(target, 'utf8')).toBe(deckManifest('index.html'));
});

it('leaves the manifest readable when unlinking the entry fails', async () => {
  const projects = await root();
  const dir = path.join(projects, 'p');
  await fs.mkdir(path.join(dir, 'index.html'), { recursive: true });
  const sidecar = path.join(dir, 'index.html.artifact.json');
  await fs.writeFile(sidecar, deckManifest('index.html'));
  await expect(deleteProjectFile(projects, 'p', 'index.html')).rejects.toThrow();
  expect(await fs.readFile(sidecar, 'utf8')).toBe(deckManifest('index.html'));
});

it('rejects an imported alias to a hidden entry before touching either file', async () => {
  const projects = await root();
  const imported = await root();
  const hidden = path.join(imported, '.private.html');
  await fs.writeFile(hidden, 'private');
  await fs.writeFile(hidden + '.artifact.json', deckManifest('.private.html'));
  await fs.symlink(hidden, path.join(imported, 'index.html'));
  await expect(resolveProjectDeletePath(projects, 'p', 'index.html', {
    baseDir: imported, importedFrom: 'folder',
  })).rejects.toThrow('hidden path');
  expect(await fs.readFile(hidden, 'utf8')).toBe('private');
  expect(await fs.readFile(hidden + '.artifact.json', 'utf8')).toBe(deckManifest('.private.html'));
});

it('rejects a symlink to a reserved version path before deletion', async () => {
  const projects = await root();
  const dir = path.join(projects, 'p');
  await fs.mkdir(path.join(dir, '.file-versions'), { recursive: true });
  await fs.symlink(path.join(dir, '.file-versions'), path.join(dir, 'alias'));
  await expect(resolveProjectDeletePath(projects, 'p', 'alias/index.html')).rejects.toThrow('reserved project path');
});

it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'leaves unreadable JSON alone without blocking deletion in a writable imported folder', async () => {
    const projects = await root();
    const imported = await root();
    const entry = path.join(imported, 'index.html');
    const sidecar = entry + '.artifact.json';
    await fs.writeFile(entry, 'page');
    await fs.writeFile(sidecar, '{}', { mode: 0 });
    await expect(fs.readFile(sidecar)).rejects.toMatchObject({ code: 'EACCES' });
    await deleteProjectFile(projects, 'p', 'index.html', { baseDir: imported, importedFrom: 'folder' });
    await expect(fs.stat(entry)).rejects.toMatchObject({ code: 'ENOENT' });
    await fs.chmod(sidecar, 0o600);
    expect(await fs.readFile(sidecar, 'utf8')).toBe('{}');
  },
);

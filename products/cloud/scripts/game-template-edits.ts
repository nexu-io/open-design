// Review source changes to a hosted game without importing its unchanged assets into Git.
import assert from 'node:assert/strict';
import { lstat, mkdir, readFile, readdir, writeFile, mkdtemp, rename, rm } from 'node:fs/promises';
import path from 'node:path';
import { isMain } from '../shared/entry.ts';
import { gameBundleUrl, maxGameBundleBytes, resolveGameBundleUrl, type GameBundle } from '../shared/hosted-game-templates.ts';
import { readProjectZip } from '../shared/project-zip.ts';
import { downloadVerifiedBytes, mediaDigest } from '../shared/repository-media.ts';
import { zip } from './zip.mjs';
import { writeJSON } from './runtime-assets.mjs';

function checkEditFile(name: string, data: Buffer) {
  assert(data.length <= 1024 * 1024, 'Changed source exceeds the 1 MiB Git edit limit: ' + name);
  assert(!data.subarray(0, 50).toString().startsWith('version https://git-lfs.github.com/spec/v1'), 'Unresolved LFS pointer: ' + name);
}

type Edits = { base: GameBundle; removed: string[] };
async function optionalJson(file: string) {
  try { return JSON.parse(await readFile(file, 'utf8')); }
  catch (error) { if (error.code !== 'ENOENT') throw error; return undefined; }
}

async function tree(dir: string, prefix = '', files = new Map<string, Buffer>()) {
  const folder = path.join(dir, prefix);
  assert((await lstat(folder)).isDirectory(), 'Expected a game directory: ' + folder);
  for (const entry of await readdir(folder, { withFileTypes: true })) {
    if (entry.name === '.git' || entry.name === '.DS_Store' || (!prefix && entry.name === '.opengame-edit.json')) continue;
    const name = prefix + entry.name;
    if (entry.isDirectory()) await tree(dir, name + '/', files);
    else {
      assert(entry.isFile() && !['publish', 'trailer'].includes(name.split('/')[0]), 'Unexpected game file: ' + name);
      files.set(name, await readFile(path.join(dir, name)));
    }
  }
  return files;
}

async function baseFiles(id: string, lock: GameBundle, root: string) {
  assert(/^[a-f0-9]{64}$/.test(lock.sha256), 'Invalid source digest');
  assert(Number.isSafeInteger(lock.bytes) && lock.bytes > 0 && lock.bytes <= maxGameBundleBytes);
  if (lock.format === 'html') {
    const htmlBytes = await downloadVerifiedBytes(resolveGameBundleUrl(lock), { ...lock, credentials: 'omit' });
    const cardBytes = await readFile(path.join(root, id, 'game.json'));
    const card = JSON.parse(cardBytes.toString('utf8'));
    assert.equal(card?.id, id);
    const files = new Map<string, Buffer>([
      ['game.json', cardBytes],
      ['index.html', htmlBytes],
    ]);
    if (isLocalCoverPath(card.cover)) {
      assertSafeRelativeCover(card.cover);
      files.set(card.cover, await readFile(path.join(root, id, card.cover)));
    }
    return files;
  }
  const files = readProjectZip(await downloadVerifiedBytes(gameBundleUrl(lock.sha256), lock));
  assert.equal(JSON.parse(files.get('game.json')!.toString()).id, id);
  return files;
}

export function isLocalCoverPath(cover: unknown): cover is string {
  return typeof cover === 'string' && Boolean(cover) && !/^(?:[a-z]+:|\/)/i.test(cover);
}

export function assertSafeRelativeCover(cover: string) {
  assert(!path.isAbsolute(cover) && !cover.split(/[\\/]/).includes('..'), 'Unsafe cover path: ' + cover);
}

function archive(id: string, files: Map<string, Buffer>) {
  const card = JSON.parse(files.get('game.json')?.toString() ?? 'null');
  assert(files.has('index.html') && card?.id === id, `Invalid game archive: ${id}`);
  if (isLocalCoverPath(card.cover)) {
    assertSafeRelativeCover(card.cover);
    assert(files.has(card.cover), `Missing cover file in game archive: ${id}/${card.cover}`);
  }
  const bytes = zip([...files.keys()].sort().map(name => ({ name, data: files.get(name)! })), { deflate: true });
  assert(bytes.length <= maxGameBundleBytes);
  readProjectZip(bytes);
  return bytes;
}

export async function editedBundle(root: string, id: string): Promise<Buffer | undefined> {
  const dir = path.join(root, '..', 'game-edits', id);
  const edits: Edits | undefined = await optionalJson(path.join(dir, 'edits.json'));
  if (!edits) return;
  const files = await baseFiles(id, edits.base, root);
  for (const name of edits.removed) assert(files.delete(name), 'Missing base file: ' + name);
  const changes = await tree(path.join(dir, 'files')).catch(error => {
    if (error.code !== 'ENOENT') throw error;
    return [];
  });
  for (const [name, bytes] of changes) {
    checkEditFile(name, bytes);
    files.set(name, bytes);
  }
  return archive(id, files);
}

async function writeFiles(dir: string, files: Map<string, Buffer>) {
  await mkdir(dir, { recursive: true });
  for (const [name, bytes] of files) {
    const target = path.join(dir, name);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, bytes, { flag: 'wx' });
  }
}

export async function edit(command: string, id: string, workspace: string, templates = path.resolve('templates')) {
  assert(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/.test(id));
  const root = path.join(templates, 'games'), indexPath = path.join(templates, 'game-downloads.json');
  const index = JSON.parse(await readFile(indexPath, 'utf8'));
  const lock = index.games[id];
  assert(lock, 'Edit source-backed games directly in templates/games');
  const editRoot = path.join(templates, 'game-edits');
  const dir = path.join(editRoot, id);
  const dest = path.resolve(workspace, id);
  assert(!dest.startsWith(templates + path.sep), 'Choose a separate development directory');
  const previous: Edits | undefined = await optionalJson(path.join(dir, 'edits.json'));
  const base = previous?.base ?? lock;
  if (command === 'open') {
    await mkdir(path.dirname(dest), { recursive: true });
    await mkdir(dest); // Never replace a previous editing session.
    try {
      const bytes = await editedBundle(root, id);
      if (bytes) assert.equal(mediaDigest(bytes), lock.sha256);
      const files = bytes ? readProjectZip(bytes) : await baseFiles(id, lock, root);
      // Catalog copy and artwork in Git may be newer than the original hosted ZIP.
      const card = JSON.parse(await readFile(path.join(root, id, 'game.json'), 'utf8'));
      files.set('game.json', await readFile(path.join(root, id, 'game.json')));
      if (isLocalCoverPath(card.cover)) {
        assertSafeRelativeCover(card.cover);
        files.set(card.cover, await readFile(path.join(root, id, card.cover)));
      }
      await writeFiles(dest, files);
      await writeJSON(path.join(dest, '.opengame-edit.json'), { id, sha256: lock.sha256 });
    } catch (error) { await rm(dest, { recursive: true, force: true }); throw error; }
    return;
  }
  assert.equal(command, 'save');
  const sessionFile = path.join(dest, '.opengame-edit.json');
  const session = await optionalJson(sessionFile);
  assert(session?.id === id && session.sha256 === lock.sha256, 'Source pin changed; reopen and reapply the edit');
  const original = await baseFiles(id, base, root);
  const current = await tree(dest);
  const bytes = archive(id, current);
  const card = JSON.parse(current.get('game.json')!.toString());
  const changes = new Map([...current].filter(([name, value]) => !original.get(name)?.equals(value)));
  for (const [name, data] of changes) checkEditFile(name, data);
  const removed = [...original.keys()].filter(name => !current.has(name)).sort();
  await mkdir(editRoot, { recursive: true });
  const staged = await mkdtemp(path.join(editRoot, '.stage-'));
  try {
    await writeFiles(path.join(staged, 'files'), changes);
    await writeJSON(path.join(staged, 'edits.json'), { base, removed });
    if (previous) await rename(dir, path.join(staged, '.previous'));
    try { await rename(staged, dir); }
    catch (error) { if (previous) await rename(path.join(staged, '.previous'), dir); throw error; }
    await rm(path.join(dir, '.previous'), { recursive: true, force: true });
  } finally { await rm(staged, { recursive: true, force: true }); }
  await writeFile(path.join(root, id, 'game.json'), current.get('game.json')!);
  if (isLocalCoverPath(card.cover) && current.has(card.cover)) {
    assertSafeRelativeCover(card.cover);
    const cover = path.join(root, id, card.cover);
    await mkdir(path.dirname(cover), { recursive: true });
    await writeFile(cover, current.get(card.cover)!);
  }
  index.games[id] = { sha256: mediaDigest(bytes), bytes: bytes.length };
  await writeJSON(indexPath, index);
  await writeJSON(sessionFile, { id, sha256: index.games[id].sha256 });
}

if (isMain(import.meta.url)) {
  const [command, id, workspace] = process.argv.slice(2);
  assert(['open', 'save'].includes(command) && id && workspace, 'Usage: game-template-edits.ts open|save GAME DIRECTORY');
  await edit(command, id, workspace);
}

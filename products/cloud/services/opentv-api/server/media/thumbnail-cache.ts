import { createHash } from 'node:crypto';
import { lstat, readdir, rm } from 'node:fs/promises';
import path from 'node:path';

export function hash(value: string) {
  return createHash('sha256').update(value).digest('hex').slice(0, 24);
}

export function prefix(relativePath: string) {
  return '.thumb-' + hash(relativePath) + '-';
}

// Projects are protected from general storage maintenance. Only these exact
// derived names belong to this cache. Never prune covers, uploads or links.
const derived = /^\.thumb-([a-f0-9]{24})-[a-f0-9]{24}-(320|480|640)\.(jpg|png)$/;
const quota = 128 * 1024 * 1024;
type Entry = { size: number; mtimeMs: number };
type Index = { entries: Map<string, Entry>; scanned: number };
const indexes = new Map<string, Index>();
const writes = new Map<string, Promise<void>>();

async function collectSources(dir: string, relative: string, hashes: Set<string>) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || (relative === 'assets' && entry.name === 'thumbnails')) continue;
    const name = relative + '/' + entry.name;
    if (entry.isDirectory()) await collectSources(path.join(dir, entry.name), name, hashes);
    else if (entry.isFile()) hashes.add(hash(name));
  }
}

async function scan(dir: string) {
  const entries = new Map<string, Entry>();
  const names = (await readdir(dir)).filter(name => derived.test(name));
  const sources = new Set<string>();
  // Fail closed on an incomplete walk. An unreadable subtree is not evidence
  // that an original has been deleted.
  const complete = !names.length || await collectSources(path.dirname(dir), 'assets', sources).then(() => true, () => false);
  for (const name of names) {
    const file = path.join(dir, name);
    const info = await lstat(file).catch(() => null);
    if (!info?.isFile()) continue;
    if (complete && !sources.has(derived.exec(name)![1])) {
      await rm(file, { force: true });
    } else {
      entries.set(name, { size: info.size, mtimeMs: info.mtimeMs });
    }
  }
  const index = { entries, scanned: Date.now() };
  indexes.delete(dir);
  if (indexes.size >= 16) indexes.delete(indexes.keys().next().value!);
  indexes.set(dir, index);
  return index;
}

export function deleteCachedFrames(dir: string, relative: string) {
  return serialize(dir, async () => {
    const start = prefix(relative);
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const { name } = entry;
      if (!entry.isFile() || !name.startsWith(start) || !derived.test(name)) continue;
      await rm(path.join(dir, name), { force: true });
      indexes.get(dir)?.entries.delete(name);
    }
  });
}

// Serialize publication and pruning per project, without holding a lock during
// FFmpeg. Rebuild the bounded index on first use and hourly while in use.
function serialize(dir: string, run: () => Promise<void>) {
  const result = (writes.get(dir) ?? Promise.resolve()).catch(() => {}).then(async () => {
    if (!(await lstat(dir)).isDirectory()) throw new Error('Invalid cache directory');
    await run();
  });
  writes.set(dir, result);
  return result.finally(() => {
    if (writes.get(dir) === result) writes.delete(dir);
  });
}

export function maintainThumbnails(dir: string, publication?: {
  name: string; relative: string; version: string; publish: () => Promise<void>;
}) {
  const expired = () => Date.now() - (indexes.get(dir)?.scanned ?? -Infinity) >= 3_600_000;
  if (!publication && !expired()) return;
  return serialize(dir, async () => {
    const { entries } = expired() ? await scan(dir) : indexes.get(dir)!;
    if (publication) {
      const { name, relative, version } = publication;
      await publication.publish();
      const { size, mtimeMs } = await lstat(path.join(dir, name));
      entries.set(name, { size, mtimeMs });
      const start = prefix(relative);
      for (const key of entries.keys()) {
        if (key.startsWith(start) && !key.startsWith(start + version + '-')) {
          await rm(path.join(dir, key), { force: true });
          entries.delete(key);
        }
      }
    }
    let bytes = 0;
    for (const entry of entries.values()) bytes += entry.size;
    const overQuota = () => bytes > quota || entries.size > 4096;
    if (!overQuota()) return;
    for (const [name, entry] of [...entries].sort((a, b) => a[1].mtimeMs - b[1].mtimeMs)) {
      if (!overQuota()) break;
      await rm(path.join(dir, name), { force: true });
      entries.delete(name);
      bytes -= entry.size;
    }
  });
}

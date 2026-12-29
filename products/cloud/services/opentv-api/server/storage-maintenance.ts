import { randomUUID } from 'node:crypto';
import { lstat, mkdir, readdir, realpath, unlink, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { renameWithRetry } from './rename-with-retry.ts';

function inside(parent: string, file: string) {
  const rel = path.relative(parent, file);
  return !path.isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + path.sep);
}

export async function directorySafe(dir: string, paths: { home: string; temp: string; profile?: string; projects: string }) {
  // macOS /var is itself an alias. Resolve trusted OS anchors only, then
  // reject links (including Windows junctions) at every level below them.
  const anchor = [paths.home, paths.temp, ...(paths.profile ? [path.dirname(paths.profile)] : [])].find(base => inside(base, dir))
    ?? path.parse(dir).root;
  let current = anchor;
  for (const part of path.relative(anchor, dir).split(path.sep)) {
    current = path.join(current, part);
    const info = await lstat(current);
    if (!info.isDirectory()) return false;
    if (await lstat(path.join(current, 'project.json')).catch(error => {
      if (error.code !== 'ENOENT') throw error;
      return null;
    })) return false;
  }
  const info = await lstat(dir);
  // A private home or Electron profile may use a user-private group (umask
  // 0002). Keep shared temporary caches and external locations owner-write only.
  const inTemp = inside(paths.temp, dir);
  const privateRoot = [paths.home, paths.profile].some(base =>
    base && inside(base, dir) && (!inTemp || !inside(base, paths.temp)));
  if (process.getuid && (info.uid !== process.getuid() || (info.mode & (privateRoot ? 0o002 : 0o022)))) return false;
  const projects = await realpath(paths.projects).catch(() => path.resolve(paths.projects));
  const canonical = await realpath(dir);
  return !inside(projects, canonical) && !inside(canonical, projects);
}

export function managedTemplateCache(home: string, environment: 'prod' | 'test') {
  return path.resolve(home, '.opentv', 'cache', environment === 'test' ? 'test' : '.');
}

export const managedNames = {
  templates: /^[a-f0-9]{64}\.zip$/,
  vision: /^[a-f0-9]{16}$/,
  models: /^FL2VA\/(?:transformer|text_encoder|audio_vae|video_vae\/source)\/model(?:-\d+-of-\d+)?\.safetensors$/,
};

// Mark each participant before checking for conflicts. Simultaneous operations
// can both back off, but cannot both pass. PID checks tolerate a crashed owner.
export async function reserveH3(mode: 'use' | 'clean' | 'openskydive' | 'logs', home = os.homedir()) {
  // Keep the existing exclusive marker for older H3 processes. Log cleanup
  // can ignore OpenSkydive leases because MLX never writes H3 logs.
  const kind = mode === 'logs' ? 'clean' : mode;
  const root = path.join(home, '.opentv', 'h3-activity');
  await mkdir(root, { recursive: true, mode: 0o700 });
  if (!(await lstat(root)).isDirectory()) throw new Error('Unsafe H3 lease directory');
  const marker = path.join(root, `${kind}-${process.pid}-${randomUUID()}`);
  await writeFile(marker, '', { flag: 'wx', mode: 0o600 });
  const release = () => unlink(marker).catch(() => undefined);
  try {
    for (const name of await readdir(root)) {
      const owner = /^(use|clean|openskydive)-(\d+)-[a-f0-9-]{36}$/.exec(name);
      const file = path.join(root, name);
      if (!owner || file === marker) continue;
      try {
        process.kill(Number(owner[2]), 0);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ESRCH') {
          // A crashed worker can leave its lease behind. Retire its empty
          // marker before a later process can inherit the same PID.
          const info = await lstat(file).catch(() => null);
          if (info?.isFile() && info.nlink === 1 && info.size === 0) await unlink(file).catch(() => undefined);
          continue;
        }
      }
      if (kind !== 'clean' && owner[1] !== 'clean') continue;
      if (mode === 'logs' && owner[1] === 'openskydive') continue;
      throw new Error('Local H3 is busy');
    }
    return release;
  } catch (error) {
    await release();
    throw error;
  }
}

// Rotate while holding the installation lock, before the first log write.
export async function rotateH3Log(file: string) {
  const info = await lstat(file).catch(error => {
    if (error.code !== 'ENOENT') throw error;
  });
  if (!info) return;
  if (!info.isFile() || info.nlink !== 1) throw new Error('Unsafe local log');
  if (info.size >= 8 * 1024 * 1024) await renameWithRetry(file, file + '.1');
}

// Keep the current artifact, then retain the newest entries within the budget.
// Never recurse into build scratch directories or remove unrecognized files.
export async function pruneCache(current: string, kind: 'vision' | 'templates',
  budget = kind === 'templates' ? 2 * 1024 ** 3 : 64 * 1024 ** 2, now = Date.now()) {
  const dir = path.dirname(current);
  const home = os.homedir();
  const paths = {
    home, temp: os.tmpdir(), projects: path.resolve(process.env.OPENTV_PROJECTS_DIR?.trim() || path.join(home, 'OpenTVProjects')),
  };
  if (!await directorySafe(dir, paths)) return;
  const files = [];
  for (const name of await readdir(dir)) {
    if (!managedNames[kind].test(name)) continue;
    const file = path.join(dir, name);
    const info = await lstat(file).catch(() => null);
    if (info?.isFile() && info.nlink === 1) files.push({ file, size: info.size, time: info.mtimeMs });
  }
  let remaining = budget - (files.find(entry => entry.file === current)?.size ?? 0);
  for (const entry of files.sort((a, b) => b.time - a.time)) {
    if (entry.file === current) continue;
    if (entry.time < now - 30 * 86400_000 || entry.size > remaining) {
      if (!await directorySafe(dir, paths)) return;
      await unlink(entry.file).catch(() => undefined);
    } else {
      remaining -= entry.size;
    }
  }
}

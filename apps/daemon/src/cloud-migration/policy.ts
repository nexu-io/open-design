import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const MiB = 1024 ** 2;
const excluded = /^(?:\.env(?:[._].*)?|\.envrc|\.git|\.git-credentials|\.ssh|\.aws|\.azure|\.gcloud|\.kube|node_modules|\.DS_Store|.*\.(?:pem|key)|id_(?:rsa|ed25519|ecdsa|dsa).*|credentials\.json|\.npmrc|\.netrc)$/i;

export class MigrationError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
}

export function check(condition: unknown, status = 400, message = 'Invalid migration request'): asserts condition {
  if (!condition) throw new MigrationError(status, message);
}

export function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(v => typeof v === 'string' && v.trim().length > 0);
}

export function digest(bytes: Buffer | string) {
  return createHash('sha256').update(bytes).digest('hex');
}

export interface Candidate {
  root: string;
  name: string;
  sizeBytes: number;
  mtimeMs: number;
  ino: number;
  dev: number;
}

export async function inspectRoot(directory: string, counters: {
  excludedSecretsCount: number;
  excludedSecretExamples: string[];
  oversizedSkippedCount: number;
}, protectedDir?: string) {
  const root = await realpath(directory);
  if (protectedDir) {
    const data = await realpath(protectedDir).catch(() => path.resolve(protectedDir));
    if (root === data || root.startsWith(data + path.sep) || data.startsWith(root + path.sep) || root === path.parse(root).root) return;
  }
  if (!(await lstat(directory)).isDirectory() || root.split(path.sep).some(part => excluded.test(part))) return;
  const files: Candidate[] = [];
  const skippedSensitiveFiles: string[] = [];
  let total = 0;
  const pending = [''];
  while (pending.length) {
    const prefix = pending.pop()!;
    const dir = path.resolve(root, prefix);
    if (await realpath(dir) !== dir) return;
    for (const part of (await readdir(dir)).sort()) {
      if (/[\\\x00-\x1f\x7f]/.test(part)) continue;
      const name = prefix + part;
      if (excluded.test(part)) {
        skippedSensitiveFiles.push(name);
        counters.excludedSecretsCount++;
        if (counters.excludedSecretExamples.length < 8) counters.excludedSecretExamples.push(name);
        continue;
      }
      const absolute = path.join(root, name);
      const stat = await lstat(absolute);
      if (stat.isSymbolicLink() || await realpath(absolute) !== absolute) continue;
      if (stat.isDirectory()) pending.push(name + '/');
      if (!stat.isFile()) continue;
      if (stat.size > 100 * MiB) {
        counters.oversizedSkippedCount++;
        continue;
      }
      total += stat.size;
      if (total > 256 * MiB || files.length >= 2000) {
        counters.oversizedSkippedCount++;
        return;
      }
      files.push({ root, name, sizeBytes: stat.size, mtimeMs: stat.mtimeMs, ino: stat.ino, dev: stat.dev });
    }
  }
  files.sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0);
  if (files.length) return { root, files, total, skippedSensitiveFiles };
}

// Check the opened descriptor too, so a replacement between realpath and open
// cannot turn a scanned name into a different file.
export async function verifiedBytes(file: Candidate) {
  const absolute = path.join(file.root, file.name);
  try {
    check(await realpath(absolute) === absolute);
    const handle = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const verify = async () => {
        const stat = await handle.stat();
        check(stat.isFile() && stat.dev === file.dev && stat.ino === file.ino &&
          stat.size === file.sizeBytes && stat.mtimeMs === file.mtimeMs);
      };
      await verify();
      const bytes = Buffer.alloc(file.sizeBytes);
      let offset = 0;
      while (offset < bytes.length) {
        const { bytesRead } = await handle.read(bytes, offset, bytes.length - offset, offset);
        check(bytesRead);
        offset += bytesRead;
      }
      await verify();
      return bytes;
    } finally {
      await handle.close();
    }
  } catch {
    throw new MigrationError(409, 'Project changed. Scan again.');
  }
}

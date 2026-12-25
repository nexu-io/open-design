import { constants } from 'node:fs';
import { lstat, open, readdir, realpath } from 'node:fs/promises';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type {
  MigrationLimits,
  MigrationOversizedFile,
  MigrationSkipReason,
  MigrationSkipRemediation,
} from '@open-design/contracts';

export const MiB = 1024 ** 2;
export const MAX_SINGLE_FILE_BYTES = 100 * MiB;
export const MAX_PROJECT_BYTES = 256 * MiB;
export const MAX_PROJECT_FILES = 2000;
export const MAX_STAT_PROBE_ENTRIES = 10_000;

export const DEFAULT_MIGRATION_LIMITS: MigrationLimits = Object.freeze({
  maxProjectBytes: MAX_PROJECT_BYTES,
  maxFileCount: MAX_PROJECT_FILES,
  maxSingleFileBytes: MAX_SINGLE_FILE_BYTES,
});

const excluded = /^(?:\.env(?:[._].*)?|\.envrc|\.git|\.git-credentials|\.ssh|\.aws|\.azure|\.gcloud|\.kube|node_modules|\.DS_Store|.*\.(?:pem|key)|id_(?:rsa|ed25519|ecdsa|dsa).*|credentials\.json|\.npmrc|\.netrc)$/i;

export class MigrationError extends Error {
  constructor(readonly status: number, message: string, readonly code?: string) {
    super(message);
    this.name = 'MigrationError';
  }
}

export function check(
  condition: unknown,
  status = 400,
  message = 'Invalid migration request',
  code?: string,
): asserts condition {
  if (!condition) throw new MigrationError(status, message, code);
}

export function strings(value: unknown): value is string[] {
  return Array.isArray(value) && value.every(v => typeof v === 'string' && v.trim().length > 0);
}

export function digest(bytes: Buffer | string): string {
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

export function computeManifestDigest(files: readonly Candidate[]): string {
  const canonical = [...files]
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .map(file => `${file.name}\0${file.sizeBytes}\0${file.mtimeMs}\0${file.ino}`)
    .join('\n');
  return digest(canonical);
}

export interface InspectRootOk {
  status: 'ok';
  root: string;
  files: Candidate[];
  total: number;
  observedBytes: number;
  observedFileCount: number;
  skippedSensitiveFiles: string[];
  oversizedFiles: MigrationOversizedFile[];
}

export interface InspectRootSkipped {
  status: 'skipped';
  reason: MigrationSkipReason;
  root?: string;
  observedBytes: number;
  observedFileCount: number;
  statsTruncated: boolean;
  skippedSensitiveFiles: string[];
  oversizedFiles: MigrationOversizedFile[];
  remediation: MigrationSkipRemediation;
}

export type InspectRootResult = InspectRootOk | InspectRootSkipped;

export function buildSkipRemediation(
  reason: MigrationSkipReason,
  options: {
    projectId?: string | undefined;
    observedBytes: number;
    observedFileCount: number;
    limits?: MigrationLimits | undefined;
  },
): MigrationSkipRemediation {
  const limits = options.limits ?? DEFAULT_MIGRATION_LIMITS;
  const maxMiB = Math.round(limits.maxProjectBytes / MiB);
  const observedMiB = (options.observedBytes / MiB).toFixed(1);
  const exportCommand = options.projectId
    ? `od project export ${options.projectId}`
    : undefined;

  switch (reason) {
    case 'project_too_large':
      return {
        code: 'offline_export_or_split',
        message: `Project exceeds the ${maxMiB} MiB cloud archive limit (${observedMiB} MiB observed across ${options.observedFileCount} files). Split large media/assets or export an offline archive before importing.`,
        ...(exportCommand ? { exportCommand } : {}),
      };
    case 'too_many_files':
      return {
        code: 'split_project',
        message: `Project exceeds the ${limits.maxFileCount}-file cloud archive limit (${options.observedFileCount} files observed, ${observedMiB} MiB). Exclude generated build output, split into smaller projects, or export an offline archive.`,
        ...(exportCommand ? { exportCommand } : {}),
      };
    case 'oversized_files_only':
      return {
        code: 'offline_export_or_split',
        message: `All candidate files exceed the ${Math.round(limits.maxSingleFileBytes / MiB)} MiB single-file limit (${observedMiB} MiB observed). Compress or move oversized assets before re-scanning, or keep an offline archive.`,
        ...(exportCommand ? { exportCommand } : {}),
      };
    case 'missing_or_unreadable':
      return {
        code: 'restore_local_folder',
        message: 'Local project directory is missing, offline, or unreadable. Reconnect external storage or restore the folder and scan again.',
      };
    case 'excluded_or_protected_path':
      return {
        code: 'review_excluded_path',
        message: 'Directory is protected, symlinked outside its root, or matches a sensitive path pattern and cannot be uploaded automatically.',
      };
    case 'empty_directory':
      return {
        code: 'review_excluded_path',
        message: 'No uploadable files remain after sensitive-file filtering. Add project files or verify the folder contents before retrying.',
      };
  }
}

export async function inspectRoot(
  directory: string,
  counters: {
    excludedSecretsCount: number;
    excludedSecretExamples: string[];
    oversizedSkippedCount: number;
  },
  protectedDir?: string,
  options?: {
    projectId?: string;
    limits?: MigrationLimits;
    maxStatProbeEntries?: number;
  },
): Promise<InspectRootResult> {
  const limits = options?.limits ?? DEFAULT_MIGRATION_LIMITS;
  const maxProbeEntries = options?.maxStatProbeEntries ?? MAX_STAT_PROBE_ENTRIES;
  const skippedSensitiveFiles: string[] = [];
  const oversizedFiles: MigrationOversizedFile[] = [];

  let root: string;
  let rootStat;
  try {
    root = await realpath(directory);
    rootStat = await lstat(directory);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code ?? '';
    if (['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'ELOOP'].includes(code)) {
      return {
        status: 'skipped',
        reason: 'missing_or_unreadable',
        observedBytes: 0,
        observedFileCount: 0,
        statsTruncated: false,
        skippedSensitiveFiles,
        oversizedFiles,
        remediation: buildSkipRemediation('missing_or_unreadable', {
          projectId: options?.projectId,
          observedBytes: 0,
          observedFileCount: 0,
          limits,
        }),
      };
    }
    throw error;
  }

  if (protectedDir) {
    const data = await realpath(protectedDir).catch(() => path.resolve(protectedDir));
    if (root === data || root.startsWith(data + path.sep) || data.startsWith(root + path.sep) || root === path.parse(root).root) {
      return {
        status: 'skipped',
        reason: 'excluded_or_protected_path',
        root,
        observedBytes: 0,
        observedFileCount: 0,
        statsTruncated: false,
        skippedSensitiveFiles,
        oversizedFiles,
        remediation: buildSkipRemediation('excluded_or_protected_path', {
          projectId: options?.projectId,
          observedBytes: 0,
          observedFileCount: 0,
          limits,
        }),
      };
    }
  }
  if (!rootStat.isDirectory() || root.split(path.sep).some(part => excluded.test(part))) {
    return {
      status: 'skipped',
      reason: 'excluded_or_protected_path',
      root,
      observedBytes: 0,
      observedFileCount: 0,
      statsTruncated: false,
      skippedSensitiveFiles,
      oversizedFiles,
      remediation: buildSkipRemediation('excluded_or_protected_path', {
        projectId: options?.projectId,
        observedBytes: 0,
        observedFileCount: 0,
        limits,
      }),
    };
  }

  const files: Candidate[] = [];
  let total = 0;
  let observedBytes = 0;
  let observedFileCount = 0;
  let limitReason: 'project_too_large' | 'too_many_files' | null = null;
  let statsTruncated = false;
  const pending = [''];

  while (pending.length) {
    const prefix = pending.pop()!;
    const dir = path.resolve(root, prefix);
    if (await realpath(dir) !== dir) {
      return {
        status: 'skipped',
        reason: 'excluded_or_protected_path',
        root,
        observedBytes,
        observedFileCount,
        statsTruncated,
        skippedSensitiveFiles,
        oversizedFiles,
        remediation: buildSkipRemediation('excluded_or_protected_path', {
          projectId: options?.projectId,
          observedBytes,
          observedFileCount,
          limits,
        }),
      };
    }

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
      if (stat.isDirectory()) {
        pending.push(name + '/');
        continue;
      }
      if (!stat.isFile()) continue;

      observedFileCount++;
      observedBytes += stat.size;

      if (stat.size > limits.maxSingleFileBytes) {
        counters.oversizedSkippedCount++;
        oversizedFiles.push({ name, sizeBytes: stat.size });
        if (limitReason !== null && observedFileCount >= maxProbeEntries) {
          statsTruncated = true;
          break;
        }
        continue;
      }

      if (limitReason !== null) {
        // Keep lightweight stat accounting bounded once a project cap is breached
        // so callers receive honest size/file totals without silent dropping.
        if (observedFileCount >= maxProbeEntries) {
          statsTruncated = true;
          break;
        }
        continue;
      }

      total += stat.size;
      if (total > limits.maxProjectBytes) {
        limitReason = 'project_too_large';
        counters.oversizedSkippedCount++;
        files.length = 0;
        if (observedFileCount >= maxProbeEntries) {
          statsTruncated = true;
          break;
        }
        continue;
      }
      if (files.length >= limits.maxFileCount) {
        limitReason = 'too_many_files';
        counters.oversizedSkippedCount++;
        files.length = 0;
        if (observedFileCount >= maxProbeEntries) {
          statsTruncated = true;
          break;
        }
        continue;
      }
      files.push({ root, name, sizeBytes: stat.size, mtimeMs: stat.mtimeMs, ino: stat.ino, dev: stat.dev });
    }
    if (statsTruncated) break;
  }

  if (limitReason !== null) {
    return {
      status: 'skipped',
      reason: limitReason,
      root,
      observedBytes,
      observedFileCount,
      statsTruncated,
      skippedSensitiveFiles,
      oversizedFiles,
      remediation: buildSkipRemediation(limitReason, {
        projectId: options?.projectId,
        observedBytes,
        observedFileCount,
        limits,
      }),
    };
  }

  files.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  if (files.length === 0) {
    const reason: MigrationSkipReason = oversizedFiles.length > 0 ? 'oversized_files_only' : 'empty_directory';
    return {
      status: 'skipped',
      reason,
      root,
      observedBytes,
      observedFileCount,
      statsTruncated: false,
      skippedSensitiveFiles,
      oversizedFiles,
      remediation: buildSkipRemediation(reason, {
        projectId: options?.projectId,
        observedBytes,
        observedFileCount,
        limits,
      }),
    };
  }

  return {
    status: 'ok',
    root,
    files,
    total,
    observedBytes,
    observedFileCount,
    skippedSensitiveFiles,
    oversizedFiles,
  };
}

// Check the opened descriptor too, so a replacement between realpath and open
// cannot turn a scanned name into a different file.
export async function verifiedBytes(file: Candidate): Promise<Buffer> {
  const absolute = path.join(file.root, file.name);
  try {
    check(await realpath(absolute) === absolute);
    const handle = await open(absolute, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const verify = async () => {
        const stat = await handle.stat();
        check(
          stat.isFile() &&
          stat.dev === file.dev &&
          stat.ino === file.ino &&
          stat.size === file.sizeBytes &&
          stat.mtimeMs === file.mtimeMs,
        );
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
    throw new MigrationError(409, 'Project changed. Scan again.', 'PROJECT_CHANGED');
  }
}

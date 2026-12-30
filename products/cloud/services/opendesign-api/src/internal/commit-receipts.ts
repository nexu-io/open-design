import { createHash } from 'node:crypto';
import type { InternalDesignCommitReceipt } from '@open-design/contracts';
import { CloudError } from '../contracts/errors.js';
import type { ShelfClient } from '../shelf/client.js';
import { manifest } from '../write/index.js';
import { manifestDigest } from '../shelf/digest.js';
import type { DesignProjectRecord, DesignVersionRecord, ManifestFileEntry, Queryable } from '../db/types.js';

export function shelfIdempotencyKey(prefix: string, raw: string): string {
  return `${prefix}-${createHash('sha256').update(raw).digest('hex').slice(0, 40)}`;
}

export function commitRequestId(workspaceId: string, projectId: string, key: string): string {
  return shelfIdempotencyKey('sa-commit', `${workspaceId}:${projectId}:${key.trim()}`);
}

export type CommitVersion = DesignVersionRecord & { input_hash: string | null; import_path: string | null };

export const versionsOnly = 'SELECT v.*, NULL AS input_hash, NULL AS import_path FROM design_project_versions v';
export const versionsWithInputs = `SELECT v.*, i.input_hash, i.import_path
  FROM design_project_versions v LEFT JOIN design_commit_inputs i ON i.version_id = v.version_id`;

export function commitReceipt(row: CommitVersion): InternalDesignCommitReceipt {
  return {
    versionId: row.version_id,
    inputHash: row.input_hash,
    importPath: row.import_path,
  };
}

export function lookupCommitVersions(
  workspaceId: string,
  projectId: string,
  versions: CommitVersion[],
  keys: string[],
): Record<string, InternalDesignCommitReceipt | null> {
  if (!Array.isArray(keys) || keys.length > 2 || keys.some(key => typeof key !== 'string' || !key.trim())) {
    throw new CloudError('INVALID_ARGUMENT', 'Supply up to two commit request keys');
  }
  return Object.fromEntries(keys.map(key => {
    const id = commitRequestId(workspaceId, projectId, key);
    const row = versions.find(version => version.request_id === id);
    return [key, row ? commitReceipt(row) : null];
  }));
}

// Pilot may have advanced Shelf without registering its version yet. Pin the evidence
// before a legacy write, since older clients accept every successful response.
export async function prepareLegacyTextCheck(
  tx: Queryable,
  shelf: ShelfClient,
  project: DesignProjectRecord,
  basis: string,
  puts: Array<{ path: string; data: Buffer }>,
  prior: CommitVersion | undefined,
  remainingMs: () => number,
) {
  if (!/^[1-9]\d*$/.test(basis) || prior?.import_path ||
      (prior && BigInt(basis) + 1n !== BigInt(prior.shelf_revision))) {
    throw new CloudError('CONFLICT', 'The saved write used a different action or revision');
  }
  const { rows: [base] } = await tx.query<DesignVersionRecord>(
    'SELECT files_manifest FROM design_project_versions WHERE project_id = $1 AND shelf_revision = $2',
    [project.project_id, basis],
  );
  let files = base?.files_manifest;
  if (!files) {
    // Release the project lock on time even if the transport is slow to acknowledge cancellation.
    const controller = new AbortController();
    const timeoutMs = remainingMs();
    let timer: NodeJS.Timeout;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(controller.signal.reason);
      }, timeoutMs);
    });
    try {
      files = await Promise.race([manifest(shelf, project.shelf_project_id, basis, controller.signal), timeout]);
    } catch {
      throw new CloudError('SERVICE_UNAVAILABLE', 'Cannot verify the base revision');
    } finally {
      clearTimeout(timer!);
    }
  }
  const expected = new Map(files.map(file => [file.path, manifestDigest(file.blobSha256)]));
  for (const put of puts) expected.set(put.path, createHash('sha256').update(put.data).digest('hex'));
  return (revision: string, actual: ManifestFileEntry[]) => {
    if (BigInt(basis) + 1n !== BigInt(revision) || expected.size !== actual.length ||
        actual.some(file => expected.get(file.path) !== manifestDigest(file.blobSha256))) {
      throw new CloudError('CONFLICT', 'The saved write produced different files');
    }
  };
}

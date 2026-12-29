import { createHash } from 'node:crypto';
import type { InternalDesignCommitReceipt } from '@open-design/contracts';
import { CloudError } from '../contracts/errors.js';
import { manifestDigest } from '../shelf/digest.js';
import type { DesignVersionRecord, Queryable } from '../db/types.js';

export function shelfIdempotencyKey(prefix: string, raw: string): string {
  return `${prefix}-${createHash('sha256').update(raw).digest('hex').slice(0, 40)}`;
}

export function commitRequestId(workspaceId: string, projectId: string, key: string): string {
  return shelfIdempotencyKey('sa-commit', `${workspaceId}:${projectId}:${key.trim()}`);
}

export type CommitVersion = DesignVersionRecord & { input_hash: string | null; import_path: string | null };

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

// Legacy handlers accept every 200. Verify the saved result even when Shelf outlived a failed transaction.
export async function verifyLegacyText(
  tx: Queryable,
  prior: CommitVersion,
  basis: string,
  puts: Array<{ path: string; data: Buffer }>,
): Promise<void> {
  if (prior.import_path || !/^[1-9]\d*$/.test(basis) || BigInt(basis) + 1n !== BigInt(prior.shelf_revision)) {
    throw new CloudError('CONFLICT', 'The saved write used a different action or revision');
  }
  const { rows: [base] } = await tx.query<DesignVersionRecord>(
    'SELECT * FROM design_project_versions WHERE project_id = $1 AND shelf_revision = $2',
    [prior.project_id, basis],
  );
  if (!base) throw new CloudError('SERVICE_UNAVAILABLE', 'Cannot verify the saved write');
  const expected = new Map(base.files_manifest.map(file => [file.path, manifestDigest(file.blobSha256)]));
  for (const put of puts) expected.set(put.path, createHash('sha256').update(put.data).digest('hex'));
  if (expected.size !== prior.files_manifest.length ||
      prior.files_manifest.some(file => expected.get(file.path) !== manifestDigest(file.blobSha256))) {
    throw new CloudError('CONFLICT', 'The saved write produced different files');
  }
}

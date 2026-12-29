import { createHash } from 'node:crypto';
import { CloudError } from '../contracts/errors.js';
import type { DesignVersionRecord } from '../db/types.js';

export function shelfIdempotencyKey(prefix: string, raw: string): string {
  return `${prefix}-${createHash('sha256').update(raw).digest('hex').slice(0, 40)}`;
}

export function commitRequestId(workspaceId: string, projectId: string, key: string): string {
  return shelfIdempotencyKey('sa-commit', `${workspaceId}:${projectId}:${key.trim()}`);
}

export function lookupCommitVersions(
  workspaceId: string,
  projectId: string,
  versions: DesignVersionRecord[],
  keys: string[],
): Record<string, string | null> {
  if (!Array.isArray(keys) || keys.length > 2 || keys.some(key => typeof key !== 'string' || !key.trim())) {
    throw new CloudError('INVALID_ARGUMENT', 'Supply up to two commit request keys');
  }
  return Object.fromEntries(keys.map(key => {
    const id = commitRequestId(workspaceId, projectId, key);
    return [key, versions.find(version => version.request_id === id)?.version_id ?? null];
  }));
}

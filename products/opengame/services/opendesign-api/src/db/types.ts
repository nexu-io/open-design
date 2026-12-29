import type { Pool, PoolClient, QueryResultRow } from 'pg';
export type { QueryResultRow } from 'pg';

export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(text: string, values?: readonly unknown[]):
    Promise<{ rows: R[]; rowCount: number | null }>;
}

export interface TransactionalDb extends Queryable {
  withTransaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
}

// pg-pool has one global checkout deadline. Shorter callers must release a
// connection that arrives after their deadline, without running a late query.
function acquire(pool: Pool, ms?: number) {
  if (!ms) return pool.connect();
  return new Promise<PoolClient>((resolve, reject) => {
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      reject(new Error('Database checkout timed out'));
    }, ms);
    pool.connect().then(client => {
      clearTimeout(timer);
      if (expired) client.release();
      else resolve(client);
    }, error => { clearTimeout(timer); reject(error); });
  });
}

export function createPgDatabase(pool: Pool, { acquireMs, queryMs }: { acquireMs?: number; queryMs?: number } = {}): TransactionalDb {
  function queryable(client: Pool | PoolClient): Queryable {
    return {
      query<R extends QueryResultRow>(text: string, params?: readonly unknown[]) {
        const values = params && [...params];
        const config = { text, query_timeout: queryMs };
        return client.query<R>(queryMs ? config : text, values);
      },
    };
  }
  return {
    async query<R extends QueryResultRow>(text: string, values?: readonly unknown[]) {
      if (!acquireMs) return queryable(pool).query<R>(text, values);
      const client = await acquire(pool, acquireMs);
      let discard = true;
      try {
        const result = await queryable(client).query<R>(text, values);
        discard = false;
        return result;
      } finally {
        client.release(discard);
      }
    },
    async withTransaction(fn) {
      const client = await acquire(pool, acquireMs);
      const tx = queryable(client);
      let discard = false;
      try {
        await tx.query('BEGIN');
        const result = await fn(tx);
        await tx.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await tx.query('ROLLBACK');
        } catch {
          discard = true;
        }
        throw error;
      } finally {
        client.release(discard);
      }
    },
  };
}

export interface ManifestFileEntry {
  path: string;
  blobSha256: string;
  sizeBytes: number;
  contentType?: string;
}

// PostgreSQL column names and pg defaults (BIGINT is a decimal string).
export interface DesignProjectRecord {
  project_id: string;
  workspace_id: string;
  owner_app_user_id: string;
  owner_member_id: string;
  visibility: 'private' | 'team';
  project_mode: 'editable' | 'archived';
  title: string;
  description: string;
  template_id: string | null;
  entry_path: string;
  shelf_project_id: string;
  shelf_scope_path: string;
  head_revision: string;
  current_version_id: string | null;
  forked_from_project_id: string | null;
  forked_from_workspace_id: string | null;
  forked_from_revision: string | null;
  source_archive_key: string | null;
  scenario?: string;
  design_system_id?: string | null;
  origin_source?: string;
  exports_shelf_project_id?: string | null;
  created_at: Date;
  updated_at: Date;
  deleted_at: Date | null;
}

export interface DesignVersionRecord {
  version_id: string;
  project_id: string;
  shelf_revision: string;
  source: 'init' | 'manual' | 'visual' | 'agent' | 'restore' | 'fork' | 'import';
  label: string;
  summary: string;
  prompt?: string | null;
  restored_from_version_id: string | null;
  request_id: string | null;
  created_by_app_user_id: string;
  created_by_member_id: string;
  files_manifest: ManifestFileEntry[];
  created_at: Date;
}

export type DesignCommentStatus = 'open' | 'pending_review' | 'resolved';

export type DesignCommentSource = 'editor' | 'public_share' | 'legacy_import';

export interface DesignCommentRecord {
  comment_id: string;
  project_id: string;
  author_app_user_id: string;
  author_member_id: string;
  author_display_name: string;
  file_path: string;
  anchor: Record<string, unknown>;
  body: string;
  status: DesignCommentStatus;
  shelf_revision: string | null;
  preview_png?: Uint8Array | Buffer | null;
  has_preview?: boolean | number;
  seq?: string | number;
  anchored_generation?: number | null;
  source?: DesignCommentSource;
  author_avatar_url?: string | null;
  created_at: Date;
  updated_at: Date;
}

export type ShareStopReason =
  | 'stopped_by_owner'
  | 'removed_from_share'
  | 'workspace_deleted'
  | 'moved_workspace'
  | 'unspecified';

export interface DesignPublicationRecord {
  publication_id: string;
  project_id: string;
  workspace_id: string;
  owner_member_id: string;
  public_token: string;
  status: 'active' | 'stopped';
  stop_reason?: ShareStopReason | null;
  legacy_project_id?: string | null;
  legacy_slug?: string | null;
  generation: number;
  title: string;
  entry_path: string;
  source_version_id: string | null;
  source_revision: string;
  snapshot_shelf_project_id: string;
  files_manifest: ManifestFileEntry[];
  published_at: Date;
  stopped_at: Date | null;
  updated_at: Date;
}

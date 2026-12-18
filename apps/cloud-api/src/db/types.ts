import type { Pool, PoolClient, QueryResultRow } from 'pg';
export type { QueryResultRow } from 'pg';

export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(text: string, values?: readonly unknown[]):
    Promise<{ rows: R[]; rowCount: number | null }>;
}

export interface TransactionalDb extends Queryable {
  withTransaction<T>(fn: (tx: Queryable) => Promise<T>): Promise<T>;
}

function queryable(client: Pool | PoolClient): Queryable {
  return {
    query: <R extends QueryResultRow>(text: string, values?: readonly unknown[]) =>
      client.query<R>(text, values && [...values]),
  };
}

export function createPgDatabase(pool: Pool): TransactionalDb {
  return {
    ...queryable(pool),
    async withTransaction(fn) {
      const client = await pool.connect();
      let discard = false;
      try {
        await client.query('BEGIN');
        const result = await fn(queryable(client));
        await client.query('COMMIT');
        return result;
      } catch (error) {
        try {
          await client.query('ROLLBACK');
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
  restored_from_version_id: string | null;
  request_id: string | null;
  created_by_app_user_id: string;
  created_by_member_id: string;
  files_manifest: ManifestFileEntry[];
  created_at: Date;
}

export type DesignCommentStatus = 'open' | 'pending_review' | 'resolved';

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
  created_at: Date;
  updated_at: Date;
}

export interface DesignPublicationRecord {
  publication_id: string;
  project_id: string;
  workspace_id: string;
  owner_member_id: string;
  public_token: string;
  status: 'active' | 'stopped';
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

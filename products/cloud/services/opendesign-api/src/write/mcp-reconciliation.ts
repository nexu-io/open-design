import { isDeepStrictEqual } from 'node:util';
import { validId } from '../auth/design-authorize.js';
import { lockedProject, type RequestRow } from '../db/mcp-requests.js';
import type { ManifestFileEntry, Queryable, TransactionalDb } from '../db/types.js';
import type { DesignBackendMetrics } from '../observability/metrics.js';
import type { ShelfClient } from '../shelf/client.js';
import { normalizeManifestDigests } from '../shelf/digest.js';
import { manifest } from './index.js';
import { lostAuthority, reconcile } from './mcp-requests.js';

type Incident = Readonly<{ projectId: string; requestId: string; generation: string }>;
type Shelf = Pick<ShelfClient, 'listFiles'>;

/** Diagnostic only. These observations are not atomic and cannot authorize release. */
export async function inspectMcpIncident(db: Queryable, shelf: Shelf, { projectId, requestId, generation }: Incident) {
  const { rows: [row] } = await db.query<{
    state: string; failure_code: string | null; head_revision: string; shelf_project_id: string;
    shelf_revision: string | null; success: boolean;
  }>(`SELECT r.state,r.failure_code,p.head_revision,r.shelf_project_id,r.shelf_revision,
    EXISTS (SELECT 1 FROM design_mcp_usage u WHERE u.project_id=r.project_id AND u.request_id=r.request_id) AS success
    FROM design_mcp_requests r JOIN design_projects p USING(project_id)
    WHERE r.project_id=$1 AND r.request_id=$2 AND r.generation::text=$3`, [projectId, requestId, generation]);
  if (!row) reconcile();
  const head = await shelf.listFiles({ projectId: row.shelf_project_id, limit: 1 }).catch(() => null);
  return { state: row.state, failureCode: row.failure_code, designHead: row.head_revision,
    physicalHead: head?.revision ?? null, orphanRevision: row.shelf_revision, successRecorded: row.success };
}

// A live, authenticated maintenance service lookup, never caller-supplied JSON.
// Its durable freeze must survive process death and remain until PG closure is
// independently confirmed. The original key and orphan stay disabled afterwards.
export interface FrozenRestore {
  operationId: string;
  shelfProjectId: string;
  requestKey: string;
  generation: string;
  baseRevision: string;
  orphanRevision: string;
  restoredRevision: string;
  entrySha256: string;
  frozen: boolean;
  orphanIsolated: boolean;
  replayDisabled: boolean;
}

type Lookup = (shelfProjectId: string, requestKey: string) => Promise<FrozenRestore | null>;

function matchesBaseline(base: ManifestFileEntry[], actual: ManifestFileEntry[]) {
  const files = new Map(actual.map(file => [file.path, file]));
  return files.size === actual.length && actual.length === base.length &&
    new Set(base.map(file => file.path)).size === base.length && base.every(file => {
      const restored = files.get(file.path);
      return restored && file.blobSha256 === restored.blobSha256 && file.sizeBytes === restored.sizeBytes &&
        file.contentType === restored.contentType;
    });
}

/**
 * Maintenance only. No endpoint, polling job, Shelf write or version creation.
 * The version service must have independently restored the original baseline at
 * the next revision and registered it under the same maintenance operation ID.
 */
export async function closeMcpIncident(db: TransactionalDb, shelf: Shelf,
  { projectId, requestId, generation }: Incident, lookup: Lookup, metrics?: DesignBackendMetrics) {
  const outcome = await lockedProject<'already_closed' | 'closed'>(db, projectId, async (tx, project) => {
    const { rows: [row] } = await tx.query<RequestRow>(`SELECT * FROM design_mcp_requests
      WHERE project_id=$1 AND request_id=$2 FOR UPDATE`, [projectId, requestId]);
    if (!project || !row || row.generation !== generation) reconcile();
    // A lost commit reply can be retried even after another writer has started.
    if (row.state === 'quarantined') return 'already_closed';
    if (row.state !== 'committed' || !lostAuthority(row) || !row.base_version_id ||
        row.design_version_id !== row.base_version_id || row.design_revision !== row.expected_revision ||
        row.shelf_revision !== String(BigInt(row.expected_revision) + 1n) ||
        project.deleted_at || project.project_mode !== 'editable' || project.workspace_id !== row.workspace_id ||
        project.owner_app_user_id !== row.app_user_id || project.owner_member_id !== row.workspace_member_id ||
        project.shelf_project_id !== row.shelf_project_id || project.entry_path !== row.entry_path ||
        project.head_revision !== String(BigInt(row.shelf_revision) + 1n)) reconcile();

    if (typeof lookup !== 'function') reconcile();
    const proof = await lookup(row.shelf_project_id, row.request_key).catch(reconcile);
    if (!proof || proof.frozen !== true || proof.orphanIsolated !== true || proof.replayDisabled !== true ||
        !validId(proof.operationId) || !proof.operationId.startsWith('mcp-v1-restore-') ||
        proof.shelfProjectId !== row.shelf_project_id ||
        proof.requestKey !== row.request_key || proof.generation !== generation ||
        proof.baseRevision !== row.expected_revision || proof.orphanRevision !== row.shelf_revision ||
        proof.entrySha256 !== row.entry_sha256 || proof.restoredRevision !== project.head_revision) reconcile();

    const { rows: [base] } = await tx.query<{ files_manifest: ManifestFileEntry[]; restored: ManifestFileEntry[] }>(`
      SELECT b.files_manifest, v.files_manifest AS restored FROM design_project_versions b
      JOIN design_project_versions v ON v.project_id=b.project_id AND v.restored_from_version_id=b.version_id
      WHERE b.project_id=$1 AND b.version_id=$2 AND b.shelf_revision=$3
        AND v.version_id=$4 AND v.shelf_revision=$5 AND v.source='restore' AND v.request_id=$6
        AND v.created_by_app_user_id<>$9 AND v.created_by_member_id<>$10
        AND NOT EXISTS (SELECT 1 FROM design_project_versions x WHERE x.project_id=$1
          AND (x.request_id=$7 OR (x.shelf_revision>$3 AND x.version_id<>v.version_id)))
        AND NOT EXISTS (SELECT 1 FROM design_mcp_usage u WHERE u.project_id=$1 AND u.request_id=$8)
      FOR SHARE OF b,v`, [projectId, row.base_version_id, row.expected_revision, project.current_version_id,
      project.head_revision, proof.operationId, row.request_key, requestId, row.app_user_id, row.workspace_member_id]);
    if (!base || !base.files_manifest.some(file => file.path === row.entry_path)) reconcile();
    // Preserve the full ordered snapshot comparison across a legacy-to-canonical restore.
    const baseline = normalizeManifestDigests(base.files_manifest);
    if (!isDeepStrictEqual(baseline, normalizeManifestDigests(base.restored))) reconcile();
    const physical = row.shelf_project_id;
    const head = await shelf.listFiles({ projectId: physical, limit: 1 }).catch(reconcile);
    if (head.revision !== project.head_revision ||
        !matchesBaseline(baseline, await manifest(shelf, physical, head.revision).catch(reconcile))) reconcile();

    const saved = await tx.query(`UPDATE design_mcp_requests SET state='quarantined',
      recovery_operation_id=$4, recovery_version_id=$5, reconciled_at=clock_timestamp(), updated_at=clock_timestamp(),
      verified_key=NULL, verified_payload=NULL, verified_generation=NULL, verified_head=NULL, replay_until=NULL
      WHERE project_id=$1 AND request_key=$2 AND generation=$3 AND state='committed'`,
    [projectId, row.request_key, generation, proof.operationId, project.current_version_id]);
    if (saved.rowCount !== 1) reconcile();
    return 'closed';
  });
  if (outcome === 'closed') {
    metrics?.recordDraftLossConfirmed('quarantined');
  }
  return outcome;
}

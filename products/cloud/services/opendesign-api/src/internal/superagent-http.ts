import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type {
  InternalDesignAddVersionRequest,
  InternalDesignCommentDto,
  InternalDesignCommitRequest,
  InternalDesignCommitResponse,
  InternalDesignCreateRequest,
  InternalDesignCreateResponse,
  InternalDesignDeleteRequest,
  InternalDesignExportLatestRequest,
  InternalDesignExportReadRequest,
  InternalDesignExportReadResponse,
  InternalDesignExportRecordDto,
  InternalDesignExportSaveRequest,
  InternalDesignFileDto,
  InternalDesignGetRequest,
  InternalDesignGetResponse,
  InternalDesignListRequest,
  InternalDesignListResponse,
  InternalDesignProjectDto,
  InternalDesignReadFileRequest,
  InternalDesignReadFileResponse,
  InternalDesignReceiptGetRequest,
  InternalDesignReceiptGetResponse,
  InternalDesignReceiptPutRequest,
  InternalDesignSaveRequest,
  InternalDesignSaveResponse,
  InternalDesignSetCurrentVersionRequest,
  InternalDesignShareSourceRequest,
  InternalDesignShareSourceResponse,
  InternalDesignSnapshotRequest,
  InternalDesignSnapshotResponse,
  InternalDesignReviewCommentsRequest,
  InternalDesignSyncCommentsRequest,
  InternalDesignUpdateVisibilityRequest,
  InternalDesignUpdateVisibilityResponse,
  InternalDesignVersionDto,
  SuperAgentDesignActor,
} from '@open-design/contracts';
import type { PresenceStore } from '../collab/presence.js';
import { CloudError } from '../contracts/errors.js';
import type {
  DesignCommentRecord,
  DesignProjectRecord,
  DesignVersionRecord,
  ManifestFileEntry,
  TransactionalDb,
} from '../db/types.js';
import { DESIGN_MEDIA_TYPES } from '../media-types.js';
import { mapShelfErrorToCloudError, ShelfError, type ShelfClient } from '../shelf/client.js';
import { manifestDigest } from '../shelf/digest.js';
import {
  classifyDesignExportError,
  classifyProjectSaveError,
  classifyVersionRegisterError,
  type DesignBackendMetrics,
} from '../observability/metrics.js';
import { manifest } from '../write/index.js';
import {
  commitReceipt, commitRequestId, lookupCommitVersions, shelfIdempotencyKey, prepareLegacyTextCheck, versionsOnly, versionsWithInputs, type CommitVersion,
} from './commit-receipts.js';

export interface SuperAgentHttpDeps {
  db: TransactionalDb;
  shelf: ShelfClient;
  serviceToken: string;
  presence?: PresenceStore;
  metrics?: DesignBackendMetrics;
}

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf',
  ...DESIGN_MEDIA_TYPES,
};

function mimeForPath(filePath: string, contentType?: string): string {
  if (contentType && contentType.trim()) return contentType.trim();
  const ext = extname(filePath).toLowerCase();
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

function tokenMatches(supplied: string | undefined, expected: string): boolean {
  if (!supplied || !expected) return false;
  const a = Buffer.from(supplied, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

function requireActor(raw: unknown): {
  workspaceId: string;
  userId: string;
  appUserId: string;
  memberId: string;
  workspaceType: 'personal' | 'team';
  writable: boolean;
  displayName: string;
} {
  if (!raw || typeof raw !== 'object') {
    throw new CloudError('INVALID_ARGUMENT', 'actor is required');
  }
  const actor = raw as SuperAgentDesignActor;
  const workspaceId = typeof actor.workspaceId === 'string' ? actor.workspaceId.trim() : '';
  const userId = typeof actor.userId === 'string' ? actor.userId.trim() : '';
  if (!workspaceId || !userId) {
    throw new CloudError('INVALID_ARGUMENT', 'actor.workspaceId and actor.userId are required');
  }
  const appUserId = (typeof actor.appUserId === 'string' && actor.appUserId.trim()) || userId;
  const memberId = (typeof actor.workspaceMemberId === 'string' && actor.workspaceMemberId.trim()) || appUserId;
  const workspaceType = actor.workspaceType === 'team' ? 'team' : 'personal';
  const writable = actor.effectiveWriteAccess !== 'read_only';
  const displayName = typeof actor.displayName === 'string' ? actor.displayName.trim() : '';
  return { workspaceId, userId, appUserId, memberId, workspaceType, writable, displayName };
}

function assertWritable(actor: ReturnType<typeof requireActor>): void {
  if (!actor.writable) {
    throw new CloudError('FORBIDDEN', 'Workspace is read-only');
  }
}

function isOwnedByActor(row: Pick<DesignProjectRecord, 'workspace_id' | 'owner_app_user_id' | 'owner_member_id'>, actor: ReturnType<typeof requireActor>): boolean {
  if (row.workspace_id !== actor.workspaceId) return false;
  return row.owner_member_id === actor.memberId || row.owner_app_user_id === actor.appUserId || row.owner_app_user_id === actor.userId;
}

function canReadProject(
  row: Pick<DesignProjectRecord, 'workspace_id' | 'owner_app_user_id' | 'owner_member_id' | 'visibility'>,
  actor: ReturnType<typeof requireActor>,
): boolean {
  if (row.workspace_id !== actor.workspaceId) return false;
  if (isOwnedByActor(row, actor)) return true;
  return actor.workspaceType === 'team' && row.visibility === 'team';
}

function canEditProject(
  row: Pick<DesignProjectRecord, 'workspace_id' | 'owner_app_user_id' | 'owner_member_id' | 'visibility' | 'project_mode'>,
  actor: ReturnType<typeof requireActor>,
): boolean {
  // Match public Design Studio SSOT: non-owner team members have read/comment/export/fork access
  // on visibility='team' projects, while in-place edits remain strictly owner-only.
  return actor.writable && row.project_mode === 'editable' && isOwnedByActor(row, actor);
}

function mapDbSourceToSuperAgent(source: DesignVersionRecord['source']): string {
  switch (source) {
    case 'init':
    case 'fork':
      return 'create';
    case 'visual':
      return 'manual';
    default:
      return source;
  }
}

function mapSuperAgentSourceToDb(source: string | undefined): DesignVersionRecord['source'] {
  switch (source) {
    case 'agent':
      return 'agent';
    case 'manual':
      return 'manual';
    case 'restore':
      return 'restore';
    case 'import':
      return 'import';
    case 'visual':
      return 'visual';
    case 'fork':
      return 'fork';
    case 'create':
    case 'init':
    default:
      return 'init';
  }
}

function rowToProjectDto(
  row: DesignProjectRecord,
  actor?: ReturnType<typeof requireActor>,
): InternalDesignProjectDto {
  return {
    id: row.project_id,
    title: row.title,
    scenario: row.scenario || 'prototype',
    entry: row.entry_path || 'index.html',
    createdAt: row.created_at instanceof Date ? row.created_at.getTime() : Date.parse(String(row.created_at)),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.getTime() : Date.parse(String(row.updated_at)),
    templateId: row.template_id ?? null,
    designSystemId: row.design_system_id ?? null,
    trashedAt: row.deleted_at ? (row.deleted_at instanceof Date ? row.deleted_at.getTime() : Date.parse(String(row.deleted_at))) : null,
    shelfProjectId: row.shelf_project_id,
    ...(row.exports_shelf_project_id ? { exportsShelfProjectId: row.exports_shelf_project_id } : {}),
    headRevision: row.head_revision,
    currentVersionId: row.current_version_id,
    visibility: row.visibility,
    ownerAppUserId: row.owner_app_user_id,
    ownerMemberId: row.owner_member_id,
    ...(actor ? { writable: canEditProject(row, actor), isOwner: isOwnedByActor(row, actor) } : {}),
  };
}

function rowToVersionDto(row: DesignVersionRecord, index: number, defaultEntry: string): InternalDesignVersionDto {
  const files = Array.isArray(row.files_manifest)
    ? row.files_manifest.map(item => ({
        path: item.path,
        sha256: manifestDigest(item.blobSha256),
        size: item.sizeBytes,
      }))
    : [];
  const number = index + 1;
  return {
    id: row.version_id,
    number,
    label: row.label?.trim() || `v${number}`,
    source: mapDbSourceToSuperAgent(row.source),
    createdAt: row.created_at instanceof Date ? row.created_at.getTime() : Date.parse(String(row.created_at)),
    summary: row.summary?.trim() || null,
    prompt: row.prompt ?? null,
    restoredFrom: row.restored_from_version_id ?? null,
    entry: defaultEntry,
    revision: String(row.shelf_revision),
    files,
  };
}

function rowToCommentDto(row: DesignCommentRecord): InternalDesignCommentDto {
  const anchor = (row.anchor && typeof row.anchor === 'object' ? row.anchor : {}) as Record<string, unknown>;
  const superagentMeta = (anchor.__superagent && typeof anchor.__superagent === 'object'
    ? anchor.__superagent
    : {}) as Record<string, unknown>;
  const { __superagent: _ignored, ...cleanAnchor } = anchor;
  return {
    id: row.comment_id,
    file: row.file_path || 'index.html',
    ...(typeof superagentMeta.page === 'string' ? { page: superagentMeta.page } : {}),
    ...(typeof superagentMeta.slide === 'number' ? { slide: superagentMeta.slide } : {}),
    target: cleanAnchor,
    body: row.body,
    author: superagentMeta.author === 'agent' ? 'agent' : 'user',
    status: row.status === 'resolved' ? 'resolved' : 'open',
    createdAt: row.created_at instanceof Date ? row.created_at.getTime() : Date.parse(String(row.created_at)),
    updatedAt: row.updated_at instanceof Date ? row.updated_at.getTime() : Date.parse(String(row.updated_at)),
    ...(typeof superagentMeta.resolvedAt === 'number' ? { resolvedAt: superagentMeta.resolvedAt } : {}),
    ...(Array.isArray(superagentMeta.replies) ? { replies: superagentMeta.replies as NonNullable<InternalDesignCommentDto['replies']> } : {}),
    ...(typeof superagentMeta.resolution === 'string' ? { resolution: superagentMeta.resolution } : {}),
  };
}

function manifestToFiles(entries: readonly ManifestFileEntry[]): InternalDesignFileDto[] {
  return entries.map(entry => ({
    path: entry.path,
    size: entry.sizeBytes,
    sha256: manifestDigest(entry.blobSha256),
    mime: mimeForPath(entry.path, entry.contentType),
  }));
}

/**
 * List Shelf's live HEAD revision for a project (omitting `revision` on page 1 so direct
 * Pilot/sandbox Shelf commits are immediately observed, then pinning `page.revision` across
 * continuation pages for snapshot consistency).
 */
async function liveManifest(
  shelf: Pick<ShelfClient, 'listFiles'>,
  projectId: string,
): Promise<{ revision: string; files: ManifestFileEntry[] }> {
  const files: ManifestFileEntry[] = [];
  let cursor: string | undefined;
  let revision: string | undefined;
  do {
    const page = await shelf.listFiles({
      projectId,
      ...(revision !== undefined ? { revision } : {}),
      recursive: true,
      ...(cursor ? { cursor } : {}),
    });
    if (revision === undefined) {
      revision = page.revision;
    } else if (page.revision !== revision) {
      throw new CloudError('SHELF_UNAVAILABLE', 'Unexpected Shelf revision');
    }
    for (const file of page.files) files.push(file);
    cursor = page.nextCursor;
  } while (cursor);
  return { revision: revision ?? '0', files };
}

async function readJsonBody(req: IncomingMessage, maxBytes = 24 * 1024 * 1024): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    total += chunk.length;
    if (total > maxBytes) {
      req.resume();
      throw new CloudError('PAYLOAD_TOO_LARGE', 'Internal request payload too large');
    }
    chunks.push(chunk);
  }
  if (total === 0) return {};
  try {
    const parsed = JSON.parse(Buffer.concat(chunks, total).toString('utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new CloudError('INVALID_ARGUMENT', 'Expected JSON object');
    }
    return parsed as Record<string, unknown>;
  } catch (error) {
    if (error instanceof CloudError) throw error;
    throw new CloudError('INVALID_ARGUMENT', 'Malformed JSON body');
  }
}

function sendJson(res: ServerResponse, status: number, body: object): void {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

function decodeBase64Files(files: readonly { path: string; contentBase64: string }[] | undefined) {
  if (!Array.isArray(files)) return [];
  return files.map(item => {
    if (typeof item?.path !== 'string' || !item.path.trim() || typeof item.contentBase64 !== 'string') {
      throw new CloudError('INVALID_ARGUMENT', 'Invalid file payload');
    }
    const data = Buffer.from(item.contentBase64, 'base64');
    return {
      path: item.path,
      data,
      contentType: mimeForPath(item.path),
    };
  });
}

function lockUnavailable(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === '55P03';
}

async function readProject(db: TransactionalDb, workspaceId: string, projectId: string, checkReceipts: boolean, res: ServerResponse) {
  const sql = 'SELECT * FROM design_projects WHERE workspace_id = $1 AND project_id = $2' +
    (checkReceipts ? ' FOR SHARE NOWAIT' : '');
  const backoff = [25, 50, 100, 200]; // 375 ms total, plus five queries at most.
  for (let attempt = 0; ; attempt++) {
    try {
      const { rows } = await db.query<DesignProjectRecord>(sql, [workspaceId, projectId]);
      return rows[0];
    } catch (error) {
      const ms = backoff[attempt];
      if (!checkReceipts || !lockUnavailable(error) || ms === undefined) throw error;
      // The standalone query has released its connection. A browser save may need it for its session recheck.
      await delay(ms);
      if (res.destroyed) throw error;
    }
  }
}

/**
 * Contract 2 internal HTTP router (`/api/internal/design/*`).
 *
 * Strictly protected by `x-internal-service-token` (`OPENDESIGN_SUPERAGENT_SERVICE_TOKEN`).
 * All project transaction locking, ownership/freeze checks, Shelf commits, version manifests,
 * comments, receipts, and exports remain encapsulated inside `opendesign-api`.
 */
export function createSuperAgentInternalHandler(deps: SuperAgentHttpDeps) {
  return async function handleSuperAgentInternalRequest(
    req: IncomingMessage,
    res: ServerResponse,
    path: string,
  ): Promise<boolean> {
    if (!path.startsWith('/api/internal/design/')) return false;

    const supplied = typeof req.headers['x-internal-service-token'] === 'string'
      ? req.headers['x-internal-service-token'].trim()
      : undefined;
    if (!tokenMatches(supplied, deps.serviceToken)) {
      req.resume();
      sendJson(res, 401, { code: 'UNAUTHORIZED', error: 'Invalid internal service token' });
      return true;
    }

    if (req.method !== 'POST') {
      req.resume();
      sendJson(res, 405, { code: 'METHOD_NOT_ALLOWED', error: 'POST required' });
      return true;
    }

    const action = path.slice('/api/internal/design/'.length);
    // The legacy HTTP client allows 20 s. Reserve 5 s for Shelf POST, SQL and the response.
    const dispatchDeadline = performance.now() + (20_000 - 5_000);
    let shelfCommitted = false;
    try {
      const body = await readJsonBody(req);

      switch (action) {
        case 'projects/list': {
          const payload = body as unknown as InternalDesignListRequest;
          const actor = requireActor(payload.actor);
          const { rows } = await deps.db.query<DesignProjectRecord>(
            `SELECT * FROM design_projects
              WHERE workspace_id = $1
                AND (
                  owner_member_id = $2
                  OR owner_app_user_id = $3
                  OR owner_app_user_id = $4
                  OR ($5 = 'team' AND visibility = 'team')
                )
              ORDER BY updated_at DESC, project_id ASC`,
            [actor.workspaceId, actor.memberId, actor.appUserId, actor.userId, actor.workspaceType],
          );
          const response: InternalDesignListResponse = {
            projects: rows.map(row => rowToProjectDto(row, actor)),
          };
          sendJson(res, 200, response);
          return true;
        }

        case 'projects/get': {
          const payload = body as unknown as InternalDesignGetRequest;
          const actor = requireActor(payload.actor);
          const projectId = typeof payload.projectId === 'string' ? payload.projectId.trim() : '';
          if (!projectId) throw new CloudError('INVALID_ARGUMENT', 'projectId is required');

          const row = await readProject(deps.db, actor.workspaceId, projectId, Boolean(payload.commitRequestKeys?.length), res);
          if (!row || !canReadProject(row, actor)) {
            const empty: InternalDesignGetResponse = {
              project: null,
              currentVersionId: null,
              versions: [],
              comments: [],
            };
            sendJson(res, 200, empty);
            return true;
          }

          const keys = canEditProject(row, actor) && !row.deleted_at ? payload.commitRequestKeys : undefined;
          const [versionsRes, commentsRes] = await Promise.all([
            deps.db.query<CommitVersion>(
              `${keys ? versionsWithInputs : versionsOnly}
                WHERE v.project_id = $1
                ORDER BY CAST(v.shelf_revision AS BIGINT) ASC, v.created_at ASC`,
              [projectId],
            ),
            deps.db.query<DesignCommentRecord>(
              `SELECT * FROM design_project_comments
                WHERE project_id = $1
                ORDER BY created_at ASC`,
              [projectId],
            ),
          ]);

          const response: InternalDesignGetResponse = {
            project: rowToProjectDto(row, actor),
            currentVersionId: row.current_version_id,
            versions: versionsRes.rows.map((v, idx) => rowToVersionDto(v, idx, row.entry_path)),
            comments: commentsRes.rows.map(rowToCommentDto),
          };
          if (keys) {
            response.commitReceipts = lookupCommitVersions(actor.workspaceId, projectId, versionsRes.rows, keys);
          }
          sendJson(res, 200, response);
          return true;
        }

        case 'projects/create': {
          const payload = body as unknown as InternalDesignCreateRequest;
          const actor = requireActor(payload.actor);
          assertWritable(actor);
          const proj = payload.project;
          if (!proj || typeof proj.id !== 'string' || !proj.id.trim()) {
            throw new CloudError('INVALID_ARGUMENT', 'project.id is required');
          }
          const projectId = proj.id.trim();
          const title = (typeof proj.title === 'string' && proj.title.trim()) || 'Untitled design';
          const entryPath = (typeof proj.entry === 'string' && proj.entry.trim()) || 'index.html';
          const scenario = (typeof proj.scenario === 'string' && proj.scenario.trim()) || 'prototype';
          const files = decodeBase64Files(payload.files);
          const shelfRequestId = shelfIdempotencyKey(
            'sa-create',
            payload.requestId?.trim() || `${actor.workspaceId}:${actor.appUserId}:${projectId}`,
          );

          // Check idempotent existing row before allocating Shelf project.
          const existingBefore = await deps.db.query<DesignProjectRecord>(
            'SELECT * FROM design_projects WHERE project_id = $1 AND workspace_id = $2',
            [projectId, actor.workspaceId],
          );
          if (existingBefore.rows[0]) {
            const existing = existingBefore.rows[0];
            if (!isOwnedByActor(existing, actor)) {
              throw new CloudError('FORBIDDEN', 'Project belongs to another member');
            }
            const replay: InternalDesignCreateResponse = {
              project: rowToProjectDto(existing, actor),
              revision: String(existing.head_revision),
              versionId: existing.current_version_id ?? '',
            };
            sendJson(res, 200, replay);
            return true;
          }

          let shelfCreated: { projectId: string; revision: string };
          try {
            shelfCreated = await deps.shelf.createProject({
              requestId: shelfRequestId,
              title,
              files,
            });
          } catch (error) {
            throw mapShelfErrorToCloudError(error);
          }

          const initialManifest: ManifestFileEntry[] = files.map(file => ({
            path: file.path,
            sizeBytes: file.data.byteLength,
            blobSha256: createHash('sha256').update(file.data).digest('hex'),
            contentType: file.contentType,
          }));
          const versionId = randomUUID();
          const visibility = actor.workspaceType === 'personal' ? 'private' : 'team';
          const originSource = proj.templateId ? 'template' : 'blank';

          const created = await deps.db.withTransaction(async tx => {
            const { rows } = await tx.query<DesignProjectRecord>(
              `INSERT INTO design_projects
                (project_id, workspace_id, owner_app_user_id, owner_member_id, visibility, title,
                 template_id, entry_path, shelf_project_id, shelf_scope_path, head_revision,
                 current_version_id, scenario, design_system_id, origin_source)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
               ON CONFLICT (project_id) DO NOTHING
               RETURNING *`,
              [
                projectId,
                actor.workspaceId,
                actor.appUserId,
                actor.memberId,
                visibility,
                title,
                proj.templateId ?? null,
                entryPath,
                shelfCreated.projectId,
                '',
                shelfCreated.revision,
                versionId,
                scenario,
                proj.designSystemId ?? null,
                originSource,
              ],
            );
            if (!rows.length) {
              const { rows: [prior] } = await tx.query<DesignProjectRecord>(
                'SELECT * FROM design_projects WHERE project_id = $1 AND workspace_id = $2',
                [projectId, actor.workspaceId],
              );
              if (!prior || !isOwnedByActor(prior, actor)) {
                throw new CloudError('CONFLICT', 'Project already exists');
              }
              return {
                project: rowToProjectDto(prior, actor),
                revision: String(prior.head_revision),
                versionId: prior.current_version_id ?? versionId,
              };
            }

            await tx.query(
              `INSERT INTO design_project_versions
                (version_id, project_id, shelf_revision, source, label, summary, request_id,
                 created_by_app_user_id, created_by_member_id, files_manifest)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb)
               ON CONFLICT (project_id, shelf_revision) DO NOTHING`,
              [
                versionId,
                projectId,
                shelfCreated.revision,
                mapSuperAgentSourceToDb(payload.source),
                'v1',
                payload.summary?.trim() || '',
                shelfRequestId,
                actor.appUserId,
                actor.memberId,
                JSON.stringify(initialManifest),
              ],
            );

            return {
              project: rowToProjectDto(rows[0]!, actor),
              revision: String(shelfCreated.revision),
              versionId,
            };
          });

          sendJson(res, 200, created satisfies InternalDesignCreateResponse);
          return true;
        }

        case 'projects/save': {
          const payload = body as unknown as InternalDesignSaveRequest;
          const actor = requireActor(payload.actor);
          assertWritable(actor);
          const proj = payload.project;
          if (!proj || typeof proj.id !== 'string' || !proj.id.trim()) {
            throw new CloudError('INVALID_ARGUMENT', 'project.id is required');
          }
          const projectId = proj.id.trim();
          const saved = await deps.db.withTransaction(async tx => {
            const { rows: [locked] } = await tx.query<DesignProjectRecord>(
              'SELECT * FROM design_projects WHERE project_id = $1 AND workspace_id = $2 FOR UPDATE',
              [projectId, actor.workspaceId],
            );
            if (!locked) throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
            if (!canEditProject(locked, actor)) {
              throw new CloudError('FORBIDDEN', 'Project is not editable by this member');
            }
            const deletedAt = proj.trashedAt ? new Date(proj.trashedAt) : null;
            const { rows: [updated] } = await tx.query<DesignProjectRecord>(
              `UPDATE design_projects
                  SET title = $2,
                      entry_path = $3,
                      scenario = $4,
                      template_id = $5,
                      design_system_id = $6,
                      exports_shelf_project_id = COALESCE($7, exports_shelf_project_id),
                      deleted_at = $8,
                      updated_at = NOW()
                WHERE project_id = $1
                RETURNING *`,
              [
                projectId,
                proj.title?.trim() || locked.title,
                proj.entry?.trim() || locked.entry_path,
                proj.scenario?.trim() || locked.scenario || 'prototype',
                proj.templateId !== undefined ? proj.templateId : locked.template_id,
                proj.designSystemId !== undefined ? proj.designSystemId : locked.design_system_id,
                proj.exportsShelfProjectId ?? null,
                deletedAt,
              ],
            );
            return updated!;
          });

          const response: InternalDesignSaveResponse = { project: rowToProjectDto(saved, actor) };
          deps.metrics?.recordProjectSave({
            operation: 'internal_save',
            outcome: 'success',
            failureCode: 'none',
          });
          sendJson(res, 200, response);
          return true;
        }

        case 'projects/visibility': {
          const payload = body as unknown as InternalDesignUpdateVisibilityRequest;
          const actor = requireActor(payload.actor);
          assertWritable(actor);
          const projectId = typeof payload.projectId === 'string' ? payload.projectId.trim() : '';
          if (!projectId) throw new CloudError('INVALID_ARGUMENT', 'projectId is required');
          const visibility = payload.visibility;
          if (visibility !== 'private' && visibility !== 'team') {
            throw new CloudError('INVALID_ARGUMENT', 'visibility must be private or team');
          }
          if (visibility === 'team' && actor.workspaceType !== 'team') {
            throw new CloudError('INVALID_ARGUMENT', 'Team visibility requires a team workspace');
          }
          const updated = await deps.db.withTransaction(async tx => {
            const { rows: [locked] } = await tx.query<DesignProjectRecord>(
              'SELECT * FROM design_projects WHERE project_id = $1 AND workspace_id = $2 AND deleted_at IS NULL FOR UPDATE',
              [projectId, actor.workspaceId],
            );
            if (!locked) throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
            if (!isOwnedByActor(locked, actor)) {
              throw new CloudError('FORBIDDEN', 'Only the project owner can change visibility');
            }
            const { rows: [saved] } = await tx.query<DesignProjectRecord>(
              `UPDATE design_projects
                  SET visibility = $2,
                      updated_at = NOW()
                WHERE project_id = $1
                RETURNING *`,
              [projectId, visibility],
            );
            return saved!;
          });
          if (updated.visibility === 'private' && actor.workspaceType === 'team') {
            await deps.presence?.clear({ workspaceId: actor.workspaceId, projectId });
          }
          const response: InternalDesignUpdateVisibilityResponse = { project: rowToProjectDto(updated, actor) };
          sendJson(res, 200, response);
          return true;
        }

        case 'projects/delete': {
          const payload = body as unknown as InternalDesignDeleteRequest;
          const actor = requireActor(payload.actor);
          assertWritable(actor);
          const projectId = typeof payload.projectId === 'string' ? payload.projectId.trim() : '';
          if (!projectId) throw new CloudError('INVALID_ARGUMENT', 'projectId is required');
          await deps.db.withTransaction(async tx => {
            const { rows: [locked] } = await tx.query<DesignProjectRecord>(
              'SELECT * FROM design_projects WHERE project_id = $1 AND workspace_id = $2 FOR UPDATE',
              [projectId, actor.workspaceId],
            );
            if (!locked) return;
            if (!isOwnedByActor(locked, actor)) {
              throw new CloudError('FORBIDDEN', 'Project belongs to another member');
            }
            await tx.query('DELETE FROM design_projects WHERE project_id = $1', [projectId]);
          });
          sendJson(res, 200, { ok: true });
          return true;
        }

        case 'projects/commit': {
          const payload = body as unknown as InternalDesignCommitRequest;
          const actor = requireActor(payload.actor);
          assertWritable(actor);
          const projectId = typeof payload.projectId === 'string' ? payload.projectId.trim() : '';
          const requestKey = typeof payload.requestKey === 'string' ? payload.requestKey.trim() : '';
          if (!projectId || !requestKey) {
            throw new CloudError('INVALID_ARGUMENT', 'projectId and requestKey are required');
          }
          const puts = decodeBase64Files(payload.puts);
          const deletes = Array.isArray(payload.deletes)
            ? payload.deletes.filter((p): p is string => typeof p === 'string' && Boolean(p.trim()))
            : [];
          const { inputHash, importPath } = payload;
          const legacyText = inputHash === undefined && requestKey.startsWith('od-mcp:');
          if ((legacyText && deletes.length) || (inputHash !== undefined && (typeof inputHash !== 'string' || !/^[a-f0-9]{64}$/.test(inputHash))) ||
              (importPath !== undefined && (!inputHash || puts.length !== 1 || puts[0]?.path !== importPath))) {
            throw new CloudError('INVALID_ARGUMENT', 'Invalid commit input digest or import path');
          }
          const requestId = commitRequestId(actor.workspaceId, projectId, requestKey);
          // Shelf can outlive a rolled-back SQL transaction. Never replay another input's orphaned write.
          const shelfRequestId = inputHash ? shelfIdempotencyKey('sa-input', requestId + ':' + inputHash) : requestId;

          const mcpWrite = legacyText || inputHash !== undefined;
          const remainingMs = () => {
            const ms = Math.floor(dispatchDeadline - performance.now());
            if (res.destroyed || req.socket.destroyed || (legacyText && ms <= 0)) {
              throw new CloudError('SERVICE_UNAVAILABLE', 'Design write expired before dispatch');
            }
            return ms;
          };
          const committed = await deps.db.withTransaction(async tx => {
            if (legacyText) await tx.query(`SET LOCAL lock_timeout = '${remainingMs()}ms'`);
            const { rows: [locked] } = await tx.query<DesignProjectRecord>(
              'SELECT * FROM design_projects WHERE project_id = $1 AND workspace_id = $2 AND deleted_at IS NULL FOR UPDATE',
              [projectId, actor.workspaceId],
            ).catch(error => {
              if (legacyText && lockUnavailable(error)) {
                throw new CloudError('SERVICE_UNAVAILABLE', 'Design project is busy. Retry the same request.');
              }
              throw error;
            });
            if (!locked) throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
            if (!canEditProject(locked, actor)) {
              throw new CloudError('FORBIDDEN', 'Project is not editable by this member');
            }

            // Idempotent replay by requestKey wins even if head has moved.
            const { rows: [prior] } = await tx.query<CommitVersion>(
              `${mcpWrite ? versionsWithInputs : versionsOnly} WHERE v.project_id = $1 AND v.request_id = $2`,
              [projectId, requestId],
            );
            const verify = legacyText
              ? await prepareLegacyTextCheck(tx, deps.shelf, locked, payload.basis, puts, prior, remainingMs)
              : undefined;
            if (prior) {
              verify?.(prior.shelf_revision, prior.files_manifest);
              return {
                revision: String(prior.shelf_revision),
                files: manifestToFiles(prior.files_manifest),
                ...commitReceipt(prior),
              };
            }

            const requestedBasis = typeof payload.basis === 'string' ? payload.basis.trim() : '';
            let commitBaseRevision = String(locked.head_revision);
            if (requestedBasis) {
              if (!/^(0|[1-9]\d*)$/.test(requestedBasis) || BigInt(requestedBasis) < BigInt(locked.head_revision)) {
                throw new CloudError('REVISION_CONFLICT', 'Project revision changed', {
                  details: { headRevision: String(locked.head_revision) },
                });
              }
              commitBaseRevision = requestedBasis;
            }

            let shelfResult: { projectId: string; revision: string };
            try {
              if (mcpWrite) remainingMs();
              shelfResult = await deps.shelf.commit({
                ...(mcpWrite ? { beforePost: remainingMs } : {}),
                projectId: locked.shelf_project_id,
                requestId: shelfRequestId,
                baseRevision: commitBaseRevision,
                puts,
                deletes,
              });
            } catch (error) {
              throw mapShelfErrorToCloudError(error);
            }

            shelfCommitted = true;
            // A missing result after commit is not a missing project. Retry only the
            // pinned read, never the mutation. Do not translate a second miss to 404.
            const readResult = () => manifest(deps.shelf, locked.shelf_project_id, shelfResult.revision);
            const nextManifest = await readResult().catch(readResult);
            verify?.(shelfResult.revision, nextManifest);

            const versionId = randomUUID();
            const version = await tx.query(
              `INSERT INTO design_project_versions
                (version_id, project_id, shelf_revision, source, label, summary, prompt,
                 request_id, created_by_app_user_id, created_by_member_id, files_manifest)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb)`,
              [
                versionId,
                projectId,
                shelfResult.revision,
                mapSuperAgentSourceToDb(payload.source ?? 'agent'),
                '',
                payload.summary?.trim() || '',
                payload.prompt ?? null,
                requestId,
                actor.appUserId,
                actor.memberId,
                JSON.stringify(nextManifest),
              ],
            );
            if (version.rowCount !== 1) throw new Error('Missing committed version');
            if (inputHash) {
              const receipt = await tx.query(
                'INSERT INTO design_commit_inputs (version_id, input_hash, import_path) VALUES ($1,$2,$3)',
                [versionId, inputHash, importPath ?? null],
              );
              if (receipt.rowCount !== 1) throw new Error('Missing commit receipt');
            }
            await tx.query(
              `UPDATE design_projects
                  SET head_revision = $2,
                      current_version_id = $3,
                      entry_path = COALESCE($4, entry_path),
                      title = COALESCE($5, title),
                      updated_at = NOW()
                WHERE project_id = $1`,
              [
                projectId,
                shelfResult.revision,
                versionId,
                payload.entry?.trim() || null,
                payload.title?.trim() || null,
              ],
            );

            return {
              revision: String(shelfResult.revision),
              files: manifestToFiles(nextManifest),
              versionId,
              inputHash: inputHash ?? null,
              importPath: importPath ?? null,
            };
          });

          deps.metrics?.recordProjectSave({
            operation: 'internal_commit',
            outcome: 'success',
            failureCode: 'none',
          });
          sendJson(res, 200, committed satisfies InternalDesignCommitResponse);
          return true;
        }

        case 'projects/files/snapshot': {
          const payload = body as unknown as InternalDesignSnapshotRequest;
          const actor = requireActor(payload.actor);
          const projectId = typeof payload.projectId === 'string' ? payload.projectId.trim() : '';
          if (!projectId) throw new CloudError('INVALID_ARGUMENT', 'projectId is required');

          const { rows: [row] } = await deps.db.query<DesignProjectRecord>(
            'SELECT * FROM design_projects WHERE project_id = $1 AND workspace_id = $2',
            [projectId, actor.workspaceId],
          );
          if (!row || !canReadProject(row, actor)) {
            throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
          }
          if (payload.agentHead === true) assertWritable(actor);
          try {
            const live = await liveManifest(deps.shelf, row.shelf_project_id);
            const response: InternalDesignSnapshotResponse = {
              revision: live.revision,
              files: manifestToFiles(live.files),
            };
            sendJson(res, 200, response);
          } catch (error) {
            throw mapShelfErrorToCloudError(error);
          }
          return true;
        }

        case 'projects/files/read': {
          const payload = body as unknown as InternalDesignReadFileRequest;
          const actor = requireActor(payload.actor);
          const projectId = typeof payload.projectId === 'string' ? payload.projectId.trim() : '';
          const filePath = typeof payload.filePath === 'string' ? payload.filePath.trim() : '';
          if (!projectId || !filePath) {
            throw new CloudError('INVALID_ARGUMENT', 'projectId and filePath are required');
          }
          const { rows: [row] } = await deps.db.query<DesignProjectRecord>(
            'SELECT * FROM design_projects WHERE project_id = $1 AND workspace_id = $2',
            [projectId, actor.workspaceId],
          );
          if (!row || !canReadProject(row, actor)) {
            throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
          }
          const explicitRevision = payload.revision?.trim() || undefined;
          try {
            const result = await deps.shelf.readFileStream({
              projectId: row.shelf_project_id,
              path: filePath,
              ...(explicitRevision ? { revision: explicitRevision } : {}),
            });
            if (result.status !== 'ok') {
              sendJson(res, 200, { found: false } satisfies InternalDesignReadFileResponse);
              return true;
            }
            const bytes = Buffer.from(await new Response(result.stream).arrayBuffer());
            const response: InternalDesignReadFileResponse = {
              found: true,
              contentBase64: bytes.toString('base64'),
              contentType: mimeForPath(filePath, result.contentType),
            };
            sendJson(res, 200, response);
          } catch (error) {
            if (error instanceof ShelfError && (error.status === 404 || error.code === 'not_found' || error.code === 'invalid_path')) {
              sendJson(res, 200, { found: false } satisfies InternalDesignReadFileResponse);
              return true;
            }
            throw mapShelfErrorToCloudError(error, {
              historicalRevision: Boolean(explicitRevision && explicitRevision !== String(row.head_revision)),
            });
          }
          return true;
        }

        case 'projects/versions/add': {
          const payload = body as unknown as InternalDesignAddVersionRequest;
          const actor = requireActor(payload.actor);
          assertWritable(actor);
          const projectId = typeof payload.projectId === 'string' ? payload.projectId.trim() : '';
          const ver = payload.version;
          if (!projectId || !ver || !ver.id) {
            throw new CloudError('INVALID_ARGUMENT', 'projectId and version are required');
          }
          const { versionId: resolvedVersionId, replayed } = await deps.db.withTransaction(async tx => {
            const { rows: [locked] } = await tx.query<DesignProjectRecord>(
              'SELECT * FROM design_projects WHERE project_id = $1 AND workspace_id = $2 FOR UPDATE',
              [projectId, actor.workspaceId],
            );
            if (!locked) throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
            if (!canEditProject(locked, actor)) {
              throw new CloudError('FORBIDDEN', 'Project is not editable by this member');
            }
            const shelfRevision = ver.revision && /^\d+$/.test(ver.revision)
              ? ver.revision
              : String(locked.head_revision);
            if (payload.requireCurrent === true && BigInt(shelfRevision) < BigInt(locked.head_revision)) {
              throw new CloudError('REVISION_CONFLICT', 'A newer project revision is already saved');
            }
            const dbSource = mapSuperAgentSourceToDb(ver.source);
            const filesManifest: ManifestFileEntry[] = Array.isArray(ver.files)
              ? ver.files.map(file => ({
                  path: file.path,
                  blobSha256: manifestDigest(file.sha256),
                  sizeBytes: file.size,
                  contentType: mimeForPath(file.path),
                }))
              : [];

            // Check whether a version row already exists for this exact Shelf revision (created during commit/create).
            const { rows: [existing] } = await tx.query<DesignVersionRecord>(
              'SELECT * FROM design_project_versions WHERE project_id = $1 AND shelf_revision = $2',
              [projectId, shelfRevision],
            );
            let activeVersionId: string;
            const isReplay = Boolean(existing);
            if (existing) {
              await tx.query(
                `UPDATE design_project_versions
                    SET label = CASE WHEN $2 <> '' THEN $2 ELSE label END,
                        summary = CASE WHEN $3 <> '' THEN $3 ELSE summary END,
                        prompt = COALESCE($4, prompt),
                        source = $5
                  WHERE version_id = $1`,
                [
                  existing.version_id,
                  ver.label?.trim() || '',
                  ver.summary?.trim() || '',
                  ver.prompt ?? null,
                  dbSource,
                ],
              );
              activeVersionId = existing.version_id;
            } else {
              // Ensure restored_from_version_id exists in this project before referencing it.
              let restoredFromId: string | null = null;
              if (ver.restoredFrom) {
                const { rows: [refRow] } = await tx.query<{ version_id: string }>(
                  'SELECT version_id FROM design_project_versions WHERE project_id = $1 AND version_id = $2',
                  [projectId, ver.restoredFrom],
                );
                restoredFromId = refRow?.version_id ?? null;
              }
              await tx.query(
                `INSERT INTO design_project_versions
                  (version_id, project_id, shelf_revision, source, label, summary, prompt,
                   restored_from_version_id, created_by_app_user_id, created_by_member_id, files_manifest, request_id)
                 VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12)
                 ON CONFLICT (version_id) DO NOTHING`,
                [
                  ver.id, projectId, shelfRevision, dbSource,
                  ver.label?.trim() || '',
                  ver.summary?.trim() || '',
                  ver.prompt ?? null,
                  restoredFromId, actor.appUserId, actor.memberId,
                  JSON.stringify(filesManifest),
                  // Keep request IDs unique per save, including multiple revisions in one Pilot turn.
                  dbSource === 'agent' && payload.pilotTurnKey && /^[a-f0-9]{64}$/.test(payload.pilotTurnKey)
                    ? `pilot-turn:${payload.pilotTurnKey}:${ver.id}` : null,
                ],
              );
              activeVersionId = ver.id;
            }

            await tx.query(
              `UPDATE design_projects
                  SET current_version_id = CASE WHEN CAST($3 AS BIGINT) >= head_revision THEN $2 ELSE current_version_id END,
                      head_revision = GREATEST(head_revision, CAST($3 AS BIGINT)),
                      updated_at = NOW()
                WHERE project_id = $1`,
              [projectId, activeVersionId, shelfRevision],
            );
            return { versionId: activeVersionId, replayed: isReplay };
          });
          deps.metrics?.recordVersionRegister({
            source: 'internal',
            outcome: replayed ? 'idempotent_replay' : 'registered',
            failureCode: 'none',
          });
          sendJson(res, 200, { ok: true, versionId: resolvedVersionId });
          return true;
        }

        case 'projects/versions/current': {
          const payload = body as unknown as InternalDesignSetCurrentVersionRequest;
          const actor = requireActor(payload.actor);
          assertWritable(actor);
          const projectId = typeof payload.projectId === 'string' ? payload.projectId.trim() : '';
          const versionId = typeof payload.versionId === 'string' ? payload.versionId.trim() : '';
          if (!projectId || !versionId) {
            throw new CloudError('INVALID_ARGUMENT', 'projectId and versionId are required');
          }
          await deps.db.withTransaction(async tx => {
            const { rows: [locked] } = await tx.query<DesignProjectRecord>(
              'SELECT * FROM design_projects WHERE project_id = $1 AND workspace_id = $2 FOR UPDATE',
              [projectId, actor.workspaceId],
            );
            if (!locked) throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
            if (!canEditProject(locked, actor)) {
              throw new CloudError('FORBIDDEN', 'Project is not editable by this member');
            }
            await tx.query(
              'UPDATE design_projects SET current_version_id = $2, updated_at = NOW() WHERE project_id = $1',
              [projectId, versionId],
            );
          });
          sendJson(res, 200, { ok: true });
          return true;
        }

        case 'projects/comments/review': {
          const payload = body as unknown as InternalDesignReviewCommentsRequest;
          const actor = requireActor(payload.actor);
          if (payload.actor.effectiveWriteAccess !== 'writable' || !payload.actor.appUserId || !payload.actor.workspaceMemberId) {
            throw new CloudError('FORBIDDEN', 'Verified write access required');
          }
          const { projectId, versionId, comments } = payload;
          if (!projectId || !versionId || !Array.isArray(comments) || !comments.length ||
              !comments.every(note => typeof note?.id === 'string' && note.id.trim() &&
                typeof note.body === 'string' && note.body.trim())) {
            throw new CloudError('INVALID_ARGUMENT', 'Saved version and submitted comments required');
          }
          await deps.db.withTransaction(async tx => {
            // Serialize with version and workspace changes. A late delivery cannot
            // reopen resolved comments or mark notes on another actor's revision.
            const { rows: [project] } = await tx.query<DesignProjectRecord>(
              'SELECT * FROM design_projects WHERE project_id = $1 AND workspace_id = $2 FOR UPDATE',
              [projectId, actor.workspaceId],
            );
            if (!project || project.deleted_at || project.project_mode !== 'editable' ||
                project.current_version_id !== versionId || !isOwnedByActor(project, actor)) {
              throw new CloudError('FORBIDDEN', 'Saved project version unavailable');
            }
            await tx.query(
              `UPDATE design_project_comments c SET status = 'pending_review', updated_at = NOW()
                 FROM design_project_versions v, unnest($6::text[], $7::text[]) AS submitted(id, body)
                WHERE v.project_id = $1 AND v.version_id = $2 AND v.shelf_revision = $3
                  AND v.source = 'agent' AND v.created_by_app_user_id = $4 AND v.created_by_member_id = $5
                  AND c.project_id = v.project_id AND c.status = 'open'
                  AND c.comment_id = submitted.id AND c.body = submitted.body`,
              [projectId, versionId, project.head_revision, actor.appUserId, actor.memberId,
                comments.map(note => note.id), comments.map(note => note.body)],
            );
          });
          sendJson(res, 200, { ok: true });
          return true;
        }

        case 'projects/comments/sync': {
          const payload = body as unknown as InternalDesignSyncCommentsRequest;
          const actor = requireActor(payload.actor);
          assertWritable(actor);
          const projectId = typeof payload.projectId === 'string' ? payload.projectId.trim() : '';
          if (!projectId || !Array.isArray(payload.comments)) {
            throw new CloudError('INVALID_ARGUMENT', 'projectId and comments array are required');
          }
          await deps.db.withTransaction(async tx => {
            const { rows: [locked] } = await tx.query<DesignProjectRecord>(
              'SELECT * FROM design_projects WHERE project_id = $1 AND workspace_id = $2 FOR UPDATE',
              [projectId, actor.workspaceId],
            );
            if (!locked) throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
            if (!canEditProject(locked, actor)) {
              throw new CloudError('FORBIDDEN', 'Project is not editable by this member');
            }
            const change = payload.change;
            if (change && (!change.id || !['create', 'update', 'delete'].includes(change.kind))) {
              throw new CloudError('INVALID_ARGUMENT', 'Invalid comment change');
            }
            if (change?.kind === 'delete') {
              await tx.query('DELETE FROM design_project_comments WHERE project_id = $1 AND comment_id = $2', [projectId, change.id]);
              return;
            }
            if (change?.kind === 'update') {
              if (change.status !== undefined && change.status !== 'resolved' && change.status !== 'open') {
                throw new CloudError('INVALID_ARGUMENT', 'Invalid comment status');
              }
              const item = payload.comments.find(comment => comment.id === change.id);
              if (!item) throw new CloudError('INVALID_ARGUMENT', 'Missing updated comment');
              const revision = item.target?.commentRevision;
              if (revision !== undefined && (typeof revision !== 'number' || !Number.isSafeInteger(revision) || revision < 2)) {
                throw new CloudError('INVALID_ARGUMENT', 'Invalid comment revision');
              }
              // Match the client's default of 1 for legacy anchors. Keep server-owned anchor metadata intact.
              const { rows: [current] } = await tx.query<{ revision: unknown }>(
                `SELECT anchor->'commentRevision' AS revision FROM design_project_comments
                  WHERE project_id = $1 AND comment_id = $2 FOR UPDATE`,
                [projectId, change.id],
              );
              if (!current) throw new CloudError('NOT_FOUND', 'Comment not found');
              const next = (typeof current.revision === 'number' ? current.revision : 1) + 1;
              if (revision !== undefined && revision !== next) {
                throw new CloudError('REVISION_CONFLICT', 'Comment changed since it was read');
              }
              await tx.query(
                `UPDATE design_project_comments SET body = COALESCE($3, body),
                        status = COALESCE($4, status), updated_at = NOW(),
                        anchor = jsonb_set(anchor, '{commentRevision}', to_jsonb($5::bigint))
                  WHERE project_id = $1 AND comment_id = $2`,
                [projectId, change.id, change.text, change.status, next],
              );
              return;
            }
            const incomingIds = payload.comments.map(c => c.id);
            if (!change && incomingIds.length === 0) {
              await tx.query('DELETE FROM design_project_comments WHERE project_id = $1', [projectId]);
            } else if (!change) {
              await tx.query(
                'DELETE FROM design_project_comments WHERE project_id = $1 AND NOT (comment_id = ANY($2::text[]))',
                [projectId, incomingIds],
              );
            }
            for (const item of payload.comments) {
              if (change && item.id !== change.id) continue;
              const anchor = {
                ...(item.target && typeof item.target === 'object' ? item.target : {}),
                __superagent: {
                  author: item.author,
                  ...(item.page !== undefined ? { page: item.page } : {}),
                  ...(item.slide !== undefined ? { slide: item.slide } : {}),
                  ...(item.resolvedAt !== undefined ? { resolvedAt: item.resolvedAt } : {}),
                  ...(item.replies !== undefined ? { replies: item.replies } : {}),
                  ...(item.resolution !== undefined ? { resolution: item.resolution } : {}),
                },
              };
              const status = item.status === 'resolved' ? 'resolved' : 'open';
              await tx.query(
                `INSERT INTO design_project_comments
                  (comment_id, project_id, author_app_user_id, author_member_id, author_display_name,
                   file_path, anchor, body, status, shelf_revision, created_at, updated_at)
                 VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12)
                 ON CONFLICT (comment_id) DO UPDATE
                   SET file_path = EXCLUDED.file_path,
                       anchor = EXCLUDED.anchor,
                       body = EXCLUDED.body,
                       status = CASE WHEN design_project_comments.status = 'pending_review'
                                          AND EXCLUDED.status = 'open' THEN 'pending_review' ELSE EXCLUDED.status END,
                       updated_at = EXCLUDED.updated_at
                 WHERE design_project_comments.project_id = EXCLUDED.project_id AND NOT $13::boolean`,
                [
                  item.id,
                  projectId,
                  actor.appUserId,
                  actor.memberId,
                  actor.displayName,
                  item.file || 'index.html',
                  JSON.stringify(anchor),
                  item.body,
                  status,
                  locked.head_revision,
                  new Date(item.createdAt || Date.now()),
                  new Date(item.updatedAt || Date.now()),
                  Boolean(change),
                ],
              );
            }
          });
          sendJson(res, 200, { ok: true });
          return true;
        }

        case 'receipts/get': {
          const payload = body as unknown as InternalDesignReceiptGetRequest;
          const actor = requireActor(payload.actor);
          const key = typeof payload.key === 'string' ? payload.key.trim() : '';
          if (!key) throw new CloudError('INVALID_ARGUMENT', 'key is required');
          const { rows: [row] } = await deps.db.query<{ input_hash: string; result: unknown }>(
            `SELECT input_hash, result FROM design_superagent_receipts
              WHERE workspace_id = $1 AND owner_app_user_id = $2 AND receipt_key = $3`,
            [actor.workspaceId, actor.appUserId, key],
          );
          const response: InternalDesignReceiptGetResponse = {
            receipt: row ? { inputHash: row.input_hash, result: row.result } : null,
          };
          sendJson(res, 200, response);
          return true;
        }

        case 'receipts/put': {
          const payload = body as unknown as InternalDesignReceiptPutRequest;
          const actor = requireActor(payload.actor);
          assertWritable(actor);
          const key = typeof payload.key === 'string' ? payload.key.trim() : '';
          if (!key || typeof payload.inputHash !== 'string') {
            throw new CloudError('INVALID_ARGUMENT', 'key and inputHash are required');
          }
          await deps.db.query(
            `INSERT INTO design_superagent_receipts
              (workspace_id, owner_app_user_id, receipt_key, input_hash, result)
             VALUES ($1,$2,$3,$4,$5::jsonb)
             ON CONFLICT (workspace_id, owner_app_user_id, receipt_key) DO NOTHING`,
            [actor.workspaceId, actor.appUserId, key, payload.inputHash, JSON.stringify(payload.result ?? null)],
          );
          sendJson(res, 200, { ok: true });
          return true;
        }

        case 'exports/save': {
          const payload = body as unknown as InternalDesignExportSaveRequest;
          const actor = requireActor(payload.actor);
          assertWritable(actor);
          const projectId = typeof payload.projectId === 'string' ? payload.projectId.trim() : '';
          const record = payload.record;
          if (!projectId || !record?.exportId || typeof payload.dataBase64 !== 'string') {
            throw new CloudError('INVALID_ARGUMENT', 'projectId, record, and dataBase64 are required');
          }
          const data = Buffer.from(payload.dataBase64, 'base64');
          const { rows: [row] } = await deps.db.query<DesignProjectRecord>(
            'SELECT * FROM design_projects WHERE project_id = $1 AND workspace_id = $2 AND deleted_at IS NULL',
            [projectId, actor.workspaceId],
          );
          if (!row || !canReadProject(row, actor)) {
            throw new CloudError('PROJECT_NOT_FOUND', 'Project not found');
          }
          let exportsShelfProjectId = row.exports_shelf_project_id;
          let shelfRevision: string;
          const safeExt = extname(record.filename || '').replace(/[^.a-z0-9]/gi, '').toLowerCase();
          const shelfPath = `${record.exportId}${safeExt}`;
          try {
            if (!exportsShelfProjectId) {
              const createdExports = await deps.shelf.createProject({
                requestId: shelfIdempotencyKey('sa-exports-init', `${actor.workspaceId}:${projectId}`),
                title: `${row.title} exports`,
                files: [{ path: shelfPath, data, contentType: record.mime }],
              });
              exportsShelfProjectId = createdExports.projectId;
              shelfRevision = createdExports.revision;
            } else {
              const latest = await deps.shelf.listFiles({ projectId: exportsShelfProjectId, limit: 1 });
              const committedExport = await deps.shelf.commit({
                projectId: exportsShelfProjectId,
                requestId: shelfIdempotencyKey('sa-export', `${actor.workspaceId}:${record.exportId}`),
                baseRevision: latest.revision,
                puts: [{ path: shelfPath, data, contentType: record.mime }],
              });
              shelfRevision = committedExport.revision;
            }
          } catch (error) {
            throw mapShelfErrorToCloudError(error);
          }

          await deps.db.withTransaction(async tx => {
            if (!row.exports_shelf_project_id && exportsShelfProjectId) {
              await tx.query(
                'UPDATE design_projects SET exports_shelf_project_id = $2, updated_at = NOW() WHERE project_id = $1',
                [projectId, exportsShelfProjectId],
              );
            }
            await tx.query(
              `INSERT INTO design_superagent_exports
                (export_id, project_id, workspace_id, owner_app_user_id, format,
                 shelf_project_id, shelf_path, shelf_revision, record)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
               ON CONFLICT (export_id) DO NOTHING`,
              [
                record.exportId,
                projectId,
                actor.workspaceId,
                actor.appUserId,
                record.format,
                exportsShelfProjectId!,
                shelfPath,
                shelfRevision,
                JSON.stringify(record),
              ],
            );
          });

          deps.metrics?.recordDesignExport({
            format: 'internal',
            outcome: 'success',
            failureCode: 'none',
          });
          sendJson(res, 200, { ok: true, exportsShelfProjectId });
          return true;
        }

        case 'exports/read':
        case 'exports/latest': {
          const actor = requireActor(body.actor);
          type ExportRow = {
            shelf_project_id: string;
            shelf_path: string;
            shelf_revision: string;
            record: InternalDesignExportRecordDto;
          };
          let exportRow: ExportRow | undefined;
          if (action === 'exports/read') {
            const payload = body as unknown as InternalDesignExportReadRequest;
            const exportId = typeof payload.exportId === 'string' ? payload.exportId.trim() : '';
            if (!exportId) throw new CloudError('INVALID_ARGUMENT', 'exportId is required');
            const { rows } = await deps.db.query<ExportRow>(
              `SELECT shelf_project_id, shelf_path, shelf_revision, record
                 FROM design_superagent_exports
                WHERE export_id = $1 AND workspace_id = $2 AND owner_app_user_id = $3`,
              [exportId, actor.workspaceId, actor.appUserId],
            );
            exportRow = rows[0];
          } else {
            const payload = body as unknown as InternalDesignExportLatestRequest;
            const projectId = typeof payload.projectId === 'string' ? payload.projectId.trim() : '';
            const format = typeof payload.format === 'string' ? payload.format.trim() : '';
            if (!projectId || !format) throw new CloudError('INVALID_ARGUMENT', 'projectId and format are required');
            const { rows } = await deps.db.query<ExportRow>(
              `SELECT shelf_project_id, shelf_path, shelf_revision, record
                 FROM design_superagent_exports
                WHERE project_id = $1 AND format = $2 AND workspace_id = $3 AND owner_app_user_id = $4
                ORDER BY created_at DESC LIMIT 1`,
              [projectId, format, actor.workspaceId, actor.appUserId],
            );
            exportRow = rows[0];
          }

          if (!exportRow) {
            if (action === 'exports/read') {
              deps.metrics?.recordDesignExport({ format: 'internal', outcome: 'failed', failureCode: 'not_found' });
            }
            sendJson(res, 200, { found: false } satisfies InternalDesignExportReadResponse);
            return true;
          }
          try {
            const streamRes = await deps.shelf.readFileStream({
              projectId: exportRow.shelf_project_id,
              path: exportRow.shelf_path,
              revision: exportRow.shelf_revision,
            });
            if (streamRes.status !== 'ok') {
              if (action === 'exports/read') {
                deps.metrics?.recordDesignExport({ format: 'internal', outcome: 'failed', failureCode: 'not_found' });
              }
              sendJson(res, 200, { found: false } satisfies InternalDesignExportReadResponse);
              return true;
            }
            const bytes = Buffer.from(await new Response(streamRes.stream).arrayBuffer());
            if (action === 'exports/read') {
              deps.metrics?.recordDesignExport({ format: 'internal', outcome: 'success', failureCode: 'none' });
            }
            sendJson(res, 200, {
              found: true,
              record: exportRow.record,
              dataBase64: bytes.toString('base64'),
            } satisfies InternalDesignExportReadResponse);
          } catch (error) {
            if (error instanceof ShelfError && error.status === 404) {
              if (action === 'exports/read') {
                deps.metrics?.recordDesignExport({ format: 'internal', outcome: 'failed', failureCode: 'not_found' });
              }
              sendJson(res, 200, { found: false } satisfies InternalDesignExportReadResponse);
              return true;
            }
            throw mapShelfErrorToCloudError(error);
          }
          return true;
        }

        case 'exports/remove-project': {
          const payload = body as unknown as InternalDesignDeleteRequest;
          const actor = requireActor(payload.actor);
          assertWritable(actor);
          const projectId = typeof payload.projectId === 'string' ? payload.projectId.trim() : '';
          if (!projectId) throw new CloudError('INVALID_ARGUMENT', 'projectId is required');
          await deps.db.query(
            `DELETE FROM design_superagent_exports
              WHERE project_id = $1 AND workspace_id = $2 AND owner_app_user_id = $3`,
            [projectId, actor.workspaceId, actor.appUserId],
          );
          sendJson(res, 200, { ok: true });
          return true;
        }

        case 'projects/share-source': {
          const payload = body as unknown as InternalDesignShareSourceRequest;
          const actor = requireActor(payload.actor);
          const projectId = typeof payload.projectId === 'string' ? payload.projectId.trim() : '';
          if (!projectId) throw new CloudError('INVALID_ARGUMENT', 'projectId is required');
          const { rows } = await deps.db.query<DesignProjectRecord>(
            'SELECT * FROM design_projects WHERE project_id = $1',
            [projectId],
          );
          const row = rows[0];
          if (!row || !canReadProject(row, actor) || row.deleted_at) {
            sendJson(res, 200, { found: false } satisfies InternalDesignShareSourceResponse);
            return true;
          }
          if (!isOwnedByActor(row, actor)) {
            sendJson(res, 200, { found: true, forbidden: true } satisfies InternalDesignShareSourceResponse);
            return true;
          }
          try {
            const live = await liveManifest(deps.shelf, row.shelf_project_id);
            sendJson(res, 200, {
              found: true,
              project: {
                projectId: row.project_id,
                title: row.title,
                entryPath: row.entry_path || 'index.html',
                scenario: row.scenario || 'prototype',
                revision: live.revision,
                files: live.files.map(entry => ({ path: entry.path, size: entry.sizeBytes })),
              },
            } satisfies InternalDesignShareSourceResponse);
          } catch (error) {
            throw mapShelfErrorToCloudError(error);
          }
          return true;
        }

        case 'share-auth/revoke-user': {
          const appUserId = typeof body.appUserId === 'string' && body.appUserId.trim() ? body.appUserId.trim() : null;
          const authUserId = typeof body.authUserId === 'string' && body.authUserId.trim() ? body.authUserId.trim() : null;
          if (!appUserId && !authUserId) {
            throw new CloudError('INVALID_ARGUMENT', 'appUserId or authUserId is required');
          }
          const clauses: string[] = [];
          const params: string[] = [];
          if (appUserId) {
            params.push(appUserId);
            clauses.push(`app_user_id = $${params.length}`);
          }
          if (authUserId) {
            params.push(authUserId);
            clauses.push(`auth_user_id = $${params.length}`);
          }
          const result = await deps.db.query(
            `DELETE FROM share_auth_sessions WHERE ${clauses.join(' OR ')}`,
            params,
          );
          sendJson(res, 200, { ok: true, revokedCount: result.rowCount ?? 0 });
          return true;
        }

        default:
          sendJson(res, 404, { code: 'NOT_FOUND', error: 'Unknown internal design route' });
          return true;
      }
    } catch (error) {
      if (action === 'projects/save' || action === 'projects/commit') {
        const classified = classifyProjectSaveError(error);
        if (classified) {
          deps.metrics?.recordProjectSave({
            operation: action === 'projects/save' ? 'internal_save' : 'internal_commit',
            outcome: classified.outcome,
            failureCode: classified.failureCode,
          });
        }
      } else if (action === 'projects/versions/add') {
        const classified = classifyVersionRegisterError(error);
        if (classified) {
          deps.metrics?.recordVersionRegister({
            source: 'internal',
            outcome: classified.outcome,
            failureCode: classified.failureCode,
          });
        }
      } else if (action === 'exports/save' || action === 'exports/read') {
        const classified = classifyDesignExportError(error);
        if (classified) {
          deps.metrics?.recordDesignExport({
            format: 'internal',
            outcome: classified.outcome,
            failureCode: classified.failureCode,
          });
        }
      }
      const receiptBusy = action === 'projects/get' && lockUnavailable(error);
      if (receiptBusy || (shelfCommitted && !(error instanceof CloudError && error.code === 'CONFLICT'))) {
        sendJson(res, 503, { error: {
          code: 'SERVICE_UNAVAILABLE', applied: 'unknown', retryable: true,
          message: 'Cannot confirm the write. Read the live project files first or retry later with the same request_id and arguments.',
        } });
        return true;
      }
      if (error instanceof CloudError) {
        sendJson(res, error.status, error.toJSON());
        return true;
      }
      sendJson(res, 500, { code: 'INTERNAL_ERROR', error: 'Internal design operation failed' });
      return true;
    }
  };
}

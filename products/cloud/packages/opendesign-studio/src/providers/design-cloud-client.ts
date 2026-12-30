import type {
  DesignActiveViewer, DesignMcpCreateTokenResponse, DesignMcpListTokensResponse, DesignMcpRevokeTokenResponse,
  DesignMcpScopes, DesignPilotRun, DesignPilotStart,
} from '../shims/contracts';
import { registerCloudPreviewOrigin } from '../analytics/cloud-lens';
import { workspaceScopeHeaders } from '../collab/workspace-identity';
import { designApiPrefix, workbenchHost } from '../platform/hosted-runtime';
import {
  getOrFetchDesignSession,
  getOrFetchDesignSystems,
  getOrFetchDesignTemplates,
  invalidateDesignProjectCache,
  invalidateDesignSessionCache,
  invalidateWorkspaceProjectsCache,
  seedDesignProjectDetail,
  type CachedDesignSessionPayload,
} from './design-cloud-cache';

export interface DesignProjectCapabilities {
  canWrite: boolean;
  canComment: boolean;
  canFork: boolean;
  canRestoreVersion: boolean;
  canExport: boolean;
  canPublish: boolean;
  canStopShare: boolean;
  canManageProject: boolean;
}

interface ProjectHead {
  projectId: string;
  headRevision: string;
  currentVersionId: string | null;
  updatedAt: string;
  capabilities: DesignProjectCapabilities;
}

export interface DesignProjectState extends ProjectHead {
  activeViewers?: DesignActiveViewer[];
  versionCount: number;
  openCommentCount: number;
}

export interface DesignProjectSummary extends ProjectHead {
  isImported?: boolean;
  workspaceId: string;
  ownerMemberId: string;
  visibility: 'private' | 'team';
  projectMode: 'editable' | 'archived';
  isOwner: boolean;
  title: string;
  description: string;
  templateId: string | null;
  entryPath: string;
  createdAt: string;
}

export interface DesignTrashedProjectSummary {
  projectId: string;
  workspaceId: string;
  title: string;
  deletedAt: string;
  canManageProject: boolean;
}

export interface DesignManifestFile {
  path: string;
  blobSha256: string;
  sizeBytes: number;
  contentType?: string;
}

export interface DesignProjectDetail extends DesignProjectSummary {
  /** Set only from the admitted project's response header. */
  mcpEnabled?: true;
  filesManifest: DesignManifestFile[];
}

export type ArchiveManifestFile = DesignManifestFile;
export interface ArchiveProjectWire {
  project_id: string;
  project_mode: DesignProjectSummary['projectMode'];
  workspace_id: string;
  entry_path: string;
  head_revision: string;
  current_version_id: string | null;
  source_archive_key: string | null;
  title: string;
  created_at: string;
  updated_at: string;
}

export function normalizeArchiveProject(wire: ArchiveProjectWire) {
  return {
    projectId: wire.project_id, workspaceId: wire.workspace_id, projectMode: wire.project_mode,
    title: wire.title, entryPath: wire.entry_path, headRevision: wire.head_revision,
    currentVersionId: wire.current_version_id, sourceArchiveKey: wire.source_archive_key,
    isImported: Boolean(wire.source_archive_key), createdAt: wire.created_at, updatedAt: wire.updated_at,
  };
}

interface ArchiveInput { sourceProjectId: string; files: readonly ArchiveManifestFile[] }
interface ArchiveOptions { uploadToken?: string; signal?: AbortSignal }
interface ArchiveNegotiation {
  status: 'upload_required' | 'ready_to_finalize' | 'already_imported';
  sourceArchiveKey: string;
  missingBlobSha256s: string[];
  uploadUrls?: Record<string, string>;
  project?: ArchiveProjectWire;
}

export interface MigrationWorkspace {
  workspaceId: string;
  workspaceName: string;
  workspaceType: 'personal' | 'team';
  role: string;
  lifecycleState: string;
  effectiveWriteAccess?: string;
  permissions?: { canWriteSyncedFiles: boolean };
}

export async function migrationDirectory() {
  const payload = await json<{
    authenticated: boolean;
    user?: { email?: string | null };
    workspaces?: MigrationWorkspace[];
  }>('/api/design/session');
  if (!payload.authenticated) throw new Error('Sign in to Open Design Cloud');
  return {
    cloudEmail: payload.user?.email ?? '',
    workspaces: payload.workspaces ?? [],
    dev: false,
  };
}

export interface DesignTemplate {
  templateId: string;
  title: string;
  entryPath: string;
  description?: string;
  category?: string;
  scenario?: string;
  mode?: string;
  tags?: readonly string[];
  builtIn?: boolean;
  previewPosterUrl?: string;
  previewVideoUrl?: string;
  previewDurationMs?: number;
  previewHoldMs?: number;
  files?: { path: string; content: string; contentType: string }[];
}

export interface DesignSystemPreviewPage {
  path: string;
  role: string;
  title: string;
}

export interface DesignSystemSummary {
  id: string;
  name: string;
  category: string;
  description: string;
  swatches: readonly string[];
  previewPages: readonly DesignSystemPreviewPage[];
  readOnly: true;
}

export interface DesignSystemDetail extends DesignSystemSummary {
  designMd: string;
  tokensCss: string | null;
}

export type DesignVisibilityInput = DesignProjectSummary['visibility'] | 'workspace';

export interface DesignTemplateProjectInput {
  requestId: string;
  templateId: string;
  title?: string;
  visibility?: DesignVisibilityInput;
  designSystemId?: string;
}

export interface DesignForkInput {
  requestId: string;
  title?: string;
  destinationWorkspaceId?: string;
  sourceVersionId?: string;
}

export interface DesignProjectMoveInput {
  destinationWorkspaceId: string;
  requestId?: string;
}

export interface DesignProjectMoveResult {
  projectId: string;
  workspaceId: string;
  visibility: 'private' | 'team';
  idempotentReplay: boolean;
}

// Write responses embed the original row. BIGINT revisions stay decimal strings.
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
  created_by_display_name?: string | null;
  files_manifest: DesignManifestFile[];
  created_at: string;
}

export interface DesignRestoreInput {
  /** Allocate once per user operation and reuse on retry. */
  requestId: string;
  expectedRevision?: string | number;
  label?: string;
}

export interface DesignSnapshotInput extends DesignRestoreInput {
  expectedRevision: string | number;
  source?: 'manual' | 'visual';
  summary?: string;
  puts?: { path: string; content: string; encoding?: 'utf8' | 'base64'; contentType?: string }[];
  blobRefs?: Omit<DesignManifestFile, 'sizeBytes'>[];
  deletes?: string[];
}

export interface DesignSnapshotResult {
  applied: true;
  idempotentReplay: boolean;
  versionId: string;
  revision: string;
  version: DesignVersionRecord;
}

export type DesignCommentStatus = 'open' | 'pending_review' | 'resolved';

export interface DesignCommentInput {
  body: string;
  filePath?: string;
  anchor?: Record<string, unknown>;
  previewDataUrl?: string;
}

export interface DesignCommentRecord {
  projectId: string;
  commentId: string;
  authorMemberId: string;
  authorAppUserId: string;
  authorDisplayName: string;
  filePath: string;
  anchor: Record<string, unknown>;
  body: string;
  status: DesignCommentStatus;
  shelfRevision: string | null;
  sourceRevision?: string | null;
  hasPreview?: boolean;
  previewUrl?: string;
  isStale?: boolean;
  createdAt: string;
  updatedAt: string;
  canManage: boolean;
  /** Whether the viewer can edit this comment's body (author-only on the server). */
  canEdit?: boolean;
}

export interface DesignCommentBatchStatusResult {
  updatedIds: string[];
  comments: DesignCommentRecord[];
}

export interface DesignPublicationRecord {
  status: 'active' | 'stopped';
  publicToken: string;
  url: string;
  generation: number;
  title: string;
  entryPath: string;
  sourceVersionId: string | null;
  sourceRevision: string;
  publishedAt: string;
  stoppedAt: string | null;
}

export interface DesignPublicationInput {
  requestId?: string;
  versionId?: string;
}

export interface DesignProjectFileOptions {
  versionId?: string;
  signal?: AbortSignal;
}

export interface DesignExportOptions {
  format: 'html' | 'zip';
  versionId?: string;
  entryPath?: string;
}

export type { DesignPilotRun } from '../shims/contracts';

export interface DesignAuthSession {
  credentialRevision?: string;
  pilotEnabled?: boolean;
  mode: 'oidc' | 'dev';
  email?: string;
  authenticated: boolean;
}

export class DesignCloudApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly retryable: boolean,
    readonly applied: boolean,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'DesignCloudApiError';
  }
}

async function sendRequest(path: string, method = 'GET', body?: object, signal?: AbortSignal, extra?: RequestInit) {
  const host = workbenchHost();
  const init: RequestInit = {
    credentials: 'include', method, cache: 'no-store', signal,
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    ...extra,
  };
  const response = await (host ? host.fetch(host.apiPrefix + path, init) : fetch(designApiPrefix() + path, init));
  if (response.ok) return response;

  const payload = await response.json().catch(() => null);
  if (response.status === 401 || response.status === 403) {
    invalidateDesignSessionCache();
  }
  const error = payload?.error;
  const code = typeof error === 'string' ? error : error?.code;
  throw new DesignCloudApiError(
    response.status, typeof code === 'string' ? code : 'HTTP_ERROR',
    error?.message ?? code ?? (response.statusText || `HTTP ${response.status}`),
    error?.retryable ?? [423, 429, 503].includes(response.status),
    error?.applied ?? false, error?.details,
  );
}

async function json<T>(path: string, method?: string, body?: object, signal?: AbortSignal): Promise<T> {
  return (await sendRequest(path, method, body, signal)).json();
}

export function designLoginUrl(returnTo?: string) {
  const login = designApiPrefix() + '/auth/login';
  return returnTo ? login + '?' + new URLSearchParams({ returnTo }) : login;
}

export function logoutDesignSession() {
  invalidateDesignSessionCache();
  return json<{ ok?: boolean }>('/auth/logout', 'POST');
}

export async function getDesignAuthSession(): Promise<DesignAuthSession | null> {
  if (typeof window === 'undefined') return null;
  try {
    const payload = await getOrFetchDesignSession(() => json<CachedDesignSessionPayload>('/api/design/session'));
    return {
      authenticated: Boolean(payload.authenticated),
      mode: payload.mode === 'dev' ? 'dev' : 'oidc',
      email: payload.user?.email ?? undefined,
      credentialRevision: payload.authenticated ? (payload.user?.appUserId || '1') : undefined,
      pilotEnabled: false,
    };
  } catch (error) {
    if (error instanceof DesignCloudApiError && error.status !== 404) throw error;
    return null;
  }
}

type WorkspaceResponse = { context: { workspaceId: string; workspaceMemberId?: string } | null };

export async function resolveDesignCloudRuntime(options?: {
  force?: boolean;
  expectedUserId?: string;
  requireActiveWorkspace?: boolean;
}) {
  const load = () => json<CachedDesignSessionPayload>('/api/design/session');
  // A late account-bound read must not seed the shared session cache after a switch.
  const payload = options?.expectedUserId ? await load() : await getOrFetchDesignSession(load, { force: options?.force });
  if (!payload.authenticated || (options?.expectedUserId && payload.user?.appUserId !== options.expectedUserId)) return null;
  const selected = payload.workspaces?.find(w => w.workspaceId === payload.activeWorkspaceId);
  const active = options?.expectedUserId || options?.requireActiveWorkspace ? selected : selected ?? payload.workspaces?.[0];
  return {
    session: { authenticated: true, mode: 'oidc' as const, pilotEnabled: false },
    workspaceId: active?.workspaceId ?? null,
    workspaceMemberId: active?.workspaceMemberId,
  };
}

export function selectDesignWorkspace(workspaceId: string, workspaceMemberId?: string) {
  invalidateDesignSessionCache();
  return json<WorkspaceResponse & { activeWorkspaceId: string }>(
    '/api/design/workspaces/select',
    'POST',
    { workspaceId, workspaceMemberId },
  );
}

function segment(value: string) {
  if (!value.trim() || value === '.' || value === '..') throw new TypeError('Invalid design identifier');
  return encodeURIComponent(value);
}

type PublicationResponse = { publication: DesignPublicationRecord | null };
type PublicationAction = 'publish' | 'update' | 'stop' | 'resume' | 'new_link';

/** Create a fresh client when the active workspace changes. */
export function createDesignCloudClient(workspaceId: string, dev?: { userId: string; role?: string }, workspaceMemberId?: string) {
  // Keep the authenticated tab's exact membership for the lifetime of this client.
  const scope = workspaceMemberId !== undefined ? workspaceScopeHeaders({ workspaceId, workspaceMemberId }) : undefined;
  function request(path: string, method = 'GET', body?: object, signal?: AbortSignal, extra?: RequestInit) {
    if (!scope) return sendRequest(path, method, body, signal, extra);
    const headers = new Headers(extra?.headers);
    if (body) headers.set('Content-Type', 'application/json');
    for (const [key, value] of Object.entries(scope)) headers.set(key, value);
    return sendRequest(path, method, body, signal, { ...extra, headers });
  }
  async function json<T>(path: string, method?: string, body?: object, signal?: AbortSignal): Promise<T> {
    return (await request(path, method, body, signal)).json();
  }
  function queryScope() {
    const params = new URLSearchParams({ workspaceId });
    if (workspaceMemberId) params.set('workspaceMemberId', workspaceMemberId);
    return params;
  }
  const archives = `/api/design/workspaces/${segment(workspaceId)}/archives`;
  function headers(token?: string, type?: string) {
    return {
      ...(dev && { 'x-dev-user-id': dev.userId, 'x-dev-workspace-id': workspaceId,
        ...(dev.role && { 'x-dev-role': dev.role }) }),
      ...(token && { 'x-archive-upload-token': token }),
      ...(type && { 'Content-Type': type }),
    };
  }
  async function archive<T>(path: string, body?: object, options?: ArchiveOptions, method = 'POST'): Promise<T> {
    const response = await request(archives + path, method, body, options?.signal, {
      headers: headers(options?.uploadToken, body && 'application/json'),
    });
    return response.json();
  }
  const projects = `/api/design/workspaces/${segment(workspaceId)}/projects`;
  const project = (id: string) => '/api/design/projects/' + segment(id);
  const scoped = (path: string) => path + '?' + queryScope();
  const listWorkspaceProjects = () => json<DesignProjectSummary[]>(projects);
  const getPublication = async (id: string) =>
    (await json<PublicationResponse>(scoped(project(id) + '/publication'))).publication;
  const command = (action: PublicationAction) => async (id: string, input: DesignPublicationInput = {}) => {
    const result = await json<PublicationResponse>(project(id) + '/publication', 'POST', {
      ...input, workspaceId, action,
    });
    return result.publication;
  };
  function fileUrl(id: string, filePath: string, versionId?: string) {
    const query = queryScope();
    query.set('filePath', filePath);
    if (versionId !== undefined) query.set('versionId', versionId);
    return project(id) + '/file?' + query;
  }

  function readProjectFile(id: string, filePath: string, options: DesignProjectFileOptions = {}) {
    return request(fileUrl(id, filePath, options.versionId), 'GET', undefined, options.signal);
  }

  let previewOrigin: string | undefined;
  async function readPreviewFile(id: string, path: string, options: DesignProjectFileOptions) {
    const { versionId, signal } = options;
    const scopedRead = () => readProjectFile(id, path, options);
    if (!scope || dev || !versionId || workbenchHost()) return scopedRead();
    let issued: Response;
    try {
      issued = await request(project(id) + '/preview-token', 'POST', { versionId, path }, signal,
        { mode: 'same-origin', redirect: 'error' });
    } catch (error) {
      // Older or unconfigured hosts can still authorize the exact version through /file.
      if (signal?.aborted || (error instanceof DesignCloudApiError && error.status !== 503)) throw error;
      return scopedRead();
    }
    const ticket = await issued.json();
    const url = new URL(ticket.url);
    const local = (host: string) => host === 'localhost' || host.endsWith('.localhost') || host === '127.0.0.1';
    if (url.hostname === location.hostname || (previewOrigin && previewOrigin !== url.origin) ||
        !(url.protocol === 'https:' || (url.protocol === 'http:' && local(location.hostname) && local(url.hostname))) ||
        url.username || url.password || url.search || url.hash || !/^\/private\/[a-zA-Z0-9._-]+$/.test(url.pathname) ||
        !Number.isFinite(ticket.expiresAt) || ticket.expiresAt <= Date.now()) {
      throw new DesignCloudApiError(502, 'INVALID_PREVIEW', 'Invalid preview ticket', false, false);
    }
    previewOrigin = url.origin;
    registerCloudPreviewOrigin(url.origin);
    // Only the origin returned by our own issuer receives the ticket. Never hand the URL to project markup.
    const response = await fetch(url.href, { signal, mode: 'cors', credentials: 'omit', redirect: 'error',
      cache: 'no-store', referrerPolicy: 'no-referrer' });
    if (!response.ok) throw new DesignCloudApiError(response.status, 'PREVIEW_UNAVAILABLE', 'Preview unavailable', false, false);
    return response;
  }

  function exportPath(id: string, { format, versionId, entryPath }: DesignExportOptions) {
    const query = queryScope();
    query.set('format', format);
    if (versionId !== undefined) query.set('versionId', versionId);
    if (entryPath !== undefined) query.set('filePath', entryPath);
    return project(id) + '/export?' + query;
  }

  async function pilot(id: string, requestId: string, operation: 'start' | 'read' | 'cancel', signal?: AbortSignal, text?: string) {
    if (!scope || dev) throw new DesignCloudApiError(403, 'WORKSPACE_FORBIDDEN', 'Select a workspace to use Pilot', false, false);
    const runId = segment(requestId);
    const base = project(id) + '/pilot/runs';
    const path = operation === 'start' ? base : base + '/' + runId + (operation === 'cancel' ? '/cancel' : '');
    const body = operation === 'start' ? { requestId, text } : operation === 'cancel' ? {} : undefined;
    // Browser-generated Origin and the session cookie authenticate same-origin writes.
    const response = await request(path, body ? 'POST' : 'GET', body, signal, { mode: 'same-origin', redirect: 'error' });
    const run: DesignPilotRun = await response.json();
    if (run?.requestId !== requestId || !['queued', 'running', 'completed', 'cancelled', 'failed'].includes(run.state) ||
        (run.text !== undefined && typeof run.text !== 'string')) {
      throw new DesignCloudApiError(502, 'INVALID_PILOT_RUN', 'Invalid Pilot response', false, false);
    }
    return run;
  }

  async function tokens<T>(id: string, method: 'GET' | 'POST' | 'DELETE', signal: AbortSignal,
    scopes?: DesignMcpScopes, credentialId?: string): Promise<T> {
    if (!scope || dev) throw new DesignCloudApiError(403, 'WORKSPACE_FORBIDDEN', 'Select a workspace', false, false);
    const path = project(id) + '/mcp-tokens' + (credentialId === undefined ? '' : '/' + segment(credentialId));
    const response = await request(path, method, scopes && { scopes }, signal, {
      mode: 'same-origin', redirect: 'error', referrerPolicy: 'same-origin',
    });
    return response.json();
  }

  return {
    workspaceId, workspaceMemberId,
    listMcpTokens: (id: string, signal: AbortSignal) => tokens<DesignMcpListTokensResponse>(id, 'GET', signal),
    createMcpToken: (id: string, scopes: DesignMcpScopes, signal: AbortSignal) =>
      tokens<DesignMcpCreateTokenResponse>(id, 'POST', signal, scopes),
    revokeMcpToken: (id: string, credentialId: string, signal: AbortSignal) =>
      tokens<DesignMcpRevokeTokenResponse>(id, 'DELETE', signal, undefined, credentialId),
    startPilotRun: (id: string, input: DesignPilotStart, signal?: AbortSignal) =>
      pilot(id, input.requestId, 'start', signal, input.text),
    getPilotRun: (id: string, requestId: string, signal?: AbortSignal) => pilot(id, requestId, 'read', signal),
    cancelPilotRun: (id: string, requestId: string, signal?: AbortSignal) => pilot(id, requestId, 'cancel', signal),
    issueArchiveUploadToken: (options?: { ttlSeconds?: number; signal?: AbortSignal }) =>
      archive<{ uploadToken: string; expiresAt: string; ttlSeconds: number }>('/tokens', { ttlSeconds: options?.ttlSeconds }, options),
    negotiateArchive: (input: ArchiveInput, options?: ArchiveOptions) =>
      archive<ArchiveNegotiation>('/negotiate', input, options),
    async uploadArchiveBlob(sha256: string, bytes: Uint8Array | ArrayBuffer | Blob,
      options: ArchiveOptions & { presignedUrl?: string; contentType?: string } = {}) {
      const body = bytes instanceof Uint8Array ? bytes.slice().buffer : bytes;
      const type = options.contentType || 'application/octet-stream';
      if (options.presignedUrl) {
        const response = await fetch(options.presignedUrl, {
          method: 'PUT', body, credentials: 'omit', headers: { 'Content-Type': type }, signal: options.signal,
        });
        if (!response.ok) throw new Error('Archive upload failed: ' + response.status);
        return;
      }
      await request(archives + '/blobs/' + segment(sha256), 'PUT', undefined, options.signal,
        { body, headers: headers(options.uploadToken, type) });
    },
    finalizeArchive: (input: ArchiveInput & {
      title: string; entryPath?: string; projectMode?: DesignProjectSummary['projectMode']; visibility?: DesignVisibilityInput;
    }, options?: ArchiveOptions) =>
      archive<{ status: 'imported' | 'already_imported'; sourceArchiveKey: string; project: ArchiveProjectWire }>('/finalize', input, options),
    revokeArchiveUploadToken: (uploadToken: string, options?: { signal?: AbortSignal }) =>
      archive<{ revoked: true }>('/tokens/revoke', {}, { ...options, uploadToken }),
    deleteImportedCloudProject: (id: string, options?: { signal?: AbortSignal }) =>
      archive<{ deleted: true; projectId: string }>('/projects/' + segment(id), undefined, options, 'DELETE'),
    listTemplates: (options?: { force?: boolean }) =>
      getOrFetchDesignTemplates(() => json<DesignTemplate[]>('/api/design/templates'), { force: options?.force }),
    buildTemplatePreviewUrl: (templateId: string) =>
      designApiPrefix() + '/api/design/templates/' + segment(templateId) + '/preview',
    listDesignSystems: (options?: { force?: boolean }) =>
      getOrFetchDesignSystems(() => json<DesignSystemSummary[]>('/api/design/design-systems'), { force: options?.force }),
    getDesignSystem: (id: string, signal?: AbortSignal) =>
      json<DesignSystemDetail>('/api/design/design-systems/' + segment(id), 'GET', undefined, signal),
    buildDesignSystemPreviewUrl: (id: string, page = 'colors.html') =>
      designApiPrefix() + '/api/design/design-systems/' + segment(id) + '/preview/' + segment(page),
    listProjects: listWorkspaceProjects,
    listWorkspaceProjects,
    async createTemplateProject(input: DesignTemplateProjectInput): Promise<DesignProjectDetail> {
      const detail = await json<DesignProjectDetail>(projects, 'POST', input);
      invalidateWorkspaceProjectsCache(workspaceId);
      seedDesignProjectDetail(detail.workspaceId || workspaceId, detail, { justCreated: true });
      return detail;
    },
    async getProject(id: string): Promise<DesignProjectDetail> {
      const response = await request(scoped(project(id)));
      const { mcpEnabled: _untrusted, ...detail }: DesignProjectDetail = await response.json();
      const resolved = scope && !dev && response.headers.get('X-OD-MCP-Enabled') === '1'
        ? { ...detail, mcpEnabled: true as const } : detail;
      seedDesignProjectDetail(resolved.workspaceId || workspaceId, resolved, { justCreated: false });
      return resolved;
    },
    async renameProject(id: string, title: string) {
      const result = await json<DesignProjectSummary>(project(id), 'PATCH', { workspaceId, title });
      invalidateDesignProjectCache(workspaceId, id);
      invalidateWorkspaceProjectsCache(workspaceId);
      return result;
    },
    async trashProject(id: string, signal?: AbortSignal) {
      const result = await json<{ projectId: string; workspaceId: string; action: 'trash'; deletedAt: string }>(
        project(id) + '/trash', 'POST', { workspaceId }, signal);
      invalidateDesignProjectCache(workspaceId, id);
      invalidateWorkspaceProjectsCache(workspaceId);
      return result;
    },
    listTrashedProjects: async (signal?: AbortSignal) =>
      (await json<{ projects: DesignTrashedProjectSummary[] }>(scoped('/api/design/trash'), 'GET', undefined, signal)).projects,
    async restoreProject(id: string, deletedAt: string, signal?: AbortSignal) {
      const result = await json<{ projectId: string; workspaceId: string; action: 'restore'; deletedAt: null }>(
        project(id) + '/restore', 'POST', { workspaceId, deletedAt }, signal);
      invalidateDesignProjectCache(workspaceId, id);
      invalidateWorkspaceProjectsCache(workspaceId);
      return result;
    },
    async deleteTrashedProject(id: string, deletedAt: string) {
      const result = await json<{ projectId: string; workspaceId: string; action: 'delete'; deletedAt: null }>(
        project(id) + '/delete', 'POST', { workspaceId, deletedAt });
      invalidateDesignProjectCache(workspaceId, id);
      invalidateWorkspaceProjectsCache(workspaceId);
      return result;
    },
    async updateProjectVisibility(id: string, visibility: DesignVisibilityInput) {
      const result = await json<DesignProjectSummary>(project(id) + '/visibility', 'PATCH', { workspaceId, visibility });
      invalidateDesignProjectCache(workspaceId, id);
      invalidateWorkspaceProjectsCache(workspaceId);
      return result;
    },
    async moveProject(id: string, input: DesignProjectMoveInput) {
      const result = await json<DesignProjectMoveResult>(project(id) + '/move', 'POST', {
        workspaceId,
        destinationWorkspaceId: input.destinationWorkspaceId,
        requestId: input.requestId ?? crypto.randomUUID(),
      });
      invalidateDesignProjectCache(workspaceId, id);
      invalidateWorkspaceProjectsCache(workspaceId);
      invalidateWorkspaceProjectsCache(input.destinationWorkspaceId);
      return result;
    },
    async forkProject(id: string, input: DesignForkInput): Promise<DesignProjectDetail> {
      const detail = await json<DesignProjectDetail>(project(id) + '/fork', 'POST', { ...input, workspaceId });
      const targetWs = detail.workspaceId || input.destinationWorkspaceId || workspaceId;
      invalidateWorkspaceProjectsCache(targetWs);
      seedDesignProjectDetail(targetWs, detail, { justCreated: true });
      return detail;
    },
    async saveSnapshot(id: string, input: DesignSnapshotInput): Promise<DesignSnapshotResult> {
      const result = await json<DesignSnapshotResult>(project(id) + '/snapshot', 'POST', { ...input, workspaceId });
      invalidateDesignProjectCache(workspaceId, id);
      return result;
    },
    getProjectState: (id: string, signal?: AbortSignal, filePath?: string) => {
      const query = queryScope();
      if (filePath && filePath.length <= 512) query.set('filePath', filePath);
      return json<DesignProjectState>(project(id) + '/state?' + query, 'GET', undefined, signal);
    },
    listVersions(id: string, { limit, signal }: { limit?: number; signal?: AbortSignal } = {}) {
      const query = queryScope();
      if (limit !== undefined) query.set('limit', String(limit));
      return json<DesignVersionRecord[]>(project(id) + '/versions?' + query, 'GET', undefined, signal);
    },
    buildProjectFileUrl: (id: string, filePath: string, options: { versionId?: string } = {}) =>
      designApiPrefix() + fileUrl(id, filePath, options.versionId),
    readProjectFile, readPreviewFile,
    async readProjectFileText(id: string, filePath: string, options?: DesignProjectFileOptions) {
      return (await readProjectFile(id, filePath, options)).text();
    },
    async restoreVersion(id: string, versionId: string, input: DesignRestoreInput): Promise<DesignSnapshotResult> {
      const result = await json<DesignSnapshotResult>(project(id) + '/versions/' + segment(versionId) + '/restore',
        'POST', { ...input, workspaceId });
      invalidateDesignProjectCache(workspaceId, id);
      return result;
    },
    listComments: (id: string) => json<DesignCommentRecord[]>(scoped(project(id) + '/comments')),
    createComment: (id: string, input: DesignCommentInput) =>
      json<DesignCommentRecord>(project(id) + '/comments', 'POST', { ...input, workspaceId }),
    updateComment: (id: string, commentId: string, input: Partial<Pick<DesignCommentRecord, 'body' | 'status'>>) =>
      json<DesignCommentRecord>(project(id) + '/comments/' + segment(commentId), 'PATCH', { ...input, workspaceId }),
    batchUpdateCommentsStatus: (id: string, input: { commentIds: string[]; status: DesignCommentStatus }) =>
      json<DesignCommentBatchStatusResult>(project(id) + '/comments/batch-status', 'PATCH', { ...input, workspaceId }),
    buildCommentPreviewUrl: (id: string, commentId: string) =>
      designApiPrefix() + scoped(project(id) + '/comments/' + segment(commentId) + '/preview'),
    deleteComment: (id: string, commentId: string) =>
      json<{ commentId: string }>(scoped(project(id) + '/comments/' + segment(commentId)), 'DELETE'),
    buildExportUrl: (id: string, options: DesignExportOptions) => designApiPrefix() + exportPath(id, options),
    downloadExport: (id: string, options: DesignExportOptions, signal?: AbortSignal) =>
      request(exportPath(id, options), 'GET', undefined, signal, dev ? { headers: headers() } : undefined),
    getPublication,
    async listPublications(id: string) {
      const publication = await getPublication(id);
      return publication ? [publication] : [];
    },
    publishProject: command('publish'),
    updatePublication: command('update'),
    stopPublication: command('stop'),
    resumePublication: command('resume'),
    rotatePublication: command('new_link'),
  };
}

export type DesignCloudClient = ReturnType<typeof createDesignCloudClient>;

import { workbenchHost } from '../platform/hosted-runtime';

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
  versionCount: number;
  openCommentCount: number;
}

export interface DesignProjectSummary extends ProjectHead {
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

export interface DesignManifestFile {
  path: string;
  blobSha256: string;
  sizeBytes: number;
  contentType?: string;
}

export interface DesignProjectDetail extends DesignProjectSummary {
  filesManifest: DesignManifestFile[];
}

export interface DesignTemplate {
  templateId: string;
  title: string;
  entryPath: string;
  files: { path: string; content: string; contentType: string }[];
}

export type DesignVisibilityInput = DesignProjectSummary['visibility'] | 'workspace';

export interface DesignTemplateProjectInput {
  requestId: string;
  templateId: string;
  title?: string;
  visibility?: DesignVisibilityInput;
}

export interface DesignForkInput {
  requestId: string;
  title?: string;
  destinationWorkspaceId?: string;
  sourceVersionId?: string;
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

export interface DesignCommentInput {
  body: string;
  filePath?: string;
  anchor?: Record<string, unknown>;
}

export interface DesignCommentRecord extends Required<DesignCommentInput> {
  projectId: string;
  commentId: string;
  authorMemberId: string;
  authorAppUserId: string;
  authorDisplayName: string;
  status: 'open' | 'resolved';
  shelfRevision: string | null;
  createdAt: string;
  updatedAt: string;
  canManage: boolean;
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

export interface DesignAuthSession {
  mode: 'oidc' | 'dev';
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

async function request(path: string, method = 'GET', body?: object, signal?: AbortSignal) {
  const host = workbenchHost();
  const init: RequestInit = {
    credentials: 'include', method, cache: 'no-store', signal,
    ...(body && { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  };
  const response = await (host ? host.fetch(host.apiPrefix + path, init) : fetch(path, init));
  if (response.ok) return response;

  const payload = await response.json().catch(() => null);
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
  return (await request(path, method, body, signal)).json();
}

export function designLoginUrl(returnTo?: string) {
  const login = (workbenchHost()?.apiPrefix ?? '') + '/auth/login';
  return returnTo ? login + '?' + new URLSearchParams({ returnTo }) : login;
}

export function logoutDesignSession() {
  return json<{ ok: true }>('/auth/logout', 'POST');
}

// A workbench host alone does not establish OIDC. Probe only when explicitly
// requested, never at module load, and keep signed-out cloud distinct from local.
export async function getDesignAuthSession(): Promise<DesignAuthSession | null> {
  if (typeof window === 'undefined' || window.openDesignDesktop) return null;
  for (const path of ['/auth/session', '/api/auth/session']) {
    try {
      const session = await json<DesignAuthSession>(path);
      if ((session?.mode === 'oidc' || session?.mode === 'dev') && typeof session.authenticated === 'boolean') return session;
    } catch (error) {
      if (error instanceof DesignCloudApiError && error.status !== 404) throw error;
      if (!(error instanceof DesignCloudApiError || error instanceof SyntaxError)) return null;
    }
  }
  return null;
}

type WorkspaceResponse = { context: { workspaceId: string } | null };

export async function resolveDesignCloudRuntime() {
  const session = await getDesignAuthSession();
  if (!session) return null;
  const context = session.authenticated
    ? (await json<WorkspaceResponse>('/api/workspace/context')).context : null;
  return { session, workspaceId: context?.workspaceId ?? null };
}

export function selectDesignWorkspace(workspaceId: string, workspaceMemberId?: string) {
  return json<WorkspaceResponse & { activeWorkspaceId: string }>(
    '/api/workspace/active', 'PUT', { workspaceId, workspaceMemberId },
  );
}

function segment(value: string) {
  if (!value.trim() || value === '.' || value === '..') throw new TypeError('Invalid design identifier');
  return encodeURIComponent(value);
}

type PublicationResponse = { publication: DesignPublicationRecord | null };
type PublicationAction = 'publish' | 'update' | 'stop' | 'resume' | 'new_link';

/** Create a fresh client when the active workspace changes. */
export function createDesignCloudClient(workspaceId: string) {
  const projects = `/api/design/workspaces/${segment(workspaceId)}/projects`;
  const project = (id: string) => '/api/design/projects/' + segment(id);
  const scoped = (path: string) => path + '?' + new URLSearchParams({ workspaceId });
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
    const query = new URLSearchParams({ workspaceId, filePath });
    if (versionId !== undefined) query.set('versionId', versionId);
    return project(id) + '/file?' + query;
  }

  function readProjectFile(id: string, filePath: string, options: DesignProjectFileOptions = {}) {
    return request(fileUrl(id, filePath, options.versionId), 'GET', undefined, options.signal);
  }

  function exportPath(id: string, { format, versionId, entryPath }: DesignExportOptions) {
    const query = new URLSearchParams({ workspaceId, format });
    if (versionId !== undefined) query.set('versionId', versionId);
    if (entryPath !== undefined) query.set('filePath', entryPath);
    return project(id) + '/export?' + query;
  }

  return {
    listTemplates: () => json<DesignTemplate[]>('/api/design/templates'),
    listProjects: listWorkspaceProjects,
    listWorkspaceProjects,
    createTemplateProject: (input: DesignTemplateProjectInput) =>
      json<DesignProjectDetail>(projects, 'POST', input),
    getProject: (id: string) => json<DesignProjectDetail>(scoped(project(id))),
    updateProjectVisibility: (id: string, visibility: DesignVisibilityInput) =>
      json<DesignProjectSummary>(project(id) + '/visibility', 'PATCH', { workspaceId, visibility }),
    forkProject: (id: string, input: DesignForkInput) =>
      json<DesignProjectDetail>(project(id) + '/fork', 'POST', { ...input, workspaceId }),
    saveSnapshot: (id: string, input: DesignSnapshotInput) =>
      json<DesignSnapshotResult>(project(id) + '/snapshot', 'POST', { ...input, workspaceId }),
    getProjectState: (id: string, signal?: AbortSignal) =>
      json<DesignProjectState>(scoped(project(id) + '/state'), 'GET', undefined, signal),
    listVersions(id: string, { limit, signal }: { limit?: number; signal?: AbortSignal } = {}) {
      const query = new URLSearchParams({ workspaceId });
      if (limit !== undefined) query.set('limit', String(limit));
      return json<DesignVersionRecord[]>(project(id) + '/versions?' + query, 'GET', undefined, signal);
    },
    buildProjectFileUrl: (id: string, filePath: string, options: { versionId?: string } = {}) =>
      (workbenchHost()?.apiPrefix ?? '') + fileUrl(id, filePath, options.versionId),
    readProjectFile,
    async readProjectFileText(id: string, filePath: string, options?: DesignProjectFileOptions) {
      return (await readProjectFile(id, filePath, options)).text();
    },
    restoreVersion: (id: string, versionId: string, input: DesignRestoreInput) =>
      json<DesignSnapshotResult>(project(id) + '/versions/' + segment(versionId) + '/restore',
        'POST', { ...input, workspaceId }),
    listComments: (id: string) => json<DesignCommentRecord[]>(scoped(project(id) + '/comments')),
    createComment: (id: string, input: DesignCommentInput) =>
      json<DesignCommentRecord>(project(id) + '/comments', 'POST', { ...input, workspaceId }),
    updateComment: (id: string, commentId: string, input: Partial<Pick<DesignCommentRecord, 'body' | 'status'>>) =>
      json<DesignCommentRecord>(project(id) + '/comments/' + segment(commentId), 'PATCH', { ...input, workspaceId }),
    deleteComment: (id: string, commentId: string) =>
      json<{ commentId: string }>(scoped(project(id) + '/comments/' + segment(commentId)), 'DELETE'),
    buildExportUrl: (id: string, options: DesignExportOptions) => (workbenchHost()?.apiPrefix ?? '') + exportPath(id, options),
    downloadExport: (id: string, options: DesignExportOptions, signal?: AbortSignal) =>
      request(exportPath(id, options), 'GET', undefined, signal),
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

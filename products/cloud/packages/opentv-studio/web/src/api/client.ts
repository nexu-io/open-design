import { apiPath } from '../../../../../shared/public-base.ts';
import { isAgentMediaPath } from '@shared/agent-canvas-media';
import type { CreateSessionInput, UpdateAgentSessionPatch } from '@shared/agent-session-utils';
import type { Locale } from '../i18n/locale';
import type { McpConfigResponse, McpCheckResponse, McpSetupResponse, McpUninstallResponse, McpSyncResponse } from './mcpTypes';
export type * from './mcpTypes';
import { cloudStitchBody, type StitchOptions } from './stitch-options';
import { BRAND } from '../../../../../packages/opentv-shared/brand.ts';
import type { RunConfirmation, RunReview } from '@shared/run-review';
import { normalizeCloudStitchJob, pollCloudStitch, previewQuote, quoteBatch, workflowJob, type JobRow } from './cloudJobs';
import { cloudEnabled, cloudScope, cloudSignal, isCloud, isCloudGuest, subscribeWorkspace } from './cloud';

const CLOUD_STITCH_META_LIMIT = 64;
const cloudStitchMetaCache = new Map<string, { exportOptions?: StitchOptions; downloadName?: string }>();
subscribeWorkspace(() => {
  cloudStitchMetaCache.clear();
});

function rememberCloudStitchMeta(jobId: string, opts?: StitchOptions) {
  if (!jobId || !opts) return;
  if (cloudStitchMetaCache.size >= CLOUD_STITCH_META_LIMIT) {
    const oldest = cloudStitchMetaCache.keys().next().value;
    if (oldest) cloudStitchMetaCache.delete(oldest);
  }
  cloudStitchMetaCache.set(jobId, {
    exportOptions: opts,
    ...(opts.downloadName || opts.outputName ? { downloadName: opts.downloadName || opts.outputName } : {}),
  });
}
import { canvasBase } from '../store/canvasBase';
import { canvasDocument, createdProject, projectDocument, writeCloudCanvas, type CanvasRow } from './cloudCanvas';
import { assetItem, cloudAssetId, refreshExpiringTimelineAssets, seedSignedAssetUrls, signAssets, signedUrl, signCanvases, signTimelineAssets, upload, type AssetRow } from './cloudAssets';
import {
  exportTvAssetToWorkspaceLibrary,
  importWorkspaceAssetToProject,
  listWorkspaceLibraryAssets,
  type ListWorkspaceLibraryAssetsOptions,
} from './workspaceAssets';
import { isCrossStudioAsset } from '@shared/workspace-assets';
import { apiFetch, apiUrl } from './transport';
import { extractApiErrorCode, extractApiErrorMessage } from './apiError';
import { ApiError, JobCancelledError, pollJob } from './job-poll';
export { ApiError, JobCancelledError };
import { buildAssetUrl, isExpiredSignedAssetUrl } from '@shared/asset-urls';
import { canUsePersonalSummary } from '@shared/workspace-billing';
import type { ExpectedVideoSpecs, WorkflowScope } from '@shared/workflow-scope';
import type {
  AccountStatus,
  AgentChoiceCardResponse,
  AgentExecutionMode,
  AgentExplicitSettings,
  AgentFollowUpMode,
  AgentPermissionMode,
  AgentSession,
  AgentTaskSummary,
  AgentTurnFeedback,
  AspectRatio,
  AssetItem,
  AssetKind,
  AssetRef,
  AssetRecoveryStatus,
  CanvasDocument,
  CanvasEdge,
  CanvasNode,
  CanvasNodeData,
  ImportedBlockedNode,
  LocalAgentInfo,
  LocalH3DoctorReport,
  MaterialCategory,
  MaterialPreset,
  MentionItem,
  MissingArchiveAsset,
  ModelCatalogWarning,
  ModelDescriptor,
  ModelModality,
  ProjectExportOptions,
  ProjectMetadata,
  ProviderConfig,
  ProviderSaveInput,
  ProviderTestInput,
  ProviderTestResult,
  ScultaBuildResult,
  ScultaPreset,
  TemplatePreviewResponse,
  ScultaStatus,
  StoryEntity,
  UsageAnalyticsSummary,
  UserSettingsConfig,
  WorkflowJob,
  WorkflowTemplate,
} from '@shared/types';
import type { OpenTvHookId } from '@shared/tracking-config';
import type { UiPreferenceWriteSource } from '@shared/ui-preferences';
import type {
  AgentId,
  AgentModelsStatus,
  AgentStatus,
  PreviewResult,
  RestoreResult,
} from '@shared/agent-models';
import {
  detectClientSurface,
  getTrackingRequestHeaders,
  shouldCollectNow,
  shouldSuppressServerTracking,
} from '../tracking/tracert';
import { recordClientDiagnosticError, type ClientDiagnosticsPayload } from '../diagnostics/clientDiagnostics';

declare const __OPENTV_MOUNTED__: boolean;

export interface AgentTurnInput {
  singleReference?: string;
  stagePrompt?: string;
  canvasId: string;
  content: string;
  agentId?: string;
  modelId?: string;
  reasoning?: string;
  mode?: AgentExecutionMode;
  permissionMode?: AgentPermissionMode;
  followUpMode?: AgentFollowUpMode;
  mentions?: MentionItem[];
  skillIds?: string[];
  attachments?: AssetRef[];
  selectedNodeIds?: string[];
  choiceCardResponse?: AgentChoiceCardResponse;
  explicitSettings?: AgentExplicitSettings;
}

type AgentTurnRequest = AgentTurnInput & { expectedRevision: string; expectedAccountScope?: string };

export interface AgentModel {
  id: string;
  name: string;
  recommended?: boolean;
}

export interface HealthResponse {
  ok: boolean;
  version?: string;
  projectsDir?: string;
  ffmpegAvailable?: boolean;
  ffprobeAvailable?: boolean;
}

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  return request<T>(path, init);
}

export interface VideoRecoveryResult {
  status: string;
  waitTimedOut?: boolean | 'needs_reconciliation';
  recovering?: boolean;
  settled?: boolean;
  canvas?: CanvasDocument;
  errorCode?: string | null;
  upstreamTaskId?: string | null;
  upstreamStatus?: string | null;
  upstreamPhase?: string | null;
  safeToRetry?: boolean;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const scope = cloudSignal();
  const surface = detectClientSurface();
  const suppressTracking = shouldSuppressServerTracking();
  const trackingHeaders = suppressTracking ? {} : getTrackingRequestHeaders();
  const res = await apiFetch(path, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
      ...(surface === 'desktop' ? { 'X-OpenTV-Surface': 'desktop' } : {}),
      ...(suppressTracking ? { 'X-OpenTV-DNT': '1' } : {}),
      ...trackingHeaders,
      ...init?.headers,
    },
  });

  const text = await res.text();
  scope?.throwIfAborted();
  let parsed: unknown = undefined;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = text;
    }
  }

  if (!res.ok) {
    const msg = extractApiErrorMessage(parsed, res.status);
    recordClientDiagnosticError({
      kind: 'api_error',
      status: res.status,
      code: extractApiErrorCode(parsed),
    });
    throw new ApiError(msg, res.status, parsed);
  }

  return parsed as T;
}

let reportJob: ((job: WorkflowJob, expired?: boolean) => void) | undefined;
export function observeJobs(observer: typeof reportJob) {
  reportJob = observer;
}

function requestJob<T>(url: string, init?: RequestInit, onSubmitted?: (job: WorkflowJob) => void): Promise<T> {
  return pollJob<T>(request, url, init, reportJob, undefined, onSubmitted);
}

function unwrap<T>(data: unknown, key: string): T {
  if (data && typeof data === 'object' && key in data) {
    return (data as Record<string, T>)[key];
  }
  return data as T;
}

async function readAccount(data: unknown, recheck = true): Promise<AccountStatus> {
  const account = unwrap<AccountStatus>(data, 'account');
  if (!account.signedIn || account.billing || !account.connectorInstalled || !account.accountScope) return account;
  if (!canUsePersonalSummary(account)) return account;
  const balance = await request<{ availableUsd: number | null }>('/account/balance', {
    headers: { 'X-OpenTV-Account-Scope': account.accountScope },
  }).catch(() => null);
  if (balance?.availableUsd == null) {
    const current = unwrap<AccountStatus>(await request('/account/status?refresh=true'), 'account');
    if (current.accountScope === account.accountScope || !current.signedIn) return current;
    if (!recheck) throw new Error('OpenDesign account changed during refresh.');
    return readAccount(current, false);
  }
  return { ...account, billing: { balanceUsd: balance.availableUsd, source: 'profile' } };
}

const draftScopeHeaders = { 'X-OpenTV-Draft-Scope': '1' };

export function uploadBlobDirect(file: Blob, projectId?: string) {
  return upload(request, file, projectId);
}

async function cloudDocs(projectId: string, rows: CanvasRow[]) {
  const signal = cloudSignal();
  const docs = rows.map((row, index) => canvasDocument(projectId, row, index));
  await signCanvases(request, docs);
  signal?.throwIfAborted();
  return docs;
}

export interface CloudCredential {
  credentialId: string;
  canWrite: boolean;
  expiresAt: string;
  revokedAt?: string;
}

function credentialsPath(project: string) {
  return '/projects/' + encodeURIComponent(project) + '/mcp-tokens';
}

type CloudFeaturesPayload = typeof import('@shared/cloud-features').cloudFeatures;
let cachedCloudFeatures: { generation: number; promise: Promise<CloudFeaturesPayload> } | undefined;

export const api = {
  listCredentials: (project: string) => request<{ credentials: CloudCredential[] }>(credentialsPath(project)),
  createCredential: (project: string, canWrite: boolean) => request<CloudCredential & { token: string }>(
    credentialsPath(project), { method: 'POST', body: JSON.stringify({ canWrite }) }),
  revokeCredential: (project: string, id: string) => request<void>(
    credentialsPath(project) + '/' + encodeURIComponent(id), { method: 'DELETE' }),
  previewQuote: previewQuote.bind(null, request),
  quoteBatch: quoteBatch.bind(null, request),
  cloudFeatures: (opts?: { fresh?: boolean }): Promise<CloudFeaturesPayload> => {
    const scope = cloudScope();
    const path = isCloudGuest() ? '/public/features' : '/features';
    if (!scope) return request<CloudFeaturesPayload>(path);
    if (!opts?.fresh && cachedCloudFeatures && cachedCloudFeatures.generation === scope.generation) {
      return cachedCloudFeatures.promise;
    }
    const generation = scope.generation;
    const promise = request<CloudFeaturesPayload>(path).catch((err) => {
      if (cachedCloudFeatures?.generation === generation && cachedCloudFeatures.promise === promise) {
        cachedCloudFeatures = undefined;
      }
      throw err;
    });
    cachedCloudFeatures = { generation, promise };
    return promise;
  },
  renewMedia: (projectId: string, id: string) => signAssets(request, projectId, [id], true),
  signTimelineAssets: (
    projectId: string,
    clips: ReadonlyArray<Pick<import('@shared/types').EditorTimelineClip, 'assetPath' | 'sourceProjectId'>>,
    refresh = false,
  ) => (isCloud() ? signTimelineAssets(request, projectId, clips, refresh) : Promise.resolve()),
  refreshExpiringTimelineAssets: (
    projectId: string,
    clips: ReadonlyArray<Pick<import('@shared/types').EditorTimelineClip, 'assetPath' | 'sourceProjectId'>>,
    options?: { leadTimeMs?: number; failedKeys?: Set<string> },
  ) => (isCloud() ? refreshExpiringTimelineAssets(request, projectId, clips, options) : Promise.resolve()),
  async getHealth(): Promise<HealthResponse> {
    return request<HealthResponse>('/health');
  },

  async listProjects(onWarning?: (message: string) => void): Promise<ProjectMetadata[]> {
    const data = await request<{ warnings?: string[] }>('/projects');
    data.warnings?.forEach((message) => onWarning?.(message));
    const rows = unwrap<ProjectMetadata[]>(data, 'projects');
    return isCloud() ? rows.map(row => projectDocument(row)) : rows;
  },

  async createProject(input: {
    name: string;
    kind?: ProjectMetadata['kind'];
    aspectRatio?: AspectRatio;
    description?: string;
    rootDir?: string;
    initialPrompt?: string; draftId?: string; source?: 'seedance_banner'; entryId?: string;
  }, includeDraftScope = false): Promise<{ project: ProjectMetadata; canvas?: CanvasDocument; draftScope?: string }> {
    if (isCloud()) {
      const trimmedPrompt = input.initialPrompt?.trim();
      return createdProject(
        await request('/projects', {
          method: 'POST',
          body: JSON.stringify({
            name: input.name,
            ...(input.kind ? { kind: input.kind } : {}),
            ...(input.aspectRatio ? { aspectRatio: input.aspectRatio } : {}),
            ...(trimmedPrompt ? { initialPrompt: trimmedPrompt } : {}),
          }),
        }),
      );
    }
    const { draftId, source, entryId, ...projectInput } = input;
    const data = await request<{ project?: ProjectMetadata; canvas?: CanvasDocument; draftScope?: string }>('/projects', {
      method: 'POST', headers: includeDraftScope ? draftScopeHeaders : undefined,
      body: JSON.stringify(shouldCollectNow() ? { ...projectInput, draftId, source, entryId } : projectInput),
    });
    return { project: unwrap<ProjectMetadata>(data, 'project'), canvas: data.canvas, draftScope: data.draftScope };
  },

  async getProject(projectId: string, includeDraftScope = false) {
    const data = await request<{
      project: ProjectMetadata;
      canvases?: CanvasDocument[];
      activeCanvas?: CanvasDocument;
      draftScope?: string;
    } | ProjectMetadata>(`/projects/${encodeURIComponent(projectId)}`,
      includeDraftScope ? { headers: draftScopeHeaders, cache: 'no-store' } : undefined);
    if (isCloud()) {
      const canvases = await api.listCanvases(projectId);
      const project = projectDocument('project' in data ? data.project : data, canvases);
      const activeCanvas = canvases.find((item) => item.id === project.activeCanvasId) ?? canvases[0];
      return { project, canvases, activeCanvas, draftScope: undefined };
    }
    return 'project' in data ? data : { project: data };
  },

  async updateProject(
    projectId: string,
    patch: Partial<Pick<ProjectMetadata, 'name' | 'description' | 'aspectRatio' | 'kind' | 'activeCanvasId' | 'tags'>>,
  ): Promise<ProjectMetadata> {
    const data = await request<unknown>(`/projects/${encodeURIComponent(projectId)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
    if (isCloud()) {
      const keys = Object.keys(patch);
      if (keys.length === 1 && keys[0] === 'activeCanvasId' && data && typeof data === 'object' && 'project' in data) {
        return projectDocument((data as { project: Parameters<typeof projectDocument>[0] }).project);
      }
      return (await api.getProject(projectId)).project;
    }
    return unwrap<ProjectMetadata>(data, 'project');
  },

  async updateProjectVisibility(
    projectId: string,
    visibility: 'private' | 'team',
  ): Promise<ProjectMetadata> {
    const data = await request<{ project?: ProjectMetadata }>(
      `/projects/${encodeURIComponent(projectId)}/visibility`,
      {
        method: 'PATCH',
        body: JSON.stringify({ visibility }),
      },
    );
    const project = data?.project;
    return project ? projectDocument(project) : ({ id: projectId, visibility } as ProjectMetadata);
  },

  async heartbeatProjectPresence(
    projectId: string,
  ): Promise<{
    selfUserId?: string;
    viewers: Array<{
      userId: string;
      displayName: string;
      avatarUrl?: string | null;
      role?: 'owner' | 'admin' | 'editor' | 'member' | 'viewer';
    }>;
  }> {
    return request(`/projects/${encodeURIComponent(projectId)}/presence`, {
      method: 'POST',
      body: '{}',
    });
  },

  async deleteProject(projectId: string): Promise<void> {
    await request(`/projects/${encodeURIComponent(projectId)}`, { method: 'DELETE' });
  },

  async linkLocalFolder(rootDir: string, name?: string): Promise<{ project: ProjectMetadata; canvas?: CanvasDocument }> {
    const data = await request<Record<string, unknown>>('/projects/link', {
      method: 'POST',
      body: JSON.stringify({ rootDir, name }),
    });
    const project = unwrap<ProjectMetadata>(data, 'project');
    const canvas = 'canvas' in data ? (data.canvas as CanvasDocument) : undefined;
    return { project, canvas };
  },

  async importProjectZip(
    file: File,
  ): Promise<{ project: ProjectMetadata; blockedNodes?: ImportedBlockedNode[]; missingAssets?: MissingArchiveAsset[] }> {
    const form = new FormData();
    form.append('file', file);
    if (isCloud()) {
      const created = createdProject(
        await request('/projects/import', {
          method: 'POST',
          body: form,
        }),
      );
      return { project: created.project };
    }
    const data = await requestJob<Record<string, unknown>>('/projects/import', {
      method: 'POST',
      body: form,
    });
    const blockedNodes = Array.isArray(data.blockedNodes)
      ? (data.blockedNodes as ImportedBlockedNode[])
      : undefined;
    return {
      project: unwrap<ProjectMetadata>(data, 'project'),
      blockedNodes,
      missingAssets: Array.isArray(data.missingAssets)
        ? (data.missingAssets as MissingArchiveAsset[])
        : undefined,
    };
  },

  async exportProject(
    projectId: string,
    signal?: AbortSignal,
    options?: ProjectExportOptions,
    onSubmitted?: (job: WorkflowJob) => void,
  ): Promise<{ downloadUrl: string; filename: string }> {
    if (isCloud()) {
      const scope = cloudSignal();
      const combinedSignal =
        signal && scope ? AbortSignal.any([signal, scope]) : signal ?? scope ?? undefined;
      const res = await apiFetch(`/projects/${encodeURIComponent(projectId)}/export`, {
        method: 'POST',
        cache: 'no-store',
        signal: combinedSignal,
        headers: options ? { 'Content-Type': 'application/json' } : undefined,
        body: options ? JSON.stringify(options) : undefined,
      });
      scope?.throwIfAborted();
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        let parsed: unknown = text;
        if (text) {
          try {
            parsed = JSON.parse(text);
          } catch {
            parsed = text;
          }
        }
        const msg = extractApiErrorMessage(parsed, res.status);
        throw new ApiError(msg, res.status, parsed);
      }
      const blob = await res.blob();
      const rawHeader = res.headers.get('X-Export-Filename');
      let filename = `${projectId}.opendesign-tv.zip`;
      if (rawHeader) {
        try {
          filename = decodeURIComponent(rawHeader);
        } catch {
          filename = rawHeader;
        }
      } else {
        const disp = res.headers.get('Content-Disposition') ?? '';
        const utf8Match = /filename\*=UTF-8''([^;\s]+)/i.exec(disp);
        const asciiMatch = /filename="([^"]+)"/i.exec(disp);
        if (utf8Match?.[1]) {
          try {
            filename = decodeURIComponent(utf8Match[1]);
          } catch {
            filename = utf8Match[1];
          }
        } else if (asciiMatch?.[1]) {
          filename = asciiMatch[1];
        }
      }
      return { downloadUrl: URL.createObjectURL(blob), filename };
    }
    const init: RequestInit = { signal, method: 'POST', cache: 'no-store' };
    if (options) {
      init.headers = { 'Content-Type': 'application/json' };
      init.body = JSON.stringify(options);
    }
    return requestJob(`/projects/${encodeURIComponent(projectId)}/export`, init, onSubmitted);
  },

  async listCanvases(projectId: string): Promise<CanvasDocument[]> {
    const data = await request<unknown>(`/projects/${encodeURIComponent(projectId)}/canvases`);
    if (isCloud()) return cloudDocs(projectId, unwrap<CanvasRow[]>(data, 'canvases'));
    return unwrap<CanvasDocument[]>(data, 'canvases');
  },

  async createCanvas(projectId: string, name?: string): Promise<CanvasDocument> {
    const resolvedName = name?.trim() || 'Canvas 1';
    const data = await request<unknown>(`/projects/${encodeURIComponent(projectId)}/canvases`, {
      method: 'POST',
      body: JSON.stringify(isCloud() ? { graph: { name: resolvedName, nodes: [], edges: [] } } : { name: resolvedName }),
    });
    if (isCloud()) return canvasDocument(projectId, data as CanvasRow);
    return unwrap<CanvasDocument>(data, 'canvas');
  },

  async getCanvas(projectId: string, canvasId: string, signal?: AbortSignal): Promise<CanvasDocument> {
    const data = await request<unknown>(
      `/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvasId)}`,
      { signal },
    );
    if (isCloud()) return (await cloudDocs(projectId, [data as CanvasRow]))[0];
    return unwrap<CanvasDocument>(data, 'canvas');
  },

  async checkCanvasMediaHealth(
    projectId: string,
    canvasId: string,
    payload?:
      | ReadonlyArray<{ kind: 'image' | 'video' | 'audio'; relativePath: string; label?: string }>
      | { canvas: CanvasDocument },
    signal?: AbortSignal,
  ): Promise<import('@shared/node-validation').MediaHealthMap> {
    const pathUrl = `/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvasId)}/media-health`;
    const body = Array.isArray(payload) ? { assets: payload } : payload;
    const data = await request<unknown>(
      pathUrl,
      body
        ? { method: 'POST', cache: 'no-store', signal, body: JSON.stringify(body) }
        : { cache: 'no-store', signal },
    );
    return unwrap<import('@shared/node-validation').MediaHealthMap>(data, 'mediaHealth');
  },

  async renameCanvas(projectId: string, canvasId: string, name: string, expectedRevision: string): Promise<CanvasDocument> {
    if (isCloud()) {
      const base = await api.getCanvas(projectId, canvasId);
      if (base.revision !== expectedRevision) throw new ApiError('Canvas revision conflict', 409);
      return writeCloudCanvas(request, { ...base, name }, base);
    }
    const data = await request<unknown>(
      `/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvasId)}`,
      { method: 'PUT', signal: AbortSignal.timeout(6000), body: JSON.stringify({ name, expectedRevision }) },
    );
    return unwrap<CanvasDocument>(data, 'canvas');
  },

  async saveCanvas(projectId: string, canvas: CanvasDocument, clientSaveId?: string): Promise<CanvasDocument> {
    if (isCloud()) return writeCloudCanvas(request, canvas, canvasBase(canvas));
    const data = await request<unknown>(
      `/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvas.id)}`,
      {
        method: 'PUT',
        signal: AbortSignal.timeout(6000),
        body: JSON.stringify({ ...canvas, expectedRevision: canvas.revision, clientSaveId, preserveLipsyncConflicts: true }),
      },
    );
    return unwrap<CanvasDocument>(data, 'canvas');
  },

  async deleteCanvas(projectId: string, canvasId: string): Promise<{ project?: ProjectMetadata }> {
    return request(`/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvasId)}`, {
      method: 'DELETE',
    });
  },

  async listAssets(
    projectId?: string,
    kind?: AssetItem['kind'],
    opts?: { projectIds?: readonly string[]; coversOnly?: boolean },
  ): Promise<AssetItem[]> {
    if (isCloud() && !projectId && opts?.projectIds && opts.projectIds.length === 0) {
      return [];
    }
    const base = projectId ? `/projects/${encodeURIComponent(projectId)}/assets` : '/assets';
    const params = new URLSearchParams();
    if (kind) params.set('kind', kind);
    if (isCloud() && !projectId && opts?.projectIds && opts.projectIds.length > 0) {
      params.set('projectIds', opts.projectIds.join(','));
    }
    if (isCloud() && !projectId && opts?.coversOnly) {
      params.set('coversOnly', '1');
    }
    const qs = params.toString();
    const data = await request<unknown>(qs ? `${base}?${qs}` : base);
    if (isCloud()) {
      const rows = unwrap<AssetRow[]>(data, 'assets');
      const signal = cloudSignal();
      const unsigned = seedSignedAssetUrls(rows);
      if (unsigned.length > 0) {
        const groups = new Map<string, string[]>();
        for (const row of unsigned) {
          const ids = groups.get(row.projectId) ?? [];
          ids.push(row.assetId);
          groups.set(row.projectId, ids);
        }
        await Promise.allSettled([...groups].map(([project, ids]) => signAssets(request, project, ids)));
      }
      signal?.throwIfAborted();
      const items = rows.map(row => assetItem(row));
      return kind ? items.filter(item => item.kind === kind) : items;
    }
    return unwrap<AssetItem[]>(data, 'assets');
  },

  async uploadAsset(
    projectId: string,
    file: File,
    opts?: { category?: AssetRef['category']; role?: AssetRef['role']; transcodeToMp4?: boolean },
  ): Promise<AssetItem & { transcodeFailed?: boolean }> {
    if (isCloud()) {
      const { asset } = await uploadBlobDirect(file, projectId);
      if (!asset) throw new Error('Missing uploaded asset');
      await signAssets(request, projectId, [asset.assetId]);
      return { ...assetItem(asset, file), category: opts?.category, role: opts?.role };
    }
    const form = new FormData();
    form.append('file', file);
    if (opts?.category) form.append('category', opts.category);
    if (opts?.role) form.append('role', opts.role);
    if (opts?.transcodeToMp4) form.append('transcodeToMp4', '1');
    const data = await requestJob<{ transcodeFailed?: boolean }>(`/projects/${encodeURIComponent(projectId)}/assets`, {
      method: 'POST', body: form,
    });
    const asset = unwrap<AssetItem>(data, 'asset');
    return data.transcodeFailed ? { ...asset, transcodeFailed: true } : asset;
  },

  async copyAsset(projectId: string, sourceProjectId: string, relativePath: string): Promise<AssetItem> {
    if (isCloud()) {
      const { assetId } = await request<{ assetId: string }>(`/projects/${encodeURIComponent(projectId)}/assets/copy`, {
        method: 'POST', body: JSON.stringify({ sourceProjectId, assetId: cloudAssetId(relativePath) }),
      });
      await signAssets(request, projectId, [assetId]);
      return assetItem({ projectId, assetId });
    }
    const data = await requestJob<unknown>(`/projects/${encodeURIComponent(projectId)}/assets/copy`, {
      method: 'POST',
      body: JSON.stringify({ sourceProjectId, relativePath }),
    });
    return unwrap<AssetItem>(data, 'asset');
  },

  async recoverAsset(projectId: string, asset: AssetRef, file?: File, signal?: AbortSignal): Promise<AssetRecoveryStatus> {
    const query = new URLSearchParams({ path: asset.relativePath, assetId: asset.id });
    const data = await request<{ status: AssetRecoveryStatus }>(
      `/projects/${encodeURIComponent(projectId)}/assets/recovery?${query}`,
      {
        method: file ? 'PUT' : 'GET', cache: 'no-store', signal,
        ...(file ? { body: file, headers: { 'Content-Type': 'application/octet-stream' } } : {}),
      },
    );
    return data.status;
  },

  async deleteAsset(projectId: string, relativePath: string): Promise<void> {
    const path = isCloud() ? cloudAssetId(relativePath) : relativePath;
    await request(
      `/projects/${encodeURIComponent(projectId)}/assets?path=${encodeURIComponent(path)}`,
      { method: 'DELETE' },
    );
  },

  listWorkspaceLibraryAssets(options?: ListWorkspaceLibraryAssetsOptions) {
    return listWorkspaceLibraryAssets(options);
  },

  importWorkspaceAsset(projectId: string, source: AssetItem): Promise<AssetItem> {
    return importWorkspaceAssetToProject(projectId, source, (pid, file) => api.uploadAsset(pid, file));
  },

  exportAssetToWorkspaceLibrary(projectId: string, asset: AssetItem, signal?: AbortSignal) {
    return exportTvAssetToWorkspaceLibrary(
      projectId,
      asset,
      async (pid, item) => {
        const existing = api.getAssetFileUrl(pid, item);
        if (existing) return existing;
        await signAssets(request, pid, [item.relativePath], true);
        return api.getAssetFileUrl(pid, item);
      },
      signal,
    );
  },

  // Host media lives outside the OpenTV API prefix. Only read approved same-origin paths.
  async readAgentMedia(path: string | undefined, signal: AbortSignal): Promise<Blob> {
    if (!isAgentMediaPath(path)) throw new Error('Missing media file');
    const response = await fetch(apiPath(path), { credentials: 'same-origin', signal });
    if (!response.ok || Number(response.headers.get('content-length')) > 500 * 1024 * 1024) {
      throw new Error('Media unavailable');
    }
    return response.blob();
  },

  async readComposerAsset(asset: AssetItem, signal: AbortSignal): Promise<File> {
    const { url } = await api.resolveAssetDownloadUrl(asset.projectId, asset, asset.name);
    if (!url) throw new Error('Missing asset URL');
    // Signed storage URLs must not receive workspace authentication headers.
    const response = await fetch(url, { signal, credentials: 'same-origin' });
    if (!response.ok) throw new Error('Asset download failed');
    const blob = await response.blob();
    return new File([blob], asset.name, { type: blob.type, lastModified: 0 });
  },

  getAssetFileUrl(projectId: string | null | undefined, asset: Parameters<typeof buildAssetUrl>[1]) {
    if (typeof asset === 'object' && asset && 'crossStudio' in asset && isCrossStudioAsset(asset as AssetItem)) {
      const origin = (asset as AssetItem).crossStudio!;
      return apiPath(origin.thumbnailUrl || origin.fileUrl);
    }
    if (isCloud()) {
      const ref = typeof asset === 'string' ? { relativePath: asset } : asset;
      const owner = ref.sourceProjectId || projectId;
      if (owner && ref.relativePath && !/^(https?:|data:|blob:)/.test(ref.relativePath)) {
        const resolved = signedUrl(owner, ref.relativePath);
        if (resolved) return resolved;
        if (
          'url' in ref
          && typeof ref.url === 'string'
          && ref.url.startsWith('https://')
          && !isExpiredSignedAssetUrl(ref.url)
        ) {
          return ref.url;
        }
        return '';
      }
    }
    return buildAssetUrl(projectId, asset, apiUrl());
  },

  /**
   * Resolves an authenticated download URL for a project asset (OPEND-8372).
   * In cloud mode, uses `request()` (which attaches `x-od-workspace-id` and session auth
   * and works for both writable and read-only workspace members via GET) to obtain a fresh
   * S3 presigned URL with `ResponseContentDisposition: attachment` (`attachmentReady: true`),
   * or a CDN fallback (`attachmentReady: false`) for remote-only template assets.
   */
  async resolveAssetDownloadUrl(
    projectId: string | null | undefined,
    asset: Parameters<typeof buildAssetUrl>[1],
    filename?: string,
  ): Promise<{ url: string; attachmentReady: boolean }> {
    if (isCloud()) {
      const ref = typeof asset === 'string' ? { relativePath: asset } : asset;
      const owner = ref.sourceProjectId || projectId;
      if (owner && ref.relativePath && !/^(https?:|data:|blob:)/.test(ref.relativePath)) {
        const qs = new URLSearchParams({ path: cloudAssetId(ref.relativePath) });
        const cleanName = (filename || ('name' in ref && typeof ref.name === 'string' ? ref.name : '')).trim();
        if (cleanName) qs.set('filename', cleanName);
        const signed = await request<{ url: string; attachmentReady?: boolean }>(
          `/projects/${encodeURIComponent(owner)}/assets/download-url?${qs.toString()}`,
          { cache: 'no-store' },
        );
        return { url: signed.url, attachmentReady: Boolean(signed.attachmentReady) };
      }
      const fallback = this.getAssetFileUrl(projectId, asset);
      return { url: fallback, attachmentReady: false };
    }
    return { url: this.getAssetFileUrl(projectId, asset), attachmentReady: true };
  },

  async assetFileExists(projectId: string, relativePath: string, signal?: AbortSignal): Promise<boolean> {
    const url = buildAssetUrl(projectId, { relativePath: isCloud() ? cloudAssetId(relativePath) : relativePath }, apiUrl());
    if (!url) return false;
    const response = await apiFetch(url, { method: 'HEAD', cache: 'no-store', signal });
    if (response.status === 403 || response.status === 404) return false;
    if (!response.ok) throw new ApiError('Could not check media', response.status);
    return true;
  },

  async reviewRun(projectId: string, canvasId: string, scope: WorkflowScope, expectedRevision: string): Promise<RunReview> {
    return request(`/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvasId)}/run-review`, {
      method: 'POST', body: JSON.stringify({ ...scope, expectedRevision }),
    });
  },

  async runNode(
    projectId: string, canvasId: string, nodeId: string, overrides: Record<string, unknown> | undefined,
    expectedRevision: string, accountScope = 'local', expectedVideoSpecs?: ExpectedVideoSpecs, confirmation?: RunConfirmation,
    confirmedVideoOrderId?: string,
  ): Promise<{
    job?: WorkflowJob;
    canvas?: CanvasDocument;
  }> {
    return requestJob(`/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvasId)}/nodes/${encodeURIComponent(nodeId)}/run`, {
      method: 'POST',
      headers: { 'X-OpenTV-Account-Scope': accountScope },
      body: JSON.stringify({ ...overrides, expectedRevision, expectedVideoSpecs, confirmation, confirmedVideoOrderId }),
    });
  },

  async runWorkflow(
    projectId: string, canvasId: string, scope: WorkflowScope, expectedRevision: string, accountScope = 'local', expectedVideoSpecs?: ExpectedVideoSpecs, confirmation?: RunConfirmation,
  ): Promise<{
    job?: WorkflowJob;
    canvas?: CanvasDocument;
  }> {
    return requestJob(`/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvasId)}/run`, {
      method: 'POST',
      headers: { 'X-OpenTV-Account-Scope': accountScope },
      body: JSON.stringify({ ...scope, expectedRevision, expectedVideoSpecs, confirmation }),
    });
  },

  async probeMedia(
    projectId: string,
    relativePath: string,
  ): Promise<{
    durationSec: number;
    width: number;
    height: number;
    hasAudio: boolean;
    hasVideo: boolean;
    fps?: number;
  }> {
    return request(
      `/projects/${encodeURIComponent(projectId)}/media/probe?path=${encodeURIComponent(relativePath)}`,
    );
  },

  async stitchCanvas(
    projectId: string,
    canvasId: string,
    opts?: StitchOptions,
    onSubmitted?: (job: WorkflowJob) => void,
    locale?: Locale,
  ): Promise<{ job?: WorkflowJob; asset?: AssetItem; canvas?: CanvasDocument }> {
    const headers = locale ? { 'Accept-Language': locale } : undefined;
    if (isCloud()) {
      const scope = cloudSignal();
      const submitted = await request<{ jobId: string; status: string; nodeId?: string; startedAt?: string }>(
        `/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvasId)}/stitch`,
        { method: 'POST', headers, body: JSON.stringify(cloudStitchBody(opts)) },
      );
      rememberCloudStitchMeta(submitted.jobId, opts);
      const startedAt = typeof submitted.startedAt === 'string' && submitted.startedAt.trim()
        ? submitted.startedAt
        : new Date().toISOString();
      const nodeId = submitted.nodeId ?? opts?.nodeId;
      const initialJob = normalizeCloudStitchJob({
        id: submitted.jobId,
        projectId,
        canvasId,
        nodeId,
        kind: 'stitch',
        status: 'queued',
        progress: 10,
      }, { startedAt, nodeId }, startedAt);
      onSubmitted?.(initialJob);
      reportJob?.(initialJob);

      const statusPath = `/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvasId)}/stitch/${encodeURIComponent(submitted.jobId)}`;
      const finished = await pollCloudStitch(request, statusPath, initialJob, {
        locale,
        signal: scope,
        reportJob,
      });
      if (finished.asset) {
        await signAssets(request, projectId, [finished.asset.id], true).catch(() => {});
      }
      return finished;
    }
    return requestJob(`/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvasId)}/stitch`, {
      method: 'POST',
      headers,
      body: JSON.stringify(opts ?? {}),
    }, onSubmitted);
  },

  async exportJobResult<T>(job: Pick<WorkflowJob, 'id' | 'projectId'> & Partial<Pick<WorkflowJob, 'canvasId' | 'kind' | 'nodeId'>>): Promise<{ result?: T }> {
    if (isCloud()) {
      if (job.kind === 'export') {
        return { result: undefined };
      }
      const cached = cloudStitchMetaCache.get(job.id);
      if (!job.canvasId) {
        if (cached) return { result: { ...cached } as T };
        if (job.nodeId) return { result: { exportOptions: { nodeId: job.nodeId } } as T };
        return { result: undefined };
      }
      const statusPath = `/projects/${encodeURIComponent(job.projectId)}/canvases/${encodeURIComponent(job.canvasId)}/stitch/${encodeURIComponent(job.id)}`;
      const res = await request<{
        job?: { nodeId?: string };
        asset?: AssetItem;
        result?: { asset?: AssetItem; downloadName?: string; exportOptions?: StitchOptions };
      }>(statusPath, { cache: 'no-store' });
      const asset = res.result?.asset ?? res.asset;
      const downloadName = res.result?.downloadName ?? cached?.downloadName;
      const fallbackNodeId = res.job?.nodeId ?? job.nodeId;
      const exportOptions = res.result?.exportOptions
        ?? cached?.exportOptions
        ?? (fallbackNodeId ? { nodeId: fallbackNodeId } : undefined);
      if (!asset && !downloadName && !exportOptions) {
        return { result: undefined };
      }
      return {
        result: {
          ...(asset ? { asset } : {}),
          ...(downloadName ? { downloadName } : {}),
          ...(exportOptions ? { exportOptions } : {}),
        } as T,
      };
    }
    return request<{ result?: T }>(`/jobs/${encodeURIComponent(job.id)}?projectId=${encodeURIComponent(job.projectId)}`, { cache: 'no-store' });
  },

  async listJobs(projectId: string): Promise<WorkflowJob[]> {
    if (isCloud()) {
      const rows = await request<JobRow[]>(`/generation/jobs?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store' });
      const snapshotNow = new Date().toISOString();
      return rows.map((row) => workflowJob(row, snapshotNow));
    }
    const data = await request<unknown>(`/jobs?projectId=${encodeURIComponent(projectId)}`, { cache: 'no-store' });
    return unwrap<WorkflowJob[]>(data, 'jobs');
  },

  async recoverVideoOrder(projectId: string, orderId: string): Promise<VideoRecoveryResult> {
    return request(`/projects/${encodeURIComponent(projectId)}/video-orders/${encodeURIComponent(orderId)}/recover`, {
      method: 'POST', body: '{}',
    });
  },

  async cancelJob(jobId: string, projectId: string): Promise<{ ok?: boolean; job?: WorkflowJob }> {
    if (isCloud()) {
      const row = await request<JobRow>('/generation/jobs/' + encodeURIComponent(jobId) + '/cancel', { method: 'POST' });
      return { job: workflowJob(row), ok: true };
    }
    return request(`/jobs/${encodeURIComponent(jobId)}/cancel?projectId=${encodeURIComponent(projectId)}`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },

  async selectNodeTake(
    projectId: string,
    canvasId: string,
    nodeId: string,
    index: number,
    expectedRevision: string,
    selectionSeq?: number,
  ): Promise<{ canvas?: CanvasDocument; node?: CanvasNode; ignored?: boolean }> {
    const data = await request<{ canvas?: CanvasDocument | CanvasRow; node?: CanvasNode; ignored?: boolean }>(
      `/projects/${encodeURIComponent(projectId)}/canvases/${encodeURIComponent(canvasId)}/nodes/${encodeURIComponent(nodeId)}/takes/${index}`,
      {
        method: 'POST',
        body: JSON.stringify({
          expectedRevision,
          ...(selectionSeq !== undefined ? { selectionSeq } : {}),
        }),
      },
    );
    if (isCloud() && data.canvas && 'graph' in data.canvas) {
      const [doc] = await cloudDocs(projectId, [data.canvas as CanvasRow]);
      return {
        ...data,
        canvas: doc,
        node: doc?.nodes.find(n => n.id === nodeId) ?? data.node,
      };
    }
    return data as { canvas?: CanvasDocument; node?: CanvasNode; ignored?: boolean };
  },

  async extractEntities(
    projectId: string,
    input: { text: string; canvasId?: string; nodeId?: string; createCharacterNodes?: boolean },
  ): Promise<{ entities: StoryEntity[]; project?: ProjectMetadata; canvas?: CanvasDocument }> {
    if (isCloud() && !cloudEnabled('CanvasDirector')) {
      throw new ApiError('Entity extraction is handled through SuperAgent in cloud mode.', 403);
    }
    return requestJob(`/projects/${encodeURIComponent(projectId)}/extract-entities`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async optimizePrompt(input: {
    prompt: string;
    nodeType: CanvasNode['type'];
    mode?: string;
    aspectRatio?: AspectRatio;
    locale?: string;
    styleHints?: string[];
  }): Promise<{ optimizedPrompt: string; source: 'llm' | 'local'; model?: string }> {
    return request('/prompt/optimize', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async translatePrompt(input: {
    prompt: string;
    nodeType?: CanvasNode['type'];
    targetLang?: 'zh' | 'en';
  }): Promise<{
    translatedPrompt: string;
    source: 'llm' | 'unavailable';
    targetLang: 'zh' | 'en';
    model?: string;
  }> {
    return request('/prompt/translate', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async listTemplatesWithStatus(opts?: {
    locale?: string;
    refresh?: boolean;
    full?: boolean;
  }): Promise<{ templates: WorkflowTemplate[]; syncError?: string }> {
    const params = new URLSearchParams();
    if (opts?.locale) params.set('locale', opts.locale);
    if (opts?.refresh) params.set('refresh', '1');
    if (isCloud() && !opts?.full) params.set('view', 'summary');
    const qs = params.toString();
    const prefix = isCloudGuest() ? '/public' : (isCloud() ? '/projects' : '');
    const data = await request<unknown>(
      prefix + (qs ? `/templates?${qs}` : '/templates'),
      opts?.refresh ? { cache: 'no-store' } : undefined,
    );
    const templates = unwrap<WorkflowTemplate[]>(data, 'templates');
    const syncError =
      data &&
      typeof data === 'object' &&
      'syncError' in data &&
      typeof data.syncError === 'string' &&
      data.syncError.trim()
        ? data.syncError.trim()
        : undefined;
    return { templates, syncError };
  },

  async listTemplates(opts?: { locale?: string; refresh?: boolean; full?: boolean }): Promise<WorkflowTemplate[]> {
    const { templates } = await this.listTemplatesWithStatus(opts);
    return templates;
  },

  async getTemplatePreview(
    templateId: string,
    opts?: { locale?: string; signal?: AbortSignal },
  ): Promise<TemplatePreviewResponse> {
    const query = opts?.locale ? `?locale=${encodeURIComponent(opts.locale)}` : '';
    try {
      const prefix = isCloudGuest() ? '/public' : '/projects';
      return await request<TemplatePreviewResponse>(
        `${prefix}/templates/${encodeURIComponent(templateId)}/preview${query}`,
        { signal: opts?.signal },
      );
    } catch (error) {
      // Desktop / standalone fallback when the local server has not exposed /preview yet.
      if (!isCloud() && error instanceof ApiError && error.status === 404) {
        const list = await this.listTemplates({ locale: opts?.locale });
        const tpl = list.find((item) => item.id === templateId);
        if (tpl) {
          return {
            template: {
              id: tpl.id,
              name: tpl.name,
              description: tpl.description,
              category: tpl.category,
              kind: tpl.kind,
              aspectRatio: tpl.aspectRatio,
              workflowMode: tpl.workflowMode,
              source: tpl.source,
              author: tpl.author,
              badge: tpl.badge,
              estCost: tpl.estCost,
              durationLabel: tpl.durationLabel,
              episodesLabel: tpl.episodesLabel,
              coverImageUrl: tpl.coverImageUrl,
              previewVideoUrl: tpl.previewVideoUrl,
              sourceUrl: tpl.sourceUrl,
              creationPrompt: tpl.creationPrompt,
              models: tpl.models,
              tags: tpl.tags,
              nodeCount: tpl.nodes.length || tpl.nodeCount || 0,
              canvasCount: 1,
            },
            canvases: [
              {
                id: 'preview-canvas-1',
                name: tpl.name,
                nodes: tpl.nodes,
                edges: tpl.edges,
              },
            ],
            readOnly: true,
          };
        }
      }
      throw error;
    }
  },

  async saveTemplate(input: {
    id?: string;
    name: string;
    description?: string;
    category?: WorkflowTemplate['category'];
    aspectRatio?: AspectRatio;
    tags?: string[];
    sourceProjectId?: string;
    nodes: CanvasNode[];
    edges: CanvasEdge[];
  }): Promise<WorkflowTemplate> {
    const data = await request<unknown>('/templates', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    return unwrap<WorkflowTemplate>(data, 'template');
  },

  async prepareInsertTemplate(
    templateId: string,
    targetProjectId?: string,
  ): Promise<{
    template: Pick<WorkflowTemplate, 'id' | 'name' | 'description' | 'tags' | 'nodeCount' | 'updatedAt'>;
    nodes: CanvasNode[];
    edges: CanvasEdge[];
  }> {
    if (isCloud()) {
      const res = await request<{
        template: Pick<WorkflowTemplate, 'id' | 'name' | 'description' | 'tags' | 'nodeCount' | 'updatedAt'>;
        nodes: CanvasNode[];
        edges: CanvasEdge[];
      }>(`/templates/${encodeURIComponent(templateId)}/prepare-insert`, {
        method: 'POST',
        body: JSON.stringify(targetProjectId ? { targetProjectId } : {}),
      });
      if (targetProjectId && res.nodes.length > 0) {
        const nowIso = new Date().toISOString();
        await signCanvases(request, [
          {
            id: 'snippet-insert',
            projectId: targetProjectId,
            name: res.template.name,
            nodes: res.nodes,
            edges: res.edges,
            createdAt: nowIso,
            updatedAt: nowIso,
          },
        ]);
      }
      return res;
    }
    const list = await this.listTemplates();
    const found = list.find((t) => t.id === templateId);
    if (!found) throw new ApiError('Template not found', 404);
    const idMap = new Map<string, string>();
    const stamp = Date.now().toString(36);
    const nodes: CanvasNode[] = (found.nodes ?? []).map((n, idx) => {
      const nextId = `node-${n.type}-${stamp}-${idx}-${Math.random().toString(36).slice(2, 5)}`;
      idMap.set(n.id, nextId);
      const cloned = structuredClone(n);
      return {
        ...cloned,
        id: nextId,
        data: { ...cloned.data, status: 'idle', stale: false, errorMessage: undefined, lastJobId: undefined },
      };
    });
    const edges: CanvasEdge[] = (found.edges ?? [])
      .filter((e) => idMap.has(e.source) && idMap.has(e.target))
      .map((e, idx) => ({
        ...structuredClone(e),
        id: `edge-${stamp}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
        source: idMap.get(e.source)!,
        target: idMap.get(e.target)!,
        animated: false,
      }));
    return {
      template: {
        id: found.id,
        name: found.name,
        description: found.description,
        tags: found.tags,
        nodeCount: nodes.length,
        updatedAt: found.updatedAt,
      },
      nodes,
      edges,
    };
  },

  async deleteTemplate(templateId: string): Promise<void> {
    await request(`/templates/${encodeURIComponent(templateId)}`, { method: 'DELETE' });
  },

  async createProjectFromTemplate(input: {
    templateId: string;
    name?: string;
  }): Promise<{ project: ProjectMetadata; canvas?: CanvasDocument }> {
    if (isCloud()) {
      const result = createdProject(await request('/projects/from-template', {
        method: 'POST', body: JSON.stringify(input),
      }));
      if (result.canvas) await signCanvases(request, [result.canvas]);
      return result;
    }
    const data = await requestJob<Record<string, unknown>>('/projects/from-template', {
      method: 'POST',
      body: JSON.stringify(input),
    });
    const project = unwrap<ProjectMetadata>(data, 'project');
    const canvas = 'canvas' in data ? (data.canvas as CanvasDocument) : undefined;
    return { project, canvas };
  },

  async createCanvasFromTemplate(
    projectId: string,
    input: { templateId: string; name?: string },
  ): Promise<CanvasDocument> {
    if (isCloud()) {
      const { canvas } = await request<{ canvas: CanvasRow }>(`/projects/${encodeURIComponent(projectId)}/canvases/from-template`, {
        method: 'POST', body: JSON.stringify(input),
      });
      const doc = canvasDocument(projectId, canvas);
      await signCanvases(request, [doc]);
      return doc;
    }
    const data = await requestJob<unknown>(
      `/projects/${encodeURIComponent(projectId)}/canvases/from-template`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
    return unwrap<CanvasDocument>(data, 'canvas');
  },

  async getUsageAnalytics(): Promise<UsageAnalyticsSummary> {
    const data = await request<unknown>('/analytics/usage');
    return unwrap<UsageAnalyticsSummary>(data, 'summary');
  },

  async listProviders(): Promise<ProviderConfig[]> {
    const data = await request<unknown>('/providers');
    return unwrap<ProviderConfig[]>(data, 'providers');
  },

  async upsertProvider(provider: ProviderSaveInput): Promise<ProviderConfig> {
    const data = await request<unknown>('/providers', {
      method: 'POST',
      body: JSON.stringify(provider),
    });
    return unwrap<ProviderConfig>(data, 'provider');
  },

  async deleteProvider(providerId: string): Promise<void> {
    await request(`/providers/${encodeURIComponent(providerId)}`, { method: 'DELETE' });
  },

  async testProvider(providerId: string, input: ProviderTestInput = {}): Promise<ProviderTestResult> {
    return request(`/providers/${encodeURIComponent(providerId)}/test`, {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async listModelsWithWarnings(opts?: {
    modality?: ModelModality; providerId?: string; q?: string; refresh?: boolean; manual?: true | string;
  }): Promise<{ models: ModelDescriptor[]; warnings: ModelCatalogWarning[] }> {
    const params = new URLSearchParams();
    if (opts?.modality) params.set('modality', opts.modality);
    if (opts?.providerId) params.set('providerId', opts.providerId);
    if (opts?.q) params.set('q', opts.q);
    if (opts?.refresh) params.set('refresh', 'true');
    // The mounted product uses the shell's model catalog, without sidecar retry controls.
    const mounted = typeof __OPENTV_MOUNTED__ !== 'undefined' && __OPENTV_MOUNTED__;
    const manual = mounted ? undefined : opts?.manual;
    if (typeof manual === 'string') params.set('retryProvider', manual);
    const data = await request<{ warnings?: ModelCatalogWarning[] }>(`/models${params.size ? `?${params}` : ''}`, mounted ? undefined : {
      headers: { 'X-OpenTV-Catalog-Retry': globalThis.document?.hidden ? 'background' : manual ? 'manual' : 'automatic' },
    });
    const models = unwrap<ModelDescriptor[]>(data, 'models');
    return { models: Array.isArray(models) ? models : [], warnings: Array.isArray(data?.warnings) ? data.warnings : [] };
  },

  async listModels(opts?: { modality?: ModelModality; providerId?: string; q?: string; refresh?: boolean }): Promise<ModelDescriptor[]> {
    const { models } = await this.listModelsWithWarnings(opts);
    return models;
  },

  async getAccountStatus(refresh?: boolean): Promise<AccountStatus> {
    const data = await request<unknown>(`/account/status${refresh ? '?refresh=true' : ''}`);
    return readAccount(data);
  },

  async startAccountLogin(attribution?: {
    hookId?: OpenTvHookId;
    entryId?: string;
    entryOccurredAt?: string;
  }): Promise<AccountStatus> {
    const data = await request<unknown>('/account/login', {
      method: 'POST',
      body: JSON.stringify(attribution ?? {}),
    });
    return readAccount(data);
  },

  async cancelAccountLogin(loginId: string): Promise<void> {
    await request('/account/login/cancel', { method: 'POST', body: JSON.stringify({ loginId }) });
  },

  async logoutAccount(): Promise<AccountStatus> {
    const data = await request<unknown>('/account/logout', {
      method: 'POST',
      body: JSON.stringify({}),
    });
    return readAccount(data);
  },

  async selectAccountWorkspace(workspaceId: string): Promise<AccountStatus> {
    const data = await request<unknown>('/account/workspace', {
      method: 'POST',
      body: JSON.stringify({ workspaceId }),
    });
    return readAccount(data);
  },

  getAgentModelsStatus() {
    return request<AgentModelsStatus>('/agent-models/status');
  },

  listAgentModels(agent: AgentId) {
    return request<{ models: AgentModel[] }>(`/agent-models/models?agent=${agent}`);
  },

  previewAgentModel(agent: AgentId, model: string) {
    return request<PreviewResult>('/agent-models/preview', {
      method: 'POST',
      body: JSON.stringify({ agent, model }),
    });
  },

  enableAgentModel(agent: AgentId, model: string, previewId: string) {
    return request<AgentStatus>('/agent-models/enable', {
      method: 'POST',
      body: JSON.stringify({ agent, model, previewId }),
    });
  },

  restoreAgentModels(agent: AgentId | 'all') {
    return request<RestoreResult>('/agent-models/restore', {
      method: 'POST',
      body: JSON.stringify({ agent }),
    });
  },

  async listLocalAgents(refresh?: boolean): Promise<LocalAgentInfo[]> {
    const data = await request<unknown>(`/agents${refresh ? '?refresh=true' : ''}`);
    return unwrap<LocalAgentInfo[]>(data, 'agents');
  },

  async saveCustomAgent(agent: LocalAgentInfo): Promise<LocalAgentInfo[]> {
    const data = await request<unknown>('/agents/custom', {
      method: 'POST',
      body: JSON.stringify(agent),
    });
    return unwrap<LocalAgentInfo[]>(data, 'agents');
  },

  async deleteCustomAgent(agentId: string): Promise<void> {
    await request(`/agents/custom/${encodeURIComponent(agentId)}`, { method: 'DELETE' });
  },

  async listMaterialPresets(category?: MaterialCategory): Promise<MaterialPreset[]> {
    const qs = category ? `?category=${encodeURIComponent(category)}` : '';
    const data = await request<unknown>(`/materials/presets${qs}`);
    return unwrap<MaterialPreset[]>(data, 'presets');
  },

  async createMaterialPreset(
    preset: Omit<MaterialPreset, 'id' | 'source'>,
  ): Promise<MaterialPreset> {
    const data = await request<unknown>('/materials/presets', {
      method: 'POST',
      body: JSON.stringify(preset),
    });
    return unwrap<MaterialPreset>(data, 'preset');
  },

  async deleteMaterialPreset(presetId: string): Promise<void> {
    await request(`/materials/presets/${encodeURIComponent(presetId)}`, { method: 'DELETE' });
  },

  async inspectAgent(agentId: string, signal?: AbortSignal): Promise<LocalAgentInfo> {
    const data = await request<unknown>(`/agents/${encodeURIComponent(agentId)}/inspect`, {
      method: 'POST',
      ...(signal ? { signal } : {}),
    });
    return unwrap<LocalAgentInfo>(data, 'agent');
  },

  async listAgentTasks(): Promise<AgentTaskSummary[]> {
    const data = await request<unknown>('/agent/tasks');
    return unwrap<AgentTaskSummary[]>(data, 'tasks');
  },

  async listProjectFiles(projectId: string): Promise<
    Array<{
      relativePath: string;
      name: string;
      kind: AssetKind;
      mimeType: string;
      sizeBytes?: number;
      url?: string;
    }>
  > {
    const data = await request<unknown>(
      `/api/projects/${encodeURIComponent(projectId)}/files`,
    );
    return unwrap<
      Array<{
        relativePath: string;
        name: string;
        kind: AssetKind;
        mimeType: string;
        sizeBytes?: number;
        url?: string;
      }>
    >(data, 'files');
  },

  async readProjectFileContent(
    projectId: string,
    relativePath: string,
  ): Promise<{ path: string; content: string; size: number; truncated: boolean }> {
    return request(
      `/projects/${encodeURIComponent(projectId)}/files/content?path=${encodeURIComponent(relativePath)}`,
    );
  },

  async getSettings(): Promise<UserSettingsConfig> {
    const data = await request<unknown>('/settings');
    return unwrap<UserSettingsConfig>(data, 'settings');
  },

  async updateSettings(
    patch: Partial<UserSettingsConfig>,
    options?: { keepalive?: boolean; uiPreferenceSource?: UiPreferenceWriteSource },
  ): Promise<UserSettingsConfig> {
    const data = await request<unknown>('/settings', {
      method: 'PATCH',
      body: JSON.stringify(patch.telemetryEnabled === undefined ? patch : { ...patch, usageOnly: true }),
      ...(options?.keepalive ? { keepalive: true } : {}),
      ...(options?.uiPreferenceSource
        ? { headers: { 'X-OpenTV-Settings-Source': options.uiPreferenceSource } }
        : {}),
    });
    return unwrap<UserSettingsConfig>(data, 'settings');
  },

  getDiagnosticsExportUrl(): string {
    return apiUrl('/diagnostics/export');
  },

  async exportDiagnosticsZip(client?: ClientDiagnosticsPayload): Promise<{ blob: Blob; filename: string }> {
    const surface = detectClientSurface();
    const res = await apiFetch('/diagnostics/export', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(surface === 'desktop' ? { 'X-OpenTV-Surface': 'desktop' } : {}),
      },
      body: JSON.stringify(client ? { client } : {}),
    });
    if (!res.ok) {
      throw new ApiError(`HTTP ${res.status}`, res.status);
    }
    const disposition = res.headers.get('content-disposition') ?? '';
    const match = disposition.match(/filename="([^"]+)"/);
    const filename = match?.[1] || `${BRAND.slug}-diagnostics.zip`;
    return { blob: await res.blob(), filename };
  },

  async listAgentSessions(projectId: string, canvasId?: string): Promise<AgentSession[]> {
    const qs = canvasId ? `?canvasId=${encodeURIComponent(canvasId)}` : '';
    const data = await request<unknown>(`/projects/${encodeURIComponent(projectId)}/agent/sessions${qs}`);
    return unwrap<AgentSession[]>(data, 'sessions');
  },

  async getAgentSession(projectId: string, sessionId: string): Promise<AgentSession> {
    const data = await request<unknown>(
      `/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}`,
    );
    return unwrap<AgentSession>(data, 'session');
  },

  async getTextTarget(providerId: string) {
    const data = await request<{ target: AgentSession['textTarget'] | null }>(
      `/providers/${encodeURIComponent(providerId)}/text-target`,
    );
    return data.target;
  },

  async createAgentSession(
    projectId: string,
    opts?: Omit<CreateSessionInput, 'id'>,
    expectedAccountScope?: string,
  ): Promise<AgentSession> {
    const data = await request<unknown>(`/projects/${encodeURIComponent(projectId)}/agent/sessions`, {
      method: 'POST',
      headers: expectedAccountScope ? { 'X-OpenTV-Account-Scope': expectedAccountScope } : undefined,
      body: JSON.stringify(opts ?? {}),
    });
    return unwrap<AgentSession>(data, 'session');
  },

  async updateAgentSession(
    projectId: string,
    sessionId: string,
    patch: UpdateAgentSessionPatch,
  ): Promise<AgentSession> {
    const data = await request<unknown>(
      `/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify(patch),
      },
    );
    return unwrap<AgentSession>(data, 'session');
  },

  async markAgentSessionRead(projectId: string, sessionId: string, turnId: string) {
    return request<{ ok: boolean }>(
      `/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}/read`,
      { method: 'POST', body: JSON.stringify({ turnId }), keepalive: true },
    );
  },

  async deleteAgentSession(projectId: string, sessionId: string): Promise<void> {
    await request(
      `/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}`,
      { method: 'DELETE' },
    );
  },

  async startAgentTurn(
    projectId: string,
    sessionId: string,
    payload: AgentTurnRequest,
  ): Promise<{ session: AgentSession; queued: boolean; steered?: boolean }> {
    return request(
      `/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}/turn`,
      {
        method: 'POST',
        headers: payload.expectedAccountScope ? { 'X-OpenTV-Account-Scope': payload.expectedAccountScope } : undefined,
        body: JSON.stringify(payload),
      },
    );
  },

  async stopAgentSession(projectId: string, sessionId: string): Promise<AgentSession> {
    const data = await request<unknown>(
      `/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}/stop`,
      { method: 'POST' },
    );
    return unwrap<AgentSession>(data, 'session');
  },

  async undoAgentDeletion(projectId: string, sessionId: string) {
    return request<{ session: AgentSession }>(
      `/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}/undo-deletion`,
      { method: 'POST' },
    );
  },

  async approveAgentAction(
    projectId: string,
    sessionId: string,
    approvalId: string,
    decision: 'approve' | 'deny' | 'session',
    alwaysAllow?: boolean,
  ): Promise<AgentSession> {
    const data = await request<unknown>(
      `/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}/approve`,
      {
        method: 'POST',
        body: JSON.stringify({ approvalId, decision, ...(alwaysAllow ? { alwaysAllow: true } : {}) }),
      },
    );
    return unwrap<AgentSession>(data, 'session');
  },

  async enqueueAgentMessage(
    projectId: string,
    sessionId: string,
    payload: AgentTurnRequest,
  ): Promise<AgentSession> {
    const data = await request<unknown>(
      `/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}/queue`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    );
    return unwrap<AgentSession>(data, 'session');
  },

  async updateQueuedAgentMessage(
    projectId: string,
    sessionId: string,
    queueId: string,
    content: string,
  ): Promise<AgentSession> {
    const data = await request<unknown>(
      `/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(queueId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({ content }),
      },
    );
    return unwrap<AgentSession>(data, 'session');
  },

  async deleteQueuedAgentMessage(
    projectId: string,
    sessionId: string,
    queueId: string,
  ): Promise<AgentSession> {
    const data = await request<unknown>(
      `/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(queueId)}`,
      { method: 'DELETE' },
    );
    return unwrap<AgentSession>(data, 'session');
  },

  async sendQueuedAgentMessageNow(
    projectId: string,
    sessionId: string,
    queueId: string,
  ): Promise<{ session: AgentSession; queued: boolean }> {
    return request(
      `/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}/queue/${encodeURIComponent(queueId)}/send`,
      { method: 'POST' },
    );
  },

  async compactAgentSession(projectId: string, sessionId: string): Promise<AgentSession> {
    const data = await requestJob<unknown>(
      `/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}/compact`,
      { method: 'POST' },
    );
    return unwrap<AgentSession>(data, 'session');
  },

  getAgentSessionExportUrl(projectId: string, sessionId: string): string {
    return apiUrl(`/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}/export`);
  },

  async exportAgentSession(projectId: string, sessionId: string): Promise<string> {
    const res = await apiFetch(
      `/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}/export`,
    );
    if (!res.ok) throw new Error(`Export failed (${res.status})`);
    return res.text();
  },

  async rateAgentTurn(
    projectId: string,
    sessionId: string,
    messageId: string,
    feedback: Omit<AgentTurnFeedback, 'updatedAt'>,
  ): Promise<AgentSession> {
    const data = await request<unknown>(
      `/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}/feedback`,
      {
        method: 'POST',
        body: JSON.stringify({ messageId, ...feedback }),
      },
    );
    return unwrap<AgentSession>(data, 'session');
  },

  async sendAgentMessage(
    projectId: string,
    sessionId: string,
    payload: AgentTurnRequest,
    onAccepted?: () => void,
  ): Promise<{ session: AgentSession }> {
    return pollJob(request, `/projects/${encodeURIComponent(projectId)}/agent/sessions/${encodeURIComponent(sessionId)}/messages`, {
      method: 'POST',
      headers: payload.expectedAccountScope ? { 'X-OpenTV-Account-Scope': payload.expectedAccountScope } : undefined,
      body: JSON.stringify(payload),
    }, reportJob, undefined, onAccepted);
  },

  async getMcpConfig(): Promise<McpConfigResponse> {
    return request<McpConfigResponse>('/mcp/config');
  },

  async getScultaStatus(): Promise<ScultaStatus> {
    return request<ScultaStatus>('/3d/sculta/status');
  },

  async listScultaPresets(): Promise<ScultaPreset[]> {
    if (!cloudEnabled('Sculta3D')) return [];
    const data = await request<unknown>('/3d/sculta/presets');
    return unwrap<ScultaPreset[]>(data, 'presets');
  },

  async buildSculta3d(
    projectId: string,
    input: {
      name?: string;
      code: string;
      unit?: 'm' | 'mm';
      views?: 'quad' | 'front' | 'back' | 'right' | 'left' | 'top' | 'iso';
      strict?: boolean;
      drawBlueprint?: boolean;
      canvasId?: string;
    },
  ): Promise<ScultaBuildResult> {
    return requestJob<ScultaBuildResult>(
      `/projects/${encodeURIComponent(projectId)}/3d/sculta/build`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  async renderScultaViews(
    projectId: string,
    input: {
      glbRelativePath: string;
      views?: 'quad' | 'front' | 'back' | 'right' | 'left' | 'top' | 'iso';
      outputName?: string;
      canvasId?: string;
    },
  ): Promise<{ previewAsset: AssetItem; durationMs: number }> {
    return requestJob<{ previewAsset: AssetItem; durationMs: number }>(
      `/projects/${encodeURIComponent(projectId)}/3d/sculta/render`,
      {
        method: 'POST',
        body: JSON.stringify(input),
      },
    );
  },

  async getLocalH3Status(refresh = false): Promise<LocalH3DoctorReport> {
    return request<LocalH3DoctorReport>(
      `/local-h3/status${refresh ? '?refresh=true' : ''}`,
    );
  },

  async connectLocalH3(input?: {
    baseUrl?: string; engine?: 'freevideo' | 'comfyui' | 'sglang' | 'tela' | 'h3c' | 'h3-ncnn';
    h3cBin?: string; h3cModelDir?: string; roughMode?: 0 | 1 | 2 | 3; apiKey?: string; verify?: boolean;
  }): Promise<{ provider: ProviderConfig; report: LocalH3DoctorReport }> {
    return request<{ provider: ProviderConfig; report: LocalH3DoctorReport }>(
      '/local-h3/connect',
      {
        method: 'POST',
        body: JSON.stringify(input ?? {}),
      },
    );
  },

  async cancelLocalH3(): Promise<{ cancelled: boolean }> {
    return request('/local-h3/cancel', { method: 'POST', body: '{}' });
  },

  async startLocalH3(input?: {
    modelFolder?: string; mirror?: 'default' | 'cn';
    engine?: 'auto' | 'freevideo' | 'comfyui' | 'h3c' | 'h3-ncnn'; port?: number; roughMode?: 0 | 1 | 2 | 3;
  }): Promise<{
    started: boolean;
    alreadyRunning?: boolean;
    command: string;
    logPath: string;
    message: string;
  }> {
    return request<{
      started: boolean;
      alreadyRunning?: boolean;
      command: string;
      logPath: string;
      message: string;
    }>('/local-h3/start', {
      method: 'POST',
      body: JSON.stringify(input ?? {}),
    });
  },

  async stopLocalH3(): Promise<{ stopped: boolean }> {
    return request('/local-h3/stop', { method: 'POST' });
  },

  async getLocalH3Logs(): Promise<{
    managed: boolean;
    running: boolean;
    pid?: number;
    exitCode: number | null;
    cancellable?: boolean;
    failureReason?: 'disk' | 'cancelled';
    command?: string;
    logPath: string;
    startedAt?: string;
    progressPercent?: number;
    progressDetail?: string;
    lines: string[];
  }> {
    return request('/local-h3/logs');
  },

  async checkMcpConnection(mode: 'both' | 'http' | 'stdio' = 'both'): Promise<McpCheckResponse> {
    return request<McpCheckResponse>('/mcp/check', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    });
  },

  async setupMcpHost(input: {
    host: string;
    transport?: 'stdio' | 'http';
    installSkills?: boolean;
    force?: boolean;
    launcherOnly?: boolean;
    verify?: boolean;
  }): Promise<McpSetupResponse> {
    return request<McpSetupResponse>('/mcp/setup', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async uninstallMcpHost(input: {
    host: string;
    removeSkills?: boolean;
    force?: boolean;
  }): Promise<McpUninstallResponse> {
    return request<McpUninstallResponse>('/mcp/uninstall', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },

  async cleanupLocalIntegrations() {
    return request<{ ok: boolean; failedHosts: string[] }>('/mcp/cleanup', {
      method: 'POST',
      body: JSON.stringify({ confirm: true }),
    });
  },

  async syncMcpHosts(): Promise<McpSyncResponse> {
    return request<McpSyncResponse>('/mcp/sync', {
      method: 'POST',
      body: JSON.stringify({}),
    });
  },
};

export type ProductionModel = { castReferenceLimit?: number; model: string; label: string; resolution: string; durations: number[]; ratios: string[] };
export type ProductionSnapshot = {
  projectId: string; videoModel?: string; busy: boolean; film?: { asset?: string; status: string };
  reviewEnabled?: boolean; review?: FilmReview; previousFilm?: string;
  shots: { id: string; title?: string; durationSec: number; asset?: string; status: string; unconfirmed?: boolean; errorCode?: string; errorMessage?: string }[];
};
type StoredReview = NonNullable<CanvasNodeData['adaptFilmReview']>;
export type FilmReview = Pick<StoredReview, 'status'> & {
  reason?: import('@shared/remake-types').FilmReviewFailure;
  issues: Array<StoredReview['issues'][number] & { shotNumber: number }>;
};
export type FilmBatch = { useCastReferences?: boolean; model: string; batchId: string; preview: boolean; retake?: { nodeId: string; asset: string } };
export type FilmQuote = FilmBatch & { referencedShots?: number; referenceImages?: number; expiresAt: number; quoteId: string; credits: string; count: number; estimated: boolean };
export function cloudProduction(source: string, run: string) {
  const base = '/remake/adapt/' + encodeURIComponent(source) + '/' + encodeURIComponent(run) + '/production';
  const post = (body: unknown) => ({ method: 'POST', body: JSON.stringify(body) });
  return {
    read: () => request<ProductionSnapshot>(base, { cache: 'no-store' }),
    models: () => request<{ models: ProductionModel[] }>(base + '/models'),
    quote: async (batch: FilmBatch): Promise<FilmQuote> => ({
      ...batch, ...await request<Pick<FilmQuote, 'credits'|'count'|'estimated'|'quoteId'|'expiresAt'|'referencedShots'|'referenceImages'>>(base + '/quote', post(batch)),
    }),
    confirm: ({ model, batchId, preview, retake, quoteId, expiresAt, estimated, useCastReferences }: FilmQuote) =>
      request(base + '/quote', post({ model, batchId, preview, retake, quoteId, expiresAt, acceptEstimate: estimated, useCastReferences })),
    stitch: () => request(base + '/stitch', post({})),
    review: (asset: string) => request<FilmReview>(base + '/review', post({ asset })),
    signVideos: (project: string, ids: string[]) => signAssets(request, project, ids),
    video: signedUrl,
  };
}

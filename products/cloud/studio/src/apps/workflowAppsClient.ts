import type { DramaShotEdit } from '../../../shared/drama-ad-shot-edit';
import type { DramaRetrySplit } from '../../../shared/drama-ad-video';
import {
  workflowAppsApiPath,
  type DramaSceneResult,
  type DramaReviewImageEdit,
  type DramaReviewVersions,
  type CreateWorkflowAppBatchInput,
  type WorkflowAppBootstrapInfo,
  type WorkflowAppDefinition,
  type WorkflowAppQueueScope,
  type WorkflowAppRunRecord,
} from '../../../shared/workflow-apps';
import { ScriptImportError, parseScriptFileLocally } from '../../../packages/workflow-apps-contracts/src/script-parser';
import { studioApiFetch } from '../utils/studioApiFetch';

export interface WorkflowAppSessionOwner {
  readonly userId: string;
  readonly workspaceId: string;
}

interface WorkflowAppSessionConflictCurrent {
  readonly user?: string;
  readonly workspace?: string;
  readonly label?: string;
}

export class WorkflowAppHttpError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly current?: WorkflowAppSessionConflictCurrent;
  readonly reason?: string;

  constructor(message: string, status: number, code?: string, current?: WorkflowAppSessionConflictCurrent, reason?: string) {
    super(message);
    this.name = 'WorkflowAppHttpError';
    this.status = status;
    this.code = code;
    this.current = current;
    this.reason = reason;
  }
}

export function isWorkflowAppAuthError(error: unknown): boolean {
  return error instanceof WorkflowAppHttpError && (error.status === 401 || error.code === 'UNAUTHORIZED');
}

export function getWorkflowAppSessionMismatch(
  error: unknown,
): { readonly kind: 'account' | 'workspace'; readonly label?: string } | null {
  if (!(error instanceof WorkflowAppHttpError) || error.status !== 409) return null;
  const label = typeof error.current?.label === 'string' && error.current.label.trim()
    ? error.current.label.trim()
    : undefined;
  if (error.code === 'DRAFT_OWNER_MISMATCH') return { kind: 'account', label };
  if (error.code === 'DRAFT_WORKSPACE_MISMATCH') return { kind: 'workspace', label };
  return null;
}

export class WorkflowAppSessionUnavailable extends Error {}

function sessionOwnerHeaders(owner?: WorkflowAppSessionOwner): Record<string, string> {
  if (!owner?.userId || !owner?.workspaceId) {
    throw new WorkflowAppSessionUnavailable('Missing workflow account or workspace');
  }
  return {
    'x-studio-draft-state': 'owned',
    'x-studio-draft-user-id': owner.userId,
    'x-studio-draft-workspace-id': owner.workspaceId,
  };
}

async function requestJson<T>(suffix = '', init: RequestInit = {}): Promise<T> {
  const response = await studioApiFetch(workflowAppsApiPath(suffix), {
    ...init,
    headers: {
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...init.headers,
    },
  });
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let code: string | undefined;
    let current: WorkflowAppSessionConflictCurrent | undefined;
    let reason: string | undefined;
    try {
      const payload = (await response.json()) as {
        code?: string;
        error?: string;
        message?: string;
        current?: WorkflowAppSessionConflictCurrent;
        details?: { reason?: string };
      };
      if (typeof payload.details?.reason === 'string') reason = payload.details.reason;
      if (typeof payload.code === 'string' && payload.code) code = payload.code;
      if (typeof payload.error === 'string' && payload.error) message = payload.error;
      else if (typeof payload.message === 'string' && payload.message) message = payload.message;
      if (payload.current && typeof payload.current === 'object') current = payload.current;
    } catch {
      // fail-open: fall back to HTTP status when error payload is non-JSON.
    }
    throw new WorkflowAppHttpError(message, response.status, code, current, reason);
  }
  return (await response.json()) as T;
}

export function generateDramaScene(
  order: { description: string; script: string; aspectRatio: string; imageModel: string; requestId: string; confirmed: true },
  owner: WorkflowAppSessionOwner | undefined, signal: AbortSignal,
) {
  return requestJson<DramaSceneResult>('/drama-ad/scene', {
    method: 'POST', headers: sessionOwnerHeaders(owner), body: JSON.stringify(order), signal,
  });
}

export interface DramaSceneReceipt {
  readonly requestId: string;
  readonly jobId?: string;
}

export function readDramaScene({ jobId, requestId }: DramaSceneReceipt, signal: AbortSignal) {
  const path = jobId ? encodeURIComponent(jobId) : 'requests/' + encodeURIComponent(requestId);
  return requestJson<DramaSceneResult>('/drama-ad/scene/' + path, { signal, cache: 'no-store' });
}

export function stageDramaProductPhoto(file: File, mimeType: string, signal?: AbortSignal, ownerHeaders?: Record<string, string>) {
  return requestJson<{ uploadId: string; requestId: string }>('/drama-ad/product-photo', {
    method: 'POST',
    headers: { ...ownerHeaders, 'Content-Type': mimeType, 'X-File-Name': encodeURIComponent(file.name) },
    redirect: 'error',
    body: file,
    signal,
  });
}

export async function listWorkflowApps(): Promise<WorkflowAppDefinition[]> {
  const data = await requestJson<{ apps?: WorkflowAppDefinition[] }>('');
  return Array.isArray(data.apps) ? data.apps : [];
}

export async function getWorkflowAppBootstrap(slug: string): Promise<WorkflowAppBootstrapInfo> {
  const data = await requestJson<{ bootstrap: WorkflowAppBootstrapInfo }>(
    `/${encodeURIComponent(slug)}/bootstrap`,
  );
  return data.bootstrap;
}

export async function listWorkflowAppRuns(
  slug: string,
  options: { limit?: number; scope?: WorkflowAppQueueScope } = {},
): Promise<WorkflowAppRunRecord[]> {
  const limit = options.limit ?? 50;
  const scope = options.scope ?? 'team';
  const data = await requestJson<{ runs?: WorkflowAppRunRecord[] }>(
    `/${encodeURIComponent(slug)}/runs?limit=${encodeURIComponent(String(limit))}&scope=${encodeURIComponent(scope)}`,
  );
  return Array.isArray(data.runs) ? data.runs : [];
}

export async function submitWorkflowAppBatch(
  slug: string,
  input: CreateWorkflowAppBatchInput,
  sessionOwner?: WorkflowAppSessionOwner,
): Promise<{ batchId: string; runs: WorkflowAppRunRecord[] }> {
  return requestJson<{ batchId: string; runs: WorkflowAppRunRecord[] }>(`/${encodeURIComponent(slug)}/runs`, {
    method: 'POST',
    headers: sessionOwnerHeaders(sessionOwner),
    body: JSON.stringify(input),
  });
}

export async function changeDramaRun(
  runId: string,
  change: { title: string } | DramaReviewImageEdit,
  owner?: WorkflowAppSessionOwner,
): Promise<WorkflowAppRunRecord> {
  const action = 'title' in change ? 'rename' : 'review-image';
  const { run } = await requestJson<{ run: WorkflowAppRunRecord }>(
    '/drama-ad/runs/' + encodeURIComponent(runId) + '/' + action,
    { method: 'POST', headers: sessionOwnerHeaders(owner), body: JSON.stringify(change) },
  );
  return run;
}

export async function confirmWorkflowAppRun(
  slug: string,
  runId: string,
  feedback?: string,
  sessionOwner?: WorkflowAppSessionOwner,
  reviewVersions?: DramaReviewVersions,
): Promise<WorkflowAppRunRecord> {
  const data = await requestJson<{ run: WorkflowAppRunRecord }>(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/confirm`,
    {
      method: 'POST',
      headers: sessionOwnerHeaders(sessionOwner),
      body: JSON.stringify({ feedback: feedback?.trim() || undefined, reviewVersions }),
    },
  );
  return data.run;
}

export async function approveWorkflowAppRunsBatch(
  slug: string,
  runIds?: readonly string[],
  sessionOwner?: WorkflowAppSessionOwner,
  reviewVersions?: Record<string, DramaReviewVersions>,
): Promise<{ approvedCount: number; runs: WorkflowAppRunRecord[] }> {
  return requestJson<{ approvedCount: number; runs: WorkflowAppRunRecord[] }>(
    `/${encodeURIComponent(slug)}/runs/approve-batch`,
    {
      method: 'POST',
      headers: sessionOwnerHeaders(sessionOwner),
      body: JSON.stringify({ runIds: runIds?.length ? runIds : undefined, reviewVersions }),
    },
  );
}

export async function rerollWorkflowAppCast(
  slug: string,
  runId: string,
  adjustPrompt: string,
  version: number | undefined,
  sessionOwner?: WorkflowAppSessionOwner,
): Promise<WorkflowAppRunRecord> {
  const data = await requestJson<{ run: WorkflowAppRunRecord }>(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/reroll-cast`,
    {
      method: 'POST',
      headers: sessionOwnerHeaders(sessionOwner),
      body: JSON.stringify({ adjustPrompt: adjustPrompt.trim() || undefined, version, confirmed: true }),
    },
  );
  return data.run;
}

export async function rerollWorkflowAppShot(
  slug: string,
  runId: string,
  shotIndex: number,
  options?:
    | string
    | {
        readonly adjustPrompt?: string;
        readonly videoModel?: string;
        readonly retryAllFailed?: boolean;
        readonly expectedFailedClips?: readonly string[];
        readonly retrySplits?: readonly DramaRetrySplit[];
        readonly shotEdit?: DramaShotEdit;
      },
  sessionOwner?: WorkflowAppSessionOwner,
): Promise<WorkflowAppRunRecord> {
  const payload: Record<string, unknown> = {};
  if (typeof options === 'string') {
    if (options.trim()) payload.adjustPrompt = options.trim();
  } else if (options) {
    if (options.adjustPrompt?.trim()) payload.adjustPrompt = options.adjustPrompt.trim();
    if (options.videoModel?.trim()) payload.videoModel = options.videoModel.trim();
    if (options.retryAllFailed) payload.retryAllFailed = true;
    if (options.expectedFailedClips) payload.expectedFailedClips = options.expectedFailedClips;
    if (options.retrySplits) payload.retrySplits = options.retrySplits;
    if (options.shotEdit) payload.shotEdit = options.shotEdit;
  }
  const data = await requestJson<{ run: WorkflowAppRunRecord }>(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/shots/${encodeURIComponent(String(shotIndex))}/reroll`,
    {
      method: 'POST',
      headers: sessionOwnerHeaders(sessionOwner),
      body: JSON.stringify(payload),
    },
  );
  return data.run;
}

export async function recoverWorkflowAppClips(
  slug: string,
  runId: string,
  sessionOwner?: WorkflowAppSessionOwner,
): Promise<WorkflowAppRunRecord> {
  const data = await requestJson<{ run: WorkflowAppRunRecord }>(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/recover-clips`,
    { method: 'POST', headers: sessionOwnerHeaders(sessionOwner) },
  );
  return data.run;
}

export async function retryWorkflowAppStitch(
  slug: string,
  runId: string,
  sessionOwner?: WorkflowAppSessionOwner,
): Promise<WorkflowAppRunRecord> {
  const data = await requestJson<{ run: WorkflowAppRunRecord }>(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/retry-stitch`,
    {
      method: 'POST',
      headers: sessionOwnerHeaders(sessionOwner),
      body: JSON.stringify({}),
    },
  );
  return data.run;
}

export async function cancelWorkflowAppRun(
  slug: string,
  runId: string,
  sessionOwner?: WorkflowAppSessionOwner,
): Promise<WorkflowAppRunRecord> {
  const data = await requestJson<{ run: WorkflowAppRunRecord }>(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/cancel`,
    {
      method: 'POST',
      headers: sessionOwnerHeaders(sessionOwner),
      body: JSON.stringify({}),
    },
  );
  return data.run;
}

export function workflowArtifactDownloadUrl(slug: string, runId: string, slot: string, download = false): string {
  const base = workflowAppsApiPath(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(slot)}`,
  );
  return download ? `${base}?download=1` : base;
}

export function workflowExportZipUrl(slug: string, runId: string, include: readonly string[]): string {
  const base = workflowAppsApiPath(
    `/${encodeURIComponent(slug)}/runs/${encodeURIComponent(runId)}/export.zip`,
  );
  if (include.length === 0) return base;
  return `${base}?include=${encodeURIComponent(include.join(','))}`;
}

export { ScriptImportError, parseScriptFileLocally };

interface ImportedScript {
  title: string;
  script: string;
}

function scriptHeading(line: string) {
  if (line.length > 100) return null;
  const label = line.replace(/^#{1,6}\s+/, '').replace(/^【(.+)】$/, '$1').trim();
  const explicit = /^(?:(?:脚本|剧本|script)\s*[０-９\d一二三四五六七八九十百]+|第\s*[０-９\d一二三四五六七八九十百]+\s*篇)(?:[\s:：、.．—-]+(.*))?$/i.exec(label);
  if (explicit) return { family: 'script', title: explicit[1]?.trim() || label };

  // Client-supplied series titles often differ only in the final number.
  const numbered = /^([^:：。！？!?]+?)[０-９\d]+$/.exec(label);
  const stem = numbered?.[1].trim();
  if (!stem || stem.length < 2 || /(?:镜头|分镜|场景|画面|片段|段落|角色|scene|shot)$/i.test(stem)) return null;
  return { family: 'series-' + stem, title: line };
}

function splitImportedScripts(title: string, script: string): ImportedScript[] {
  const lines = script.split(/\r\n?|\n/);
  const first = scriptHeading(lines[0].trim());
  const drafts: ImportedScript[] = [];
  let start = 0;
  let heading = '';
  const flush = (end: number) => {
    const body = lines.slice(start, end).join('\n').trim();
    if (body) drafts.push({ title: heading || title + ' ' + (drafts.length + 1), script: body });
  };

  for (const [index, raw] of lines.entries()) {
    const line = raw.trim();
    const marker = first ? scriptHeading(line) : null;
    const isHeading = marker && marker.family === first?.family;
    if (!isHeading && !/^-{3,}$/.test(line)) continue;
    flush(index);
    heading = isHeading ? marker.title : '';
    start = index + 1;
  }
  flush(lines.length);
  // A lone title or stray separator is not evidence of a multi-script document.
  return drafts.length > 1 ? drafts : [{ title, script }];
}

export async function importScriptsLocally(file: File, untitled?: string): Promise<ImportedScript[]> {
  const { title, script } = await parseScriptFileLocally(file, untitled);
  return splitImportedScripts(title, script);
}

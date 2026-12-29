import { buildAssetUrl } from '@shared/asset-urls';
import type {
  InteractiveSharePublishRequest, InteractiveSharePublishResponse,
  InteractiveShareStatusResponse, InteractiveShareUnpublishResponse,
} from '@shared/interactive-share';
import type {
  InteractiveExportOptions, InteractiveExportSummary, InteractiveStoryDocument, InteractiveStorySummary,
  InteractiveTemplateMeta, MediaSwapReport, SimulationRequest, SimulationResult, StoryAspectRatio,
  StoryBatchGenerateRequest, StoryBatchGenerateResult, StoryCanvasLinkRequest, StoryCanvasLinkResult,
  StoryCanvasSyncRequest, StoryCanvasSyncResult, StoryMediaSnapshot, StoryNodeGenerateRequest,
  StoryNodeGenerateResult, StoryVideoRenderResult, ValidationReport,
} from '@shared/interactive-types';
import { api } from './client';
import { cloudSignal, isCloud } from './cloud';
import { apiFetch, apiUrl } from './transport';

export type StoryMutationResponse = { story: InteractiveStoryDocument; validation: ValidationReport };
type StoryList = { stories: InteractiveStorySummary[] };
type ImportOptions = { canvasId?: string; title?: string; aspectRatio?: StoryAspectRatio };
type CreateOptions = {
  mode: 'template' | 'blank' | 'script';
  templateId?: string;
  title?: string;
  aspectRatio?: StoryAspectRatio;
  scriptText?: string;
  sourceCanvasId?: string;
};

export class InteractiveExportBlockedError extends Error {
  readonly validation: ValidationReport;

  constructor(validation: ValidationReport, message = 'Export blocked by story validation') {
    super(message);
    this.name = 'InteractiveExportBlockedError';
    this.validation = validation;
  }
}

export function storyMediaUrl(projectId: string, path?: string, url?: string) {
  if (isCloud()) return api.getAssetFileUrl(projectId, { relativePath: path || '', url });
  return buildAssetUrl(projectId, { relativePath: path || '', url }, apiUrl());
}

function collection(projectId: string) {
  return `/projects/${encodeURIComponent(projectId)}/interactive`;
}

function item(projectId: string, storyId: string) {
  return `${collection(projectId)}/${encodeURIComponent(storyId)}`;
}

async function request(path: string, method: string, body?: unknown, signal?: AbortSignal) {
  const response = await apiFetch(path, {
    method,
    signal,
    ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
  });
  if (response.ok) return response;
  // fail-open: non-JSON error responses still surface the HTTP status below.
  const failure = await response.json().catch(() => null);
  const message = typeof failure?.error === 'string' ? failure.error
    : failure?.error?.message || failure?.message || `HTTP ${response.status}`;
  if (response.status === 422 && failure?.validation && (path.endsWith('/export') || path.endsWith('/share'))) {
    throw new InteractiveExportBlockedError(failure.validation, message);
  }
  throw new Error(message);
}

async function json<Result>(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<Result> {
  const scope = cloudSignal();
  const data = await (await request(path, method, body, signal)).json();
  scope?.throwIfAborted();
  return data;
}

function exportSummary(header: string | null): InteractiveExportSummary | null {
  if (!header) return null;
  try {
    const text = header.startsWith('{') ? header : header.startsWith('%') ? decodeURIComponent(header)
      : new TextDecoder().decode(Uint8Array.from(atob(header), char => char.charCodeAt(0)));
    const summary = JSON.parse(text);
    return summary?.validation && Array.isArray(summary.validation.issues) ? summary : null;
  } catch {
    // fail-open: the optional summary header must not prevent downloading a valid export.
    return null;
  }
}

function attachmentName(header: string, fallback: string) {
  const encoded = /filename\*=UTF-8''([^;]+)/i.exec(header)?.[1];
  let name = /filename="?([^";]+)/i.exec(header)?.[1] || fallback;
  if (encoded) {
    try {
      name = decodeURIComponent(encoded);
    } catch {
      return fallback;
    }
  }
  return name.split(/[\\/]/).pop() || fallback;
}

export function renderInteractiveVideos(projectId: string, storyId: string, opts: {
  nodeIds?: string[]; force?: boolean;
} = {}): Promise<StoryVideoRenderResult> {
  return json(`${item(projectId, storyId)}/render-videos`, 'POST', opts);
}

export function importInteractiveManifest(projectId: string, input: {
  manifest: unknown; title?: string; previewDurationCapMs?: number;
}): Promise<StoryMutationResponse> {
  return json(`${collection(projectId)}/import-manifest`, 'POST', input);
}

export function generateNodeMedia(
  projectId: string,
  storyId: string,
  req: StoryNodeGenerateRequest,
  signal?: AbortSignal,
): Promise<StoryNodeGenerateResult> {
  return json(`${item(projectId, storyId)}/generate-node`, 'POST', req, signal);
}

export function batchGenerateMedia(
  projectId: string,
  storyId: string,
  req: StoryBatchGenerateRequest,
  signal?: AbortSignal,
): Promise<StoryBatchGenerateResult> {
  return json(`${item(projectId, storyId)}/generate-batch`, 'POST', req, signal);
}

export function linkNodeToCanvas(projectId: string, storyId: string, req: StoryCanvasLinkRequest): Promise<StoryCanvasLinkResult> {
  return json(`${item(projectId, storyId)}/canvas-link`, 'POST', req);
}

export function syncNodeFromCanvas(projectId: string, storyId: string, req: StoryCanvasSyncRequest): Promise<StoryCanvasSyncResult> {
  return json(`${item(projectId, storyId)}/canvas-sync`, 'POST', req);
}

export const interactiveApi = {
  async release(storyId: string) {
    const { url } = await json<{ url: string }>('/interactive/' + encodeURIComponent(storyId) + '/releases', 'POST', {});
    const preview = new URL(url);
    if (preview.protocol !== 'https:' || preview.hostname === window.location.hostname) throw new Error('Invalid preview origin');
    return preview.href;
  },
  generateNodeMedia,
  batchGenerateMedia,
  linkNodeToCanvas,
  syncNodeFromCanvas,
  renderInteractiveVideos,
  importInteractiveManifest,
  listTemplates: (opts?: { locale?: string; refresh?: boolean }) => {
    const params = new URLSearchParams();
    if (opts?.locale) params.set('locale', opts.locale);
    if (opts?.refresh) params.set('refresh', '1');
    const query = params.toString();
    return json<{ templates: InteractiveTemplateMeta[]; syncError?: string | null }>(
      `/interactive/templates${query ? `?${query}` : ''}`,
    );
  },
  listAllStories: () => json<StoryList>('/interactive/stories'),
  listProjectStories: (projectId: string) => json<StoryList>(collection(projectId)),
  createStory: (projectId: string, body: CreateOptions) => json<StoryMutationResponse>(collection(projectId), 'POST', body),
  importFromCanvas: (projectId: string, body: ImportOptions = {}) =>
    json<StoryMutationResponse & { importedNodes: number }>(`${collection(projectId)}/import-canvas`, 'POST', body),
  getStory: (projectId: string, storyId: string) => json<StoryMutationResponse>(item(projectId, storyId)),
  saveStory: (projectId: string, storyId: string, story: InteractiveStoryDocument) =>
    json<StoryMutationResponse>(item(projectId, storyId), 'PUT', { story }),
  deleteStory: (projectId: string, storyId: string) => json<{ ok: true }>(item(projectId, storyId), 'DELETE'),
  swapNodeMedia: (projectId: string, storyId: string, nodeId: string, media: StoryMediaSnapshot) =>
    json<StoryMutationResponse & { report: MediaSwapReport }>(`${item(projectId, storyId)}/swap-media`, 'POST', { nodeId, media }),
  revertNodeMedia: (projectId: string, storyId: string, nodeId: string) =>
    json<StoryMutationResponse & { reverted: boolean }>(`${item(projectId, storyId)}/revert-media`, 'POST', { nodeId }),
  fixNodeTiming: (projectId: string, storyId: string, nodeId: string) =>
    json<StoryMutationResponse & { fixedCount: number }>(`${item(projectId, storyId)}/fix-timing`, 'POST', { nodeId }),
  validateStory: (projectId: string, storyId: string, opts: { strictMedia?: boolean; maxStatesBudget?: number } = {}) =>
    json<{ validation: ValidationReport }>(`${item(projectId, storyId)}/validate`, 'POST', opts),
  simulateStory: (projectId: string, storyId: string, req: SimulationRequest = {}) =>
    json<{ simulation: SimulationResult }>(`${item(projectId, storyId)}/simulate`, 'POST', req),
  async exportStory(projectId: string, storyId: string, opts: InteractiveExportOptions) {
    const response = await request(`${item(projectId, storyId)}/export`, 'POST', opts);
    const summary = exportSummary(response.headers.get('X-Interactive-Export-Summary'));
    const filename = attachmentName(response.headers.get('Content-Disposition') || '', summary?.filename || `${storyId}.${opts.format}`);
    return { blob: await response.blob(), filename, summary };
  },
  getShareStatus: (projectId: string, storyId: string, opts?: { refresh?: boolean }) =>
    json<InteractiveShareStatusResponse>(`${item(projectId, storyId)}/share${opts?.refresh ? '?refresh=1' : ''}`),
  publishShare: (projectId: string, storyId: string, req: InteractiveSharePublishRequest = {}) =>
    json<InteractiveSharePublishResponse>(`${item(projectId, storyId)}/share`, 'POST', req),
  unpublishShare: (projectId: string, storyId: string) =>
    json<InteractiveShareUnpublishResponse>(`${item(projectId, storyId)}/share`, 'DELETE'),
};

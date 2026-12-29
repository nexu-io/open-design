import type {
  AdaptAnalysis,
  AdaptDraft,
  AdaptLookupResult,
  AdaptSessionDetail,
  AdaptSessionSummary,
  AdaptSuggestion,
  AdaptWorkflowResult,
  RemakeCastMember,
  RemakeLibraryItem,
  RemakeLibraryKind,
} from '@shared/remake-types';
import type { Locale } from '../i18n/locale';
import { ApiError, apiRequest, uploadBlobDirect } from './client';
import { extractApiErrorMessage } from './apiError';
import { cloudScope, cloudSignal, isCloud } from './cloud';
import { AdaptJobError, draftTracker, pollCloudResult, type Submission } from './cloudJobs';
import { apiFetch } from './transport';
import { detectClientSurface, getTrackingRequestHeaders, shouldSuppressServerTracking } from '../tracking/tracert';

export interface AnalyzeReferenceOptions {
  locale?: Locale;
  /** Reports the multipart upload fraction (0–1) while the request body is sent. */
  onUploadProgress?: (fraction: number) => void;
}

export interface GenerateRemakeCastInput {
  description: string;
  name?: string;
  aspectRatio?: string;
  styleHint?: string;
  imageModel?: string;
}

export interface GenerateRemakeCastResult {
  member: RemakeCastMember;
  item: RemakeLibraryItem;
  modelUsed: string;
}

export interface AnalyzeReferenceRequest {
  previewId?: string;
  videoFile?: File;
  sampleId?: string;
  videoUrl?: string;
  storyText?: string;
  title?: string;
  startSec?: number;
  endSec?: number;
  aspectRatio?: '9:16' | '16:9' | '1:1';
  /** SHA-256 of `videoFile`, so the server can recognise a source it already broke down. */
  fileHash?: string;
  /** Break the source down again even when an identical one is already stored. */
  force?: boolean;
}

export interface AnalyzeReferenceResult {
  analysis: AdaptAnalysis;
  /** True when the server returned a stored breakdown instead of running a new one. */
  reused: boolean;
}

export interface AdaptLinkPreview {
  id: string;
  title: string;
  durationSec: number;
  cover?: string;
}

export interface AdaptLookupRequest {
  videoUrl?: string;
  sampleId?: string;
  storyText?: string;
  fileHash?: string;
  startSec?: number;
  endSec?: number;
}

export interface DraftAdaptScriptRequest {
  directorPass?: boolean;
  videoModelMode?: 'auto' | 'fixed';
  analysisId: string;
  videoModel?: string;
  suggestionId?: string;
  useCustomOnly?: boolean;
  customDirection?: string;
  targetStyle?: string;
  shotCount?: number | 'auto';
  aspectRatio?: '9:16' | '16:9' | '1:1';
}

export interface RegenerateSuggestionsRequest {
  excludeTitles?: string[];
  preferenceHint?: string;
}

export type AdaptAudioSyncMode = 'native' | 'tts';

export interface BuildAdaptWorkflowRequest {
  videoModelMode?: 'auto' | 'fixed';
  autoFilmReview?: boolean;
  autoRetake?: boolean;
  directVideo?: boolean;
  analysisId: string;
  /** The adaptation this build belongs to; a build never touches the source's other adaptations. */
  runId?: string;
  suggestionId?: string;
  customDirection?: string;
  targetStyle?: string;
  shotCount?: number;
  aspectRatio?: '9:16' | '16:9' | '1:1';
  imageModel?: string;
  videoModel?: string;
  audioModel?: string;
  audioSyncMode?: AdaptAudioSyncMode;
  burnSubtitles?: boolean;
  draft?: AdaptDraft;
}

export interface RemakeLibraryResult {
  items: RemakeLibraryItem[];
  total: number;
}

function parseBody(text: string): unknown {
  if (!text) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

function toApiError(status: number, parsed: unknown): ApiError {
  return new ApiError(extractApiErrorMessage(parsed, status), status, parsed);
}

function remakeTrackingHeaders(): Record<string, string> {
  const surface = detectClientSurface();
  const suppressTracking = shouldSuppressServerTracking();
  return {
    ...(surface === 'desktop' ? { 'X-OpenTV-Surface': 'desktop' } : {}),
    ...(suppressTracking ? { 'X-OpenTV-DNT': '1' } : getTrackingRequestHeaders()),
  };
}

function cloudDraft(analysisId: string, from: string | null) {
  const scope = cloudScope();
  if (scope) return draftTracker(apiRequest, scope.id, analysisId, from, scope.controller.signal);
}

async function request<T>(url: string, init?: RequestInit, tracker?: ReturnType<typeof cloudDraft>): Promise<T> {
  const signal = cloudSignal();
  const res = await apiFetch(url, {
    ...init,
    headers: {
      ...(init?.body instanceof FormData || !init?.body ? {} : { 'Content-Type': 'application/json' }),
      ...remakeTrackingHeaders(),
      ...(init?.headers ?? {}),
    },
  });
  const parsed = parseBody(await res.text());
  signal?.throwIfAborted();
  if (res.status === 202 && signal) {
    const job = parsed as Submission;
    if (tracker) {
      const accepted = tracker.accept<T>(job);
      if (!accepted) throw new Error('Invalid draft job');
      return accepted;
    }
    return pollCloudResult<T>(apiRequest, job, signal);
  }
  if (!res.ok) throw toApiError(res.status, parsed);
  return parsed as T;
}

function postJson<T>(url: string, body: unknown, method: 'POST' | 'PATCH' = 'POST'): Promise<T> {
  return request<T>(url, { method, body: JSON.stringify(body ?? {}) });
}

/** fetch() cannot report request-body progress, so large video uploads go through XHR. */
function uploadForm<T>(url: string, form: FormData, onProgress?: (fraction: number) => void): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    for (const [key, value] of Object.entries(remakeTrackingHeaders())) {
      xhr.setRequestHeader(key, value);
    }
    xhr.upload.onprogress = (evt) => {
      if (evt.lengthComputable && evt.total > 0) onProgress?.(evt.loaded / evt.total);
    };
    xhr.onload = () => {
      const parsed = parseBody(xhr.responseText);
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve(parsed as T);
      } else {
        reject(toApiError(xhr.status, parsed));
      }
    };
    xhr.onerror = () => reject(new ApiError('Network error', 0));
    xhr.onabort = () => reject(new ApiError('Upload aborted', 0));
    xhr.send(form);
  });
}

function compact<T extends Record<string, unknown>>(value: T): Partial<T> {
  const out: Partial<T> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (entry === undefined || entry === '') continue;
    (out as Record<string, unknown>)[key] = entry;
  }
  return out;
}

const adaptBase = '/api/remake/adapt';

export const remakeApi = {
  resumeDraft(analysisId: string, from: string | null) {
    return cloudDraft(analysisId, from)?.resume<{ draft: AdaptDraft }>()?.then(({ draft }) => draft.runId);
  },

  async listLibrary(
    params: { kind?: RemakeLibraryKind; q?: string } = {},
    signal?: AbortSignal,
  ): Promise<RemakeLibraryResult> {
    const query = new URLSearchParams();
    if (params.kind) query.set('kind', params.kind);
    if (params.q?.trim()) query.set('q', params.q.trim());
    const suffix = query.toString();
    const data = await request<Partial<RemakeLibraryResult>>(
      `/api/remake/library${suffix ? `?${suffix}` : ''}`,
      { signal },
    );
    const items = data.items ?? [];
    return { items, total: data.total ?? items.length };
  },

  generateCast(input: GenerateRemakeCastInput): Promise<GenerateRemakeCastResult> {
    return postJson<GenerateRemakeCastResult>('/api/remake/cast/generate', compact({ ...input }));
  },

  platformImport: (signal: AbortSignal) =>
    request<{ platformImport?: boolean }>('/api/remake/capabilities', { signal }),

  async listAdaptSessions(): Promise<AdaptSessionSummary[]> {
    const data = await request<{ sessions: AdaptSessionSummary[] }>('/api/remake/adapt/sessions');
    return data.sessions ?? [];
  },

  /** Without `runId` the server opens the most recently updated adaptation of this source. */
  async getAdaptSession(analysisId: string, runId?: string): Promise<AdaptSessionDetail> {
    const query = runId ? `?runId=${encodeURIComponent(runId)}` : '';
    const data = await request<AdaptSessionDetail>(
      `/api/remake/adapt/${encodeURIComponent(analysisId)}${query}`,
    );
    return { ...data, runs: data.runs ?? [], activeRunId: data.activeRunId ?? null };
  },

  previewAdaptLink: (videoUrl: string, signal: AbortSignal) =>
    apiRequest<AdaptLinkPreview>(adaptBase + '/link-preview', {
      method: 'POST', body: JSON.stringify({ videoUrl }), signal,
    }),
  releaseAdaptLink: (id: string) =>
    apiRequest<void>(adaptBase + '/link-preview/' + encodeURIComponent(id), { method: 'DELETE' }),

  async lookupAdaptSource(input: AdaptLookupRequest, signal?: AbortSignal): Promise<AdaptLookupResult> {
    const data = await request<AdaptLookupResult>(adaptBase + '/lookup', {
      method: 'POST',
      body: JSON.stringify(compact({ ...input })),
      signal,
    });
    return { match: data.match ?? null };
  },

  async saveAdaptDraft(analysisId: string, draft: AdaptDraft): Promise<AdaptDraft> {
    const data = await postJson<{ draft: AdaptDraft }>(
      `/api/remake/adapt/${encodeURIComponent(analysisId)}/draft`,
      draft as unknown as Record<string, unknown>,
      'PATCH',
    );
    return data.draft;
  },

  async duplicateAdaptRun(analysisId: string, runId: string): Promise<AdaptDraft> {
    const data = await postJson<{ draft: AdaptDraft }>(
      `/api/remake/adapt/${encodeURIComponent(analysisId)}/runs/${encodeURIComponent(runId)}/duplicate`,
      {},
    );
    return data.draft;
  },

  async analyzeReference(
    input: AnalyzeReferenceRequest,
    options?: AnalyzeReferenceOptions,
  ): Promise<AnalyzeReferenceResult> {
    if (input.videoFile && isCloud()) {
      const { videoFile, fileHash: _hash, ...fields } = input;
      const { blobSha256 } = await uploadBlobDirect(videoFile);
      const title = fields.title?.trim() || videoFile.name.split(/[\\/]/).pop()?.replace(/[\x00-\x1f]/g, '').trim().slice(0, 256);
      return postJson('/remake/adapt/analyze', { ...fields, title: title || undefined, blobSha256, locale: options?.locale });
    }
    if (input.videoFile) {
      const form = new FormData();
      form.append('video', input.videoFile);
      if (input.title) form.append('title', input.title);
      if (input.startSec !== undefined) form.append('startSec', String(input.startSec));
      if (input.endSec !== undefined) form.append('endSec', String(input.endSec));
      if (input.aspectRatio) form.append('aspectRatio', input.aspectRatio);
      if (input.fileHash) form.append('fileHash', input.fileHash);
      if (input.force) form.append('force', 'true');
      const data = await uploadForm<{ analysis: AdaptAnalysis; reused?: boolean }>(
        '/api/remake/adapt/analyze',
        form,
        options?.onUploadProgress,
      );
      return { analysis: data.analysis, reused: Boolean(data.reused) };
    }
    const { videoFile: _unused, force, ...rest } = input;
    const data = await postJson<{ analysis: AdaptAnalysis; reused?: boolean }>(
      '/api/remake/adapt/analyze',
      compact({ ...rest, force: force || undefined, locale: isCloud() && input.videoUrl ? options?.locale : undefined }),
    );
    return { analysis: data.analysis, reused: Boolean(data.reused) };
  },

  async regenerateAdaptSuggestions(
    analysisId: string,
    input: RegenerateSuggestionsRequest = {},
  ): Promise<{ suggestions: AdaptSuggestion[]; modelUsed: string }> {
    return postJson<{ suggestions: AdaptSuggestion[]; modelUsed: string }>(
      `/api/remake/adapt/${encodeURIComponent(analysisId)}/regenerate-suggestions`,
      compact(input as Record<string, unknown>),
    );
  },

  async draftAdaptScript(input: DraftAdaptScriptRequest): Promise<AdaptDraft> {
    const tracker = isCloud() ? cloudDraft(input.analysisId, new URL(window.location.href).searchParams.get('run')) : undefined;
    const data = await (tracker?.resume<{ draft: AdaptDraft }>() ?? request<{ draft: AdaptDraft }>(
      '/api/remake/adapt/draft-script',
      { method: 'POST', body: JSON.stringify(compact(input as unknown as Record<string, unknown>)) },
      tracker,
    ));
    return data.draft;
  },

  async replanAdaptDraft(input: { analysisId: string; runId: string; videoModel: string; draft: AdaptDraft }) {
    const data = await postJson<{ draft: AdaptDraft }>('/api/remake/adapt/replan', input);
    return data.draft;
  },

  async uploadAdaptCastImage(analysisId: string, file: File): Promise<{ photoUrl: string }> {
    if (isCloud()) {
      const { blobSha256 } = await uploadBlobDirect(file);
      return postJson(`/remake/adapt/${encodeURIComponent(analysisId)}/upload-cast`, { blobSha256 });
    }
    const form = new FormData();
    form.append('file', file);
    return uploadForm<{ photoUrl: string }>(
      `/api/remake/adapt/${encodeURIComponent(analysisId)}/upload-cast`,
      form,
    );
  },

  async reviseAdaptShot(input: { analysisId: string; runId: string; index: number; note?: string }) {
    const result = await postJson<{ proposal: { summary: string; action: string; prompt: string } }>(
      '/api/remake/adapt/revise-shot', compact(input),
    );
    return result.proposal;
  },

  async buildAdaptWorkflow(input: BuildAdaptWorkflowRequest): Promise<AdaptWorkflowResult> {
    const data = await postJson<{ workflow: AdaptWorkflowResult }>(
      '/api/remake/adapt/build-workflow',
      compact(input as unknown as Record<string, unknown>),
    );
    return data.workflow;
  },
};

export function remakeErrorCode(err: unknown): string | null {
  if (!(err instanceof ApiError) || typeof err.body !== 'object' || err.body === null) return null;
  const code = (err.body as { code?: unknown }).code;
  return typeof code === 'string' ? code : null;
}

/**
 * Server messages are English only. `codeMessages` maps the stable error codes to
 * localized copy (plus a `network` entry for requests that never reached the server).
 */
const GENERIC_JOB_FAILED_RE = /^job failed\.?$/i;

export function remakeErrorMessage(
  err: unknown,
  fallback: string,
  codeMessages?: Readonly<Record<string, string>>,
): string {
  const code = remakeErrorCode(err);
  if (code && codeMessages && Object.hasOwn(codeMessages, code)) return codeMessages[code];
  if (err instanceof AdaptJobError) return codeMessages?.GENERATION_FAILED ?? fallback;
  const unreachable = (err instanceof ApiError && err.status === 0) || err instanceof TypeError;
  if (unreachable) return codeMessages?.network ?? fallback;
  if (err instanceof Error && err.message && !GENERIC_JOB_FAILED_RE.test(err.message.trim())) {
    return err.message;
  }
  return fallback;
}

export function formatCopy(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, key: string) =>
    key in values ? String(values[key]) : match,
  );
}

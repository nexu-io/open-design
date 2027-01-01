import type { DesignProjectDetail, DesignVersion } from '../../../shared/design-project';
import type { EmbedImageTarget } from '../../../shared/scenario-content';
import {
  parseScenarioError,
  type IterationOutput,
  type PoolItem,
  type PoolRef,
  type ScenarioBundleReceipt,
  type ScenarioCommand,
  type ScenarioRun,
  type ScenarioRunSummary,
  type ScenarioStepState,
  type StepIteration,
} from '../../../shared/scenario-runs';
import type { ScenarioDefinition, ScenarioId, scenarioCategories, socialPlatforms } from '../../../shared/scenarios';
import { getPrivateCacheEpoch, getPrivateStorageEpoch, isCurrentPrivateStorageEpoch, subscribePrivateCacheInvalidation, waitForPrivateOwnerVerification } from '../motion/swrCache';
import { isClientCacheEnabled } from '../utils/clientCacheMode';
import { getCachedCloudDisklessMode, isKnownCloudGuest, setCloudAuthHint } from '../utils/cloudRuntime';
import { studioApiFetch } from '../utils/studioApiFetch';
import storeFieldAliases from './storeFieldAliases.json';

export type ScenarioListArgs = { scenarioId?: ScenarioId; includeArchived?: boolean; offset?: number; limit?: number };
export type ScenarioListResult = { runs: ScenarioRunSummary[]; nextOffset: number | null };

const SCENARIO_LIST_CACHE_TTL_MS = 20_000;
const MOTION_API_BASE = '/motion-api';
let scenarioListGeneration = 0;
const scenarioListCache = new Map<string, { value: ScenarioListResult; expiresAt: number }>();
const inflightScenarioLists = new Map<string, Promise<ScenarioListResult>>();

function scenarioListKey(args: ScenarioListArgs = {}): string {
  return JSON.stringify([
    args.scenarioId ?? 'all',
    Boolean(args.includeArchived),
    args.offset ?? 0,
    args.limit ?? 6,
  ]);
}

export function clearScenarioListCache(): void {
  scenarioListGeneration++;
  scenarioListCache.clear();
  inflightScenarioLists.clear();
}

subscribePrivateCacheInvalidation(clearScenarioListCache);

export function peekCachedScenarioList(args: ScenarioListArgs = {}): ScenarioListResult | undefined {
  if (!isClientCacheEnabled()) return undefined;
  const cached = scenarioListCache.get(scenarioListKey(args));
  return cached && cached.expiresAt > Date.now() ? cached.value : undefined;
}

export function prefetchScenarioHub(): void {
  if (!isClientCacheEnabled() || isKnownCloudGuest()) return;
  const cached = scenarioListCache.get(scenarioListKey({ offset: 0, limit: 6 }));
  if (cached && cached.expiresAt > Date.now()) return;
  void scenarioClient.list({ offset: 0, limit: 6 }).catch(() => {});
}

export class ScenarioApiError extends Error {
  readonly code: string;
  readonly status?: number;
  readonly applied?: boolean | 'unknown';
  constructor(code: string, message: string, applied?: boolean | 'unknown', status?: number) {
    super(message);
    this.code = code;
    this.status = status;
    this.applied = applied;
  }
}

export async function scenarioRequest<T>(command: ScenarioCommand, args: Record<string, unknown> = {}): Promise<T> {
  if (command !== 'catalog' && command !== 'list' && command !== 'get') {
    clearScenarioListCache();
  }
  // A balance refresh invalidates reads. A submitted write still belongs to its original workspace.
  const accountEpoch = getPrivateCacheEpoch();
  const writeEpoch = typeof args.requestId === 'string' ? getPrivateStorageEpoch() : null;
  if (writeEpoch !== null && !isCurrentPrivateStorageEpoch(writeEpoch)) {
    throw new DOMException('The active workspace changed.', 'AbortError');
  }
  const response = await fetch(`${MOTION_API_BASE}/phase1/call`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'openmotion_assets_use',
      arguments: {
        action: 'scenario',
        scenario: { command, ...args },
      },
    }),
  });
  let payload: Record<string, unknown> | null = null;
  try {
    payload = (await response.json()) as Record<string, unknown>;
  } catch {
    payload = null;
  }
  if (writeEpoch !== null) await waitForPrivateOwnerVerification(writeEpoch);
  const current = writeEpoch !== null ? isCurrentPrivateStorageEpoch(writeEpoch) : accountEpoch === getPrivateCacheEpoch();
  if (!current) throw new DOMException('The active workspace changed.', 'AbortError');
  if (!response.ok) {
    if (response.status === 401 && getCachedCloudDisklessMode()) {
      setCloudAuthHint('guest');
    }
    const rawError = typeof payload?.error === 'string'
      ? payload.error
      : `Scenario request failed (${response.status})`;
    const parsed = parseScenarioError(rawError);
    const code = parsed.code !== 'SCENARIO_ERROR'
      ? parsed.code
      : typeof payload?.code === 'string' && payload.code
        ? payload.code
        : 'SCENARIO_ERROR';
    const applied = payload?.applied === true || payload?.applied === false || payload?.applied === 'unknown'
      ? payload.applied
      : undefined;
    throw new ScenarioApiError(code, parsed.message, applied, response.status);
  }
  return payload as T;
}

export const scenarioClient = {
  catalog: () =>
    scenarioRequest<{
      scenarios: readonly ScenarioDefinition[];
      categories: typeof scenarioCategories;
      platforms: typeof socialPlatforms;
    }>('catalog'),

  list: (args: ScenarioListArgs = {}) => {
    const key = scenarioListKey(args);
    if (isClientCacheEnabled()) {
      const cached = scenarioListCache.get(key);
      if (cached && cached.expiresAt > Date.now()) {
        return Promise.resolve(cached.value);
      }
    }
    const existing = inflightScenarioLists.get(key);
    if (existing) return existing;

    const gen = scenarioListGeneration;
    const run = scenarioRequest<ScenarioListResult>('list', args).then(result => {
      if (isClientCacheEnabled() && gen === scenarioListGeneration) {
        scenarioListCache.set(key, { value: result, expiresAt: Date.now() + SCENARIO_LIST_CACHE_TTL_MS });
      }
      return result;
    });
    inflightScenarioLists.set(key, run);
    return run.finally(() => {
      if (inflightScenarioLists.get(key) === run) inflightScenarioLists.delete(key);
    });
  },

  get: (runId: string) =>
    scenarioRequest<{ run: ScenarioRun }>('get', { runId }),

  create: (args: { requestId: string; scenarioId: ScenarioId; title?: string; brief?: Record<string, string | string[]>; locale?: string }) =>
    scenarioRequest<{ run: ScenarioRun }>('create', args),

  updateRun: (args: { runId: string; expectedRevision: number; requestId: string; changes: { title?: string; archived?: boolean; activeStepId?: string } }) =>
    scenarioRequest<{ run: ScenarioRun }>('update_run', args),

  updateBrief: (args: { runId: string; expectedRevision: number; requestId: string; brief: Record<string, string | string[]> }) =>
    scenarioRequest<{ run: ScenarioRun }>('update_brief', args),

  updateStep: (args: {
    runId: string;
    expectedRevision: number;
    requestId: string;
    stepId: string;
    status?: ScenarioStepState['status'];
    draft?: Record<string, unknown>;
    bindings?: Record<string, string[]>;
    activeIterationId?: string | null;
    iterationNote?: { iterationId: string; note: string };
  }) =>
    scenarioRequest<{ run: ScenarioRun }>('update_step', args),

  addPool: (args: {
    runId: string;
    expectedRevision: number;
    requestId: string;
    items: { ref: PoolRef; label?: string; tags?: string[]; stepId?: string | null; source: PoolItem['source'] }[];
  }) =>
    scenarioRequest<{ run: ScenarioRun; poolItemIds: string[] }>('add_pool', args),

  updatePool: (args: {
    runId: string;
    expectedRevision: number;
    requestId: string;
    poolItemId: string;
    changes: { label?: string; tags?: string[]; pinned?: boolean };
  }) =>
    scenarioRequest<{ run: ScenarioRun }>('update_pool', args),

  removePool: (args: { runId: string; expectedRevision: number; requestId: string; poolItemId: string }) =>
    scenarioRequest<{ run: ScenarioRun }>('remove_pool', args),

  addIteration: (args: {
    runId: string;
    expectedRevision: number;
    requestId: string;
    stepId: string;
    iteration: {
      source: StepIteration['source'];
      prompt?: string;
      settings?: Record<string, unknown>;
      inputs?: string[];
      outputs?: IterationOutput[];
      note?: string;
    };
  }) =>
    scenarioRequest<{ run: ScenarioRun; iteration: StepIteration }>('add_iteration', args),

  generate: (args: {
    runId: string;
    expectedRevision: number;
    requestId: string;
    stepId: string;
    modality: 'image' | 'video' | 'audio';
    model: string;
    mode?: 'text-to-image' | 'text-to-video' | 'text-to-audio' | 'text-to-speech';
    prompt: string;
    parameters?: Record<string, unknown>;
    referencePoolItemIds?: string[];
    scene?: string;
    locale?: string;
  }) =>
    scenarioRequest<{ run: ScenarioRun; job: Record<string, unknown>; iteration: StepIteration }>('generate', args),

  sync: (runId: string) =>
    scenarioRequest<{ run: ScenarioRun }>('sync', { runId }),

  cancel: (args: { runId: string; expectedRevision: number; requestId: string; stepId: string; iterationId: string }) =>
    scenarioRequest<{ run: ScenarioRun; job: Record<string, unknown> }>('cancel', args),

  promote: (args: { runId: string; expectedRevision: number; requestId: string; stepId: string; iterationId: string }) =>
    scenarioRequest<{ run: ScenarioRun }>('promote', args),

  createPage: (args: {
    runId: string;
    expectedRevision: number;
    requestId: string;
    stepId: string;
    mode: 'starter' | 'template' | 'blank';
    templateId?: string;
    title?: string;
  }) =>
    scenarioRequest<{ run: ScenarioRun; project: DesignProjectDetail }>('create_page', args),

  embedImage: (args: {
    runId: string;
    expectedRevision: number;
    requestId: string;
    stepId: string;
    designProjectId: string;
    expectedDesignRevision: string;
    poolItemId: string;
    target: EmbedImageTarget;
    alt?: string;
  }) =>
    scenarioRequest<{ run: ScenarioRun; project: DesignProjectDetail; version: DesignVersion; path: string }>('embed_image', args),

  linkDesign: (args: { runId: string; expectedRevision: number; requestId: string; stepId: string; designProjectId: string }) =>
    scenarioRequest<{ run: ScenarioRun; project: DesignProjectDetail }>('link_design', args),

  createMotion: (args: {
    runId: string;
    expectedRevision: number;
    requestId: string;
    stepId: string;
    projectType: 'template' | 'natural_language';
    templateId?: string;
    title: string;
    requirements?: string;
    poolItemIds?: string[];
  }) =>
    scenarioRequest<{ run: ScenarioRun; project: { projectId: string; sessionId: string | null; previewUrl: string } }>('create_motion', args),

  linkMotion: (args: { runId: string; expectedRevision: number; requestId: string; stepId: string; projectId: string }) =>
    scenarioRequest<{ run: ScenarioRun }>('link_motion', args),

  export: (args: {
    runId: string;
    requestId: string;
    locale?: string;
    stepIds?: string[];
    poolItemIds?: string[];
    activeOnly?: boolean;
    includeStandaloneHtml?: boolean;
    includeMotionSource?: boolean;
  }) =>
    scenarioRequest<{ bundle: ScenarioBundleReceipt }>('export', args),
};

export type SignedBundleDownloadLink = {
  bundleId: string;
  runId: string;
  filename: string;
  bytes: number;
  signedDownloadUrl: string;
  expiresAt: number;
  ttlSeconds: number;
  delivery: 'signed-local' | 'signed-cloud' | 'presigned-storage';
};

export async function requestBundleDownloadLink(bundleId: string, runId?: string): Promise<SignedBundleDownloadLink> {
  const response = await studioApiFetch(`${MOTION_API_BASE}/scenarios/bundles/${encodeURIComponent(bundleId)}/download-link`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(runId ? { runId } : {}),
  });
  // fail-open: Non-JSON error body is treated as null so HTTP status error is returned.
  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok || !payload || typeof payload.signedDownloadUrl !== 'string') {
    const code = typeof payload?.error === 'string' ? payload.error : `HTTP_${response.status}`;
    throw new ScenarioApiError(code, code, undefined, response.status);
  }
  return payload as unknown as SignedBundleDownloadLink;
}

export async function verifyBundleDownloadLink(signedDownloadUrl: string): Promise<'ok' | 'expired'> {
  if (!signedDownloadUrl.startsWith('/')) return 'ok';
  const headRes = await studioApiFetch(signedDownloadUrl, { method: 'HEAD' });
  if (headRes.status === 410 || headRes.status === 403) return 'expired';
  if (!headRes.ok) {
    throw new ScenarioApiError(`HTTP_${headRes.status}`, `Download verification failed (${headRes.status})`, undefined, headRes.status);
  }
  return 'ok';
}

export type ScenarioAgentChatSnapshot = {
  id: string;
  state: 'idle' | 'running' | 'waiting' | 'failed' | 'cancelled';
  messages?: Array<{
    attachments?: Array<{ kind?: string; runId?: string }>;
  }>;
};

export async function readScenarioAgentChat(chatId: string): Promise<{ conversation: ScenarioAgentChatSnapshot }> {
  const response = await studioApiFetch(`${MOTION_API_BASE}/super-agent/chats/${encodeURIComponent(chatId)}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  // fail-open: Non-JSON error body is treated as null so HTTP status error is returned.
  const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
  if (!response.ok || !payload || typeof payload.conversation !== 'object' || !payload.conversation) {
    const code = typeof payload?.error === 'string' ? payload.error : `HTTP_${response.status}`;
    throw new ScenarioApiError(code, code, undefined, response.status);
  }
  return payload as unknown as { conversation: ScenarioAgentChatSnapshot };
}

/** Parses pasted product copy, reviews, or JSON into brief fields without fabricating facts. */
export function parsePastedStoreData(raw: string): Record<string, string> {
  const trimmed = raw.trim();
  if (!trimmed) return {};
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>;
      const patch: Record<string, string> = {};
      const str = (keys: readonly string[]) => {
        for (const k of keys) {
          const v = obj[k];
          if (typeof v === 'string' && v.trim()) return v.trim();
          if (typeof v === 'number' && Number.isFinite(v)) return String(v);
        }
        return undefined;
      };
      const name = str(storeFieldAliases.productName);
      const desc = str(storeFieldAliases.idea);
      const sale = str(storeFieldAliases.salePrice);
      const orig = str(storeFieldAliases.originalPrice);
      const url = str(storeFieldAliases.pageUrl);
      const rawReviews = obj.reviews ?? obj.buyerReviews ?? obj.reviewPainPoints;
      if (name) patch.productName = name.slice(0, 120);
      if (desc) patch.idea = desc.slice(0, 1200);
      if (sale) patch.salePrice = sale.slice(0, 40);
      if (orig) patch.originalPrice = orig.slice(0, 40);
      if (url && /^https?:\/\//i.test(url)) patch.pageUrl = url.slice(0, 2000);
      if (Array.isArray(rawReviews)) {
        const joined = rawReviews.map(r => (typeof r === 'string' ? r : typeof (r as Record<string, unknown>)?.text === 'string' ? String((r as Record<string, unknown>).text) : '')).filter(Boolean).join('\n');
        if (joined) patch.buyerReviews = joined.slice(0, 1500);
      } else if (typeof rawReviews === 'string' && rawReviews.trim()) {
        patch.buyerReviews = rawReviews.trim().slice(0, 1500);
      }
      if (Object.keys(patch).length > 0) return patch;
    } catch {
      // fail-open: Non-JSON text falls through to plain-text parsing.
    }
  }
  const lines = trimmed.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (!lines.length) return {};
  const patch: Record<string, string> = {};
  const priceRe = new RegExp(`(?:\\u20a9|\\u00a5|\\$|KRW\\s*|USD\\s*)[\\d,]+(?:\\.\\d{1,2})?|[\\d,]{3,}\\s*${storeFieldAliases.currencySuffix}`);
  const priceMatch = trimmed.match(priceRe);
  if (priceMatch) patch.salePrice = priceMatch[0].trim();
  if (lines[0].length <= 120) {
    patch.productName = lines[0];
    if (lines.length > 1) patch.idea = lines.slice(1).join(' · ').slice(0, 1200);
  } else {
    patch.idea = trimmed.slice(0, 1200);
  }
  return patch;
}

export function downloadText(filename: string, text: string, mime = 'text/plain;charset=utf-8'): void {
  const blob = new Blob([text], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

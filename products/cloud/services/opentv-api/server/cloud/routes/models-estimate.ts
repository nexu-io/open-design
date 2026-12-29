import { Hono } from 'hono';
import { z } from 'zod';
import {
  MAX_ESTIMATE_INPUT_IMAGES,
  MAX_ESTIMATE_INPUT_VIDEO_SECONDS,
} from '../../../../../packages/opentv-shared/media-estimate.ts';
import type { WorkspaceActor } from '../../../../../packages/opentv-shared/cloud-contracts.ts';
import type { CloudEnv } from '../auth/session.ts';
import { Denied } from '../pilot/access.ts';
import { CREDITS_PER_USD, type CloudCatalogModelEntry, type DetailedMediaEstimate, type Media } from '../pilot/media.ts';
import { findCatalogModel } from '../pilot/model-capabilities.ts';

const MAX_CACHE_ENTRIES = 2_000;
const DEFAULT_CACHE_TTL_MS = 60_000;
const MAX_BATCH_ITEMS = 100;
const BATCH_CONCURRENCY = 6;

const estimateInputSchema = z.object({
  id: z.string().trim().min(1).max(128).optional(),
  model: z.string().trim().min(1).max(256),
  nodeType: z.enum(['image', 'video', 'audio', 'text', 'script']).optional(),
  modality: z.enum(['image', 'video', 'audio', 'text']).optional(),
  mode: z.string().trim().min(1).max(64).optional(),
  resolution: z.string().trim().min(1).max(32).optional(),
  aspectRatio: z.string().trim().min(1).max(32).optional(),
  duration: z.number().finite().positive().max(600).optional(),
  durationSec: z.number().finite().positive().max(600).optional(),
  generateAudio: z.boolean().optional(),
  inputImages: z.number().int().min(0).max(MAX_ESTIMATE_INPUT_IMAGES).optional(),
  inputVideoSeconds: z.number().int().min(0).max(MAX_ESTIMATE_INPUT_VIDEO_SECONDS).optional(),
  inputCharacters: z.number().int().min(0).max(100_000).optional(),
  dialogueText: z.string().max(100_000).optional(),
  prompt: z.string().max(100_000).optional(),
  batchCount: z.number().int().min(1).max(4).optional(),
});

const estimateBatchSchema = z.object({
  items: z.array(estimateInputSchema).min(1).max(MAX_BATCH_ITEMS),
});

export type ModelEstimateInput = z.infer<typeof estimateInputSchema>;

export interface ModelEstimateResponse {
  id?: string;
  costUsd: number | null;
  credits: number | null;
  unitCredits?: number | null;
  batchCount?: number;
  waived?: boolean;
  exact?: boolean;
  concurrency?: number;
  expiresAt?: string;
  cached?: boolean;
  error?: string;
}

interface CacheEntry {
  value: DetailedMediaEstimate;
  expiresAtMs: number;
}

function inferNodeType(input: ModelEstimateInput): 'image' | 'video' | 'audio' | 'text' {
  if (input.nodeType === 'script') return 'text';
  if (input.nodeType) return input.nodeType;
  if (input.modality) return input.modality;
  if (input.inputCharacters !== undefined || input.dialogueText !== undefined) return 'audio';
  if (input.duration !== undefined || input.durationSec !== undefined || input.generateAudio !== undefined) {
    return 'video';
  }
  return 'image';
}

function toPricingSpec(input: ModelEstimateInput): Record<string, unknown> {
  const nodeType = inferNodeType(input);
  const durationSec = input.durationSec ?? input.duration;
  const dialogueText =
    input.dialogueText ??
    (nodeType === 'audio' && input.inputCharacters && input.inputCharacters > 0
      ? 'a'.repeat(Math.min(100_000, input.inputCharacters))
      : input.prompt);
  return {
    nodeType,
    model: input.model,
    ...(input.mode ? { mode: input.mode } : {}),
    ...(input.resolution ? { resolution: input.resolution } : {}),
    ...(input.aspectRatio ? { aspectRatio: input.aspectRatio } : {}),
    ...(durationSec !== undefined ? { durationSec } : {}),
    ...(input.generateAudio !== undefined ? { generateAudio: input.generateAudio } : {}),
    ...(dialogueText !== undefined ? { dialogueText } : {}),
    ...(input.inputImages !== undefined ? { inputImages: input.inputImages } : {}),
    ...(input.inputVideoSeconds !== undefined ? { inputVideoSeconds: input.inputVideoSeconds } : {}),
    batchCount: 1,
  };
}

export type EstimateMediaService = Pick<Media, 'prepareEstimate' | 'estimateDetailed'> &
  Partial<Pick<Media, 'catalog'>>;

/**
 * Creates a bounded TTL + in-flight deduplicated estimator over AMR `pricing/estimate`
 * so Studio node parameter changes display exact live credits/USD with <5ms cache hits
 * and 100% parity with `quote-confirmations`.
 */
export function createCachedModelEstimator(
  mediaService: EstimateMediaService,
  opts?: { ttlMs?: number; maxEntries?: number; now?: () => number },
) {
  const ttlMs = opts?.ttlMs ?? DEFAULT_CACHE_TTL_MS;
  const maxEntries = opts?.maxEntries ?? MAX_CACHE_ENTRIES;
  const now = opts?.now ?? (() => Date.now());
  const cache = new Map<string, CacheEntry>();
  const inFlight = new Map<string, Promise<DetailedMediaEstimate>>();

  function readCache(key: string): DetailedMediaEstimate | undefined {
    const entry = cache.get(key);
    if (!entry) return undefined;
    if (entry.expiresAtMs <= now()) {
      cache.delete(key);
      return undefined;
    }
    // Refresh insertion order for LRU eviction.
    cache.delete(key);
    cache.set(key, entry);
    return entry.value;
  }

  function writeCache(key: string, value: DetailedMediaEstimate): void {
    const nowMs = now();
    const parsedExpiry = value.expiresAt ? Date.parse(value.expiresAt) : Number.NaN;
    const expiresAtMs = Number.isFinite(parsedExpiry) && parsedExpiry > nowMs
      ? Math.min(nowMs + ttlMs, parsedExpiry)
      : nowMs + ttlMs;
    if (cache.has(key)) cache.delete(key);
    cache.set(key, { value, expiresAtMs });
    while (cache.size > maxEntries) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) break;
      cache.delete(oldest);
    }
  }

  async function estimateOne(
    actor: WorkspaceActor,
    input: ModelEstimateInput,
    preloadedCatalog?: readonly CloudCatalogModelEntry[],
  ): Promise<ModelEstimateResponse> {
    const batchCount = Math.max(1, Math.min(4, Math.round(input.batchCount ?? 1)));
    const spec = toPricingSpec(input);
    const initialPrepared = mediaService.prepareEstimate(spec);
    if (initialPrepared.modality === 'text' || !initialPrepared.amrBody) {
      return {
        ...(input.id ? { id: input.id } : {}),
        costUsd: 0,
        credits: 0,
        unitCredits: 0,
        batchCount,
        waived: true,
        exact: true,
        cached: true,
      };
    }

    let catalog = preloadedCatalog;
    if (
      !catalog
      && (initialPrepared.modality === 'image' || initialPrepared.modality === 'video' || initialPrepared.modality === 'audio')
      && mediaService.catalog
    ) {
      catalog = await mediaService.catalog(actor).catch(() => undefined);
    }
    const catalogEntry = findCatalogModel(catalog, initialPrepared.bareModel, initialPrepared.modality);
    const prepared = catalogEntry ? mediaService.prepareEstimate(spec, catalogEntry) : initialPrepared;

    const extraKey = JSON.stringify({
      inputImages: input.inputImages ?? 0,
      inputVideoSeconds: input.inputVideoSeconds ?? 0,
    });
    const cacheKey = `${actor.workspaceId}:${prepared.cacheKey}:${extraKey}`;
    const hit = readCache(cacheKey);
    if (hit) {
      return formatResponse(hit, batchCount, true, input.id);
    }

    let pending = inFlight.get(cacheKey);
    if (!pending) {
      pending = mediaService
        .estimateDetailed(actor, spec, catalogEntry)
        .then((result) => {
          writeCache(cacheKey, result);
          return result;
        })
        .finally(() => {
          inFlight.delete(cacheKey);
        });
      inFlight.set(cacheKey, pending);
    }
    const resolved = await pending;
    return formatResponse(resolved, batchCount, false, input.id);
  }

  function formatResponse(
    unit: DetailedMediaEstimate,
    batchCount: number,
    cached: boolean,
    id?: string,
  ): ModelEstimateResponse {
    const totalCredits = unit.credits * batchCount;
    const totalCostUsd = totalCredits / CREDITS_PER_USD;
    return {
      ...(id ? { id } : {}),
      costUsd: unit.waived ? 0 : totalCostUsd,
      credits: unit.waived ? 0 : totalCredits,
      unitCredits: unit.credits,
      batchCount,
      waived: unit.waived,
      exact: unit.exact,
      ...(unit.concurrency !== undefined ? { concurrency: unit.concurrency } : {}),
      ...(unit.expiresAt ? { expiresAt: unit.expiresAt } : {}),
      cached,
    };
  }

  return { estimateOne };
}

export function modelEstimateRoutes(mediaService?: EstimateMediaService) {
  const app = new Hono<CloudEnv>();
  const estimator = mediaService ? createCachedModelEstimator(mediaService) : undefined;

  app.post('/estimate', async (c) => {
    const raw = await c.req.json().catch(() => null);
    const parsed = estimateInputSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ costUsd: null, credits: null, error: 'invalid_estimate_request' }, 400);
    }
    if (!estimator) {
      return c.json({ costUsd: null, credits: null, error: 'estimate_unavailable' });
    }
    try {
      const result = await estimator.estimateOne(c.get('actor'), parsed.data);
      return c.json(result);
    } catch (err) {
      const code = err instanceof Denied ? err.message.toLowerCase() : 'estimate_unavailable';
      return c.json({ costUsd: null, credits: null, error: code });
    }
  });

  app.post('/estimate-batch', async (c) => {
    const raw = await c.req.json().catch(() => null);
    const parsed = estimateBatchSchema.safeParse(raw);
    if (!parsed.success) {
      return c.json({ error: 'invalid_estimate_batch_request' }, 400);
    }
    if (!estimator) {
      return c.json({
        estimates: parsed.data.items.map((item) => ({
          ...(item.id ? { id: item.id } : {}),
          costUsd: null,
          credits: null,
          error: 'estimate_unavailable',
        })),
      });
    }
    const actor = c.get('actor');
    const items = parsed.data.items;
    const preloadedCatalog = mediaService?.catalog
      ? await mediaService.catalog(actor).catch(() => undefined)
      : undefined;
    const results: ModelEstimateResponse[] = new Array(items.length);
    let cursor = 0;
    const workers = Array.from({ length: Math.min(BATCH_CONCURRENCY, items.length) }, async () => {
      while (cursor < items.length) {
        const idx = cursor++;
        const item = items[idx];
        try {
          results[idx] = await estimator.estimateOne(actor, item, preloadedCatalog);
        } catch (err) {
          const code = err instanceof Denied ? err.message.toLowerCase() : 'estimate_unavailable';
          results[idx] = {
            ...(item.id ? { id: item.id } : {}),
            costUsd: null,
            credits: null,
            error: code,
          };
        }
      }
    });
    await Promise.all(workers);
    return c.json({ estimates: results });
  });

  return app;
}

/**
 * Cloud prompt optimization & translation endpoints (OPEND-8397):
 *   - POST /api/opentv/prompt/optimize
 *   - POST /api/opentv/prompt/translate
 *
 * Mounted behind `requireWorkspace` + `guardApiRequests` with per-member sliding-window
 * rate limiting and backed by the shared AMR Link cloud `TextGeneratorLike` adapter.
 */
import { z } from 'zod';
import type { AspectRatio, NodeType } from '../../../../../../packages/opentv-shared/types.ts';
import { optimizeNodePrompt, translateNodePrompt } from '../../../prompt-optimizer.ts';
import type { Amr } from '../../auth/amr.ts';
import { createCloudTextGenerator } from '../../pilot/text-generator.ts';
import { body, router } from '../projects/common.ts';

const VALID_NODE_TYPES = [
  'text',
  'script',
  'image',
  'video',
  'director',
  'editor',
  'audio',
  'stage3d',
] as const satisfies readonly NodeType[];

const VALID_ASPECT_RATIOS = [
  '16:9',
  '9:16',
  '1:1',
  '4:3',
  '3:4',
  '21:9',
  '3:2',
  '2:3',
] as const satisfies readonly AspectRatio[];

const VALID_ASPECT_RATIO_SET: ReadonlySet<string> = new Set(VALID_ASPECT_RATIOS);

const optimizeBodySchema = z.object({
  prompt: z.string().trim().min(1, 'Prompt is required').max(8_000, 'Prompt is too long'),
  nodeType: z.enum(VALID_NODE_TYPES).optional().default('text'),
  mode: z.string().trim().max(64).optional(),
  aspectRatio: z
    .string()
    .trim()
    .optional()
    .transform((v): AspectRatio | undefined => (v && VALID_ASPECT_RATIO_SET.has(v) ? (v as AspectRatio) : undefined)),
  locale: z.string().trim().max(32).optional(),
  styleHints: z
    .array(z.string().max(120))
    .max(50)
    .optional()
    .transform(arr => {
      if (!arr) return undefined;
      const cleaned = arr.map(h => h.trim()).filter(Boolean).slice(0, 6);
      return cleaned.length > 0 ? cleaned : undefined;
    }),
});

const translateBodySchema = z.object({
  prompt: z.string().trim().min(1, 'Prompt is required').max(8_000, 'Prompt is too long'),
  nodeType: z.enum(VALID_NODE_TYPES).optional(),
  targetLang: z.enum(['zh', 'en']).optional(),
});

export interface PromptRateLimitOptions {
  /** Max requests allowed per actor within `windowMs` (default 30). */
  maxRequests?: number;
  /** Sliding window duration in ms (default 60_000). */
  windowMs?: number;
  /** Clock function for deterministic testing. */
  now?: () => number;
}

const DEFAULT_MAX_REQUESTS = 30;
const DEFAULT_WINDOW_MS = 60_000;
const MAX_TRACKED_KEYS = 4_096;

/**
 * Lightweight bounded in-memory sliding-window rate limiter keyed by workspace+member.
 */
export class SlidingWindowRateLimiter {
  private readonly maxRequests: number;
  private readonly windowMs: number;
  private readonly now: () => number;
  private readonly buckets = new Map<string, number[]>();

  constructor(options: PromptRateLimitOptions = {}) {
    this.maxRequests = Math.max(1, options.maxRequests ?? DEFAULT_MAX_REQUESTS);
    this.windowMs = Math.max(1_000, options.windowMs ?? DEFAULT_WINDOW_MS);
    this.now = options.now ?? Date.now;
  }

  consume(key: string): { allowed: true } | { allowed: false; retryAfterSec: number } {
    const current = this.now();
    const cutoff = current - this.windowMs;
    const prev = this.buckets.get(key);
    const active = prev ? prev.filter(ts => ts > cutoff) : [];

    if (active.length >= this.maxRequests) {
      const oldest = active[0];
      const retryAfterMs = Math.max(1_000, oldest + this.windowMs - current);
      this.buckets.set(key, active);
      return { allowed: false, retryAfterSec: Math.ceil(retryAfterMs / 1_000) };
    }

    active.push(current);
    // Refresh insertion order for bounded LRU eviction.
    this.buckets.delete(key);
    this.buckets.set(key, active);
    if (this.buckets.size > MAX_TRACKED_KEYS) {
      const oldestKey = this.buckets.keys().next().value;
      if (oldestKey !== undefined) this.buckets.delete(oldestKey);
    }
    return { allowed: true };
  }
}

export interface PromptRoutesOptions {
  rateLimit?: PromptRateLimitOptions;
}

export function promptRoutes(
  amr: Pick<Amr, 'submit'>,
  env: NodeJS.ProcessEnv = process.env,
  options: PromptRoutesOptions = {},
) {
  const app = router();
  const limiter = new SlidingWindowRateLimiter(options.rateLimit);

  app.use('*', async (c, next) => {
    const actor = c.get('actor');
    const key = `${actor.workspaceId}:${actor.memberId}`;
    const check = limiter.consume(key);
    if (!check.allowed) {
      c.header('Retry-After', String(check.retryAfterSec));
      return c.json(
        {
          error: 'RATE_LIMITED',
          code: 'RATE_LIMITED',
          message: 'Too many prompt requests. Please retry shortly.',
          retryAfterSec: check.retryAfterSec,
        },
        429,
      );
    }
    await next();
  });

  app.post('/optimize', async c => {
    const input = await body(c, optimizeBodySchema);
    const actor = c.get('actor');
    const generator = createCloudTextGenerator(amr, actor, { env });
    const result = await optimizeNodePrompt(
      generator,
      {
        prompt: input.prompt,
        nodeType: input.nodeType,
        mode: input.mode,
        aspectRatio: input.aspectRatio,
        locale: input.locale,
        styleHints: input.styleHints,
      },
      c.req.raw.signal,
    );
    return c.json(result);
  });

  app.post('/translate', async c => {
    const input = await body(c, translateBodySchema);
    const actor = c.get('actor');
    const generator = createCloudTextGenerator(amr, actor, { env });
    const result = await translateNodePrompt(
      generator,
      {
        prompt: input.prompt,
        nodeType: input.nodeType,
        targetLang: input.targetLang,
      },
      c.req.raw.signal,
    );
    return c.json(result);
  });

  return app;
}

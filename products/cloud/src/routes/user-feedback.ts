import { createHash } from 'node:crypto';
import type { HttpBindings } from '@hono/node-server';
import { and, eq } from 'drizzle-orm';
import { Hono, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import type { AmrIdentityClient } from '../auth/amr-identity.ts';
import type { AuthEnv } from '../auth/middleware.ts';
import { parseCookies, readBrowserSessionToken } from '../auth/session.ts';
import type { AuthStore } from '../auth/store.ts';
import type { Database } from '../db/client.ts';
import { asInsert } from '../db/helpers.ts';
import { userFeedback } from '../db/schema/user-feedback.ts';
import { resolveTrustedClientIp, type WindowedRateLimiter } from '../infra/request-rate-limit.ts';

const text = (max: number) => z.string().trim().max(max).refine((s) => !s.includes('\0'));
const optionalText = (max: number) => text(max).nullish().transform((s) => s || null);
const submission = z.strictObject({
  requestId: z.uuid(),
  message: text(1000).min(1),
  source: z.enum([
    'x', 'wechat_article', 'xiaohongshu', 'bilibili', 'douyin', 'youtube', 'tiktok',
    'instagram', 'github', 'ai_assistant', 'search', 'friend', 'other',
  ]).nullish(),
  sourceDetail: optionalText(120),
  contact: optionalText(120),
  context: z.strictObject({
    clientType: z.enum(['local', 'cloud']),
    appVersion: optionalText(128),
    pagePath: text(2048).regex(/^\/(?!\/)[^\\\r\n]*$/).nullish()
      .transform((value) => value?.split(/[?#]/, 1)[0] ?? null),
    locale: text(32).min(1),
    regionProfile: z.enum(['cn', 'global']),
    distinctId: optionalText(256),
    deviceId: optionalText(256),
  }),
}).refine((value) => !value.sourceDetail || value.source === 'other');

type FeedbackSubmission = typeof userFeedback.$inferInsert;

export function createFeedbackStore(db: Database) {
  return async (values: FeedbackSubmission) => {
    // The unique key arbitrates concurrent submits. A separate statement gets a fresh
    // snapshot after ON CONFLICT has waited for a competing transaction to commit.
    const [inserted] = await db.insert(userFeedback).values(values)
      .onConflictDoNothing({ target: userFeedback.requestId }).returning({ id: userFeedback.id });
    if (inserted) return { feedbackId: inserted.id, created: true };
    const [prior] = await db.select({ id: userFeedback.id }).from(userFeedback)
      .where(and(eq(userFeedback.requestId, values.requestId), eq(userFeedback.requestHash, values.requestHash)))
      .limit(1);
    return prior ? { feedbackId: prior.id, created: false } : null;
  };
}

export function createUserFeedbackRoutes(deps: {
  authenticate: MiddlewareHandler<AuthEnv>;
  amrIdentity?: Pick<AmrIdentityClient, 'lookupBillingPlanTier'>;
  authStore: Pick<AuthStore, 'findUserById'>;
  trustProxyHops: number;
  limiter: Pick<WindowedRateLimiter, 'allow'>;
  save: ReturnType<typeof createFeedbackStore>;
}) {
  const app = new Hono<AuthEnv>();
  // This is personal product feedback, not a project write. Only a request without
  // credentials is anonymous. Explicit credentials require normal auth and CSRF checks.
  const optionalAuth: MiddlewareHandler<AuthEnv> = (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (c.req.header('authorization') !== undefined || readBrowserSessionToken(parseCookies(c.req.header('cookie')))) {
      return deps.authenticate(c, next);
    }
    return next();
  };
  app.post('/', bodyLimit({
    maxSize: 16 * 1024,
    onError: c => c.json({ code: 'PAYLOAD_TOO_LARGE' }, 413, { 'Cache-Control': 'no-store' }),
  }), optionalAuth, async (c) => {
    if (!/^application\/json(?:\s*;|$)/i.test(c.req.header('content-type') ?? '')) {
      return c.json({ code: 'UNSUPPORTED_MEDIA_TYPE' }, 415);
    }
    const parsed = submission.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ code: 'INVALID_ARGUMENT' }, 400);
    const auth = c.get('auth');
    const ip = resolveTrustedClientIp(c.req.raw.headers, {
      trustProxyHops: deps.trustProxyHops,
      fallback: (c.env as Partial<HttpBindings> | undefined)?.incoming?.socket?.remoteAddress ?? 'unknown',
    });
    const allowed = await deps.limiter.allow('user-feedback', auth ? 'user:' + auth.userId : 'ip:' + ip,
      { perKeyLimit: auth ? 10 : 5, windowMs: 600_000 });
    if (!allowed) return c.json({ code: 'RATE_LIMITED' }, 429);

    try {
      const user = auth ? await deps.authStore.findUserById(auth.userId) : null;
      if (auth && !user) return c.json({ code: 'UNAUTHORIZED' }, 401);
      const appUserId = auth?.appUserId ?? user?.appUserId;
      const userId = appUserId ?? auth?.userId ?? null;
      // OIDC users may have no local tier. Resolve the same billing snapshot as
      // desktop handoff. A transient billing outage must not discard feedback.
      const tier = appUserId && deps.amrIdentity
        ? await deps.amrIdentity.lookupBillingPlanTier(appUserId).catch(() => 'unknown')
        : 'unknown';
      const { requestId, message, source, sourceDetail, contact, context } = parsed.data;
      const optOut = c.req.header('dnt') === '1' || c.req.header('sec-gpc') === '1';
      // Standalone Studio's analytics ID is the installation, while cloud v2
      // identifies the verified account or anonymous device. Neither grants access.
      const analyticsId = context.clientType === 'local' ? context.distinctId : userId ?? context.deviceId;
      const payload = {
        userId, message, source: source ?? null, sourceDetail, contact, ...context,
        deviceId: optOut ? null : context.deviceId,
        distinctId: !optOut && context.distinctId ? analyticsId : null,
      };
      const saved = await deps.save(asInsert(userFeedback, {
        ...payload,
        requestId,
        requestHash: createHash('sha256').update(JSON.stringify(payload)).digest('hex'),
        userEmail: user?.email ?? auth?.email ?? null,
        userName: user?.displayName ?? auth?.displayName ?? null,
        plan: tier === 'unknown' ? user?.planTier ?? null : tier,
      }));
      if (!saved) return c.json({ code: 'IDEMPOTENCY_CONFLICT' }, 409);
      return c.json({ feedbackId: saved.feedbackId }, saved.created ? 201 : 200);
    } catch {
      // Drizzle errors may include bound parameters (contact, feedback text).
      return c.json({ code: 'FEEDBACK_UNAVAILABLE' }, 503);
    }
  });
  return app;
}

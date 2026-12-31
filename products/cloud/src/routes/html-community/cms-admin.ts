import { Hono, type Context, type MiddlewareHandler } from 'hono';
import type { AuthEnv } from '../../auth/middleware.ts';
import { verifyCsrfOrigin } from '../../auth/session.ts';
import { reviewerAccounts } from '../../services/html-community/reviewer-accounts.ts';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { seoVersion } from '../../services/html-community/seo-review.ts';
import { renderSeoReviews } from './seo-review-view.ts';
import type { HtmlCommunityModerationStatus } from '../../../shared/html-community.ts';
import { HTML_COMMUNITY_MODERATION_STATUSES } from '../../services/html-community/helpers.ts';
import { HtmlCommunityError, type HtmlCommunityService } from '../../services/html-community/service.ts';

const seoReviewSchema = z.object({
  version: z.string().length(64),
  digest: z.string().length(64),
  decision: z.enum(['approved', 'rejected']),
});

const moderateBodySchema = z.object({
  decision: z.enum(['approved', 'featured', 'rejected', 'pending', 'taken_down']),
  reason: z.string().trim().max(500).nullish(),
  editorialRank: z.number().int().min(1).max(10_000).nullish(),
});

const takedownBodySchema = z.object({
  reason: z.string().trim().min(1).max(500).optional(),
});

function extractAdminToken(c: Context): string | undefined {
  const direct = c.req.header('x-html-community-admin-token')?.trim();
  if (direct) return direct;
  const auth = c.req.header('authorization')?.trim();
  if (auth && /^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
  return undefined;
}

function handleCmsError(c: Context, err: unknown) {
  if (err instanceof HtmlCommunityError) {
    return c.json(
      { error: { code: err.code, message: err.message } },
      err.status as 400 | 401 | 403 | 404 | 409 | 410 | 500,
    );
  }
  return c.json({ error: { code: 'INTERNAL_ERROR', message: 'Internal CMS request failed' } }, 500);
}

async function readJsonBody(c: Context, fallback: unknown = null): Promise<unknown> {
  try {
    return await c.req.json();
  } catch {
    // fail-open: malformed JSON returns fallback for Zod validation
    return fallback;
  }
}

/**
 * Dedicated internal CMS & moderation router (`/internal/cms/html-explore/*`).
 * Completely isolated from public `/motion-api/html-community/*` and external MCP surfaces.
 */
export function createHtmlCommunityCmsRoutes(deps: {
  service: HtmlCommunityService;
  authenticate: MiddlewareHandler<AuthEnv>;
  publicOrigin: string;
  reviewerAccounts?: string;
  retryCard?: (target: { submissionId: string; version: string }) => Promise<boolean>;
}) {
  const app = new Hono<AuthEnv>();
  const reviewers = new Set(reviewerAccounts(deps.reviewerAccounts).map(row => row.userId));
  // TLS ends at the proxy, so the request URL can be http while the browser sends the public https origin.
  const requireReviewOrigin: MiddlewareHandler<AuthEnv> = async (c, next) => {
    if (c.req.header('Sec-Fetch-Site') === 'cross-site' ||
      (c.req.header('Origin') !== undefined && !verifyCsrfOrigin(c.req.raw, deps.publicOrigin))) {
      return c.json({ error: { code: 'FORBIDDEN' } }, 403);
    }
    await next();
  };
  const requireReviewer: MiddlewareHandler<AuthEnv> = async (c, next) => {
    const auth = c.get('auth');
    if (auth?.authMethod !== 'session_cookie' || !auth.appUserId || !reviewers.has(auth.appUserId)) {
      return c.json({ error: { code: 'FORBIDDEN' } }, 403);
    }
    await next();
  };

  app.use('*', async (c, next) => {
    try {
      deps.service.assertAdminToken(extractAdminToken(c));
    } catch (err) {
      return handleCmsError(c, err);
    }
    await next();
  });

  if (deps.retryCard && deps.service.reviewerPreview) app.post('/items/:id/retry-review-card', requireReviewOrigin, bodyLimit({ maxSize: 4096 }), async c => {
    try {
      deps.service.assertAdminToken(extractAdminToken(c));
      const parsed = z.object({ version: z.string().regex(/^[a-f0-9]{64}$/) }).safeParse(await readJsonBody(c));
      if (!parsed.success) return c.json({ error: { code: 'INVALID_ARGUMENT' } }, 400);
      const queued = await deps.retryCard?.({ submissionId: c.req.param('id'), version: parsed.data.version });
      if (!queued) return c.json({ error: { code: 'CARD_NOT_RETRYABLE' } }, 409);
      return c.json({ queued }, 202);
    } catch (err) {
      return handleCmsError(c, err);
    }
  });

  app.get('/seo/queue', async c => {
    try {
      const offset = z.coerce.number().int().nonnegative().max(2_000_000_000).catch(0).parse(c.req.query('offset'));
      c.header('Cache-Control', 'no-store');
      const page = await deps.service.listSeoReviews(extractAdminToken(c), offset);
      if (c.req.header('Accept')?.includes('text/html')) {
        c.header('Content-Security-Policy', "default-src 'none'; style-src 'self' 'unsafe-inline'; font-src 'self'; form-action 'none'; frame-ancestors 'none'; base-uri 'none'");
        c.header('Referrer-Policy', 'no-referrer');
        return c.html(renderSeoReviews(page, c.req.header('Accept-Language')));
      }
      return c.json(page);
    } catch (err) {
      return handleCmsError(c, err);
    }
  });

  app.post('/seo/queue', requireReviewOrigin, deps.authenticate, requireReviewer, bodyLimit({ maxSize: 4096 }), async c => {
    try {
      const providedToken = extractAdminToken(c);
      deps.service.assertAdminToken(providedToken);
      const parsed = seoReviewSchema.extend({ id: z.string().min(1).max(128) }).safeParse(await c.req.parseBody());
      if (!parsed.success) return c.json({ error: { code: 'INVALID_ARGUMENT' } }, 400);
      await deps.service.reviewSeoDraft({ ...parsed.data, providedToken, actorId: c.get('auth').appUserId! });
      return c.redirect('./queue', 303);
    } catch (err) {
      return handleCmsError(c, err);
    }
  });

  app.post('/items/:id/seo-review', requireReviewOrigin, deps.authenticate, requireReviewer, bodyLimit({ maxSize: 4096 }), async c => {
    try {
      const parsed = seoReviewSchema.safeParse(await readJsonBody(c));
      if (!parsed.success) return c.json({ error: { code: 'INVALID_ARGUMENT' } }, 400);
      return c.json(await deps.service.reviewSeoDraft({
        ...parsed.data, actorId: c.get('auth').appUserId!, id: c.req.param('id'), providedToken: extractAdminToken(c),
      }));
    } catch (err) {
      return handleCmsError(c, err);
    }
  });

  app.get('/queue', async (c) => {
    try {
      const rawStatus = c.req.query('status')?.trim();
      const status =
        rawStatus && (HTML_COMMUNITY_MODERATION_STATUSES as readonly string[]).includes(rawStatus)
          ? (rawStatus as HtmlCommunityModerationStatus)
          : undefined;
      const limit = Number.parseInt(c.req.query('limit') ?? '50', 10);
      const queue = await deps.service.listModerationQueue({
        providedToken: extractAdminToken(c),
        status,
        limit: Number.isFinite(limit) ? Math.min(200, Math.max(1, limit)) : 50,
      });
      if (!deps.retryCard || !deps.service.reviewerPreview) return c.json(queue);
      return c.json({ ...queue, items: queue.items.map(item => item.visibility === 'public' && item.moderationStatus === 'pending'
        ? { ...item, reviewCardVersion: seoVersion(item) } : item) });
    } catch (err) {
      return handleCmsError(c, err);
    }
  });

  app.post('/items/:id/moderate', requireReviewOrigin, deps.authenticate, requireReviewer, bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
    const parsed = moderateBodySchema.safeParse(await readJsonBody(c));
    if (!parsed.success) {
      return c.json({ error: { code: 'INVALID_ARGUMENT', message: 'Invalid moderation payload' } }, 400);
    }
    try {
      return c.json(
        await deps.service.moderateSubmission({
          actorId: c.get('auth').appUserId!,
          itemId: c.req.param('id'),
          decision: parsed.data.decision,
          reason: parsed.data.reason ?? null,
          editorialRank: parsed.data.editorialRank,
          providedToken: extractAdminToken(c),
        }),
      );
    } catch (err) {
      return handleCmsError(c, err);
    }
  });

  app.post('/items/:id/takedown', requireReviewOrigin, deps.authenticate, requireReviewer, bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
    const parsed = takedownBodySchema.safeParse(await readJsonBody(c, {}));
    if (!parsed.success) {
      return c.json({ error: { code: 'INVALID_ARGUMENT', message: 'Invalid takedown payload' } }, 400);
    }
    try {
      return c.json(
        await deps.service.moderateSubmission({
          actorId: c.get('auth').appUserId!,
          itemId: c.req.param('id'),
          decision: 'taken_down',
          reason: parsed.data.reason ?? 'Removed by OpenDesign moderation.',
          providedToken: extractAdminToken(c),
        }),
      );
    } catch (err) {
      return handleCmsError(c, err);
    }
  });

  app.post('/items/:id/enrich-seo', bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
    try {
      return c.json(
        await deps.service.enrichSubmissionSeo({
          refresh: true,
          itemId: c.req.param('id'),
          providedToken: extractAdminToken(c),
        }),
      );
    } catch (err) {
      return handleCmsError(c, err);
    }
  });

  return app;
}

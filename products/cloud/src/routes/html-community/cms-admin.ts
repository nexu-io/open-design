import { Hono, type Context, type MiddlewareHandler } from 'hono';
import type { AuthEnv } from '../../auth/middleware.ts';
import { reviewerAccounts } from '../../services/html-community/reviewer-accounts.ts';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import type { HtmlCommunityModerationStatus } from '../../../shared/html-community.ts';
import { HTML_COMMUNITY_MODERATION_STATUSES } from '../../services/html-community/helpers.ts';
import { HtmlCommunityError, type HtmlCommunityService } from '../../services/html-community/service.ts';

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
  reviewerAccounts?: string;
}) {
  const app = new Hono<AuthEnv>();
  const reviewers = new Set(reviewerAccounts(deps.reviewerAccounts).map(row => row.userId));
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

  app.get('/queue', async (c) => {
    try {
      const rawStatus = c.req.query('status')?.trim();
      const status =
        rawStatus && (HTML_COMMUNITY_MODERATION_STATUSES as readonly string[]).includes(rawStatus)
          ? (rawStatus as HtmlCommunityModerationStatus)
          : undefined;
      const limit = Number.parseInt(c.req.query('limit') ?? '50', 10);
      return c.json(
        await deps.service.listModerationQueue({
          providedToken: extractAdminToken(c),
          status,
          limit: Number.isFinite(limit) ? Math.min(200, Math.max(1, limit)) : 50,
        }),
      );
    } catch (err) {
      return handleCmsError(c, err);
    }
  });

  app.post('/items/:id/moderate', deps.authenticate, requireReviewer, bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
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

  app.post('/items/:id/takedown', deps.authenticate, requireReviewer, bodyLimit({ maxSize: 16 * 1024 }), async (c) => {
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

  return app;
}

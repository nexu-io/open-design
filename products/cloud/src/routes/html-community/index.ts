import { apiUrl } from '../../../shared/api-paths.ts';
import type { HttpBindings } from '@hono/node-server';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import {
  HTML_COMMUNITY_CATEGORIES,
  HTML_COMMUNITY_REACTIONS,
  HTML_PROFILE_COVER_PRESETS,
  type HtmlCommunityCategory,
  type HtmlCommunitySortMode,
} from '../../../shared/html-community.ts';
import {
  HTML_COMMUNITY_SORT_MODES,
  HTML_COMMUNITY_VISIBILITIES,
  isSafeHtmlCommunityUrl,
} from '../../services/html-community/helpers.ts';
import type { AuthEnv } from '../../auth/middleware.ts';
import { parseCookies, readBrowserSessionToken } from '../../auth/session.ts';
import type { AuthStore } from '../../auth/store.ts';
import { isCloudPublishBrowserActor } from '../../services/publish-approval.ts';
import { buildGamePlayCsp } from '../../infra/game-play-csp.ts';
import { resolveTrustedClientIp, type WindowedRateLimiter } from '../../infra/request-rate-limit.ts';
import {
  HtmlCommunityError,
  type HtmlCommunityService,
} from '../../services/html-community/service.ts';
import type { AccountPlanSource } from '../../services/account-plan.ts';
import { readHostedDemo } from '../../services/html-community/hosted-demos.ts';
import { resolveHtmlCloudViewer } from '../../services/html-community/viewer.ts';

const safeUrlSchema = z
  .string()
  .trim()
  .min(1)
  .max(1024)
  .refine((value) => isSafeHtmlCommunityUrl(value, { allowRelative: true }), {
    message: 'URL must be an https:// URL or relative path',
  });

const submissionBodySchema = z
  .object({
    submissionId: z.string().trim().max(128).optional(),
    snapshotRevision: z.string().min(1).max(256).optional(),
    updatedAt: z.number().int().nonnegative().optional(),
    title: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(2000).optional(),
    category: z.enum(HTML_COMMUNITY_CATEGORIES).optional(),
    tags: z.array(z.string().trim().max(48)).max(12).optional(),
    shareUrl: safeUrlSchema.optional(),
    previewUrl: safeUrlSchema.optional(),
    coverUrl: safeUrlSchema.nullish(),
    visibility: z.enum(HTML_COMMUNITY_VISIBILITIES).optional(),
    showShareShell: z.boolean().optional(),
    allowRemix: z.boolean().optional(),
    sourceRepoUrl: safeUrlSchema.nullish(),
    sourceLicense: z.string().trim().max(64).nullish(),
  })
  .refine((data) => Boolean(data.submissionId || (data.title && data.shareUrl)), {
    message: 'Either submissionId or both title and shareUrl are required',
  });

const submissionSettingsSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  description: z.string().trim().max(2000).optional(),
  visibility: z.enum(HTML_COMMUNITY_VISIBILITIES).optional(),
  showShareShell: z.boolean().optional(),
  allowRemix: z.boolean().optional(),
});

// The route bounds the entire encoded body. The service checks the decoded bundle against the viewer's plan.
const uploadContent = z.string().optional();

const uploadDeployBodySchema = z
  .object({
    allowLocalFallback: z.literal(false).optional(),
    submissionId: z.string().trim().max(128).optional(),
    title: z.string().trim().min(1).max(160).optional(),
    description: z.string().trim().max(2000).optional(),
    category: z.enum(HTML_COMMUNITY_CATEGORIES).optional(),
    tags: z.array(z.string().trim().max(48)).max(12).optional(),
    visibility: z.enum(HTML_COMMUNITY_VISIBILITIES).optional(),
    publishToCommunity: z.boolean().optional(),
    showShareShell: z.boolean().optional(),
    allowRemix: z.boolean().optional(),
    entryPath: z.string().trim().max(256).optional(),
    htmlContent: uploadContent,
    zipBase64: uploadContent,
    files: z
      .array(
        z.object({
          path: z.string().trim().min(1).max(256),
          contentBase64: uploadContent,
          text: uploadContent,
        }),
      )
      .max(1500)
      .optional(),
  })
  .refine((d) => Boolean(d.htmlContent?.trim() || d.zipBase64?.trim() || d.files?.length), {
    message: 'Provide htmlContent, files, or zipBase64 to deploy',
  });

const interactBodySchema = z.object({
  action: z.enum(['view', 'dwell', 'like', 'reaction', 'bookmark', 'remix', 'share', 'comment', 'not_interested']),
  on: z.boolean().optional(),
  reaction: z.enum(HTML_COMMUNITY_REACTIONS).optional(),
  dwellMs: z.number().finite().min(0).max(3_600_000).optional(),
});

const commentBodySchema = z.object({
  body: z.string().trim().min(1).max(2000),
  parentId: z.string().trim().max(128).nullish(),
  anchor: z
    .object({
      x: z.number().finite().min(0).max(100),
      y: z.number().finite().min(0).max(100),
      label: z.string().trim().max(64).optional(),
    })
    .nullish(),
});

const profilePatchSchema = z.object({
  displayName: z.string().trim().min(1).max(64).optional(),
  handle: z.string().trim().min(1).max(32).optional(),
  bio: z.string().trim().max(280).optional(),
  website: safeUrlSchema.nullish(),
  avatarUrl: safeUrlSchema.nullish(),
  coverUrl: safeUrlSchema.nullish(),
  coverPreset: z.enum(HTML_PROFILE_COVER_PRESETS).optional(),
});

const profileMediaSchema = z.object({
  kind: z.enum(['avatar', 'cover']),
  dataBase64: z.string().min(1).max(6_000_000),
  mime: z.string().trim().min(1).max(64),
});

const followsPatchSchema = z.object({
  category: z.enum(HTML_COMMUNITY_CATEGORIES).optional(),
  topic: z.string().trim().max(64).optional(),
  authorId: z.string().trim().max(128).optional(),
  on: z.boolean().optional(),
  resetRecommendations: z.boolean().optional(),
});

function handleRouteError(c: Context, err: unknown) {
  if (err instanceof HtmlCommunityError) {
    if (err.code === 'CATALOG_UNAVAILABLE') {
      c.header('Retry-After', '5');
      c.header('Cache-Control', 'no-store');
    }
    return c.json(
      { error: { code: err.code, message: err.message, ...(err.details ? { details: err.details } : {}) } },
      err.status as 400 | 401 | 402 | 403 | 404 | 409 | 410 | 413 | 429 | 500 | 503,
    );
  }
  return c.json({ error: { code: 'INTERNAL_ERROR', message: 'HTML Explore request failed' } }, 500);
}

/**
 * Personal community actions (likes, comments, bookmarks, profile edits) require an authenticated
 * user identity — never a Workspace editor role (a workspace viewer can still engage personally).
 */
const requireSignedIn: MiddlewareHandler<AuthEnv> = async (c, next) => {
  const auth = c.get('auth');
  if (!auth) {
    return c.json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }, 401);
  }
  return next();
};

const requirePublishBrowser: MiddlewareHandler<AuthEnv> = async (c, next) => {
  const auth = c.get('auth');
  if (!auth) {
    return c.json({ error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }, 401);
  }
  if (!isCloudPublishBrowserActor(auth, c.req.header('Authorization'))) {
    return c.json({ error: { code: 'FORBIDDEN', message: 'Use the publication approval workflow.' } }, 403);
  }
  return next();
};

export function createHtmlCommunityRoutes(deps: {
  service: HtmlCommunityService;
  authenticate: MiddlewareHandler<AuthEnv>;
  /** Public address of an application path on the site that received this request. */
  publicUrl: (request: Request, path: string) => string;
  authStore: Pick<AuthStore, 'findUserById'>;
  gateway?: AccountPlanSource['gateway'];
  limiter: Pick<WindowedRateLimiter, 'allow'>;
  trustProxyHops: number;
  playOrigin: string;
  frameAncestors: string;
  isolatedPreview?: boolean;
}) {
  const app = new Hono<AuthEnv>();

  app.use('*', async (c, next) => {
    await next();
    c.header('Cache-Control', 'no-store');
    c.header('CDN-Cache-Control', 'no-store');
  });

  const optionalAuth: MiddlewareHandler<AuthEnv> = (c, next) => {
    if (c.req.header('authorization') !== undefined || readBrowserSessionToken(parseCookies(c.req.header('cookie')))) {
      return deps.authenticate(c, next);
    }
    return next();
  };

  async function readJsonBody(c: Context): Promise<unknown> {
    try {
      return await c.req.json();
    } catch {
      // fail-open: malformed JSON returns null for Zod validation (400)
      return null;
    }
  }

  function resolveViewer(c: Context<AuthEnv>) {
    return resolveHtmlCloudViewer(c.get('auth'), deps, c.req.raw.signal);
  }

  async function checkLimit(c: Context<AuthEnv>, bucket: string, limit: number): Promise<boolean> {
    const auth = c.get('auth');
    const ip = resolveTrustedClientIp(c.req.raw.headers, {
      trustProxyHops: deps.trustProxyHops,
      fallback: (c.env as Partial<HttpBindings> | undefined)?.incoming?.socket?.remoteAddress ?? 'unknown',
    });
    return deps.limiter.allow(bucket, auth ? `user:${auth.userId}` : `ip:${ip}`, {
      perKeyLimit: limit,
      windowMs: 60_000,
    });
  }

  app.get('/feed', optionalAuth, async (c) => {
    try {
      const viewer = await resolveViewer(c);
      const rawSort = c.req.query('sort');
      const sort: HtmlCommunitySortMode =
        rawSort && (HTML_COMMUNITY_SORT_MODES as readonly string[]).includes(rawSort)
          ? (rawSort as HtmlCommunitySortMode)
          : 'for_you';
      const rawCategory = c.req.query('category');
      const category: HtmlCommunityCategory | 'all' =
        rawCategory && (HTML_COMMUNITY_CATEGORIES as readonly string[]).includes(rawCategory)
          ? (rawCategory as HtmlCommunityCategory)
          : 'all';
      const excludeRaw = c.req.query('exclude');
      const excludeIds = excludeRaw ? excludeRaw.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
      const limit = Number.parseInt(c.req.query('limit') ?? '24', 10);
      return c.json(
        await deps.service.getFeed(viewer, {
          sort,
          category,
          topic: c.req.query('topic') || undefined,
          authorId: c.req.query('author')?.trim() || undefined,
          query: c.req.query('q') || undefined,
          limit: Number.isFinite(limit) ? limit : 24,
          cursor: c.req.query('cursor') || null,
          excludeIds,
          seed: c.req.query('seed') || undefined,
        }),
      );
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.get('/items/:id', optionalAuth, async (c) => {
    try {
      const viewer = await resolveViewer(c);
      const data = await deps.service.getItem(viewer, c.req.param('id'));
      c.header(
        'X-Html-Sandbox-Csp',
        buildGamePlayCsp({
          gameId: data.item.id,
          isEntry: true,
          isolatedPreview: Boolean(deps.isolatedPreview),
          playOrigin: deps.playOrigin,
          frameAncestors: deps.frameAncestors,
        }),
      );
      return c.json(data);
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.get('/preview/demos/:id', async (c) => {
    const html = await readHostedDemo(c.req.param('id'));
    if (!html) return c.notFound();
    return c.html(html, 200, {
      'Content-Security-Policy': [
        'sandbox allow-scripts allow-popups',
        "default-src 'none'",
        "script-src 'unsafe-inline'",
        "style-src 'unsafe-inline'",
        "base-uri 'none'",
        "form-action 'none'",
        `frame-ancestors ${deps.frameAncestors}`,
      ].join('; '),
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
    });
  });

  app.get('/media/:key', async (c) => {
    const key = c.req.param('key');
    const media = await deps.service.readProfileMedia(key);
    if (!media) return c.notFound();
    return new Response(new Uint8Array(media.bytes), {
      status: 200,
      headers: {
        'Content-Type': media.contentType,
        'X-Content-Type-Options': 'nosniff',
      },
    });
  });

  app.post('/items/:id/interact', bodyLimit({ maxSize: 16 * 1024 }), optionalAuth, async (c) => {
    if (!(await checkLimit(c, 'html-community-interact', 120))) {
      return c.json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }, 429);
    }
    const parsed = interactBodySchema.safeParse(await readJsonBody(c));
    if (!parsed.success) return c.json({ error: { code: 'INVALID_ARGUMENT', message: 'Invalid interaction payload' } }, 400);
    try {
      return c.json(await deps.service.interact(await resolveViewer(c), c.req.param('id'), parsed.data));
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.post('/items/:id/comments', bodyLimit({ maxSize: 16 * 1024 }), deps.authenticate, requireSignedIn, async (c) => {
    if (!(await checkLimit(c, 'html-community-comment', 30))) {
      return c.json({ error: { code: 'RATE_LIMITED', message: 'Too many comments' } }, 429);
    }
    const parsed = commentBodySchema.safeParse(await readJsonBody(c));
    if (!parsed.success) return c.json({ error: { code: 'INVALID_ARGUMENT', message: 'Invalid comment payload' } }, 400);
    try {
      return c.json(await deps.service.addComment(await resolveViewer(c), c.req.param('id'), parsed.data), 201);
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  // Reserve room for Base64 padding, file paths and the JSON envelope.
  const mib = 1024 * 1024;
  const encodedLimitMiB = Math.ceil(4 * Math.ceil(deps.service.maxUploadBytes / 3) / mib) + 2;
  app.post('/upload-deploy', deps.authenticate, requirePublishBrowser, bodyLimit({
    maxSize: encodedLimitMiB * mib,
    onError: c => c.json({ error: { code: 'PAYLOAD_TOO_LARGE', message: `The encoded upload exceeds ${encodedLimitMiB} MiB. Compress the files or reduce their size.` } }, 413),
  }), async (c) => {
    if (!(await checkLimit(c, 'html-community-upload', 15))) {
      return c.json({ error: { code: 'RATE_LIMITED', message: 'Too many uploads' } }, 429);
    }
    const parsed = uploadDeployBodySchema.safeParse(await readJsonBody(c));
    if (!parsed.success) {
      return c.json({ error: { code: 'INVALID_ARGUMENT', message: parsed.error.issues[0]?.message ?? 'Invalid upload payload' } }, 400);
    }
    try {
      return c.json(await deps.service.uploadAndDeploy(await resolveViewer(c), parsed.data), 201);
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.post('/submissions', bodyLimit({ maxSize: 64 * 1024 }), deps.authenticate, requirePublishBrowser, async (c) => {
    if (!(await checkLimit(c, 'html-community-submit', 15))) {
      return c.json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }, 429);
    }
    const parsed = submissionBodySchema.safeParse(await readJsonBody(c));
    if (!parsed.success) return c.json({ error: { code: 'INVALID_ARGUMENT', message: 'Invalid submission payload' } }, 400);
    try {
      return c.json(await deps.service.createSubmission(await resolveViewer(c), parsed.data), 201);
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.patch('/submissions/:id', bodyLimit({ maxSize: 32 * 1024 }), deps.authenticate, requirePublishBrowser, async (c) => {
    const parsed = submissionSettingsSchema.safeParse(await readJsonBody(c));
    if (!parsed.success) return c.json({ error: { code: 'INVALID_ARGUMENT', message: 'Invalid settings payload' } }, 400);
    try {
      return c.json(await deps.service.updateSubmissionSettings(await resolveViewer(c), c.req.param('id'), parsed.data));
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.post('/submissions/:id/author-preview', deps.authenticate, requirePublishBrowser, async (c) => {
    try {
      const id = c.req.param('id');
      const confirmUrl = deps.publicUrl(c.req.raw, apiUrl(`html-community/submissions/${encodeURIComponent(id)}/author-preview`));
      return c.json({ url: await deps.service.createAuthorPreviewUrl(await resolveViewer(c), id, confirmUrl) });
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  // The preview host has no session. Its browser comes back here so that only the signed-in author gets a link.
  app.get('/submissions/:id/author-preview', deps.authenticate, requirePublishBrowser, async (c) => {
    try {
      const url = await deps.service.confirmAuthorPreview(await resolveViewer(c), c.req.param('id'), c.req.query('challenge') ?? '');
      c.header('Cache-Control', 'private, no-store');
      c.header('Referrer-Policy', 'no-referrer');
      return c.redirect(url, 302);
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.post('/submissions/:id/withdraw', deps.authenticate, requirePublishBrowser, async (c) => {
    try {
      return c.json(await deps.service.withdrawSubmission(await resolveViewer(c), c.req.param('id')));
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.delete('/submissions/:id', deps.authenticate, requirePublishBrowser, async (c) => {
    try {
      return c.json(await deps.service.deleteSubmission(await resolveViewer(c), c.req.param('id')));
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.get('/profile', optionalAuth, async (c) => {
    try {
      return c.json(await deps.service.getProfile(await resolveViewer(c)));
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.put('/profile', bodyLimit({ maxSize: 32 * 1024 }), deps.authenticate, requireSignedIn, async (c) => {
    const parsed = profilePatchSchema.safeParse(await readJsonBody(c));
    if (!parsed.success) return c.json({ error: { code: 'INVALID_ARGUMENT', message: 'Invalid profile payload' } }, 400);
    try {
      return c.json(await deps.service.updateProfile(await resolveViewer(c), parsed.data));
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.post('/profile/media', bodyLimit({ maxSize: 6_500_000 }), deps.authenticate, requireSignedIn, async (c) => {
    if (!(await checkLimit(c, 'html-community-profile-media', 10))) {
      return c.json({ error: { code: 'RATE_LIMITED', message: 'Too many requests' } }, 429);
    }
    const parsed = profileMediaSchema.safeParse(await readJsonBody(c));
    if (!parsed.success) return c.json({ error: { code: 'INVALID_ARGUMENT', message: 'Invalid profile media payload' } }, 400);
    try {
      return c.json(await deps.service.uploadProfileMedia(await resolveViewer(c), parsed.data));
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.put('/follows', bodyLimit({ maxSize: 16 * 1024 }), deps.authenticate, requireSignedIn, async (c) => {
    const parsed = followsPatchSchema.safeParse(await readJsonBody(c));
    if (!parsed.success) return c.json({ error: { code: 'INVALID_ARGUMENT', message: 'Invalid follows payload' } }, 400);
    try {
      return c.json(await deps.service.updateFollows(await resolveViewer(c), parsed.data));
    } catch (err) {
      return handleRouteError(c, err);
    }
  });

  app.get('/workspace-projects', optionalAuth, (c) => c.json({ projects: [] }));

  return app;
}

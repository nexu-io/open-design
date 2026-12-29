import { Hono, type Context, type MiddlewareHandler, type Next } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { AuthEnv } from '../../auth/index.ts';
import {
  extractGamePreviewToken,
  GAME_PREVIEW_TOKEN_HEADER,
  type GamePreviewTokenPayload,
} from '../../auth/game-preview-token.ts';
import type { AuthContext } from '../../contracts/auth.ts';
import { CloudError, isCloudError } from '../../contracts/errors.ts';
import type { GamePlayKind } from '../../services/game-ports.ts';
import {
  buildStartupFailureResponse,
  type GamePlayService,
} from '../../services/game-play-service.ts';
import { isGamePublicationId } from '../../../shared/prism-game-templates.ts';
import { loadShelfSdk } from '../../../gateway/cloud/shelf/client.ts';

export interface GamePlayRoutesLogger {
  error(message: string, meta?: Record<string, unknown>): void;
}

export interface GamePlayRoutesDeps {
  readonly play: GamePlayService;
  readonly requireAuth?: MiddlewareHandler<AuthEnv>;
  readonly optionalAuth?: MiddlewareHandler<AuthEnv>;
  readonly isIsolatedPreviewRequest?: (request: Request) => boolean;
  /**
   * When true, non-isolated main-origin requests that return `NOT_FOUND` fall through via `next()`
   * so downstream handlers (e.g. Cloud Bridge workspace games) can serve them.
   * Never applies to isolated preview-origin requests.
   */
  readonly fallbackToNextOnNotFound?: boolean;
  readonly logger?: GamePlayRoutesLogger;
}

function getOptionalAuth(c: Context<AuthEnv>): AuthContext | null {
  return (c.get('auth') as AuthContext | undefined) ?? null;
}

function parseOptionalKind(raw: string | undefined): GamePlayKind | undefined {
  if (!raw) return undefined;
  if (raw === 'template' || raw === 'project' || raw === 'share') return raw;
  throw new CloudError('INVALID_ARGUMENT', `Invalid game kind '${raw}'`, {
    status: 400,
    applied: false,
  });
}

function safeDecodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    throw new CloudError('INVALID_PATH', 'Malformed percent-encoding in game asset path', {
      status: 400,
      applied: false,
    });
  }
}

/**
 * Extract the relative asset path from `/motion-api/games/:id/play[/*]` or `/cloud-api/games/:id/play[/*]`
 * (or `/games/:id/play[/*]` when mounted standalone), anchoring strictly after `/:id/play` so IDs containing
 * `play` (e.g. `playground`) parse cleanly, trimming trailing slashes so directory URLs resolve to `index.html`,
 * and rejecting obfuscated `/play` segments or encoded traversal (`%2e%2e`).
 */
function extractPlayPath(requestUrl: string): { base: string; relativePath: string } {
  const pathname = new URL(requestUrl).pathname;
  const playMatch = /^(.*?\/(?:motion-api\/games|cloud-api\/games|api\/games|games)\/[^/]+\/play)(?:\/(.*))?$/.exec(pathname)
    ?? /^(\/[^/]+\/play)(?:\/(.*))?$/.exec(pathname);
  if (!playMatch) {
    throw new CloudError('INVALID_PATH', 'Malformed game play path', {
      status: 400,
      applied: false,
    });
  }
  const [, base, rawTail = ''] = playMatch;
  const tail = rawTail.replace(/^\/+|\/+$/g, '');
  if (!tail) return { base, relativePath: 'index.html' };

  const rawSegments = tail.split('/');
  const decoded: string[] = [];
  for (let i = 0; i < rawSegments.length; i++) {
    const seg = safeDecodeSegment(rawSegments[i]);
    if (i === 0 && seg === '~t' && rawSegments.length >= 2) {
      // Skip path-embedded preview token prefix `/~t/<token>/...`
      i += 1;
      continue;
    }
    if (!seg || seg === '.' || seg === '..' || seg.includes('/') || seg.includes('\\')) {
      throw new CloudError('INVALID_PATH', 'Game asset path contains traversal or invalid segment', {
        status: 400,
        applied: false,
      });
    }
    decoded.push(seg);
  }
  return { base, relativePath: decoded.join('/') || 'index.html' };
}

/**
 * Cloud game play and preview-token routes mounted under `/motion-api/games` and `/cloud-api/games`.
 * - `GET  /:id/preview-url`
 * - `GET  /:id/play` and `GET /:id/play/*` (including `/~t/:token/*`)
 * - `GET  /:id/load-status`
 * - `POST /:id/load-reset`
 */
function shelfErrorCode(error: unknown): string | null {
  if (!error || typeof error !== 'object') return null;
  try {
    const { ShelfError } = loadShelfSdk();
    if (error instanceof ShelfError) {
      const code = (error as { code?: unknown }).code;
      return typeof code === 'string' ? code : '';
    }
  } catch {
    // Local/standalone runs without @powerformer-internal/shelf-sdk fall back to structural detection.
  }
  const { name, code } = error as { name?: unknown; code?: unknown };
  return name === 'ShelfError' && typeof code === 'string' ? code : null;
}

function shelfErrorToCloudError(error: unknown): CloudError | null {
  const code = shelfErrorCode(error);
  if (code === null) return null;
  if (code === 'not_found') {
    return new CloudError('NOT_FOUND', 'Game file or revision was not found.', {
      status: 404,
      applied: false,
      cause: error,
    });
  }
  if (code === 'invalid_path') {
    return new CloudError('INVALID_PATH', 'Invalid game asset path.', {
      status: 400,
      applied: false,
      cause: error,
    });
  }
  if (code === 'invalid_request' || code === 'invalid_argument' || code === 'invalid_revision') {
    return new CloudError('INVALID_ARGUMENT', 'Invalid game file revision or path.', {
      status: 400,
      applied: false,
      cause: error,
    });
  }
  if (code === 'unavailable') {
    return new CloudError('SERVICE_UNAVAILABLE', 'Game storage is temporarily unavailable.', {
      status: 503,
      applied: false,
      cause: error,
    });
  }
  return new CloudError('STORAGE_ERROR', 'Game storage could not complete the request.', {
    status: 502,
    applied: false,
    cause: error,
  });
}

export function createGamePlayRoutes(deps: GamePlayRoutesDeps): Hono<AuthEnv> {
  const router = new Hono<AuthEnv>();
  router.onError((error, c) => {
    const mapped = shelfErrorToCloudError(error) ?? error;
    if (isCloudError(mapped)) {
      return c.json(mapped.toJSON(), mapped.status as ContentfulStatusCode, { 'Cache-Control': 'no-store' });
    }
    deps.logger?.error('Unhandled game play route error', {
      error,
      method: c.req.method,
      path: c.req.path,
    });
    return c.json({ code: 'INTERNAL_ERROR', error: 'Internal server error' }, 500);
  });
  const maybeAuth: MiddlewareHandler<AuthEnv> =
    deps.optionalAuth ?? (async (_c, next) => next());
  const resetAuth: MiddlewareHandler<AuthEnv> = deps.requireAuth ?? maybeAuth;

  const shouldFallthrough = (error: unknown, isolatedPreview: boolean): boolean =>
    !isolatedPreview &&
    Boolean(deps.fallbackToNextOnNotFound) &&
    isCloudError(error) &&
    error.code === 'NOT_FOUND';

  router.get('/:id/preview-url', maybeAuth, async (c, next) => {
    const auth = getOptionalAuth(c);
    const id = c.req.param('id') ?? '';
    const rev = c.req.query('revision') || c.req.query('rev') || undefined;
    const kind = parseOptionalKind(c.req.query('kind'));
    const pin = c.req.query('templatePublicationId');
    if (pin !== undefined && (!isGamePublicationId(pin) || kind && kind !== 'template')) {
      throw new CloudError('INVALID_ARGUMENT', 'Invalid templatePublicationId', { status: 400, applied: false });
    }
    const warm = c.req.query('warm') === '1';

    try {
      const result = await deps.play.resolvePreviewUrl({
        auth,
        gameId: id,
        revision: rev,
        templatePublicationId: pin,
        kind,
        warm,
      });
      c.header('Cache-Control', 'no-store');
      return c.json(
        {
          url: result.url,
          isolated: result.isolated,
          kind: result.kind,
          revision: result.revision,
          expiresAt: result.expiresAt,
        },
        200,
      );
    } catch (error) {
      if (!pin && shouldFallthrough(error, false)) {
        await next();
        return;
      }
      throw error;
    }
  });

  router.get('/:id/load-status', maybeAuth, async (c, next) => {
    const auth = getOptionalAuth(c);
    const id = c.req.param('id') ?? '';
    try {
      const status = await deps.play.loadStatus(id, auth);
      c.header('Cache-Control', 'no-store');
      return c.json(status, 200);
    } catch (error) {
      if (shouldFallthrough(error, false)) {
        await next();
        return;
      }
      throw error;
    }
  });

  router.post('/:id/load-reset', resetAuth, async (c, next) => {
    const auth = getOptionalAuth(c);
    if (!auth) {
      throw new CloudError('UNAUTHORIZED', 'Sign in to reset game load state', {
        status: 401,
        applied: false,
      });
    }
    const id = c.req.param('id') ?? '';
    try {
      const result = await deps.play.resetLoad(id, auth);
      c.header('Cache-Control', 'no-store');
      return c.json(result, 200);
    } catch (error) {
      if (shouldFallthrough(error, false)) {
        await next();
        return;
      }
      throw error;
    }
  });

  const handleServePlay = async (c: Context<AuthEnv>, next: Next) => {
    const id = c.req.param('id') ?? '';
    const isolatedPreview = Boolean(deps.isIsolatedPreviewRequest?.(c.req.raw));
    const { base, relativePath: playPath } = extractPlayPath(c.req.url);
    const reqUrl = new URL(c.req.url);
    const segments = playPath.split('/');
    const versioned = segments[0] === '.publication';
    const revisionVersioned = segments[0] === '.revision';
    const relativePath = versioned || revisionVersioned ? segments.slice(2).join('/') || 'index.html' : playPath;
    const isStudioEntry = relativePath === 'index.html' && reqUrl.searchParams.get('gameStartup') === '1';
    const respondStudioStartupFailure = (status: number) => {
      const served = buildStartupFailureResponse(deps.play.getAppOrigin(), status);
      return new Response(new Uint8Array(served.body), {
        status: served.status,
        headers: served.headers,
      });
    };

    const selected = reqUrl.searchParams.get('templatePublicationId');
    const pin = versioned ? segments[1] : selected;
    const hasCanonicalPublicTemplatePin = versioned && isGamePublicationId(pin);

    const hasHeaderPreviewToken = Boolean(c.req.header(GAME_PREVIEW_TOKEN_HEADER)?.trim());
    const rawToken = extractGamePreviewToken(c.req.raw);
    let verifiedToken: GamePreviewTokenPayload | null = null;

    if (rawToken) {
      verifiedToken = deps.play.verifyPreviewToken(rawToken, id);
      if (!verifiedToken) {
        if (isStudioEntry) return respondStudioStartupFailure(401);
        throw new CloudError('UNAUTHORIZED', 'Invalid or expired game preview token', {
          status: 401,
          applied: false,
        });
      }
    } else if (isolatedPreview && !hasCanonicalPublicTemplatePin) {
      if (isStudioEntry) return respondStudioStartupFailure(401);
      throw new CloudError(
        'UNAUTHORIZED',
        'Valid game preview token is required on the isolated preview origin',
        { status: 401, applied: false },
      );
    }
    const previewTokenInUrl = Boolean(verifiedToken) && !hasHeaderPreviewToken;

    if ((versioned || selected !== null) && (!isGamePublicationId(pin) || (selected !== null && pin !== selected))) {
      if (isStudioEntry) return respondStudioStartupFailure(400);
      throw new CloudError('INVALID_ARGUMENT', 'Invalid templatePublicationId', { status: 400, applied: false });
    }
    if (pin && verifiedToken && verifiedToken.kind !== 'template') {
      if (isStudioEntry) return respondStudioStartupFailure(403);
      throw new CloudError('FORBIDDEN', 'Preview token does not match the template publication', { status: 403, applied: false });
    }

    const isSafeRevisionSegment = (value: string | undefined | null): value is string =>
      Boolean(value && value.length <= 128 && /^[A-Za-z0-9._:@-]+$/.test(value) && value !== '.' && value !== '..');

    let pathRevision: string | undefined;
    if (revisionVersioned) {
      let decoded: string;
      try {
        decoded = decodeURIComponent(segments[1] ?? '');
      } catch {
        throw new CloudError('INVALID_ARGUMENT', 'Invalid game file revision', { status: 400, applied: false });
      }
      if (!isSafeRevisionSegment(decoded)) {
        throw new CloudError('INVALID_ARGUMENT', 'Invalid game file revision', { status: 400, applied: false });
      }
      const queryRev = reqUrl.searchParams.get('revision') ?? reqUrl.searchParams.get('rev');
      if (queryRev !== null && queryRev !== decoded) {
        throw new CloudError('INVALID_ARGUMENT', 'Conflicting revision query parameter', { status: 400, applied: false });
      }
      if (verifiedToken && verifiedToken.rev !== decoded) {
        if (isStudioEntry) return respondStudioStartupFailure(400);
        throw new CloudError('INVALID_ARGUMENT', 'Conflicting revision in preview token and path', {
          status: 400,
          applied: false,
        });
      }
      pathRevision = decoded;
    }

    const explicitRevisionQuery = reqUrl.searchParams.get('revision');

    try {
      if (pin && !versioned && relativePath === 'index.html') {
        // Keep the frame on its original host and drop per-user preview tokens on the canonical
        // public publication URL so relative static assets share one CDN cache key across visitors.
        await deps.play.resolvePublishedTemplate(id, pin);
        reqUrl.pathname = `${base}/.publication/${pin}/index.html`;
        reqUrl.searchParams.delete('templatePublicationId');
        reqUrl.searchParams.delete('gpt');
        reqUrl.searchParams.delete('rev');
        c.header('Cache-Control', 'no-store');
        if (!isolatedPreview) c.header('Access-Control-Allow-Origin', '*');
        c.header('Referrer-Policy', 'no-referrer');
        return c.redirect(reqUrl.pathname + reqUrl.search, 302);
      }

      if (explicitRevisionQuery !== null && !pin && !revisionVersioned && !verifiedToken && relativePath === 'index.html') {
        if (!isSafeRevisionSegment(explicitRevisionQuery)) {
          if (isStudioEntry) return respondStudioStartupFailure(400);
          throw new CloudError('INVALID_ARGUMENT', 'Invalid game file revision', { status: 400, applied: false });
        }
        // Authorize and resolve entry before redirecting so revoked shares (410),
        // unauthorized drafts (401/403), missing games (404), and share redirects
        // are handled authoritatively instead of leaking a blind 302.
        const resolvedKind = await deps.play.resolveAuthorizedPlayKind({
          gameId: id,
          auth: isolatedPreview ? null : getOptionalAuth(c),
          revision: explicitRevisionQuery,
          previewToken: verifiedToken,
        });
        if (resolvedKind !== 'share') {
          // Pin untokenized ?revision=<rev> entry loads into a /.revision/<rev>/ path prefix so
          // relative subresources inherit the same revision and cannot tear across concurrent writes.
          reqUrl.pathname = `${base}/.revision/${encodeURIComponent(explicitRevisionQuery)}/index.html`;
          reqUrl.searchParams.delete('revision');
          reqUrl.searchParams.delete('rev');
          c.header('Cache-Control', 'no-store');
          if (!isolatedPreview) c.header('Access-Control-Allow-Origin', '*');
          c.header('Referrer-Policy', 'no-referrer');
          return c.redirect(reqUrl.pathname + reqUrl.search, 302);
        }
      }

      const served = await deps.play.servePlayFile({
        gameId: id,
        templatePublicationId: pin ?? undefined,
        pathRevisionPinned: Boolean(pathRevision),
        previewTokenInUrl,
        relativePath,
        isolatedPreview,
        auth: isolatedPreview ? null : getOptionalAuth(c),
        previewToken: verifiedToken,
        ifNoneMatch: c.req.header('if-none-match') ?? null,
        rangeHeader: c.req.header('range') ?? null,
        query: {
          rev: pathRevision || reqUrl.searchParams.get('revision') || reqUrl.searchParams.get('rev') || undefined,
          gameStartup: reqUrl.searchParams.get('gameStartup') === '1',
          omBridge: reqUrl.searchParams.get('omBridge'),
          audioBridge: reqUrl.searchParams.get('audioBridge') === '1',
          omViewportGuard: reqUrl.searchParams.get('omViewportGuard') === '1',
          isIframeDest: c.req.header('sec-fetch-dest') === 'iframe',
        },
      });

      const body = served.status === 304 || served.status === 416 ? null : new Uint8Array(served.body);
      return new Response(body, {
        status: served.status,
        headers: served.headers,
      });
    } catch (error) {
      const mapped = shelfErrorToCloudError(error) ?? error;
      if (!pin && !pathRevision && !verifiedToken && !reqUrl.searchParams.has('revision') && !reqUrl.searchParams.has('rev') && shouldFallthrough(mapped, isolatedPreview)) {
        await next();
        return;
      }
      if (isStudioEntry) {
        const status = isCloudError(mapped) ? mapped.status : 503;
        return respondStudioStartupFailure(status);
      }
      throw mapped;
    }
  };

  const handlePlayOptions = () =>
    new Response(null, {
      status: 204,
      headers: {
        'Access-Control-Allow-Origin': '*',
        'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
        'Access-Control-Allow-Headers': 'Range, If-None-Match, x-opengame-preview-token',
        'Access-Control-Max-Age': '600',
      },
    });

  router.options('/:id/play', handlePlayOptions);
  router.options('/:id/play/*', handlePlayOptions);
  router.get('/:id/play', maybeAuth, handleServePlay);
  router.get('/:id/play/*', maybeAuth, handleServePlay);

  return router;
}

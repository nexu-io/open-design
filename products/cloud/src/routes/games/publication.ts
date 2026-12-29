import { CLOUD_API_PREFIX } from '../../../shared/api-paths.ts';
import { gameExportReport, type GameExportStorage } from '../../services/game-export-download.ts';
import { randomUUID } from 'node:crypto';
import type { PublishApprovals } from '../../../shared/publish-approval.ts';
import { isCloudPublishBrowserActor, requireCloudPublishApproval } from '../../services/publish-approval.ts';
import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { loadShelfSdk } from '../../../gateway/cloud/shelf/client.ts';
import { withGameRequestHeaders } from '../../../gateway/cloud/shelf/request-context.ts';
import type { CloudTrackingHandle } from '../../cloud-tracking.ts';
import {
  TRACKING_V2_PRODUCT,
  TRACKING_V2_SCHEMA_VERSION,
  type V2Caller,
  type V2ExportFormat,
  type V2WorkType,
} from '../../../tracking/v2/enums.ts';
import { normalizeClientApp } from '../../../tracking/v2/contract.ts';
import type { AuthEnv } from '../../auth/middleware.ts';
import { resolveAuthClientAppRaw, type AuthContext } from '../../contracts/auth.ts';
import { CloudError } from '../../contracts/errors.ts';
import { WindowedRateLimiter, resolveTrustedClientIp } from '../../infra/request-rate-limit.ts';
import { gameMimeForPath, normalizeGamePlayAssetPath } from '../../services/game-play-service.ts';
import { fileContentVersion, getMimeType } from '../../studio/etag.ts';
import type { DesignWebPublishService } from '../../services/design-web-publish.ts';
import type { MotionWebPublishService } from '../../services/motion-web-publish.ts';
import type { GameWebPublishService } from '../../services/game-web-publish.ts';
import { auditGameRevision, channelExportOptions, exportGameChannel, resolveReleaseRevision } from '../../services/game-release-tools.ts';
import { GAME_CDN_ORIGINS } from '../../../shared/game-preview-policy.ts';
import { NO_STORE_HEADERS } from '../../../shared/http-header.ts';

/** Prevent browsers and Cloudflare edge caches from storing revocable frozen share assets or errors. */
const SHARE_NO_STORE_HEADERS = NO_STORE_HEADERS;

/**
 * Bounded public/edge caching for immutable frozen game shares (OPEND-6387).
 * Allows Cloudflare edge cache hits under burst traffic while capping the
 * post-revocation edge TTL window to 60 seconds (plus SWR).
 * Includes `no-transform` so Cloudflare skips Email Obfuscation / HTML
 * rewrites that otherwise strip the origin's strong `ETag` on `text/html`.
 */
export const GAME_SHARE_CACHE_HEADERS = {
  'Cache-Control': 'public, max-age=30, stale-while-revalidate=60, no-transform',
  'CDN-Cache-Control': 'public, max-age=60, stale-while-revalidate=120',
  'Cloudflare-CDN-Cache-Control': 'public, max-age=60, stale-while-revalidate=120',
} as const;

function ifNoneMatchMatches(header: string | undefined, etag: string): boolean {
  if (!header) return false;
  const trimmed = header.trim();
  if (trimmed === '*') return true;
  const normalizedTarget = etag.startsWith('W/') ? etag.slice(2) : etag;
  for (const candidate of trimmed.split(',')) {
    const token = candidate.trim();
    if (!token) continue;
    const normalizedCandidate = token.startsWith('W/') ? token.slice(2) : token;
    if (normalizedCandidate === normalizedTarget) return true;
  }
  return false;
}

function parseQualityHeader(header: string): Array<{ value: string; q: number; index: number }> {
  return header
    .split(',')
    .map((entry, index) => {
      const [rawValue, ...params] = entry.split(';').map(part => part.trim()).filter(Boolean);
      const value = (rawValue ?? '').toLowerCase();
      let q = 1;
      for (const param of params) {
        const match = /^q\s*=\s*([0-9]+(?:\.[0-9]+)?|\.[0-9]+)$/i.exec(param);
        if (match) {
          const parsed = Number(match[1]);
          if (Number.isFinite(parsed)) q = Math.max(0, Math.min(1, parsed));
          break;
        }
      }
      return { value, q, index };
    })
    .filter(item => item.value.length > 0)
    .sort((a, b) => (b.q - a.q) || (a.index - b.index));
}

function wantsUnavailableShareHtml(accept: string | undefined, secFetchDest: string | undefined): boolean {
  if (secFetchDest === 'document') return true;
  if (!accept || !accept.trim()) return true;
  const ranges = parseQualityHeader(accept);
  if (!ranges.length) return true;
  const bestFor = (target: 'text/html' | 'application/xhtml+xml' | 'application/json') => {
    const [targetType] = target.split('/');
    let matched: { q: number; specificity: number; index: number } | undefined;
    for (const range of ranges) {
      let specificity = -1;
      if (range.value === target) specificity = 2;
      else if (range.value === `${targetType}/*`) specificity = 1;
      else if (range.value === '*/*') specificity = 0;
      if (specificity < 0) continue;
      if (
        !matched
        || specificity > matched.specificity
        || (specificity === matched.specificity && (range.q > matched.q || (range.q === matched.q && range.index < matched.index)))
      ) {
        matched = { q: range.q, specificity, index: range.index };
      }
    }
    return matched?.q ?? 0;
  };
  const explicitXhtmlQ = ranges.find(range => range.value === 'application/xhtml+xml')?.q ?? 0;
  const htmlQ = Math.max(bestFor('text/html'), explicitXhtmlQ);
  const jsonQ = bestFor('application/json');
  if (htmlQ <= 0 && jsonQ <= 0) return false;
  return htmlQ >= jsonQ;
}

function prefersChineseLanguage(acceptLanguage: string | undefined): boolean {
  if (!acceptLanguage || !acceptLanguage.trim()) return false;
  for (const item of parseQualityHeader(acceptLanguage)) {
    if (item.q <= 0) continue;
    const primary = item.value.split('-')[0];
    if (primary === 'zh') return true;
    if (primary === 'en') return false;
  }
  return false;
}

function buildUnavailableShareHtml(kind: 'game' | 'motion' | 'design', acceptLanguage: string | undefined): string {
  const isZh = prefersChineseLanguage(acceptLanguage);
  const lang = isZh ? 'zh-CN' : 'en';
  const title = kind === 'game'
    ? (isZh ? '游戏链接不可用' : 'Game Link Unavailable')
    : (isZh ? '分享链接不可用' : 'Share Link Unavailable');
  const heading = kind === 'game'
    ? (isZh ? '游戏链接不可用' : 'This game link is unavailable')
    : (isZh ? '分享链接不可用' : 'This share link is unavailable');
  const description = kind === 'game'
    ? (isZh
      ? '该游戏的公开分享已被关闭，或此链接已失效。如需继续试玩，请联系作者获取新的分享链接。'
      : 'This shared game link has been turned off or is no longer available. Ask the creator for an updated link to play.')
    : (isZh
      ? '该作品的公开分享已被关闭，或此链接已失效。'
      : 'This shared link has been turned off or is no longer available.');
  return `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${title}</title>
  <style>
    :root { color-scheme: dark light; }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      min-height: 100vh;
      display: grid;
      place-items: center;
      padding: 24px;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif;
      background: #0d0f14;
      color: #f4f6fb;
    }
    @media (prefers-color-scheme: light) {
      body { background: #f5f6f8; color: #14171f; }
      .card { background: #ffffff; border-color: rgba(20, 23, 31, 0.1); box-shadow: 0 12px 36px rgba(20, 23, 31, 0.08); }
      .desc { color: #525b6c; }
      .badge { background: rgba(20, 23, 31, 0.06); color: #525b6c; }
    }
    .card {
      width: min(440px, 100%);
      padding: 32px 28px;
      border-radius: 18px;
      background: #161922;
      border: 1px solid rgba(255, 255, 255, 0.08);
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.35);
      text-align: center;
    }
    .badge {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      width: 48px;
      height: 48px;
      border-radius: 14px;
      margin-bottom: 18px;
      background: rgba(255, 255, 255, 0.07);
      color: #9aa4b8;
      font-size: 22px;
      font-weight: 600;
    }
    h1 {
      margin: 0 0 10px;
      font-size: 20px;
      line-height: 1.35;
      font-weight: 600;
    }
    .desc {
      margin: 0;
      font-size: 14px;
      line-height: 1.65;
      color: #a3adbf;
    }
  </style>
</head>
<body>
  <main class="card" role="main">
    <div class="badge" aria-hidden="true">!</div>
    <h1>${heading}</h1>
    <p class="desc">${description}</p>
  </main>
</body>
</html>`;
}

function unavailableShareResponse(kind: 'game' | 'motion' | 'design', acceptLanguage: string | undefined): Response {
  return new Response(buildUnavailableShareHtml(kind, acceptLanguage), {
    status: 404,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "sandbox; default-src 'none'; style-src 'unsafe-inline'",
      ...SHARE_NO_STORE_HEADERS,
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Origin-Agent-Cluster': '?1',
      Vary: 'Accept, Accept-Language',
    },
  });
}

export const gameRequestContext: MiddlewareHandler<AuthEnv> = (c, next) =>
  withGameRequestHeaders(c.req.raw.headers, next);

function getAuthContext(c: Context<AuthEnv>): AuthContext {
  const auth = c.get('auth');
  if (!auth) throw new CloudError('UNAUTHORIZED', 'Authentication required', { status: 401 });
  return auth;
}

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

function publicationRouter() {
  const router = new Hono<AuthEnv>();
  router.onError((error, c) => {
    const shelfCode = shelfErrorCode(error);
    if (shelfCode !== null) {
      error = shelfCode === 'not_found' ? new CloudError('NOT_FOUND', 'Game file or revision was not found.')
        : shelfCode === 'invalid_request' || shelfCode === 'invalid_path'
          ? new CloudError('INVALID_ARGUMENT', 'Invalid game file or revision.', { status: 400, applied: false })
          : shelfCode === 'unavailable'
            ? new CloudError('SERVICE_UNAVAILABLE', 'Game storage is temporarily unavailable.', { status: 503, applied: false })
            : new CloudError('STORAGE_ERROR', 'Game storage could not complete the request.');
    }
    if (!(error instanceof CloudError)) throw error;
    if (error.status === 423) c.header('Retry-After', String(error.details?.retryAfterSeconds ?? 3));
    return c.json(error.toJSON(), error.status as ContentfulStatusCode, SHARE_NO_STORE_HEADERS);
  });
  return router;
}

export function mapGameChannelExportFormat(rawFormat: string | null | undefined): V2ExportFormat {
  const normalized = (rawFormat ?? 'zip').trim().toLowerCase();
  if (normalized === 'wechat' || normalized === 'wechat_minigame') return 'wechat_package';
  if (normalized === 'douyin' || normalized === 'douyin_minigame') return 'douyin_minigame';
  if (normalized === 'taptap') return 'taptap';
  if (normalized === 'playgama') return 'playgama';
  if (normalized === 'openpaas') return 'openpaas';
  if (normalized === 'playable_ad' || normalized.includes('playable')) return 'playable_ad';
  if (normalized === 'zip') return 'source_zip';
  return 'html_bundle';
}

export function gameFileRoutes(
  service: GameWebPublishService,
  auth?: MiddlewareHandler<AuthEnv>,
  options?: { cloudTracking?: CloudTrackingHandle; exportStorage?: GameExportStorage },
) {
  const router = publicationRouter();
  if (auth) router.use('/:id/files', auth).use('/:id/export', auth).use('/:id/compliance-audit', auth).use('/:id/playtests/:file', auth);
  const loadReadableGame = (actor: AuthContext, id: string) =>
    typeof service.readableProject === 'function'
      ? service.readableProject(actor, id)
      : service.project(actor, id);

  router.get('/:id/files', async c => {
    const game = await loadReadableGame(getAuthContext(c), c.req.param('id'));
    const { files, revision } = await service.files.listWithRevision(game, c.req.query('revision'));
    return c.json(revision ? { files, revision } : { files }, 200, { 'Cache-Control': 'no-store' });
  });
  router.get('/:id/playtests/:file', async c => {
    const game = await loadReadableGame(getAuthContext(c), c.req.param('id'));
    const filename = c.req.param('file');
    if (!/^[A-Za-z0-9_-]+\.(?:png|jpe?g|webp)$/i.test(filename)) throw new CloudError('NOT_FOUND', 'Playtest image was not found.');
    const image = await service.files.playtestImage(game, filename);
    if (!image) throw new CloudError('NOT_FOUND', 'Playtest image was not found.');
    return new Response(new Uint8Array(image), { headers: { 'Content-Type': gameMimeForPath(filename), 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' } });
  });
  router.get('/:id/compliance-audit', async c => {
    const game = await service.project(getAuthContext(c), c.req.param('id'));
    const revision = await resolveReleaseRevision(service.files, game, c.req.query('revision'));
    const chinaStore = ['1', 'true'].includes(c.req.query('chinaStore') ?? '');
    return c.json(await auditGameRevision(service.files, game, revision, chinaStore), 200, { 'Cache-Control': 'no-store' });
  });
  router.get('/:id/export', async c => {
    const actor = getAuthContext(c);
    const url = new URL(c.req.url);
    const rawFormat = url.searchParams.get('format') ?? 'zip';
    const isChannelPublishExport = url.searchParams.has('format') && rawFormat !== 'zip';
    const game = isChannelPublishExport
      ? await service.project(actor, c.req.param('id'))
      : await loadReadableGame(actor, c.req.param('id'));
    const startedMs = Date.now();
    const exportId = randomUUID();
    const v2Format = mapGameChannelExportFormat(rawFormat);
    const caller: V2Caller =
      actor.authMethod === 'pilot_turn'
        ? 'own_agent'
        : actor.authMethod === 'oauth_bearer' || actor.entry === 'mcp'
          ? 'external_client'
          : 'user';
    const clientApp =
      caller === 'external_client'
        ? normalizeClientApp(resolveAuthClientAppRaw(actor)).clientApp
        : undefined;
    const isReportOnly = url.searchParams.get('report') === '1';
    const signedReport = isReportOnly && url.pathname.startsWith(CLOUD_API_PREFIX + '/');
    const emitGameExport = (
      outcome: 'success' | 'failure',
      failure?: { stage: 'validation' | 'package'; code: 'invalid_project' | 'package_failed'; category: 'user' | 'infra' },
    ) => {
      if (isReportOnly && !signedReport) return;
      options?.cloudTracking?.trackExportFinished(
        {
          accountId: actor.appUserId ?? actor.userId,
          workspaceId: actor.externalWorkspaceId ?? null,
          workspaceType: actor.workspaceType ?? 'personal',
          email: actor.email ?? null,
          studio: 'game',
          workType: 'game',
          surface: caller === 'external_client' ? 'external_mcp' : 'cloud_web',
          traceId: exportId,
        },
        {
          export_id: exportId,
          attempt_no: 1,
          work_id: game.id,
          format: v2Format,
          caller,
          ...(clientApp ? { client_app: clientApp } : {}),
          outcome,
          ...(outcome === 'failure'
            ? {
                failure_stage: failure?.stage ?? 'package',
                failure_code: failure?.code ?? 'package_failed',
                failure_category: failure?.category ?? 'infra',
              }
            : {}),
          duration_ms: Math.max(0, Date.now() - startedMs),
        },
      );
    };
    try {
      if (signedReport) {
        const report = await gameExportReport(options?.exportStorage, service.files, actor, game, url, c.req.raw.signal);
        emitGameExport(report.passed ? 'success' : 'failure');
        return c.json(report, 200, { 'Cache-Control': 'private, no-store' });
      }
      if (url.searchParams.has('format') && url.searchParams.get('format') !== 'zip') {
        const optionsExport = channelExportOptions(url.searchParams, game.title || game.id);
        const { data, ...report } = await exportGameChannel(service.files, actor, game, c.req.query('revision'), optionsExport);
        if (isReportOnly) {
          url.searchParams.delete('report');
          url.searchParams.set('revision', report.revision);
          return c.json({ ...report, downloadUrl: url.pathname + url.search }, 200, { 'Cache-Control': 'no-store' });
        }
        emitGameExport(report.passed ? 'success' : 'failure');
        return new Response(new Uint8Array(data), { headers: {
          'Content-Type': report.mimeType, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
          'Content-Disposition': 'attachment; filename="' + encodeURIComponent(report.fileName) + '"',
          'X-OpenMotion-Export-Passed': String(report.passed),
          'Content-Security-Policy': "sandbox; default-src 'none'",
        } });
      }
      const mode = url.searchParams.get('bundle') ?? 'default';
      if (mode !== 'default' && mode !== 'es2017') throw new CloudError('INVALID_ARGUMENT', 'Unsupported bundle mode.');
      if (typeof service.files.exportWithMeta !== 'function') {
        const data = await service.files.export(actor, game, c.req.query('revision'), mode);
        emitGameExport('success');
        return new Response(new Uint8Array(data), { headers: {
          'Content-Type': 'application/zip', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
          'Content-Disposition': 'attachment; filename="' + encodeURIComponent(game.id) + '.zip"',
        } });
      }
      const { data, etag } = await service.files.exportWithMeta(actor, game, c.req.query('revision'), mode);
      const cacheHeaders = {
        'Cache-Control': 'private, max-age=30, must-revalidate',
        'ETag': etag,
        'Vary': 'Authorization, Cookie',
      };
      if (ifNoneMatchMatches(c.req.header('if-none-match'), etag)) {
        emitGameExport('success');
        return new Response(null, { status: 304, headers: cacheHeaders });
      }
      emitGameExport('success');
      return new Response(new Uint8Array(data), { headers: {
        ...cacheHeaders,
        'Content-Type': 'application/zip', 'X-Content-Type-Options': 'nosniff',
        'Content-Disposition': 'attachment; filename="' + encodeURIComponent(game.id) + '.zip"',
      } });
    } catch (error) {
      if (error instanceof CloudError && error.code === 'INVALID_ARGUMENT') {
        emitGameExport('failure', { stage: 'validation', code: 'invalid_project', category: 'user' });
      } else {
        emitGameExport('failure');
      }
      throw error;
    }
  });
  return router;
}

export function webPublicationRoutes(
  service: GameWebPublishService | MotionWebPublishService | DesignWebPublishService, auth: MiddlewareHandler<AuthEnv>,
  gate?: {
    approvals: PublishApprovals;
    origin: string;
    kind: 'motion' | 'game' | 'design';
    resolveShareShellBaseUrl?: (request: Request) => string | undefined;
  },
) {
  const router = publicationRouter();
  router.use('/:id', gameRequestContext, auth);
  const shellBaseFor = (request: Request) =>
    gate?.kind === 'game' ? gate.resolveShareShellBaseUrl?.(request) : undefined;
  router.get('/:id', async c => {
    const shellBaseUrl = shellBaseFor(c.req.raw);
    const result = shellBaseUrl && 'files' in service
      ? await service.status(getAuthContext(c), c.req.param('id'), c.req.query('revision'), shellBaseUrl)
      : await service.status(getAuthContext(c), c.req.param('id'), c.req.query('revision'));
    return c.json(result, 200, { 'Cache-Control': 'no-store' });
  });
  router.post('/:id', async c => {
    const payload = await c.req.text();
    let body;
    try { body = JSON.parse(payload || '{}'); }
    catch { throw new CloudError('INVALID_ARGUMENT', 'Expected a JSON publication request.'); }
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new CloudError('INVALID_ARGUMENT', 'Expected a publication object.');
    const actor = getAuthContext(c);
    if (body.workspaceId && body.workspaceId !== actor.workspaceId) throw new CloudError('FORBIDDEN', 'Workspace does not match the signed-in user.');
    const mode = body.deployMode ?? 'publish';
    if (!['publish', 'resume', 'new_link'].includes(mode)) throw new CloudError('INVALID_ARGUMENT', 'Unknown publication mode.');
    if (body.revision !== undefined && (typeof body.revision !== 'string' || !body.revision)) {
      throw new CloudError('INVALID_ARGUMENT', 'Expected a non-empty revision.');
    }
    if (body.pinRevision !== undefined && typeof body.pinRevision !== 'boolean') {
      throw new CloudError('INVALID_ARGUMENT', 'Expected a boolean pinRevision flag.');
    }
    const id = c.req.param('id');
    let expectedRevision = body.revision as string | undefined;
    const pinRevision = body.pinRevision === true;
    if (pinRevision && !expectedRevision) {
      throw new CloudError('INVALID_ARGUMENT', 'pinRevision requires a revision.');
    }
    let expectedPublication: string | undefined;
    const shellBaseUrl = shellBaseFor(c.req.raw);
    if (gate && !isCloudPublishBrowserActor(actor, c.req.header('Authorization'))) {
      const approval = await requireCloudPublishApproval(gate.approvals, gate.origin, actor, gate.kind, id, mode, body.revision, body.approvalId,
        () => (shellBaseUrl && 'files' in service
          ? service.approvalSelection(actor, id, mode, pinRevision ? expectedRevision : undefined, shellBaseUrl)
          : service.approvalSelection(actor, id, mode, pinRevision ? expectedRevision : undefined)));
      if (approval.required) return c.json(approval.required, 409, { 'Cache-Control': 'no-store' });
      expectedPublication = approval.expectedPublication;
      expectedRevision = approval.expectedRevision;
    }
    const changeOptions = (pinRevision || (shellBaseUrl && 'files' in service))
      ? { ...(pinRevision ? { pinRevision: true } : {}), ...(shellBaseUrl && 'files' in service ? { shellBaseUrl } : {}) }
      : undefined;
    return c.json(await service.change(actor, id, mode, expectedRevision, expectedPublication, changeOptions));
  });
  router.delete('/:id', async c => {
    const actor = getAuthContext(c);
    const id = c.req.param('id');
    let expectedPublication: string | undefined;
    const shellBaseUrl = shellBaseFor(c.req.raw);
    if (gate && !isCloudPublishBrowserActor(actor, c.req.header('Authorization'))) {
      const approval = await requireCloudPublishApproval(gate.approvals, gate.origin, actor, gate.kind, id, 'stop', undefined, c.req.header('X-Publish-Approval-Id'),
        () => (shellBaseUrl && 'files' in service
          ? service.approvalSelection(actor, id, 'stop', undefined, shellBaseUrl)
          : service.approvalSelection(actor, id, 'stop')));
      if (approval.required) return c.json(approval.required, 409, { 'Cache-Control': 'no-store' });
      expectedPublication = approval.expectedPublication;
    }
    return c.json(await service.change(
      actor,
      id,
      'stop',
      undefined,
      expectedPublication,
      shellBaseUrl && 'files' in service ? { shellBaseUrl } : undefined,
    ));
  });
  return router;
}

const SHARE_TRACK_EVENTS = new Set(['page_viewed', 'work_load_finished', 'element_clicked']);
const SHARE_TRACK_PER_IP_PER_MIN = 60;
const SHARE_TRACK_PER_SLUG_PER_MIN = 300;
const SHARE_TRACK_GLOBAL_PER_MIN = 1200;

function escapeInlineJson(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll('<', '\\u003c')
    .replaceAll('>', '\\u003e')
    .replaceAll('&', '\\u0026')
    .replaceAll('\u2028', '\\u2028')
    .replaceAll('\u2029', '\\u2029');
}

function buildShareTrackingSnippet(params: {
  slug: string;
  workId: string;
  kind: 'game' | 'motion' | 'design';
  workType?: V2WorkType;
  appOrigin: string;
  trackUrl: string;
}): string {
  const cfg = escapeInlineJson(params);
  // Deterministic script (no server-side random tokens) so frozen share HTML bytes stay stable across requests.
  return `<script data-od-tracking-v2="1">(function(){try{if(navigator&&(navigator.doNotTrack==="1"||navigator.globalPrivacyControl===true))return;var qs=new URLSearchParams(location.search||"");if(qs.get("od_shell")==="1")return;var C=${cfg};var uuid=function(){try{if(crypto&&crypto.randomUUID)return crypto.randomUUID();}catch(_){}return"xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g,function(ch){var r=Math.random()*16|0;return(ch==="x"?r:(r&3|8)).toString(16);});};var devId=uuid(),visId=uuid(),loadId=uuid(),t0=Date.now(),settled=false;var refKind=function(){var r=document.referrer||"";if(!r)return"direct";var l=r.toLowerCase();if(l.indexOf("open-design.ai")>=0)return"internal";if(l.indexOf("weixin")>=0||l.indexOf("wechat")>=0)return"wechat";if(l.indexOf("twitter.com")>=0||l.indexOf("x.com")>=0||l.indexOf("t.co")>=0)return"x";if(l.indexOf("discord")>=0)return"discord";if(l.indexOf("reddit.com")>=0)return"reddit";if(l.indexOf("google.")>=0||l.indexOf("bing.")>=0||l.indexOf("baidu.")>=0)return"search";return"other";};var utm={};["utm_source","utm_medium","utm_campaign","utm_content","utm_term"].forEach(function(k){var v=qs.get(k);if(v)utm[k]=v.slice(0,128);});var locale=(navigator&&navigator.language)?String(navigator.language).slice(0,32):undefined;var tz;try{tz=Intl.DateTimeFormat().resolvedOptions().timeZone;}catch(_){}var utcOff=-new Date().getTimezoneOffset();var send=function(name,props,traceId){var pkt={event_id:uuid(),event_name:name,schema_version:${TRACKING_V2_SCHEMA_VERSION},occurred_at:new Date().toISOString(),emitter:"client",product:"${TRACKING_V2_PRODUCT}",surface:"cloud_web",studio:C.kind,work_type:C.workType||C.kind,device_id:devId,visit_id:visId,properties:props};if(traceId)pkt.trace_id=traceId;if(locale)pkt.locale=locale;if(tz)pkt.timezone=tz;if(typeof utcOff==="number"&&isFinite(utcOff))pkt.utc_offset_minutes=utcOff;try{fetch(C.trackUrl,{method:"POST",credentials:"omit",keepalive:true,headers:{"content-type":"application/json"},body:JSON.stringify({device_id:devId,events:[pkt]})}).catch(function(){});}catch(_){}};var pv=Object.assign({page:"share",share_id:C.slug,work_id:C.workId,is_owner_view:false,referrer_kind:refKind(),load_ms:typeof performance!=="undefined"?Math.max(0,Math.round(performance.now())):0},utm);send("page_viewed",pv);var finishLoad=function(outcome,code,cat){if(settled)return;settled=true;var p={load_id:loadId,work_id:C.workId,load_scene:"share_page",share_id:C.slug,is_owner_view:false,outcome:outcome,duration_ms:Math.max(0,Date.now()-t0)};if(code)p.failure_code=code;if(cat)p.failure_category=cat;send("work_load_finished",p,loadId);};if(document.readyState==="complete"){finishLoad("success");}else{window.addEventListener("load",function(){finishLoad("success");},{once:true});}window.addEventListener("error",function(){finishLoad("failure","runtime_error","product");},{once:true});window.addEventListener("pagehide",function(){finishLoad("cancelled");},{once:true});document.addEventListener("click",function(ev){var el=ev.target&&ev.target.closest?ev.target.closest("[data-od-share-cta],a[href]"):null;if(!el)return;var href=el.getAttribute("href")||"";var isCta=el.hasAttribute("data-od-share-cta")||href.indexOf(C.appOrigin)===0;if(!isCta)return;try{if(href){var u=new URL(href,C.appOrigin);u.searchParams.set("od_ref_share",C.slug);u.searchParams.set("od_ref_work",C.workId);el.setAttribute("href",u.toString());}}catch(_){}send("element_clicked",{page:"share",area:"share_page",element:"make_one_like_this",share_id:C.slug,work_id:C.workId,hook_id:"share_remix",entry_id:uuid()});},true);}catch(_){}})();</script>`;
}

function injectShareTrackingIntoHtml(html: Buffer, snippet: string): Buffer {
  const text = html.toString('utf8');
  if (text.includes('data-od-tracking-v2="1"')) return html;
  const bodyClose = text.lastIndexOf('</body>');
  if (bodyClose !== -1) {
    return Buffer.from(`${text.slice(0, bodyClose)}${snippet}${text.slice(bodyClose)}`, 'utf8');
  }
  return Buffer.from(`${text}${snippet}`, 'utf8');
}

export const GAME_RUNTIME_ANALYTICS_RELAY_PATH = '/t/events';
export const DEFAULT_GAME_RUNTIME_TRACERT_UPSTREAM = 'https://tracert-analytics.com/t/events';
const MAX_RELAY_BODY_BYTES = 48 * 1024; // 49,152 bytes (Collector v1 hard limit)
const MAX_RELAY_BATCH_EVENTS = 100;
const RELAY_UPSTREAM_TIMEOUT_MS = 5000;

function relayCorsHeaders(): Record<string, string> {
  return {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  };
}

/**
 * Reads up to `maxBytes` from a Request stream, cancelling immediately if the body exceeds the cap
 * so unauthenticated chunked requests without `Content-Length` cannot allocate unbounded memory.
 */
async function readBoundedRequestBody(req: Request, maxBytes: number): Promise<Uint8Array | null> {
  const stream = req.body;
  if (!stream) return new Uint8Array(0);
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return out;
}

/**
 * Same-origin Tracert Collector v1 relay mounted on the public share host (`/t/events`).
 *
 * Solves three browser constraints for sandboxed game shares (`sandbox allow-scripts allow-pointer-lock`):
 * 1. Sandboxed shares send `Origin: null`, which Tracert Collector rejects with `403 ORIGIN_NOT_ALLOWED`.
 *    Relaying server-to-server omits `Origin: null` and cookies cleanly.
 * 2. Keeps requests on the share host (`/t/events`, no `analytics` keyword) to avoid AdBlocker drops.
 * 3. Strictly validates `schema_version === 1`, `spmA === expectedSpmA`, optional top-level `scope_id`
 *    (non-empty string, <= 128 chars, no control chars), `1..100` batch entries, and `<= 48 KiB`
 *    so the route cannot be abused as an open proxy.
 *
 * Note on `scope_id` trust model:
 * Just like direct browser ingestion to Tracert Collector v1 (where `spmA: 5` is a public write-only
 * site ID), `scope_id` is client-asserted and validated for syntax/bounds only — the relay runs on the
 * hot unauthenticated beacon path before session/DB resolution and intentionally does not perform a
 * per-beacon publication ownership lookup.
 */
export function tracertRelayRoutes(options: {
  spmA: number;
  upstreamEndpoint?: string;
  fetchFn?: typeof fetch;
}) {
  const router = new Hono();
  const upstream = (options.upstreamEndpoint || DEFAULT_GAME_RUNTIME_TRACERT_UPSTREAM).trim();
  const fetchImpl = options.fetchFn ?? fetch;

  router.options('/', () => new Response(null, { status: 204, headers: relayCorsHeaders() }));

  router.post('/', async (c) => {
    const headers = relayCorsHeaders();
    const contentLengthHeader = c.req.header('content-length');
    if (contentLengthHeader) {
      const declaredBytes = Number(contentLengthHeader);
      if (Number.isFinite(declaredBytes) && declaredBytes > MAX_RELAY_BODY_BYTES) {
        return new Response(JSON.stringify({ code: 'PAYLOAD_TOO_LARGE' }), {
          status: 413,
          headers: { ...headers, 'Content-Type': 'application/json' },
        });
      }
    }

    const rawBytes = await readBoundedRequestBody(c.req.raw, MAX_RELAY_BODY_BYTES);
    if (rawBytes === null) {
      return new Response(JSON.stringify({ code: 'PAYLOAD_TOO_LARGE' }), {
        status: 413,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }
    if (rawBytes.byteLength === 0) {
      return new Response(JSON.stringify({ code: 'EMPTY_BODY' }), {
        status: 400,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }

    let payload: unknown;
    try {
      payload = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(rawBytes));
    } catch {
      return new Response(JSON.stringify({ code: 'INVALID_JSON' }), {
        status: 400,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return new Response(JSON.stringify({ code: 'INVALID_PAYLOAD' }), {
        status: 400,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }

    const record = payload as Record<string, unknown>;
    if (record.schema_version !== 1 || !Array.isArray(record.batch)) {
      return new Response(JSON.stringify({ code: 'INVALID_SCHEMA' }), {
        status: 400,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }
    if (record.spmA !== options.spmA) {
      return new Response(JSON.stringify({ code: 'SPM_A_MISMATCH' }), {
        status: 403,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }
    if (record.scope_id !== undefined) {
      if (
        typeof record.scope_id !== 'string'
        || record.scope_id.trim().length === 0
        || record.scope_id.length > 128
        || /[\u0000-\u001f\u007f]/.test(record.scope_id)
      ) {
        return new Response(JSON.stringify({ code: 'INVALID_SCOPE_ID' }), {
          status: 400,
          headers: { ...headers, 'Content-Type': 'application/json' },
        });
      }
    }
    if (record.batch.length === 0 || record.batch.length > MAX_RELAY_BATCH_EVENTS) {
      return new Response(JSON.stringify({ code: 'INVALID_BATCH_SIZE' }), {
        status: 400,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }
    for (const item of record.batch) {
      if (
        !item
        || typeof item !== 'object'
        || Array.isArray(item)
        || (item as Record<string, unknown>).schema_version !== 1
        || (item as Record<string, unknown>).type !== 'capture'
        || typeof (item as Record<string, unknown>).event !== 'string'
      ) {
        return new Response(JSON.stringify({ code: 'INVALID_EVENT_ENVELOPE' }), {
          status: 400,
          headers: { ...headers, 'Content-Type': 'application/json' },
        });
      }
    }

    const forwardPayload: Record<string, unknown> = {
      schema_version: 1,
      spmA: record.spmA,
      ...(typeof record.scope_id === 'string' ? { scope_id: record.scope_id } : {}),
      batch: record.batch,
    };

    try {
      const upstreamRes = await fetchImpl(upstream, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(forwardPayload),
        signal: AbortSignal.timeout(RELAY_UPSTREAM_TIMEOUT_MS),
      });
      await upstreamRes.body?.cancel().catch(() => undefined);
      if (upstreamRes.ok || (upstreamRes.status >= 200 && upstreamRes.status < 300)) {
        return new Response(null, { status: 204, headers });
      }
      if (upstreamRes.status === 413 || upstreamRes.status === 429) {
        return new Response(null, { status: upstreamRes.status, headers });
      }
      return new Response(JSON.stringify({ code: 'UPSTREAM_REJECTED', upstreamStatus: upstreamRes.status }), {
        status: 502,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    } catch {
      return new Response(JSON.stringify({ code: 'UPSTREAM_UNAVAILABLE' }), {
        status: 502,
        headers: { ...headers, 'Content-Type': 'application/json' },
      });
    }
  });

  router.all('*', () => new Response(null, { status: 405, headers: relayCorsHeaders() }));
  return router;
}

/** Mounted before session resolution. Shared documents have an opaque origin even on localhost. */
export function publicPreviewRoutes(
  kind: 'game' | 'motion' | 'design',
  service: {
    origin: string;
    readShare(slug: string, name: string): Promise<Buffer>;
    readShareWithEtag?(slug: string, name: string): Promise<{ data: Buffer; etag?: string }>;
    resolveShareEntryPath?(slug: string): Promise<string>;
    getShareTrackingMeta?(slug: string): Promise<{ workId: string; ownerId: string; entryPath?: string; workType?: V2WorkType } | null>;
  },
  appOrigin: string,
  options?: {
    cloudTracking?: CloudTrackingHandle;
    rateLimiter?: WindowedRateLimiter;
    trustProxyHops?: number;
    analyticsEndpoint?: string;
    extraFrameAncestors?: readonly string[];
    shareTrackLimits?: {
      perIpPerMin?: number;
      perSlugPerMin?: number;
      globalPerMin?: number;
    };
  },
  legacyOptions?: { analyticsEndpoint?: string },
) {
  const analyticsEndpoint = options?.analyticsEndpoint ?? legacyOptions?.analyticsEndpoint;
  const router = publicationRouter();
  const shareRateLimiter = options?.rateLimiter ?? new WindowedRateLimiter();
  const trustProxyHops = options?.trustProxyHops ?? 0;
  const perIpLimit = options?.shareTrackLimits?.perIpPerMin ?? SHARE_TRACK_PER_IP_PER_MIN;
  const perSlugLimit = options?.shareTrackLimits?.perSlugPerMin ?? SHARE_TRACK_PER_SLUG_PER_MIN;
  const globalLimit = options?.shareTrackLimits?.globalPerMin ?? SHARE_TRACK_GLOBAL_PER_MIN;
  if (kind === 'game') router.use('*', gameRequestContext);
  router.use('*', async (c, next) => {
    c.header('Origin-Agent-Cluster', '?1');
    c.header('Content-Security-Policy', "sandbox; default-src 'none'");
    c.header('Cache-Control', SHARE_NO_STORE_HEADERS['Cache-Control']);
    c.header('CDN-Cache-Control', SHARE_NO_STORE_HEADERS['CDN-Cache-Control']);
    c.header('Cloudflare-CDN-Cache-Control', SHARE_NO_STORE_HEADERS['Cloudflare-CDN-Cache-Control']);
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Referrer-Policy', 'no-referrer');
    await next();
  });

  // Anonymous share-page Tracking v2 beacon scoped strictly to the valid published share slug.
  router.options('/:slug/__od_track', (c) => {
    c.header('Access-Control-Allow-Origin', '*');
    c.header('Access-Control-Allow-Methods', 'POST, OPTIONS');
    c.header('Access-Control-Allow-Headers', 'content-type');
    return c.body(null, 204);
  });
  router.post('/:slug/__od_track', bodyLimit({ maxSize: 32 * 1024 }), async (c) => {
    c.header('Access-Control-Allow-Origin', '*');
    const cloudTracking = options?.cloudTracking;
    if (!cloudTracking || !cloudTracking.isEnabled()) {
      return c.json({ ok: true, acceptedCount: 0, droppedCount: 0 }, 202);
    }
    const slug = c.req.param('slug');
    const clientIp = resolveTrustedClientIp(c.req.raw.headers, {
      trustProxyHops,
      fallback: 'unknown',
    });
    const ipAllowed = await shareRateLimiter.allow('share-tracking-ip', clientIp, {
      perKeyLimit: perIpLimit,
    });
    if (!ipAllowed) {
      return c.json({ error: 'Rate limit exceeded' }, 429);
    }
    const slugAllowed = await shareRateLimiter.allow('share-tracking-slug', `${kind}:${slug}`, {
      perKeyLimit: perSlugLimit,
      globalLimit,
    });
    if (!slugAllowed) {
      return c.json({ error: 'Rate limit exceeded' }, 429);
    }
    const meta = (await service.getShareTrackingMeta?.(slug)) ?? null;
    if (!meta) return c.notFound();
    let payload: unknown;
    try {
      payload = await c.req.json();
    } catch {
      return c.json({ error: 'Invalid JSON payload' }, 400);
    }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return c.json({ error: 'Invalid tracking payload' }, 400);
    }
    const raw = payload as { device_id?: unknown; events?: unknown };
    const rawEvents = Array.isArray(raw.events) ? raw.events.slice(0, 10) : [];
    const sanitizedEvents: Array<Record<string, unknown>> = [];
    for (const item of rawEvents) {
      if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
      const evt = item as Record<string, unknown>;
      const eventName = typeof evt.event_name === 'string' ? evt.event_name : '';
      if (!SHARE_TRACK_EVENTS.has(eventName)) continue;
      const rawProps =
        evt.properties && typeof evt.properties === 'object' && !Array.isArray(evt.properties)
          ? ({ ...(evt.properties as Record<string, unknown>) })
          : {};
      // Server-stamped authoritative share fields so untrusted HTML cannot spoof cross-work events.
      if (eventName === 'page_viewed') {
        rawProps.page = 'share';
        rawProps.share_id = slug;
        rawProps.work_id = meta.workId;
        rawProps.is_owner_view = false;
      } else if (eventName === 'work_load_finished') {
        rawProps.load_scene = 'share_page';
        rawProps.share_id = slug;
        rawProps.work_id = meta.workId;
        rawProps.is_owner_view = false;
      } else if (eventName === 'element_clicked') {
        rawProps.page = 'share';
        rawProps.area = 'share_page';
        rawProps.share_id = slug;
        rawProps.work_id = meta.workId;
      }
      sanitizedEvents.push({
        ...evt,
        emitter: 'client',
        product: TRACKING_V2_PRODUCT,
        schema_version: TRACKING_V2_SCHEMA_VERSION,
        surface: 'cloud_web',
        studio: kind,
        work_type: meta.workType ?? kind,
        properties: rawProps,
      });
    }
    if (sanitizedEvents.length === 0) {
      return c.json({ ok: true, acceptedCount: 0, droppedCount: rawEvents.length }, 202);
    }
    const geoHeaders: Record<string, string | undefined> = {
      'cf-ipcountry': c.req.header('cf-ipcountry'),
      'x-vercel-ip-country': c.req.header('x-vercel-ip-country'),
      'cloudfront-viewer-country': c.req.header('cloudfront-viewer-country'),
      'x-geo-country': c.req.header('x-geo-country'),
      'x-country-code': c.req.header('x-country-code'),
      'cf-region-code': c.req.header('cf-region-code'),
      'cf-region': c.req.header('cf-region'),
      'x-vercel-ip-country-region': c.req.header('x-vercel-ip-country-region'),
      'cloudfront-viewer-country-region': c.req.header('cloudfront-viewer-country-region'),
      'x-geo-region': c.req.header('x-geo-region'),
      'x-region-code': c.req.header('x-region-code'),
    };
    const forwardedHost = c.req.header('x-forwarded-host')?.split(',')[0]?.trim();
    const resolvedHost = forwardedHost || c.req.header('host') || new URL(c.req.url).host;
    const acceptedCount = cloudTracking.acceptBrowserBatch(
      { device_id: raw.device_id, events: sanitizedEvents },
      {
        host: resolvedHost,
        userAgent: c.req.header('user-agent') ?? null,
        doNotTrack: c.req.header('dnt') === '1' || c.req.header('sec-gpc') === '1',
        traceId: c.req.header('x-od-trace-id') ?? c.req.header('x-request-id') ?? null,
        headers: geoHeaders,
      },
    );
    return c.json(
      { ok: true, acceptedCount, droppedCount: Math.max(0, rawEvents.length - acceptedCount) },
      202,
    );
  });

  router.get('/:slug', async c => {
    const slug = c.req.param('slug');
    let entryPath = 'index.html';
    try {
      if (typeof service.resolveShareEntryPath === 'function') {
        entryPath = await service.resolveShareEntryPath(slug);
      }
      await service.readShare(slug, entryPath);
    } catch (error) {
      if (
        error instanceof CloudError
        && error.code === 'NOT_FOUND'
        && wantsUnavailableShareHtml(c.req.header('accept'), c.req.header('sec-fetch-dest'))
      ) {
        return unavailableShareResponse(kind, c.req.header('accept-language'));
      }
      throw error;
    }
    const encodedEntry = entryPath.split('/').map(encodeURIComponent).join('/');
    return c.redirect(`/share/${kind}/${encodeURIComponent(slug)}/${encodedEntry}`, 302);
  });

  router.get('/:slug/*', async c => {
    const slug = c.req.param('slug');
    const prefix = '/share/' + kind + '/' + slug + '/';
    let relative: string;
    try { relative = decodeURIComponent(new URL(c.req.url).pathname.slice(prefix.length)); }
    catch { throw new CloudError('INVALID_PATH', 'Invalid game asset path.'); }
    const snapshotKind = kind === 'motion' || kind === 'design';
    if (snapshotKind && relative && relative.split('/').some(part =>
      !part || part === '.' || part === '..' || part.startsWith('.') || /[\\:\x00-\x1f]/.test(part),
    )) throw new CloudError('INVALID_PATH', `Invalid ${kind === 'design' ? 'Design' : 'Motion'} preview path.`);
    const name = snapshotKind ? relative || 'index.html' : normalizeGamePlayAssetPath(relative);
    let data: Buffer;
    let precomputedEtag: string | undefined;
    try {
      if (typeof service.readShareWithEtag === 'function') {
        const result = await service.readShareWithEtag(slug, name);
        data = result.data;
        precomputedEtag = result.etag;
      } else {
        data = await service.readShare(slug, name);
      }
    } catch (error) {
      if (
        (name === 'index.html' || (kind === 'design' && /\.html?$/i.test(name)))
        && error instanceof CloudError
        && error.code === 'NOT_FOUND'
        && wantsUnavailableShareHtml(c.req.header('accept'), c.req.header('sec-fetch-dest'))
      ) {
        return unavailableShareResponse(kind, c.req.header('accept-language'));
      }
      throw error;
    }
    const assets = service.origin + prefix;
    let trackingDegraded = false;
    const eligibleForTracking =
      (kind === 'design' ? /\.html?$/i.test(name) : name === 'index.html')
      && options?.cloudTracking?.isEnabled()
      && typeof service.getShareTrackingMeta === 'function';
    if (eligibleForTracking) {
      type TrackingMeta = { workId: string; ownerId: string; entryPath?: string; workType?: V2WorkType };
      let meta: TrackingMeta | null = null;
      try {
        meta = await new Promise<TrackingMeta | null>((resolve) => {
          let settled = false;
          const finish = (value: TrackingMeta | null) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve(value);
          };
          const timer = setTimeout(() => finish(null), 150);
          timer.unref?.();
          Promise.resolve()
            .then(() => service.getShareTrackingMeta?.(slug))
            .then((resolved) => finish(resolved ?? null))
            .catch(() => finish(null));
        });
      } catch {
        meta = null;
      }
      if (meta) {
        if (name === (meta.entryPath ?? 'index.html')) {
          data = injectShareTrackingIntoHtml(
            data,
            buildShareTrackingSnippet({
              slug,
              workId: meta.workId,
              kind,
              ...(meta.workType ? { workType: meta.workType } : {}),
              appOrigin,
              trackUrl: `${assets}__od_track`,
            }),
          );
          precomputedEtag = undefined;
        }
      } else {
        trackingDegraded = true;
      }
    }
    const scopedScripts = kind === 'motion' ? assets : assets + ' ' + GAME_CDN_ORIGINS;
    const analyticsConnect = kind === 'game' && analyticsEndpoint ? ` ${analyticsEndpoint}` : '';
    const frameAncestors = Array.from(
      new Set([appOrigin, ...(options?.extraFrameAncestors ?? [])].filter(Boolean)),
    ).join(' ');
    const csp = kind === 'design'
      ? [
          'sandbox allow-scripts allow-forms allow-modals allow-popups allow-downloads',
          "default-src 'none'",
          `script-src 'unsafe-inline' 'unsafe-eval' blob: data: https: ${assets}`,
          `style-src 'unsafe-inline' blob: data: https: ${assets}`,
          `img-src data: blob: https: ${assets}`,
          `media-src blob: data: https: ${assets}`,
          `font-src data: blob: https: ${assets}`,
          `connect-src blob: data: https: ${assets}`,
          'frame-src about: blob: data:',
          `worker-src blob: ${assets}`,
          "base-uri 'none'",
          `frame-ancestors 'self' ${frameAncestors}`,
        ].join('; ')
      : [
          kind === 'motion' ? 'sandbox allow-scripts' : 'sandbox allow-scripts allow-pointer-lock', "default-src 'none'",
          `script-src 'unsafe-inline' 'unsafe-eval' ${scopedScripts}`,
          `style-src 'unsafe-inline' ${assets}`, `img-src data: blob: ${assets}`, `media-src blob: data: ${assets}`,
          `font-src data: ${assets}`, `connect-src blob: data: ${scopedScripts}${analyticsConnect}`,
          ...(kind === 'motion' ? ['frame-src about: blob:', `worker-src blob: ${assets}`] : []),
          "base-uri 'none'", "form-action 'none'", `frame-ancestors 'self' ${frameAncestors}`,
        ].join('; ');
    const cacheableGameShare = kind === 'game' && !trackingDegraded;
    const cacheHeaders = cacheableGameShare ? GAME_SHARE_CACHE_HEADERS : SHARE_NO_STORE_HEADERS;
    const etag = cacheableGameShare ? (precomputedEtag ?? fileContentVersion(data)) : null;
    const baseHeaders: Record<string, string> = {
      'Content-Security-Policy': csp,
      ...cacheHeaders,
      ...(etag ? { ETag: etag } : {}),
      'Access-Control-Allow-Origin': '*',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Origin-Agent-Cluster': '?1',
    };
    if (etag && ifNoneMatchMatches(c.req.header('if-none-match'), etag)) {
      return new Response(null, { status: 304, headers: baseHeaders });
    }
    return new Response(new Uint8Array(data), { headers: {
      'Content-Type': snapshotKind ? getMimeType(name) : gameMimeForPath(name),
      ...baseHeaders,
    } });
  });
  router.all('*', c => c.notFound());
  return router;
}

import { apiPath } from '../../../shared/public-base.ts';
import { previewTooLargeScript } from '../engine/preview-bridge.ts';
import { PREVIEW_PREFETCH_BYTES, withPreviewSources } from '../engine/preview-sources.ts';
import { CloudError } from '../../contracts/errors.ts';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants as zlibConstants, gzipSync } from 'node:zlib';
import { Hono, type Context } from 'hono';
import {
  extractWildcardPath,
  getAuthContext,
  type DisklessStudioDeps,
  type StudioVariables,
} from '../context.ts';
import {
  buildSubCompositionHtmlInMemory,
  createPreviewBuildBusyHtml,
  bundlePreviewInMemory,
  previewEtag,
} from '../engine/preview-bundler.ts';
import {
  PRESIGNED_REDIRECT_HEADERS,
  formatFileVersion,
} from '../etag.ts';
import { PREVIEW_BRIDGE_SCRIPT, PREVIEW_BRIDGE_VERSION, previewBuildFailureScript } from '../engine/preview-bridge.ts';
import { createPreviewBridgeAssets } from './preview-bridge-assets.ts';
import { PreviewBuildBusy, PreviewDocumentCache } from '../engine/preview-document-cache.ts';
import { previewSceneFragment } from '../engine/preview-scene-fragment.ts';
import { isCloudError } from '../../contracts/errors.ts';
import { assertTenantScopedKey } from '../../infra/storage.ts';
import { singleByteRange } from '../../../shared/byte-range.ts';
import { bundledGsap, needsProjectGsap, PROJECT_GSAP_PATH } from '../../services/project-gsap.ts';
import { normalizeSafeProjectPath, resolveBlobStorageKey } from '../../services/project-files-service.ts';

/**
 * Frozen metadata contract written by `worker-media` (`generate_preview_proxy`) onto `workspace_blobs.metadata`.
 */
export interface PreviewProxyMetadata {
  readonly status: 'ready' | 'failed';
  readonly s3Key: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly width?: number;
  readonly height?: number;
  readonly codec?: string;
  readonly generatedAt: string;
}

function resolveReadyPreviewProxy(
  workspaceId: string,
  metadata: unknown,
): PreviewProxyMetadata | null {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) return null;
  const raw = (metadata as { previewProxy?: unknown }).previewProxy;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const candidate = raw as Partial<PreviewProxyMetadata>;
  if (candidate.status !== 'ready') return null;
  if (typeof candidate.s3Key !== 'string') return null;

  const expectedPrefix = `workspaces/${workspaceId}/derived/`;
  if (!candidate.s3Key.startsWith(expectedPrefix)) return null;

  try {
    assertTenantScopedKey(workspaceId, candidate.s3Key, { allowCatalog: false });
  } catch {
    return null;
  }

  if (typeof candidate.mimeType !== 'string' || !candidate.mimeType.trim()) return null;
  if (
    typeof candidate.sizeBytes !== 'number' ||
    !Number.isFinite(candidate.sizeBytes) ||
    candidate.sizeBytes < 0
  ) {
    return null;
  }

  return {
    status: 'ready',
    s3Key: candidate.s3Key,
    mimeType: candidate.mimeType,
    sizeBytes: candidate.sizeBytes,
    ...(typeof candidate.width === 'number' ? { width: candidate.width } : {}),
    ...(typeof candidate.height === 'number' ? { height: candidate.height } : {}),
    ...(typeof candidate.codec === 'string' ? { codec: candidate.codec } : {}),
    generatedAt: typeof candidate.generatedAt === 'string' ? candidate.generatedAt : '',
  };
}

function isOriginalTrackRequested(query: (key: string) => string | undefined): boolean {
  const original = query('original');
  const raw = query('raw');
  return original === '1' || original === 'true' || raw === '1' || raw === 'true';
}

function parseVariablesQuery(raw: string | undefined): Record<string, unknown> | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function previewErrorHtml(message: string, script?: string): string {
  return `<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Preview Error</title></head>
<body style="margin:0;padding:24px;background:#111827;color:#f9fafb;font-family:system-ui,sans-serif;">
  <h2 style="margin:0 0 8px;font-size:16px;">Preview unavailable</h2>
  <pre style="white-space:pre-wrap;font-size:13px;color:#fca5a5;">${escapeHtml(message)}</pre>${script ? `<script>${script}</script>` : ''}
</body>
</html>`;
}

// A new asset base changes the HTML's base URL even if its project revision is unchanged.
function documentSignature(revision: string, assetBase?: string): string {
  return assetBase ? `${revision}:${createHash('sha256').update(assetBase).digest('hex').slice(0, 16)}` : revision;
}

export const SNAPDOM_VENDOR_PATH = '/api/vendor/snapdom.js';
export const BROWSER_EXPORT_VENDOR_PATH = '/api/vendor/browser-export.js';

interface PrecompressedAsset {
  raw: Buffer;
  gzip: Buffer;
  br: Buffer;
}

let cachedSnapdomBundle: Promise<PrecompressedAsset | null> | null = null;
function loadSnapdomVendorBundle(): Promise<PrecompressedAsset | null> {
  if (!cachedSnapdomBundle) {
    cachedSnapdomBundle = (async () => {
      try {
        const req = createRequire(import.meta.url);
        const pkgDir = path.dirname(req.resolve('@zumer/snapdom/package.json'));
        const raw = await readFile(path.join(pkgDir, 'dist', 'snapdom.js'));
        return {
          raw,
          gzip: gzipSync(raw, { level: 6 }),
          br: brotliCompressSync(raw, {
            params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 5 },
          }),
        };
      } catch {
        return null;
      }
    })();
  }
  return cachedSnapdomBundle;
}

interface CachedStaticAsset {
  readonly filePath: string;
  readonly bytes: Buffer;
  readonly etag: string;
}

function createBrowserExportBundleLoader(runtimeRoot?: string): () => Promise<CachedStaticAsset | null> {
  const rootDir = runtimeRoot ?? fileURLToPath(new URL('../../..', import.meta.url));
  const filePath = path.join(rootDir, 'studio/build/preview-browser-export.js');
  let cached: CachedStaticAsset | null = null;
  return async () => {
    if (cached && cached.filePath === filePath) return cached;
    try {
      const bytes = await readFile(filePath);
      const etag = `"sha256:${createHash('sha256').update(bytes).digest('hex')}"`;
      cached = { filePath, bytes, etag };
      return cached;
    } catch {
      return null;
    }
  };
}

export function createStudioPreviewRoutes(deps: DisklessStudioDeps): Hono<{ Variables: StudioVariables }> {
  const app = new Hono<{ Variables: StudioVariables }>();

  const cache = new PreviewDocumentCache();
  const bridge = createPreviewBridgeAssets(deps.storage, PREVIEW_BRIDGE_SCRIPT);
  app.route('/', bridge.routes);

  const loadBrowserExportBundle = createBrowserExportBundleLoader(deps.runtimeRoot);

  app.get(SNAPDOM_VENDOR_PATH, async c => {
    const bundle = await loadSnapdomVendorBundle();
    if (!bundle) return c.text('SnapDOM bundle unavailable', 404);
    c.header('Cache-Control', 'public, max-age=31536000, immutable');
    c.header('Content-Type', 'application/javascript; charset=utf-8');
    c.header('X-Content-Type-Options', 'nosniff');
    c.header('Vary', 'Accept-Encoding');
    const acceptEncoding = c.req.header('accept-encoding') ?? '';
    if (/\bbr\b/i.test(acceptEncoding)) {
      c.header('Content-Encoding', 'br');
      return c.body(new Uint8Array(bundle.br));
    }
    if (/\bgzip\b/i.test(acceptEncoding)) {
      c.header('Content-Encoding', 'gzip');
      return c.body(new Uint8Array(bundle.gzip));
    }
    return c.body(new Uint8Array(bundle.raw));
  });

  app.get(BROWSER_EXPORT_VENDOR_PATH, async c => {
    const asset = await loadBrowserExportBundle();
    if (!asset) return c.text('Browser export bundle unavailable', 404);
    if (c.req.header('if-none-match')?.trim() === asset.etag) {
      return new Response(null, {
        status: 304,
        headers: {
          ETag: asset.etag,
          'Cache-Control': 'no-cache',
          'X-Content-Type-Options': 'nosniff',
        },
      });
    }
    c.header('Cache-Control', 'no-cache');
    c.header('ETag', asset.etag);
    c.header('Content-Type', 'application/javascript; charset=utf-8');
    c.header('X-Content-Type-Options', 'nosniff');
    if (c.req.method === 'HEAD') return c.body(null);
    return c.body(new Uint8Array(asset.bytes));
  });

  async function documentResponse(c: Context<{ Variables: StudioVariables }>, compPath?: string) {
    const auth = await getAuthContext(c, deps, { scope: 'projects:read' });
    const projectId = c.req.param('id')!;
    const project = await deps.workspace.getProject(auth, projectId, { allowTrashed: true });
    const capture = ['1', 'true'].includes(c.req.query('capture') ?? '');
    const sceneFile = c.req.query('sceneFile');
    if (sceneFile !== undefined && (compPath !== undefined || capture || !/\.html?$/i.test(sceneFile) ||
        normalizeSafeProjectPath(sceneFile) !== sceneFile)) {
      return c.json({ error: 'Expected a scene file from the master preview' }, 400);
    }
    const variables = parseVariablesQuery(c.req.query('variables'));
    const assetBase = c.get('previewAssetBase');
    const origin = assetBase && new URL(assetBase).origin;
    const studioOrigin = c.get('previewStudioOrigin') ?? deps.studioOrigin;
    // The iframe has its own document and cannot use Studio's DOM URL routing.
    const base = origin ? null : c.get('mergedSiteBase') ?? null;
    const apiPrefix = base?.apiPrefix ?? '';
    const gsapBaseUrl = apiPath('/api/vendor/gsap/', base);
    const localBase = apiPath(`/api/projects/${encodeURIComponent(projectId)}/preview/`, base);
    const variant = createHash('sha256').update(JSON.stringify([
      auth.workspaceId, projectId, compPath, origin, capture, variables, origin ? [PREVIEW_BRIDGE_VERSION, studioOrigin] : null, apiPrefix,
    ])).digest('hex');
    const tag = (revision: string) => previewEtag(documentSignature(revision, assetBase), {
      gsapBaseUrl, rawVariables: sceneFile ? JSON.stringify([variant, sceneFile]) : variant, capture, compPath,
    });
    const validator = c.req.header('if-none-match');
    const expectedTag = tag(project.revision);
    const revalidated = validator === expectedTag && await deps.files.hasFile(auth, projectId, sceneFile ?? compPath ?? 'index.html');
    try {
      if (origin && !sceneFile) await bridge.ensurePublished();
      if (revalidated) {
        c.header('Cache-Control', 'private, no-cache');
        c.header('Vary', 'Cookie, Authorization');
        c.header('ETag', expectedTag);
        return c.body(null, 304);
      }
      const doc = await cache.get(variant, project.revision, async () => {
        const virtual = await deps.files.loadVirtualProject(auth, projectId, undefined, PREVIEW_PREFETCH_BYTES);
        // Use a stable, grant-free base for this project and build variant. Scene
        // fingerprints must not change when a different scene advances the revision.
        const templateBase = origin
          ? `${origin}${localBase}~assets/${variant}/`
          : localBase;
        let fontFallback = false;
        const options = {
          onFontFallback: () => { fontFallback = true; },
          runtimeUrl: apiPath('/api/runtime.js', base), apiPrefix, baseHref: templateBase,
          gsapBaseUrl, capture, variables,
          bridgeOrigin: origin || undefined, studioOrigin,
          // Standalone clips already reference external project scripts, including thumbnail captures.
          cacheProjectScripts: !capture || compPath !== undefined,
          fontCssCache: deps.hotTextCache?.getFontCss && deps.hotTextCache.setFontCss ? {
            getFontCss: deps.hotTextCache.getFontCss.bind(deps.hotTextCache),
            setFontCss: deps.hotTextCache.setFontCss.bind(deps.hotTextCache),
          } : undefined,
          fetchImpl: deps.fetchImpl,
          skipDeterministicFonts: deps.skipDeterministicFonts,
        };
        const html = await withPreviewSources(virtual,
          file => deps.files.readTextBlob(auth.workspaceId, file.blobScope, file.sha256),
          reader => compPath === undefined
            ? bundlePreviewInMemory(reader, options)
            : buildSubCompositionHtmlInMemory(reader, compPath, options));
        return html === null ? null : { html, templateBase, revision: virtual.revision, fontFallback };
      }, c.req.raw.signal);
      if (!doc) {
        c.header('Cache-Control', 'no-store');
        return c.json(compPath === undefined
          ? { error: 'Entry composition index.html not found' }
          : { error: 'Sub-composition not found', path: compPath }, 404);
      }
      const result = sceneFile ? cache.getScene(variant, doc, sceneFile, previewSceneFragment) : doc;
      if (!result) {
        c.header('Cache-Control', 'no-store');
        return c.json({ error: 'Scene is missing or cannot be isolated', path: sceneFile }, 404);
      }
      c.header('Cache-Control', result.fontFallback ? 'no-store' : 'private, no-cache');
      c.header('Vary', 'Cookie, Authorization');
      if (!result.fontFallback) c.header('ETag', tag(doc.revision));
      c.header('Content-Type', sceneFile ? 'text/plain; charset=utf-8' : 'text/html; charset=utf-8');
      return c.body(assetBase ? result.html.replaceAll(result.templateBase, () => assetBase) : result.html, 200);
    } catch (error) {
      if (c.req.raw.signal.aborted) return new Response(null, { status: 499 });
      if (error instanceof PreviewBuildBusy) {
        const retryAfterSeconds = 1;
        c.header('Cache-Control', 'no-store');
        c.header('CDN-Cache-Control', 'no-store');
        c.header('Retry-After', String(retryAfterSeconds));
        if (assetBase) return c.html(createPreviewBuildBusyHtml(projectId, retryAfterSeconds, studioOrigin), 503);
        return c.json({ error: 'Preview builders are busy.' }, 503);
      }
      if (error instanceof CloudError && error.status === 413) {
        c.header('Cache-Control', 'no-store');
        c.header('CDN-Cache-Control', 'no-store');
        const script = assetBase ? previewTooLargeScript(projectId, error.message, studioOrigin) : undefined;
        return c.html(previewErrorHtml(error.message, script), 413);
      }
      c.header('Cache-Control', 'no-store');
      if (assetBase && !sceneFile) {
        const script = previewBuildFailureScript(projectId, studioOrigin);
        return c.html(previewErrorHtml('Preview failed to load', script), 500);
      }
      if (compPath !== undefined) throw error;
      const message = error instanceof TypeError || error instanceof RangeError ? 'Preview failed to load'
        : error instanceof Error ? error.message : 'Preview bundling failed';
      return c.html(previewErrorHtml(message), 500);
    }
  }

  app.get('/api/projects/:id/preview', c => documentResponse(c));
  app.get('/api/projects/:id/preview/comp/*', c => documentResponse(c,
    normalizeSafeProjectPath(extractWildcardPath(c.req.url, '/preview/comp/'))));

  // GET & HEAD /api/projects/:id/preview/*
  // Note: Hono v4 dispatches HEAD requests through GET handlers; check `c.req.method === 'HEAD'`
  // explicitly and answer HEAD DIRECTLY from PG metadata — NEVER redirect HEAD to a GET-signed S3 URL!
  app.get('/api/projects/:id/preview/*', async (c) => {
    const auth = await getAuthContext(c, deps, { scope: 'projects:read' });
    const projectId = c.req.param('id');
    const assetBase = c.get('previewAssetBase');
    const scopedPath = assetBase && new URL(assetBase).pathname;
    const marker = scopedPath && new URL(c.req.url).pathname.startsWith(scopedPath) ? scopedPath : '/preview/';
    const rawPath = extractWildcardPath(c.req.url, marker);
    if (!rawPath) {
      if (c.req.method === 'HEAD') {
        const entry = await deps.files.getFile(auth, projectId, 'index.html');
        if (!entry) return c.body(null, 404);
        c.header('Content-Type', entry.mimeType);
        c.header('Content-Length', String(entry.sizeBytes));
        c.header('ETag', formatFileVersion(entry.blobScope, entry.sha256));
        c.header('Accept-Ranges', 'bytes');
        return c.body(null, 200);
      }
      const pt = c.req.query('pt');
      const suffix = pt ? `?pt=${encodeURIComponent(pt)}` : '';
      return c.redirect(`/api/projects/${encodeURIComponent(projectId)}/preview${suffix}`, 302);
    }
    const safePath = normalizeSafeProjectPath(rawPath);

    const file = await deps.files.getFile(auth, projectId, safePath);
    if (!file) {
      const url = new URL(c.req.url);
      if (safePath === PROJECT_GSAP_PATH && !url.search && url.pathname.endsWith(marker + PROJECT_GSAP_PATH)) {
        const files = await deps.files.listFiles(auth, projectId, { allowTrashed: false }).catch(error => {
          if (isCloudError(error) && error.code === 'PROJECT_TRASHED') return [];
          throw error;
        });
        const missing = await needsProjectGsap(files, entry =>
          deps.files.readTextBlob(auth.workspaceId, entry.blobScope, entry.sha256));
        const content = missing ? bundledGsap() : undefined;
        if (content !== undefined) {
          c.header('Content-Type', 'application/javascript; charset=utf-8');
          c.header('Content-Length', String(Buffer.byteLength(content)));
          c.header('Cache-Control', 'private, no-store');
          return c.req.method === 'HEAD' ? c.body(null, 200) : c.body(content, 200);
        }
      }
      return c.req.method === 'HEAD'
        ? c.body(null, 404)
        : c.json({ error: 'Preview asset not found', path: safePath }, 404);
    }

    const scriptRevision = c.req.query('om-script');
    const versionedScript = file.isText && /\.(?:js|cjs)$/i.test(safePath) && scriptRevision !== undefined;
    if (versionedScript && scriptRevision !== file.sha256) {
      c.header('Cache-Control', 'no-store');
      return c.body(null, 409);
    }

    const forceOriginal = isOriginalTrackRequested((key) => c.req.query(key));
    const readyProxy =
      !file.isText && file.blobScope === 'workspace' && !forceOriginal
        ? resolveReadyPreviewProxy(auth.workspaceId, file.metadata)
        : null;

    const etag = readyProxy
      ? `"sha256:${file.sha256}:proxy"`
      : formatFileVersion(file.blobScope, file.sha256);

    if (c.req.method === 'HEAD') {
      if (readyProxy) {
        c.header('Content-Type', readyProxy.mimeType);
        c.header('Content-Length', String(readyProxy.sizeBytes));
        c.header('ETag', etag);
        c.header('Accept-Ranges', 'bytes');
        c.header('Cache-Control', PRESIGNED_REDIRECT_HEADERS['Cache-Control']);
        c.header('Vary', PRESIGNED_REDIRECT_HEADERS.Vary);
        c.header('X-OpenMotion-Media-Track', 'proxy');
        return c.body(null, 200);
      }
      c.header('Content-Type', file.mimeType);
      c.header('Content-Length', String(file.sizeBytes));
      c.header('ETag', etag);
      c.header('Accept-Ranges', 'bytes');
      c.header('Cache-Control', PRESIGNED_REDIRECT_HEADERS['Cache-Control']);
      c.header('Vary', PRESIGNED_REDIRECT_HEADERS.Vary);
      if (!file.isText) {
        c.header('X-OpenMotion-Media-Track', 'original');
      }
      return c.body(null, 200);
    }

    if (c.req.header('if-none-match')?.trim() === etag) {
      c.header('ETag', etag);
      if (!file.isText) {
        c.header('X-OpenMotion-Media-Track', readyProxy ? 'proxy' : 'original');
      }
      return c.body(null, 304);
    }

    if (file.isText) {
      c.header('Content-Type', file.mimeType);
      c.header('ETag', etag);
      c.header('Cache-Control', versionedScript ? 'private, max-age=300, immutable' : 'no-cache');
      c.header('Vary', 'Cookie, Authorization');
      c.header('Accept-Ranges', 'bytes');
      const range = c.req.header('range'), ifRange = c.req.header('if-range');
      const slice = range && (!ifRange || ifRange === etag) ? singleByteRange(range, file.sizeBytes) : undefined;
      if (slice === null) {
        c.header('Content-Range', `bytes */${file.sizeBytes}`);
        return c.body(null, 416);
      }
      if (slice) {
        const key = resolveBlobStorageKey(auth.workspaceId, file.blobScope, file.sha256);
        const { stream } = await deps.storage.getObjectStream(key, `bytes=${slice.start}-${slice.end - 1}`);
        c.header('Content-Range', slice.contentRange);
        c.header('Content-Length', String(slice.end - slice.start));
        return c.body(Readable.toWeb(stream) as ReadableStream<Uint8Array>, 206);
      }
      const content = await deps.files.readTextBlob(auth.workspaceId, file.blobScope, file.sha256);
      c.header('Content-Length', String(Buffer.byteLength(content, 'utf8')));
      return c.body(content, 200);
    }

    if (readyProxy) {
      const proxyUrl = await deps.storage.presignGet(readyProxy.s3Key, {
        expiresInSec: 300,
        responseContentType: readyProxy.mimeType,
      });
      return new Response(null, {
        status: 302,
        headers: {
          Location: proxyUrl,
          ETag: etag,
          ...PRESIGNED_REDIRECT_HEADERS,
          'X-OpenMotion-Media-Track': 'proxy',
        },
      });
    }

    const presigned = await deps.files.presignResolvedFileGet(auth.workspaceId, file, {
      expiresInSec: 300,
      responseContentType: file.mimeType,
    });

    return new Response(null, {
      status: 302,
      headers: {
        Location: presigned.url,
        ETag: etag,
        ...PRESIGNED_REDIRECT_HEADERS,
        'X-OpenMotion-Media-Track': 'original',
      },
    });
  });

  return app;
}

import { createHash } from 'node:crypto';
import { lstat, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { DesignError, designProjectsFor } from '../design-projects.ts';
import { GameError, GameProjects } from '../game-projects.ts';
import { currentProductId, type ProductId } from '../shared/product-identity.ts';
import {
  webPublishTargetKinds,
  type WebPublishMode,
  type WebPublishTarget,
  type WebPublishTargetKind,
} from '../shared/web-publish.ts';
import type { WorkspaceStore } from '../workspace.ts';
import { buildMediaSettingsHandoff } from './media-use.ts';
import { requireLocalPublishApproval, requireLocalPublishIdentity } from './publish-approval.ts';
import {
  DEFAULT_SOCIAL_IMAGE_URL,
  defaultGameShareDescription,
  escapeHtmlAttr,
  normalizeSafeOgImage,
  publishBrandName,
  sanitizeMetaText,
} from './web-publish-bundle.ts';
import { webPublishFor, type WebPublishService } from './web-publish.ts';

// Production Cloud Studio host serving /agent and /studios/* routes
// (open-design.ai is the marketing site and returns 404 for Studio SPA paths).
const CLOUD_STUDIO_ORIGIN = 'https://apps.open-design.ai';

const SENSITIVE_PATH_SEGMENTS = new Set([
  '.ssh',
  '.aws',
  '.gnupg',
  '.kube',
  '.azure',
  '.docker',
  '.git-credentials',
  '.netrc',
  '.pypirc',
]);

function isValidTargetKind(value: unknown): value is WebPublishTargetKind {
  return typeof value === 'string' && (webPublishTargetKinds as readonly string[]).includes(value);
}

function slugifyIdPart(raw: string): string {
  return (
    raw
      .toLowerCase()
      .replace(/\.html?$/i, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'page'
  );
}

function assertSafeLocalSourcePath(resolved: string): void {
  const segments = resolved.split(path.sep).filter(Boolean);
  if (segments.some(seg => SENSITIVE_PATH_SEGMENTS.has(seg))) {
    throw new Error('INVALID_ARGUMENT: Source path points inside a restricted credential directory');
  }
}

const SAFE_GAME_TARGET_ID = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/;

function normalizeEmbedHttpsUrl(raw: string | undefined): string | null {
  if (!raw?.trim()) return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    return parsed.href;
  } catch {
    return null;
  }
}

export function renderCloudGameWrapperHtml(
  embedUrl: string,
  title: string,
  options: {
    description?: string;
    coverImage?: string;
    product?: ProductId;
  } = {},
): string {
  const product = options.product ?? currentProductId();
  const brand = publishBrandName(product);
  const cleanTitle = sanitizeMetaText(title, 140) || brand;
  const safeTitle = escapeHtmlAttr(cleanTitle);
  const safeBrand = escapeHtmlAttr(brand);
  const ogTitle = cleanTitle.endsWith(`· ${brand}`) ? cleanTitle : `${cleanTitle} · ${brand}`;
  const safeOgTitle = escapeHtmlAttr(ogTitle);
  const description = sanitizeMetaText(options.description, 240) || defaultGameShareDescription(cleanTitle, product);
  const safeDescription = escapeHtmlAttr(description);
  const ogImage = normalizeSafeOgImage(options.coverImage) ?? DEFAULT_SOCIAL_IMAGE_URL;
  const safeOgImage = escapeHtmlAttr(ogImage);
  const safeUrl = escapeHtmlAttr(embedUrl);
  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <title>${safeOgTitle}</title>
  <meta name="description" content="${safeDescription}" />
  <meta property="og:type" content="website" />
  <meta property="og:site_name" content="${safeBrand}" />
  <meta property="og:title" content="${safeOgTitle}" />
  <meta property="og:description" content="${safeDescription}" />
  <meta property="og:image" content="${safeOgImage}" />
  <meta property="og:image:secure_url" content="${safeOgImage}" />
  <meta property="og:image:alt" content="${safeTitle}" />
  <meta name="twitter:card" content="summary_large_image" />
  <meta name="twitter:title" content="${safeOgTitle}" />
  <meta name="twitter:description" content="${safeDescription}" />
  <meta name="twitter:image" content="${safeOgImage}" />
  <style>
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #0b0c0f; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }
    iframe { display: block; width: 100%; height: 100%; border: 0; background: #0b0c0f; }
    .od-play-dock {
      position: fixed;
      right: 14px;
      bottom: calc(14px + env(safe-area-inset-bottom, 0px));
      z-index: 2147483000;
      display: inline-flex;
      align-items: center;
      gap: 6px;
      padding: 6px 8px;
      border-radius: 999px;
      background: rgba(15, 18, 22, 0.86);
      border: 1px solid rgba(255, 255, 255, 0.14);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.42);
      color: #f3f5f8;
      font-size: 12px;
      line-height: 1;
    }
    .od-play-dock[data-collapsed="true"] .od-play-dock-full { display: none; }
    .od-play-dock[data-collapsed="false"] .od-play-dock-mini { display: none; }
    .od-play-dock a, .od-play-dock button {
      appearance: none;
      border: 0;
      margin: 0;
      font: inherit;
      text-decoration: none;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      height: 28px;
      padding: 0 11px;
      border-radius: 999px;
      cursor: pointer;
      white-space: nowrap;
      transition: transform 120ms ease, opacity 120ms ease, background-color 120ms ease;
    }
    .od-play-dock a:active, .od-play-dock button:active { transform: scale(0.97); }
    .od-play-cta {
      background: #65ff2e;
      color: #0b1109;
      font-weight: 600;
    }
    .od-play-cta:hover { opacity: 0.92; }
    .od-play-ghost {
      background: rgba(255, 255, 255, 0.08);
      color: #e6ebf2;
      font-weight: 500;
    }
    .od-play-ghost:hover { background: rgba(255, 255, 255, 0.15); }
    .od-play-close {
      width: 26px;
      height: 26px;
      padding: 0 !important;
      justify-content: center;
      background: transparent;
      color: rgba(255, 255, 255, 0.6);
      font-size: 15px;
    }
    .od-play-close:hover { background: rgba(255, 255, 255, 0.12); color: #fff; }
  </style>
</head>
<body>
  <iframe
    src="${safeUrl}"
    title="${safeTitle}"
    sandbox="allow-scripts allow-same-origin allow-pointer-lock"
    allow="fullscreen; gamepad; autoplay"
    allowfullscreen
    referrerpolicy="no-referrer-when-downgrade"
  ></iframe>
  <nav id="od-play-dock" class="od-play-dock" data-collapsed="false" aria-label="OpenDesign">
    <a class="od-play-dock-full od-play-cta" id="od-dock-remix" href="${CLOUD_STUDIO_ORIGIN}/agent?mode=game&amp;od_entry_source=opengame_share_play" target="_blank" rel="noopener noreferrer">✨ Make yours</a>
    <a class="od-play-dock-full od-play-ghost" id="od-dock-more" href="${CLOUD_STUDIO_ORIGIN}/studios/game?od_entry_source=opengame_share_play" target="_blank" rel="noopener noreferrer">More games</a>
    <button type="button" class="od-play-dock-full od-play-ghost" id="od-dock-share">Share</button>
    <button type="button" class="od-play-dock-full od-play-close" id="od-dock-collapse" aria-label="Minimize">&times;</button>
    <button type="button" class="od-play-dock-mini od-play-ghost" id="od-dock-expand">✨ OpenDesign</button>
  </nav>
  <script>
    (function () {
      var dock = document.getElementById('od-play-dock');
      if (!dock) return;
      var isZh = /^zh/i.test(navigator.language || '');
      var remix = document.getElementById('od-dock-remix');
      var more = document.getElementById('od-dock-more');
      var shareBtn = document.getElementById('od-dock-share');
      var collapseBtn = document.getElementById('od-dock-collapse');
      var expandBtn = document.getElementById('od-dock-expand');
      if (isZh) {
        if (remix) remix.textContent = '✨ 做同款';
        if (more) more.textContent = '更多游戏';
        if (shareBtn) shareBtn.textContent = '分享';
        if (collapseBtn) collapseBtn.setAttribute('aria-label', '收起');
      }
      if (collapseBtn) collapseBtn.addEventListener('click', function () { dock.setAttribute('data-collapsed', 'true'); });
      if (expandBtn) expandBtn.addEventListener('click', function () { dock.setAttribute('data-collapsed', 'false'); });
      if (shareBtn) {
        shareBtn.addEventListener('click', function () {
          var shareUrl = window.location.href;
          var shareTitle = document.title || 'OpenDesign';
          if (navigator.share) {
            navigator.share({ title: shareTitle, url: shareUrl }).catch(function () {});
            return;
          }
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(shareUrl).then(function () {
              var prev = shareBtn.textContent;
              shareBtn.textContent = isZh ? '已复制' : 'Copied';
              setTimeout(function () { shareBtn.textContent = prev; }, 1800);
            }).catch(function () {});
          }
        });
      }
    })();
  </script>
</body>
</html>
`;
}

function extractCloudGameWrapperTitle(html: string | null): string | null {
  if (!html) return null;
  const match = html.match(/<title>([^<]*?)\s+·\s+(?:OpenGame|OpenMotion|OpenDesign)<\/title>/);
  if (!match) return null;
  return match[1]
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&gt;/g, '>')
    .replace(/&lt;/g, '<')
    .replace(/&amp;/g, '&');
}

async function ensureCloudGameWrapper(
  rootDir: string,
  targetId: string,
  embedUrl: string,
  title: string,
  readOnly = false,
  metadata: { description?: string; coverImage?: string } = {},
): Promise<{ dir: string; revision: string; virtualHtml?: string }> {
  if (!SAFE_GAME_TARGET_ID.test(targetId)) {
    throw new Error('INVALID_ARGUMENT: Invalid game targetId');
  }
  const wrapperDir = path.join(rootDir, 'web-publish-cache', 'games', targetId);
  const indexFile = path.join(wrapperDir, 'index.html');
  const existing = await readFile(indexFile, 'utf8').catch(() => null);
  const existingTitle = extractCloudGameWrapperTitle(existing);
  const effectiveTitle = (readOnly ? existingTitle || title.trim() : title.trim() || existingTitle) || targetId;
  const html = renderCloudGameWrapperHtml(embedUrl, effectiveTitle, metadata);
  const revision = createHash('sha256').update(html, 'utf8').digest('hex').slice(0, 16);
  if (readOnly) {
    return { dir: wrapperDir, revision, virtualHtml: html };
  }
  await mkdir(wrapperDir, { recursive: true });
  if (existing !== html) {
    await writeFile(indexFile, html, 'utf8');
  }
  return { dir: wrapperDir, revision };
}

export async function resolveWebPublishTarget(
  store: WorkspaceStore,
  input: {
    targetKind: WebPublishTargetKind;
    targetId?: string;
    sourcePath?: string;
    filePath?: string;
    title?: string;
    embedUrl?: string;
    readOnly?: boolean;
  },
  origin: string,
): Promise<WebPublishTarget> {
  const rootStore = store.workspaceStore ?? store;
  const rootDir = rootStore.directory;

  if (input.targetKind === 'design') {
    const targetId = input.targetId?.trim();
    if (!targetId) {
      throw new Error('INVALID_ARGUMENT: targetId is required for design targets');
    }
    const project = await designProjectsFor(rootDir).get(targetId, origin);
    return {
      kind: 'design',
      id: project.id,
      title: input.title?.trim() || project.title || project.id,
      entryPath: input.filePath?.trim() || project.entry || 'index.html',
      sourceRevision: project.revision,
      sourcePath: project.path,
    };
  }

  if (input.targetKind === 'game') {
    const targetId = input.targetId?.trim();
    if (!targetId) {
      throw new Error('INVALID_ARGUMENT: targetId is required for game targets');
    }
    const games = new GameProjects(rootDir);
    const localGame = await Promise.all([games.locate(targetId), games.get(targetId)]).catch(() => null);
    if (localGame) {
      const [{ dir }, card] = localGame;
      if (!card.external) {
        const entryPath = input.filePath?.trim() || 'index.html';
        const entryStat = await stat(path.join(dir, entryPath)).catch(() => null);
        const sourceRevision = `${card.updatedAt}:${entryStat?.size ?? 0}:${entryStat?.mtimeMs ?? 0}`;
        return {
          kind: 'game',
          id: card.id,
          title: input.title?.trim() || card.title || card.id,
          entryPath,
          sourceRevision,
          sourcePath: dir,
          multiplayer: card.multiplayer,
        };
      }
    }

    const validEmbedUrl = normalizeEmbedHttpsUrl(input.embedUrl);
    if (validEmbedUrl) {
      const card = localGame?.[1];
      const explicitTitle = input.title?.trim() || card?.title?.trim() || '';
      const wrapper = await ensureCloudGameWrapper(
        rootDir,
        targetId,
        validEmbedUrl,
        explicitTitle,
        input.readOnly === true,
        {
          description: card?.description,
          coverImage: card?.cover ?? undefined,
        },
      );
      return {
        kind: 'game',
        id: targetId,
        title: explicitTitle || targetId,
        entryPath: 'index.html',
        sourceRevision: wrapper.revision,
        sourcePath: wrapper.dir,
        ...(wrapper.virtualHtml !== undefined ? { virtualEntryHtml: wrapper.virtualHtml } : {}),
      };
    }

    if (SAFE_GAME_TARGET_ID.test(targetId)) {
      const cachedDir = path.join(rootDir, 'web-publish-cache', 'games', targetId);
      const cachedEntry = await stat(path.join(cachedDir, 'index.html')).catch(() => null);
      if (cachedEntry) {
        const cachedHtml = await readFile(path.join(cachedDir, 'index.html'), 'utf8');
        const revision = createHash('sha256').update(cachedHtml, 'utf8').digest('hex').slice(0, 16);
        return {
          kind: 'game',
          id: targetId,
          title: input.title?.trim() || targetId,
          entryPath: 'index.html',
          sourceRevision: revision,
          sourcePath: cachedDir,
        };
      }
    }

    throw new GameError(`Game "${targetId}" was not found`, 404);
  }

  if (input.targetKind === 'motion') {
    const targetId = input.targetId?.trim();
    if (!targetId) {
      throw new Error('INVALID_ARGUMENT: targetId is required for motion targets');
    }
    const project = rootStore.projectCatalog().projects.find(item => item.id === targetId && !item.trashedAt);
    if (!project) {
      throw new Error(`NOT_FOUND: Motion project "${targetId}" was not found`);
    }
    const scoped = rootStore.forProject(targetId);
    const projectDir = scoped.projectDirectory;
    const entryPath = input.filePath?.trim() || 'index.html';
    const entryStat = await stat(path.join(projectDir, entryPath)).catch(() => null);
    const sourceRevision = `${project.openedAt ?? project.createdAt ?? 1}:${entryStat?.size ?? 0}:${entryStat?.mtimeMs ?? 0}`;
    return {
      kind: 'motion',
      id: project.id,
      title: input.title?.trim() || project.title || project.id,
      entryPath,
      sourceRevision,
      sourcePath: projectDir,
    };
  }

  // targetKind === 'html' (arbitrary HTML directory or standalone .html/.htm file)
  const rawSourcePath = input.sourcePath?.trim();
  const explicitId = input.targetId?.trim();
  if (!rawSourcePath) {
    throw new Error('INVALID_ARGUMENT: sourcePath is required when publishing html targets');
  }
  const resolved = path.resolve(rawSourcePath);
  assertSafeLocalSourcePath(resolved);

  const info = await lstat(resolved).catch(() => null);
  if (!info) {
    throw new Error(`NOT_FOUND: Publish source "${rawSourcePath}" does not exist`);
  }
  if (info.isSymbolicLink()) {
    throw new Error(`INVALID_ARGUMENT: Symlinks cannot be published (${rawSourcePath})`);
  }
  if (!info.isFile() && !info.isDirectory()) {
    throw new Error(`INVALID_ARGUMENT: Publish source must be a directory or HTML file (${rawSourcePath})`);
  }
  if (info.isFile() && !/\.html?$/i.test(resolved)) {
    throw new Error('INVALID_ARGUMENT: Single-file web publishing requires an .html or .htm file');
  }

  const derivedId =
    explicitId
    || `${slugifyIdPart(path.basename(resolved))}-${createHash('sha256').update(resolved, 'utf8').digest('hex').slice(0, 8)}`;

  return {
    kind: 'html',
    id: derivedId,
    title: input.title?.trim() || path.basename(resolved, path.extname(resolved)) || 'HTML Publication',
    entryPath: input.filePath?.trim() || 'index.html',
    sourceRevision: `${info.mtimeMs}:${info.size}`,
    sourcePath: resolved,
  };
}

export function mapWebPublishError(error: unknown): { status: number; code: string; message: string } {
  if ((error as { code?: string } | null)?.code === 'PUBLISH_ACCOUNT_CHANGED') {
    return { status: 409, code: 'PUBLISH_ACCOUNT_CHANGED', message: (error as Error).message };
  }
  if (error instanceof DesignError) {
    const status =
      error.code === 'NOT_FOUND'
        ? 404
        : error.code === 'INVALID_ARGUMENT'
          ? 400
          : error.code === 'AUTH_REQUIRED'
            ? 401
            : error.code === 'DEPLOY_CONFLICT'
              ? 409
              : 500;
    return { status, code: error.code, message: error.message };
  }
  if (error instanceof GameError) {
    const code = error.status === 404 ? 'NOT_FOUND' : error.status === 400 ? 'INVALID_ARGUMENT' : 'DEPLOY_FAILED';
    return { status: error.status || 400, code, message: error.message };
  }

  const raw = error instanceof Error ? error.message : String(error);
  if (raw.startsWith('OPENDESIGN_SIGN_IN_REQUIRED')) {
    return {
      status: 401,
      code: 'AUTH_REQUIRED',
      message: raw.replace(/^OPENDESIGN_SIGN_IN_REQUIRED:\s*/, ''),
    };
  }
  if (raw.startsWith('DEPLOY_CONFLICT:')) {
    return { status: 409, code: 'DEPLOY_CONFLICT', message: raw.replace(/^DEPLOY_CONFLICT:\s*/, '') };
  }
  if (raw.startsWith('SHARE_STOPPED_RESUME_REQUIRED')) {
    return {
      status: 409,
      code: 'DEPLOY_CONFLICT',
      message: raw.replace(/^SHARE_STOPPED_RESUME_REQUIRED:\s*/, ''),
    };
  }
  if (raw.startsWith('NOT_FOUND:')) {
    return { status: 404, code: 'NOT_FOUND', message: raw.replace(/^NOT_FOUND:\s*/, '') };
  }
  if (raw.startsWith('INVALID_ARGUMENT:')) {
    return { status: 400, code: 'INVALID_ARGUMENT', message: raw.replace(/^INVALID_ARGUMENT:\s*/, '') };
  }
  if (raw.startsWith('DEPLOY_FAILED:')) {
    return { status: 502, code: 'DEPLOY_FAILED', message: raw.replace(/^DEPLOY_FAILED:\s*/, '') };
  }
  return { status: 500, code: 'DEPLOY_FAILED', message: raw || 'Web publish failed' };
}

export async function webPublishOperation(
  store: WorkspaceStore,
  rawInput: Record<string, unknown> | undefined,
  origin: string,
  serviceOverride?: WebPublishService,
): Promise<unknown> {
  const input = rawInput && typeof rawInput === 'object' ? rawInput : {};
  const command = typeof input.command === 'string' ? input.command : '';
  const rootStore = store.workspaceStore ?? store;
  const service = serviceOverride ?? webPublishFor(rootStore.directory);

  if (command === 'list') {
    return await service.listAll();
  }

  if (!isValidTargetKind(input.targetKind)) {
    throw new Error(
      `INVALID_ARGUMENT: targetKind must be one of ${webPublishTargetKinds.join(', ')}`,
    );
  }
  const targetKind = input.targetKind;
  const targetId = typeof input.targetId === 'string' ? input.targetId.trim() : undefined;
  const sourcePath = typeof input.sourcePath === 'string' ? input.sourcePath.trim() : undefined;
  const filePath = typeof input.filePath === 'string' ? input.filePath.trim() : undefined;
  const title = typeof input.title === 'string' ? input.title.trim() : undefined;
  const embedUrl = typeof input.embedUrl === 'string' ? input.embedUrl.trim() : undefined;

  if (command === 'status') {
    if (targetKind === 'html' && targetId && !sourcePath) {
      return await service.status(
        { kind: 'html', id: targetId, entryPath: filePath || 'index.html' },
        { filePath, refresh: input.refresh === true },
      );
    }
    try {
      const resolved = await resolveWebPublishTarget(
        store,
        { targetKind, targetId, sourcePath, filePath, title, embedUrl, readOnly: true },
        origin,
      );
      return await service.status(resolved, { filePath, refresh: input.refresh === true });
    } catch (error) {
      if (targetId && /NOT_FOUND|not found/i.test(error instanceof Error ? error.message : String(error))) {
        const storedEntry = await service.findStoredEntryPath(targetKind, targetId, filePath);
        if (storedEntry) {
          return await service.status(
            { kind: targetKind, id: targetId, entryPath: storedEntry },
            { filePath: filePath ?? storedEntry, refresh: input.refresh === true },
          );
        }
      }
      throw error;
    }
  }

  if (command === 'publish' || command === 'unpublish') {
    for (const key of ['targetId', 'sourcePath', 'filePath', 'title', 'embedUrl', 'workspaceId', 'deployMode']) {
      if (input[key] !== undefined && typeof input[key] !== 'string') throw new Error('INVALID_ARGUMENT: ' + key + ' must be a string');
    }
    if (input.deployMode !== undefined && !['publish', 'resume', 'new_link'].includes(input.deployMode as string)) {
      throw new Error('INVALID_ARGUMENT: Unknown publish mode');
    }
  }

  if (command === 'publish') {
    const resolved = await resolveWebPublishTarget(
      store,
      { targetKind, targetId, sourcePath, filePath, title, embedUrl },
      origin,
    );
    await requireLocalPublishIdentity(service, targetKind);
    const selection = await service.publishSelection(resolved, filePath);
    const approval = await requireLocalPublishApproval(service, origin, {
      kind: targetKind, project: resolved.id, action: 'deploy',
      parameters: { sourcePath, filePath: selection.filePath, title, embedUrl,
        projectTitle: resolved.title, revision: selection.contentFingerprint,
        publication: selection.publication, publicationDigest: selection.digest,
        workspaceId: typeof input.workspaceId === 'string' ? input.workspaceId : undefined,
        mode: typeof input.deployMode === 'string' ? input.deployMode : 'publish' },
    }, input.approvalId);
    if (approval.required) return approval.required;
    try {
      return await service.publish(resolved, {
        filePath,
        workspaceId: typeof input.workspaceId === 'string' ? input.workspaceId : undefined,
        mode: typeof input.deployMode === 'string' ? (input.deployMode as WebPublishMode) : undefined,
        name: title,
        authorization: { identity: approval.identity, publicationDigest: selection.digest, contentFingerprint: selection.contentFingerprint },
      });
    } catch (error) {
      const raw = error instanceof Error ? error.message : String(error);
      if (raw.startsWith('OPENDESIGN_SIGN_IN_REQUIRED') || (error as { code?: unknown })?.code === 'OPENDESIGN_SIGN_IN_REQUIRED') {
        const entry = targetKind === 'game'
          ? 'agent_game_publish_signed_out'
          : targetKind === 'design'
            ? 'agent_design_deploy_signed_out'
            : 'agent_media_signed_out';
        throw Object.assign(error instanceof Error ? error : new Error(raw), {
          code: 'OPENDESIGN_SIGN_IN_REQUIRED',
          applied: false,
          settingsHandoff: buildMediaSettingsHandoff(entry),
        });
      }
      throw error;
    }
  }

  if (command === 'unpublish') {
    const isValidDesignId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
    if (targetKind === 'design' && targetId && !isValidDesignId.test(targetId)) {
      throw new Error('INVALID_ARGUMENT: targetId must be a UUID for design unpublish');
    }
    const storedEntry = targetId && targetKind !== 'html'
      ? await service.findStoredEntryPath(targetKind, targetId, filePath)
      : undefined;
    const resolved = targetId && (storedEntry || (targetKind === 'html' && !sourcePath))
      ? { kind: targetKind, id: targetId, entryPath: storedEntry || filePath || 'index.html' }
      : await resolveWebPublishTarget(store, { targetKind, targetId, sourcePath, filePath, title, embedUrl, readOnly: true }, origin);
    const selection = await service.publicationSelection(resolved, filePath ?? storedEntry);
    const approval = await requireLocalPublishApproval(service, origin, {
      kind: targetKind, project: resolved.id, action: 'unpublish',
      parameters: { filePath: selection.filePath, publication: selection.publication, publicationDigest: selection.digest },
    }, input.approvalId);
    if (approval.required) return approval.required;
    return service.unpublish(resolved, {
      filePath: selection.filePath,
      authorization: { identity: approval.identity, publicationDigest: selection.digest },
    });
  }

  throw new Error('INVALID_ARGUMENT: webPublish.command must be publish, status, unpublish, or list');
}

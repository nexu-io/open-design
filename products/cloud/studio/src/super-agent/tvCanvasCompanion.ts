import { OPENTV_API_PREFIX, OPENTV_WORKSPACE_HEADER } from '../../../packages/opentv-contracts';
import { apiPath, readPublicBase } from '../../../shared/public-base';
import type { SuperAgentArtifact } from '../../../shared/super-agent';
import {
  buildTvCanvasArtifactUrl,
  isTvCanvasArtifact,
  isTvStudioArtifact,
  parseTvCanvasArtifactUrl,
  parseTvStudioArtifactUrl,
  readValidTvWorkspaceId,
  type TvInteractiveMode,
} from '../../../shared/tv-studio-host';
import { gameFetch } from '../gameHostBoundary/api';

type RequestedTvTarget = {
  kind?: 'canvas' | 'interactive';
  projectId: string;
  canvasId?: string;
  storyId?: string;
  mode?: TvInteractiveMode;
  workspaceId?: string;
};

type TvCanvasSyncTarget = {
  projectId: string;
  canvasId: string;
  workspaceId?: string;
};

export function tvTargetKey(target: RequestedTvTarget): string {
  const projectId = target.projectId.trim();
  const canvasId = target.canvasId?.trim() ?? '';
  if (target.kind === 'interactive') {
    const storyId = target.storyId?.trim() ?? '';
    return `interactive:${projectId}:${storyId}:${canvasId}:${target.mode ?? ''}`;
  }
  return `${projectId}:${canvasId}`;
}

function readTvArtifactWorkspaceId(url?: string | null): string | undefined {
  if (!url) return undefined;
  const queryStart = url.indexOf('?');
  if (queryStart < 0) return undefined;
  const value = new URLSearchParams(url.slice(queryStart + 1)).get('workspaceId')?.trim();
  return value || undefined;
}

export function tvCanvasSyncKey(chatId: string, projectId: string, workspaceId?: string): string {
  return `${chatId}:${projectId}:${workspaceId ?? ''}`;
}

export function applyResolvedTvCanvasUrls(
  artifacts: SuperAgentArtifact[],
  resolvedCanvasByProject: Record<string, string>,
): SuperAgentArtifact[] {
  if (Object.keys(resolvedCanvasByProject).length === 0 || artifacts.length === 0) return artifacts;
  const tvCountByProject = new Map<string, number>();
  for (const item of artifacts) {
    if (!isTvCanvasArtifact(item)) continue;
    const parsed = parseTvCanvasArtifactUrl(item.url);
    if (!parsed) continue;
    tvCountByProject.set(parsed.projectId, (tvCountByProject.get(parsed.projectId) ?? 0) + 1);
  }
  let changed = false;
  const next = artifacts.map(item => {
    if (!isTvCanvasArtifact(item)) return item;
    const parsed = parseTvCanvasArtifactUrl(item.url);
    if (!parsed || tvCountByProject.get(parsed.projectId) !== 1) return item;
    const latestCanvasId = resolvedCanvasByProject[parsed.projectId];
    if (!latestCanvasId || latestCanvasId === parsed.canvasId) return item;
    changed = true;
    return {
      ...item,
      url: buildTvCanvasArtifactUrl(parsed.projectId, latestCanvasId, readTvArtifactWorkspaceId(item.url)),
    };
  });
  return changed ? next : artifacts;
}

export function serializeSingleTvCanvasTargetsKey(
  artifacts: SuperAgentArtifact[],
  fallbackWorkspaceId?: string,
): string {
  const tvTargets = new Map<string, { canvasId: string; workspaceId?: string; count: number }>();
  for (const item of artifacts) {
    if (!isTvCanvasArtifact(item)) continue;
    const parsed = parseTvCanvasArtifactUrl(item.url);
    if (!parsed) continue;
    const existing = tvTargets.get(parsed.projectId);
    tvTargets.set(parsed.projectId, {
      canvasId: parsed.canvasId,
      workspaceId: readTvArtifactWorkspaceId(item.url) ?? fallbackWorkspaceId,
      count: (existing?.count ?? 0) + 1,
    });
  }
  return [...tvTargets.entries()]
    .filter(([, info]) => info.count === 1)
    .map(([projectId, info]) => `${projectId}\0${info.canvasId}\0${info.workspaceId ?? ''}`)
    .sort()
    .join('\n');
}

export function parseSingleTvCanvasTargetsKey(key: string): TvCanvasSyncTarget[] {
  if (!key) return [];
  return key.split('\n').map(entry => {
    const [projectId, canvasId, workspaceId] = entry.split('\0');
    return { projectId, canvasId, workspaceId: workspaceId || undefined };
  });
}

export type TvMediaArtifactKind = 'asset-video' | 'asset-image' | 'asset-audio';

export type TvAssetProjectCandidate = {
  projectId: string;
  workspaceId?: string;
};

export type ParsedBareTvAssetPath = {
  assetKey: string;
  filename: string;
  kind: TvMediaArtifactKind;
};

export type ParsedExplicitTvAssetUrl = {
  projectId: string;
  assetKey: string;
  workspaceId?: string;
  inferredKind?: TvMediaArtifactKind;
};

const TV_BARE_UUID_MEDIA_PATH_RE =
  /^(?:\/|(?:assets|uploads|outputs)\/)?([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:mp4|m4v|webm|mov|ogv|png|jpe?g|webp|gif|bmp|avif|mp3|wav|m4a|aac|ogg|oga|opus|flac))$/i;
const TV_PROJECT_ID_SEGMENT_RE = /^[\w-]{1,128}$/;

function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export function inferTvMediaArtifactKind(filename: string): TvMediaArtifactKind | null {
  const clean = filename.split(/[?#]/, 1)[0]?.trim() ?? '';
  if (/\.(?:mp4|m4v|webm|mov|ogv)$/i.test(clean)) return 'asset-video';
  if (/\.(?:png|jpe?g|webp|gif|bmp|avif|heic|heif)$/i.test(clean)) return 'asset-image';
  if (/\.(?:mp3|wav|m4a|aac|ogg|oga|opus|flac)$/i.test(clean)) return 'asset-audio';
  return null;
}

export function buildTvProjectAssetFileUrl(projectId: string, assetKey: string): string {
  return apiPath(
    `${OPENTV_API_PREFIX}/assets/${encodeURIComponent(projectId)}/${encodeURIComponent(assetKey)}/file`,
  );
}

/**
 * Matches bare cloud OpenTV generated/stitched media filenames (e.g. `fed0f7b2-....mp4` or
 * `assets/<uuid>.png`) emitted in assistant Markdown so TV-linked chats can open them via
 * OpenTV cloud asset APIs instead of failing with `FILE_NOT_FOUND` in the sandbox workspace.
 */
export function parseBareTvAssetPath(rawPath: string): ParsedBareTvAssetPath | null {
  const trimmed = rawPath.trim().replace(/^file:\/\//i, '').split('#', 1)[0]?.trim() ?? '';
  if (!trimmed || trimmed.includes('\0') || trimmed.includes('..')) return null;
  if (trimmed.startsWith('//') || trimmed.startsWith('\\') || /^[a-z]:[\\/]/i.test(trimmed)) return null;
  const normalized = trimmed.replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');
  const match = TV_BARE_UUID_MEDIA_PATH_RE.exec(normalized);
  if (!match) return null;
  const filename = match[1];
  const kind = inferTvMediaArtifactKind(filename);
  if (!kind) return null;
  return { assetKey: filename, filename, kind };
}

function stripOpenTvApiBasePrefix(pathname: string): string {
  const activeApiPrefix = readPublicBase()?.apiPrefix;
  if (activeApiPrefix) {
    const expectedPrefix = `${activeApiPrefix.toLowerCase()}${OPENTV_API_PREFIX}/`;
    if (pathname.toLowerCase().startsWith(expectedPrefix)) {
      return pathname.slice(activeApiPrefix.length);
    }
  }
  return pathname.replace(/^\/studio(?:\/_api\/site)?(?=\/api\/opentv\/)/i, '');
}

/**
 * Parses explicit OpenTV project asset API URLs:
 * - `/api/opentv/assets/:projectId/:assetKey(/file|/thumb)?`
 * - `/api/opentv/projects/:projectId/assets/file?path=:assetKey`
 * - `/api/opentv/projects/:projectId/assets/download-url?path=:assetKey`
 * - `/api/opentv/projects/:projectId/assets/:assetKey(/file)?`
 */
export function parseExplicitTvAssetUrl(
  pathname: string,
  searchParams?: URLSearchParams,
): ParsedExplicitTvAssetUrl | null {
  const normalizedPath = stripOpenTvApiBasePrefix(pathname);
  if (!normalizedPath.toLowerCase().startsWith(`${OPENTV_API_PREFIX}/`)) return null;
  const workspaceId = readValidTvWorkspaceId(searchParams?.get('workspaceId'));

  let projectId: string | undefined;
  let rawAssetKey: string | undefined;

  const directMatch = normalizedPath.match(
    /^\/api\/opentv\/assets\/([^/?#]+)\/([^/?#]+)(?:\/(?:file|thumb))?\/?$/i,
  );
  if (directMatch) {
    const seg1 = safeDecodeSegment(directMatch[1]).trim();
    const seg2 = safeDecodeSegment(directMatch[2]).trim();
    if (seg1 !== 'uploads' && seg1 !== 'sign' && seg1 !== 'adapt-sources') {
      projectId = seg1;
      rawAssetKey = seg2;
    }
  }

  if (!projectId) {
    const queryAssetMatch = normalizedPath.match(
      /^\/api\/opentv\/projects\/([^/?#]+)\/assets\/(?:file|download-url)\/?$/i,
    );
    if (queryAssetMatch) {
      projectId = safeDecodeSegment(queryAssetMatch[1]).trim();
      rawAssetKey = searchParams?.get('path')?.trim() || undefined;
    }
  }

  if (!projectId) {
    const projectAssetMatch = normalizedPath.match(
      /^\/api\/opentv\/projects\/([^/?#]+)\/assets\/([^/?#]+)(?:\/file)?\/?$/i,
    );
    if (projectAssetMatch) {
      const seg2 = safeDecodeSegment(projectAssetMatch[2]).trim();
      if (seg2 !== 'copy' && seg2 !== 'recovery' && seg2 !== 'uploads' && seg2 !== 'file' && seg2 !== 'download-url') {
        projectId = safeDecodeSegment(projectAssetMatch[1]).trim();
        rawAssetKey = seg2;
      }
    }
  }

  if (!projectId || !rawAssetKey || projectId === 'adapt-studio') return null;
  if (!TV_PROJECT_ID_SEGMENT_RE.test(projectId) || projectId === '.' || projectId === '..') return null;
  if (rawAssetKey.includes('\0') || rawAssetKey.includes('..') || rawAssetKey.startsWith('/')) return null;

  const inferredKind = inferTvMediaArtifactKind(rawAssetKey) ?? undefined;
  return {
    projectId,
    assetKey: rawAssetKey,
    ...(workspaceId ? { workspaceId } : {}),
    ...(inferredKind ? { inferredKind } : {}),
  };
}

/**
 * Parses a root-relative or same-origin OpenTV project asset URL (including merged-site
 * `/studio/_api/site/api/opentv/...` and single-prefix `/studio/api/opentv/...` forms).
 * Rejects foreign origins (including signed S3 URLs).
 */
export function parseExplicitTvAssetArtifactUrl(rawUrl?: string | null): ParsedExplicitTvAssetUrl | null {
  const trimmed = rawUrl?.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/')) {
    try {
      const parsed = new URL(trimmed, 'http://studio.local');
      return parseExplicitTvAssetUrl(parsed.pathname, parsed.searchParams);
    } catch {
      return null;
    }
  }
  if (/^https?:\/\//i.test(trimmed)) {
    const currentOrigin = typeof window !== 'undefined' ? window.location?.origin : undefined;
    const baseOrigin = readPublicBase()?.origin;
    try {
      const parsed = new URL(trimmed);
      if (parsed.origin !== currentOrigin && parsed.origin !== baseOrigin) return null;
      return parseExplicitTvAssetUrl(parsed.pathname, parsed.searchParams);
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * Collects unique TV Studio projects linked to the current chat, prioritizing the active TV tab
 * followed by the most recently attached TV Studio artifacts.
 */
export function collectTvAssetProjectCandidates(
  artifacts: readonly SuperAgentArtifact[],
  activeArtifactId?: string | null,
  fallbackWorkspaceId?: string,
): TvAssetProjectCandidate[] {
  const ordered: SuperAgentArtifact[] = [];
  if (activeArtifactId) {
    const active = artifacts.find(item => item.id === activeArtifactId);
    if (active && isTvStudioArtifact(active)) ordered.push(active);
  }
  for (let i = artifacts.length - 1; i >= 0; i -= 1) {
    const item = artifacts[i];
    if (item && isTvStudioArtifact(item)) ordered.push(item);
  }

  const seen = new Set<string>();
  const candidates: TvAssetProjectCandidate[] = [];
  for (const item of ordered) {
    const parsed = parseTvStudioArtifactUrl(item.url);
    const projectId = (parsed?.projectId ?? item.projectId ?? '').trim();
    if (!projectId || seen.has(projectId)) continue;
    seen.add(projectId);
    const workspaceId = readValidTvWorkspaceId(readTvArtifactWorkspaceId(item.url) ?? fallbackWorkspaceId);
    candidates.push({ projectId, ...(workspaceId ? { workspaceId } : {}) });
  }
  return candidates;
}

export type ResolvedTvProjectAssetMedia = {
  url: string;
  downloadUrl: string;
  filename?: string;
};

/**
 * Resolves fresh inline playback + attachment download URLs for an OpenTV cloud project asset.
 * Queries `POST /api/opentv/assets/sign` (inline) and `GET /api/opentv/projects/:id/assets/download-url`
 * (attachment, also works for read-only workspace members where POST returns 403) in parallel.
 */
export async function resolveTvProjectAssetMedia(params: {
  projectId: string;
  assetKey: string;
  filename?: string;
  workspaceId?: string;
  signal?: AbortSignal;
}): Promise<ResolvedTvProjectAssetMedia | null> {
  const projectId = params.projectId.trim();
  const assetKey = params.assetKey.trim();
  if (!projectId || !assetKey) return null;
  const validWs = readValidTvWorkspaceId(params.workspaceId);
  const wsHeaders: Record<string, string> = validWs ? { [OPENTV_WORKSPACE_HEADER]: validWs } : {};

  const signPromise = gameFetch(apiPath(`${OPENTV_API_PREFIX}/assets/sign`), {
    method: 'POST',
    credentials: 'include',
    cache: 'no-store',
    signal: params.signal,
    headers: { 'content-type': 'application/json', ...wsHeaders },
    body: JSON.stringify({ projectId, assetIds: [assetKey] }),
  })
    .then(async res => {
      if (!res.ok) return null;
      const data = (await res.json().catch(() => null)) as { urls?: Record<string, { url?: string }> } | null;
      const signedUrl = data?.urls?.[assetKey]?.url?.trim();
      return signedUrl || null;
    })
    .catch(() => null);

  const downloadParams = new URLSearchParams({ path: assetKey });
  const cleanFilename = params.filename?.trim();
  if (cleanFilename) downloadParams.set('filename', cleanFilename);
  const downloadPromise = gameFetch(
    apiPath(`${OPENTV_API_PREFIX}/projects/${encodeURIComponent(projectId)}/assets/download-url?${downloadParams.toString()}`),
    {
      method: 'GET',
      credentials: 'include',
      cache: 'no-store',
      signal: params.signal,
      ...(validWs ? { headers: wsHeaders } : {}),
    },
  )
    .then(async res => {
      if (!res.ok) return null;
      const data = (await res.json().catch(() => null)) as { url?: string; filename?: string } | null;
      const url = data?.url?.trim();
      if (!url) return null;
      return { url, filename: data?.filename?.trim() || undefined };
    })
    .catch(() => null);

  const [inlineUrl, downloadInfo] = await Promise.all([signPromise, downloadPromise]);
  const resolvedUrl = inlineUrl ?? downloadInfo?.url;
  if (!resolvedUrl) return null;
  return {
    url: resolvedUrl,
    downloadUrl: downloadInfo?.url ?? resolvedUrl,
    ...(downloadInfo?.filename ? { filename: downloadInfo.filename } : {}),
  };
}

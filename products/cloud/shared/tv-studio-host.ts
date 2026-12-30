import type { TvSuperAgentLaunchOptions } from '../packages/opentv-contracts/index.ts';
import { tvInteractiveHandoff } from './tv-interactive-handoff.ts';
import { tvAdaptationHandoff } from './tv-adaptation-handoff.ts';
import { canAlignTvPrompt } from './super-agent-choice-card.ts';
import { fromPublic } from './public-base.ts';
import type { SuperAgentArtifact } from './super-agent.ts';
import { readValidTvInteractiveMode, readValidTvInteractiveStoryId, type TvInteractiveMode } from './tv-route.ts';

export { readValidTvInteractiveMode, readValidTvInteractiveStoryId, TV_INTERACTIVE_STORY_ID_RE, type TvInteractiveMode } from './tv-route.ts';

const TV_CANVAS_PATH_RE = /^\/opentv-app\/projects\/([^/?#]+)\/canvas\/([^/?#]+)/;
const TV_INTERACTIVE_PATH_RE = /^\/opentv-app\/projects\/([^/?#]+)\/interactive(?:\/([^/?#]+))?(?:\/)?$/;
const TV_STUDIO_CANVAS_SUBPATH_RE = /^\/projects\/([^/?#]+)\/(?:canvas|storyboard)(?:\/([^/?#]+))?(?:\/)?(?:[?#].*)?$/;
const TV_STUDIO_INTERACTIVE_SUBPATH_RE = /^\/projects\/([^/?#]+)\/interactive(?:\/([^/?#]+))?(?:\/)?$/;
const TV_PROJECT_ID_RE = /^[\w-]{1,128}$/;
const TV_INTERACTIVE_ALLOWED_QUERY_KEYS: ReadonlySet<string> = new Set([
  'story',
  'mode',
  'cloud',
  'embed',
  'pane',
  'workspaceId',
  'rev',
]);

function readValidTvId(value?: string | null): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!trimmed || trimmed === '.' || trimmed === '..') return undefined;
  return TV_PROJECT_ID_RE.test(trimmed) ? trimmed : undefined;
}

export type TvStudioHostLocale =
  | 'zh-CN'
  | 'en'
  | 'de'
  | 'es'
  | 'fr'
  | 'it'
  | 'ja'
  | 'ko'
  | 'pt-BR'
  | 'ru'
  | 'tr';

const TV_LOCALE_BY_BASE: Record<string, TvStudioHostLocale> = {
  zh: 'zh-CN',
  en: 'en',
  de: 'de',
  es: 'es',
  fr: 'fr',
  it: 'it',
  ja: 'ja',
  ko: 'ko',
  pt: 'pt-BR',
  ru: 'ru',
  tr: 'tr',
};

export function toTvLocale(locale: string): TvStudioHostLocale {
  const base = locale.trim().toLowerCase().split(/[-_]/)[0] ?? '';
  return TV_LOCALE_BY_BASE[base] ?? 'en';
}

export function readTvHostTheme(): 'light' | 'dark' {
  if (typeof document === 'undefined') return 'dark';
  const attr = document.documentElement.getAttribute('data-theme');
  return attr === 'light' || attr === 'paper' ? 'light' : 'dark';
}

const TV_WORKSPACE_ID_RE = /^[\w-]+$/;

export function readValidTvWorkspaceId(value?: string | null): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return TV_WORKSPACE_ID_RE.test(trimmed) ? trimmed : undefined;
}

export interface TvHostAgentModelOption {
  id: string;
  label: string;
  provider?: string;
}

export interface TvHostAgentModelsSync {
  models: readonly TvHostAgentModelOption[];
  defaultModelId?: string;
}

export function bindTvHostSync(
  getFrame: () => HTMLIFrameElement | null,
  locale: string,
  workspaceId?: string | null,
  effectiveWriteAccess?: 'writable' | 'read_only' | 'unknown' | null,
  { visible, agentModels, guest, homeCanvasProjectIds }: {
    visible: boolean;
    homeCanvasProjectIds?: ReadonlySet<string>;
    agentModels?: TvHostAgentModelsSync | null;
    guest?: boolean;
  } = { visible: true },
): () => void {
  const validWorkspaceId = readValidTvWorkspaceId(workspaceId);
  const pushSync = () => {
    const target = getFrame()?.contentWindow;
    if (!target || typeof window === 'undefined') return;
    target.postMessage(
      {
        type: 'opentv:host-sync',
        visible,
        theme: readTvHostTheme(),
        locale: toTvLocale(locale),
        ...(typeof guest === 'boolean' ? { guest } : {}),
        ...(validWorkspaceId ? { workspaceId: validWorkspaceId } : {}),
        ...(validWorkspaceId && !guest && homeCanvasProjectIds ? { homeCanvasProjectIds: [...homeCanvasProjectIds] } : {}),
        ...(effectiveWriteAccess ? { effectiveWriteAccess } : {}),
        ...(agentModels?.models.length
          ? {
              agentModels: agentModels.models.map((m) => ({
                id: m.id,
                label: m.label,
                ...(m.provider ? { provider: m.provider } : {}),
              })),
              ...(agentModels.defaultModelId ? { defaultAgentModelId: agentModels.defaultModelId } : {}),
            }
          : {}),
      },
      window.location.origin,
    );
  };
  pushSync();
  const handleReady = (event: MessageEvent) => {
    if (typeof window === 'undefined' || event.origin !== window.location.origin) return;
    if (event.source !== getFrame()?.contentWindow) return;
    const payload = event.data as { type?: unknown } | null;
    if (payload?.type === 'opentv:host-ready') {
      pushSync();
    }
  };
  if (typeof window !== 'undefined') {
    window.addEventListener('message', handleReady);
  }
  const frame = getFrame();
  frame?.addEventListener?.('load', pushSync);
  const detachLoad = () => {
    frame?.removeEventListener?.('load', pushSync);
    if (typeof window !== 'undefined') {
      window.removeEventListener('message', handleReady);
    }
  };
  if (typeof document === 'undefined' || typeof MutationObserver === 'undefined') {
    return detachLoad;
  }
  const observer = new MutationObserver(pushSync);
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  return () => {
    detachLoad();
    observer.disconnect();
  };
}

export interface TvCanvasFocusNodesMessage {
  type: 'opentv:focus-nodes';
  projectId?: string;
  canvasId?: string;
  nodeIds: string[];
  force?: boolean;
}

/** Sends a same-origin `opentv:focus-nodes` command to an embedded TV Studio canvas iframe. */
export function postTvCanvasFocusNodes(
  frame: HTMLIFrameElement | null,
  payload: Omit<TvCanvasFocusNodesMessage, 'type'>,
): boolean {
  const target = frame?.contentWindow;
  if (!target || typeof window === 'undefined') return false;
  const cleanIds = payload.nodeIds
    .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    .map(id => id.trim());
  if (cleanIds.length === 0) return false;
  target.postMessage(
    {
      type: 'opentv:focus-nodes',
      ...(payload.projectId ? { projectId: payload.projectId } : {}),
      ...(payload.canvasId ? { canvasId: payload.canvasId } : {}),
      nodeIds: cleanIds,
      force: payload.force ?? true,
    } satisfies TvCanvasFocusNodesMessage,
    window.location.origin,
  );
  return true;
}

export interface TvStudioRefreshInteractiveMessage {
  type: 'opentv:refresh-interactive';
  projectId?: string;
  storyId?: string;
  revision?: string;
}

/** Sends a same-origin `opentv:refresh-interactive` command to an embedded TV Interactive Studio iframe. */
export function postTvRefreshInteractive(
  frame: HTMLIFrameElement | null,
  payload: Omit<TvStudioRefreshInteractiveMessage, 'type'>,
): boolean {
  const target = frame?.contentWindow;
  if (!target || typeof window === 'undefined') return false;
  target.postMessage(
    {
      type: 'opentv:refresh-interactive',
      ...(payload.projectId ? { projectId: payload.projectId } : {}),
      ...(payload.storyId ? { storyId: payload.storyId } : {}),
      ...(payload.revision ? { revision: payload.revision } : {}),
    } satisfies TvStudioRefreshInteractiveMessage,
    window.location.origin,
  );
  return true;
}

export function buildTvCanvasArtifactUrl(
  projectId: string,
  canvasId: string,
  workspaceId?: string | null,
): string {
  const validWorkspaceId = readValidTvWorkspaceId(workspaceId);
  const wsQuery = validWorkspaceId ? `&workspaceId=${encodeURIComponent(validWorkspaceId)}` : '';
  const path = `/opentv-app/projects/${encodeURIComponent(projectId)}/canvas/${encodeURIComponent(canvasId)}?cloud=1&embed=studio${wsQuery}`;
  if (typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol)) {
    return `${window.location.origin}${path}`;
  }
  return path;
}

export function buildTvInteractiveEmbedPath(
  projectId: string,
  options?: {
    storyId?: string;
    canvasId?: string;
    mode?: TvInteractiveMode;
    workspaceId?: string | null;
    revision?: string;
  },
): string {
  const validCanvasId = readValidTvId(options?.canvasId);
  const validStoryId = readValidTvInteractiveStoryId(options?.storyId);
  const validMode = readValidTvInteractiveMode(options?.mode);
  const validWorkspaceId = readValidTvWorkspaceId(options?.workspaceId);
  const validRev = typeof options?.revision === 'string' && /^[\w.:-]{1,80}$/.test(options.revision.trim())
    ? options.revision.trim()
    : undefined;
  const params = new URLSearchParams({
    cloud: '1',
    embed: 'studio',
  });
  if (validStoryId) params.set('story', validStoryId);
  if (validMode) params.set('mode', validMode);
  if (validWorkspaceId) params.set('workspaceId', validWorkspaceId);
  if (validRev) params.set('rev', validRev);
  const canvasSegment = validCanvasId ? `/${encodeURIComponent(validCanvasId)}` : '';
  return `/opentv-app/projects/${encodeURIComponent(projectId)}/interactive${canvasSegment}?${params.toString()}`;
}

export function buildTvInteractiveArtifactUrl(
  projectId: string,
  options?: {
    storyId?: string;
    canvasId?: string;
    mode?: TvInteractiveMode;
    workspaceId?: string | null;
    revision?: string;
  },
): string {
  const path = buildTvInteractiveEmbedPath(projectId, options);
  if (typeof window !== 'undefined' && /^https?:$/.test(window.location.protocol)) {
    return `${window.location.origin}${path}`;
  }
  return path;
}

export function tvCanvasEmbedPath(url?: string | null): string | null {
  if (!url) return null;
  const candidate = url.startsWith('/') ? fromPublic(url) : url;
  if (TV_CANVAS_PATH_RE.test(candidate)) return candidate;
  try {
    const parsed = new URL(candidate);
    const pathname = fromPublic(parsed.pathname);
    if (TV_CANVAS_PATH_RE.test(pathname)) {
      return `${pathname}${parsed.search}`;
    }
  } catch {
    // fail-open: non-URL strings simply do not match a TV canvas path
  }
  return null;
}

export function parseTvInteractiveArtifactUrl(
  url?: string | null,
): { projectId: string; canvasId?: string; storyId?: string; mode?: TvInteractiveMode } | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('//')) return null;
  let parsed: URL;
  try {
    if (trimmed.startsWith('/')) {
      parsed = new URL(trimmed, 'https://local.invalid');
    } else {
      parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    }
  } catch {
    // fail-open: malformed URL does not match a TV interactive artifact path
    return null;
  }
  const pathname = fromPublic(parsed.pathname);
  const match = TV_INTERACTIVE_PATH_RE.exec(pathname);
  if (!match?.[1]) return null;
  let projectId: string | undefined;
  let canvasId: string | undefined;
  try {
    projectId = readValidTvId(decodeURIComponent(match[1]));
    if (match[2] !== undefined) {
      canvasId = readValidTvId(decodeURIComponent(match[2]));
      if (!canvasId) return null;
    }
  } catch {
    // fail-open: malformed percent-encoding does not match a TV interactive artifact path
    return null;
  }
  if (!projectId) return null;
  const rawStory = parsed.searchParams.get('story');
  const storyId = rawStory !== null ? readValidTvInteractiveStoryId(rawStory) : undefined;
  if (rawStory !== null && !storyId) return null;
  const rawMode = parsed.searchParams.get('mode');
  const mode = rawMode !== null ? readValidTvInteractiveMode(rawMode) : undefined;
  return {
    projectId,
    ...(canvasId ? { canvasId } : {}),
    ...(storyId ? { storyId } : {}),
    ...(mode ? { mode } : {}),
  };
}

export function tvInteractiveEmbedPath(url?: string | null): string | null {
  const target = parseTvInteractiveArtifactUrl(url);
  if (!target || !url) return null;
  let parsed: URL;
  try {
    parsed = url.trim().startsWith('/')
      ? new URL(url.trim(), 'https://local.invalid')
      : new URL(url.trim());
  } catch {
    // fail-open: malformed URL does not match a TV interactive embed path
    return null;
  }
  const filtered = new URLSearchParams();
  for (const [key, value] of parsed.searchParams.entries()) {
    if (!TV_INTERACTIVE_ALLOWED_QUERY_KEYS.has(key)) continue;
    if (key === 'story') {
      const valid = readValidTvInteractiveStoryId(value);
      if (valid) filtered.set('story', valid);
    } else if (key === 'mode') {
      const valid = readValidTvInteractiveMode(value);
      if (valid) filtered.set('mode', valid);
    } else if (key === 'workspaceId') {
      const valid = readValidTvWorkspaceId(value);
      if (valid) filtered.set('workspaceId', valid);
    } else if (key === 'rev') {
      if (/^[\w.:-]{1,80}$/.test(value.trim())) filtered.set('rev', value.trim());
    } else {
      filtered.set(key, value);
    }
  }
  const canvasSegment = target.canvasId ? `/${encodeURIComponent(target.canvasId)}` : '';
  const search = filtered.toString();
  return `/opentv-app/projects/${encodeURIComponent(target.projectId)}/interactive${canvasSegment}${search ? `?${search}` : ''}`;
}

export function tvStudioEmbedPath(url?: string | null): string | null {
  return tvCanvasEmbedPath(url) ?? tvInteractiveEmbedPath(url);
}

export function parseTvCanvasArtifactUrl(
  url?: string | null,
): { projectId: string; canvasId: string } | null {
  const embedPath = tvCanvasEmbedPath(url);
  if (!embedPath) return null;
  const match = TV_CANVAS_PATH_RE.exec(embedPath);
  if (!match?.[1] || !match?.[2]) return null;
  try {
    return {
      projectId: decodeURIComponent(match[1]),
      canvasId: decodeURIComponent(match[2]),
    };
  } catch {
    // fail-open: malformed percent escapes make this an unrecognized canvas URL.
    return null;
  }
}

export type ParsedTvStudioArtifactUrl =
  | { kind: 'canvas'; projectId: string; canvasId: string }
  | { kind: 'interactive'; projectId: string; canvasId?: string; storyId?: string; mode?: TvInteractiveMode };

export function parseTvStudioArtifactUrl(url?: string | null): ParsedTvStudioArtifactUrl | null {
  const canvas = parseTvCanvasArtifactUrl(url);
  if (canvas) return { kind: 'canvas', ...canvas };
  const interactive = parseTvInteractiveArtifactUrl(url);
  if (interactive) return { kind: 'interactive', ...interactive };
  return null;
}

export type TvStudioWorkspaceSubPathTarget =
  | { kind: 'canvas'; projectId: string; canvasId?: string }
  | { kind: 'interactive'; projectId: string; canvasId?: string; storyId?: string; mode?: TvInteractiveMode };

export function parseTvStudioWorkspaceSubPath(
  subPath?: string | null,
): TvStudioWorkspaceSubPathTarget | null {
  if (typeof subPath !== 'string') return null;
  const trimmed = subPath.trim();
  if (!trimmed || trimmed.startsWith('//')) return null;
  const normalized = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(normalized, 'https://local.invalid');
  } catch {
    // fail-open: malformed subPath does not match a TV workspace route
    return null;
  }
  const interactiveMatch = TV_STUDIO_INTERACTIVE_SUBPATH_RE.exec(parsedUrl.pathname);
  if (interactiveMatch?.[1]) {
    try {
      const projectId = readValidTvId(decodeURIComponent(interactiveMatch[1]));
      if (!projectId) return null;
      const canvasId = interactiveMatch[2] ? readValidTvId(decodeURIComponent(interactiveMatch[2])) : undefined;
      if (interactiveMatch[2] && !canvasId) return null;
      const rawStory = parsedUrl.searchParams.get('story');
      const storyId = rawStory !== null ? readValidTvInteractiveStoryId(rawStory) : undefined;
      if (rawStory !== null && !storyId) return null;
      const rawMode = parsedUrl.searchParams.get('mode');
      const mode = rawMode !== null ? readValidTvInteractiveMode(rawMode) : undefined;
      return {
        kind: 'interactive',
        projectId,
        ...(canvasId ? { canvasId } : {}),
        ...(storyId ? { storyId } : {}),
        ...(mode ? { mode } : {}),
      };
    } catch {
      // fail-open: malformed percent-encoding does not match a TV interactive subPath
      return null;
    }
  }
  const canvasMatch = TV_STUDIO_CANVAS_SUBPATH_RE.exec(parsedUrl.pathname);
  if (!canvasMatch?.[1]) return null;
  try {
    const projectId = decodeURIComponent(canvasMatch[1]).trim();
    const canvasId = canvasMatch[2] ? decodeURIComponent(canvasMatch[2]).trim() : undefined;
    if (!projectId) return null;
    return canvasId ? { kind: 'canvas', projectId, canvasId } : { kind: 'canvas', projectId };
  } catch {
    // fail-open: malformed percent-encoding simply does not match a TV subpath
    return null;
  }
}

export function parseTvStudioCanvasSubPath(
  subPath?: string | null,
): { projectId: string; canvasId?: string } | null {
  const parsed = parseTvStudioWorkspaceSubPath(subPath);
  if (!parsed || parsed.kind !== 'canvas') return null;
  return parsed.canvasId
    ? { projectId: parsed.projectId, canvasId: parsed.canvasId }
    : { projectId: parsed.projectId };
}

export function isTvCanvasArtifact(
  artifact?: Partial<Pick<SuperAgentArtifact, 'kind' | 'url'>> | null,
): boolean {
  return Boolean(artifact?.kind === 'web' && tvCanvasEmbedPath(artifact.url));
}

export function isTvInteractiveArtifact(
  artifact?: Partial<Pick<SuperAgentArtifact, 'kind' | 'url'>> | null,
): boolean {
  return Boolean(artifact?.kind === 'web' && tvInteractiveEmbedPath(artifact.url));
}

export function isTvStudioArtifact(
  artifact?: Partial<Pick<SuperAgentArtifact, 'kind' | 'url'>> | null,
): boolean {
  return Boolean(artifact?.kind === 'web' && tvStudioEmbedPath(artifact.url));
}

export function isTvProjectArtifactId(artifactId: string | null | undefined, projectId: string): boolean {
  if (!artifactId || !projectId) return false;
  return artifactId.startsWith(`tv:${projectId}:`) || artifactId.startsWith(`tv-interactive:${projectId}:`);
}

export function isRemoteWebArtifact(
  artifact?: Partial<Pick<SuperAgentArtifact, 'kind' | 'url'>> | null,
): boolean {
  return Boolean(artifact?.kind === 'web' && !isTvStudioArtifact(artifact));
}

export interface TvHandoffLimits {
  readonly maxFiles: number;
  readonly maxFileBytes: number;
  readonly maxTotalBytes: number;
  readonly uploadTimeoutMs: number;
}

export const DEFAULT_TV_HANDOFF_LIMITS: TvHandoffLimits = {
  maxFiles: 30,
  maxFileBytes: 50 * 1024 * 1024,
  maxTotalBytes: 100 * 1024 * 1024,
  uploadTimeoutMs: 55_000,
};

export const TV_HANDOFF_MAX_FILES = DEFAULT_TV_HANDOFF_LIMITS.maxFiles;
export const TV_HANDOFF_MAX_FILE_BYTES = DEFAULT_TV_HANDOFF_LIMITS.maxFileBytes;
export const TV_HANDOFF_MAX_TOTAL_BYTES = DEFAULT_TV_HANDOFF_LIMITS.maxTotalBytes;
export const TV_HANDOFF_UPLOAD_TIMEOUT_MS = DEFAULT_TV_HANDOFF_LIMITS.uploadTimeoutMs;

export function resolveTvHandoffLimits(overrides?: Partial<TvHandoffLimits>): TvHandoffLimits {
  const positiveInt = (val: unknown, fallback: number): number =>
    typeof val === 'number' && Number.isFinite(val) && val > 0 ? Math.floor(val) : fallback;
  return {
    maxFiles: positiveInt(overrides?.maxFiles, DEFAULT_TV_HANDOFF_LIMITS.maxFiles),
    maxFileBytes: positiveInt(overrides?.maxFileBytes, DEFAULT_TV_HANDOFF_LIMITS.maxFileBytes),
    maxTotalBytes: positiveInt(overrides?.maxTotalBytes, DEFAULT_TV_HANDOFF_LIMITS.maxTotalBytes),
    uploadTimeoutMs: positiveInt(overrides?.uploadTimeoutMs, DEFAULT_TV_HANDOFF_LIMITS.uploadTimeoutMs),
  };
}

const TV_HANDOFF_BLOCKED_EXTENSIONS = new Set([
  'svg', 'svgz', 'xml', 'xhtml', 'htm', 'html', 'mhtml',
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx',
  'exe', 'dll', 'bat', 'cmd', 'msi', 'com', 'scr', 'ps1', 'vbs', 'wsf',
  'app', 'dmg', 'pkg', 'deb', 'rpm', 'sh', 'bash', 'zsh', 'bin', 'run',
  'apk', 'ipa', 'so', 'dylib', 'jar', 'class', 'elf', 'sys', 'drv',
]);

const TV_HANDOFF_ALLOWED_EXTENSIONS = new Set([
  'png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'bmp',
  'mp4', 'mov', 'webm', 'm4v', 'mkv', 'avi',
  'mp3', 'wav', 'm4a', 'aac', 'ogg', 'opus', 'flac',
  'txt', 'md', 'markdown', 'csv', 'fountain', 'srt', 'vtt', 'lrc', 'ass', 'ssa',
  'pdf', 'doc', 'docx', 'rtf', 'json', 'yaml', 'yml',
  'glb', 'gltf', 'obj', 'stl', '3mf',
]);

const TV_HANDOFF_BLOCKED_MIMES = new Set([
  'image/svg+xml',
  'text/html',
  'text/xml',
  'application/xml',
  'application/xhtml+xml',
  'text/javascript',
  'application/javascript',
  'application/x-javascript',
  'text/ecmascript',
  'application/ecmascript',
  'application/x-sh',
  'application/x-shellscript',
  'text/x-shellscript',
]);

function isBlockedTvHandoffMime(mime: string): boolean {
  if (!mime) return false;
  if (TV_HANDOFF_BLOCKED_MIMES.has(mime)) return true;
  if (mime.endsWith('+xml')) return true;
  if (mime.includes('svg') || mime.includes('html') || mime.includes('javascript') || mime.includes('ecmascript')) {
    return true;
  }
  return /(?:^|[/-])x-?(?:sh|bash|zsh|shell|shellscript)$/.test(mime);
}

const TV_HANDOFF_SAFE_EXTENSIONLESS_TEXT_MIMES = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/vtt',
  'text/srt',
]);

const TV_HANDOFF_SAFE_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
  'image/bmp',
]);

function extractHandoffFileExtension(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? name;
  const dot = base.lastIndexOf('.');
  if (dot <= 0 || dot === base.length - 1) return '';
  return base.slice(dot + 1).toLowerCase();
}

export function isAllowedTvHandoffFile(
  file: { name: string; size?: number; type?: string },
  limits?: Partial<TvHandoffLimits>,
): {
  ok: true;
} | {
  ok: false;
  reason: 'empty' | 'too_large' | 'unsupported_type';
} {
  const maxFileBytes = resolveTvHandoffLimits(limits).maxFileBytes;
  if (typeof file.size === 'number') {
    if (!Number.isFinite(file.size) || file.size <= 0) return { ok: false, reason: 'empty' };
    if (file.size > maxFileBytes) return { ok: false, reason: 'too_large' };
  }
  const mime = (file.type || '').split(';')[0].trim().toLowerCase();
  if (isBlockedTvHandoffMime(mime)) {
    return { ok: false, reason: 'unsupported_type' };
  }
  const ext = extractHandoffFileExtension(file.name || '');
  if (ext) {
    if (TV_HANDOFF_BLOCKED_EXTENSIONS.has(ext) || !TV_HANDOFF_ALLOWED_EXTENSIONS.has(ext)) {
      return { ok: false, reason: 'unsupported_type' };
    }
    return { ok: true };
  }
  if (!mime) return { ok: false, reason: 'unsupported_type' };
  if (
    TV_HANDOFF_SAFE_IMAGE_MIMES.has(mime)
    || mime.startsWith('video/')
    || mime.startsWith('audio/')
    || mime === 'application/pdf'
    || mime === 'application/json'
    || TV_HANDOFF_SAFE_EXTENSIONLESS_TEXT_MIMES.has(mime)
  ) {
    return { ok: true };
  }
  return { ok: false, reason: 'unsupported_type' };
}

/**
 * Tighten-only permission mode merge for iframe handoffs:
 * an embedded studio payload may tighten `'auto'` -> `'on-request'`,
 * but MUST NEVER relax the host's `'on-request'` back to `'auto'`.
 */
export function tightenHandoffPermissionMode(
  hostMode: TvSuperAgentPermissionMode,
  handoffMode?: TvSuperAgentPermissionMode,
): TvSuperAgentPermissionMode {
  if (hostMode === 'on-request' || handoffMode === 'on-request') {
    return 'on-request';
  }
  return 'auto';
}

export type TvSuperAgentExecutionMode = 'auto' | 'plan' | 'canvas';
export type TvSuperAgentPermissionMode = 'on-request' | 'auto';

export type TvSuperAgentLaunchPayload = TvSuperAgentLaunchOptions & {
  handoffId?: string;
  prompt: string;
  title?: string;
  autoSend?: boolean;
  adaptation?: { analysisId?: string; runId?: string; blobSha256?: string; list?: boolean };
  projectId?: string;
  canvasId?: string;
  files?: File[];
  aspectRatio?: string;
  executionMode?: TvSuperAgentExecutionMode;
  permissionMode?: TvSuperAgentPermissionMode;
  modelId?: string;
};

export function resolveTvLaunchTurn(launch: TvSuperAgentLaunchPayload, t: (key: string) => string) {
  const interactive = launch.intent === 'interactive_drama';
  const prompt = launch.prompt.trim();
  const hasFiles = Boolean(launch.files?.length);
  const ratioSource = launch.aspectRatioSource ?? (interactive ? 'default' : 'explicit');
  const hiddenInstructions = launch.intent === 'adapt_drama'
    ? tvAdaptationHandoff(launch.adaptation, launch.aspectRatio)
    : interactive ? tvInteractiveHandoff({ aspectRatio: launch.aspectRatio, aspectRatioSource: ratioSource }) : undefined;
  const canAlign = !launch.projectId && !hasFiles && canAlignTvPrompt(prompt, hiddenInstructions);
  return {
    hiddenInstructions,
    prompt: prompt || (hasFiles
      ? interactive ? t('Create an interactive drama from the attached reference') : t('Create a video from the attached reference')
      : ''),
    title: launch.title || prompt.slice(0, 48) || (interactive ? t('Interactive Drama') : t('Short Drama Studio')),
    ratioSource,
    interactionTrack: canAlign ? 'creative-align' : 'direct',
    supportsChoiceCard: canAlign,
  } as const;
}

function isFileLike(value: unknown): value is File {
  if (!value || typeof value !== 'object') return false;
  if (typeof File !== 'undefined' && value instanceof File) return true;
  // Cross-realm structured-cloned File objects from a same-origin iframe may fail `instanceof File`.
  const candidate = value as Partial<File>;
  return (
    typeof candidate.name === 'string'
    && typeof candidate.size === 'number'
    && typeof candidate.type === 'string'
    && typeof candidate.arrayBuffer === 'function'
  );
}

/**
 * Validates and normalizes an incoming `opentv:super-agent` postMessage payload.
 * Supports both 0->1 home launches (no projectId/canvasId, optional File[]) and
 * canvas/storyboard follow-up launches (projectId + canvasId).
 */
export function parseTvSuperAgentLaunchMessage(raw: unknown): TvSuperAgentLaunchPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const payload = raw as Record<string, unknown>;
  if (payload.type !== 'opentv:super-agent' || typeof payload.prompt !== 'string') return null;
  const prompt = payload.prompt.trim();
  let adaptation: TvSuperAgentLaunchPayload['adaptation'];
  if (payload.intent === 'adapt_drama' && payload.adaptation !== undefined) {
    if (!payload.adaptation || typeof payload.adaptation !== 'object') return null;
    const { analysisId, runId, blobSha256, list } = payload.adaptation as Record<string, unknown>;
    const validId = (id: unknown): id is string => typeof id === 'string' && /^[a-zA-Z0-9_-]{4,80}$/.test(id);
    if ((analysisId !== undefined && !validId(analysisId))
      || (runId !== undefined && (!analysisId || !validId(runId)))
      || (blobSha256 !== undefined && (typeof blobSha256 !== 'string' || !/^[a-f0-9]{64}$/.test(blobSha256)))) {
      return null;
    }
    adaptation = {
      ...(typeof analysisId === 'string' ? { analysisId } : {}),
      ...(typeof runId === 'string' ? { runId } : {}),
      ...(typeof blobSha256 === 'string' ? { blobSha256 } : {}),
      ...(list === true ? { list: true } : {}),
    };
  }

  const handoffId = typeof payload.handoffId === 'string' && payload.handoffId.trim()
    ? payload.handoffId.trim().slice(0, 128)
    : undefined;
  const title = typeof payload.title === 'string' && payload.title.trim()
    ? payload.title.trim().slice(0, 160)
    : undefined;
  const autoSend = typeof payload.autoSend === 'boolean' ? payload.autoSend : undefined;
  const projectId = typeof payload.projectId === 'string' && payload.projectId.trim()
    ? payload.projectId.trim()
    : undefined;
  const canvasId = typeof payload.canvasId === 'string' && payload.canvasId.trim()
    ? payload.canvasId.trim()
    : undefined;
  const aspectRatio = typeof payload.aspectRatio === 'string' && payload.aspectRatio.trim()
    ? payload.aspectRatio.trim()
    : undefined;
  const executionMode =
    payload.executionMode === 'auto' || payload.executionMode === 'plan' || payload.executionMode === 'canvas'
      ? payload.executionMode
      : undefined;
  const permissionMode =
    payload.permissionMode === 'on-request' || payload.permissionMode === 'auto'
      ? payload.permissionMode
      : undefined;
  const modelId = typeof payload.modelId === 'string' && payload.modelId.trim()
    ? payload.modelId.trim().slice(0, 128)
    : undefined;
  const files = Array.isArray(payload.files)
    ? payload.files.filter(isFileLike)
    : undefined;

  if (!prompt && !(projectId && canvasId) && !(files && files.length > 0)) {
    return null;
  }

  return {
    ...(handoffId ? { handoffId } : {}),
    prompt,
    ...(title ? { title } : {}),
    ...(autoSend !== undefined ? { autoSend } : {}),
    ...(payload.intent === 'adapt_drama' || payload.intent === 'interactive_drama' ? { intent: payload.intent } : {}),
    ...(payload.aspectRatioSource === 'explicit' || payload.aspectRatioSource === 'default'
      ? { aspectRatioSource: payload.aspectRatioSource } : {}),
    ...(adaptation ? { adaptation } : {}),
    ...(projectId ? { projectId } : {}),
    ...(canvasId ? { canvasId } : {}),
    ...(files && files.length > 0 ? { files } : {}),
    ...(aspectRatio && (payload.intent !== 'interactive_drama' || aspectRatio === '9:16' || aspectRatio === '16:9')
      ? { aspectRatio } : {}),
    ...(executionMode ? { executionMode } : {}),
    ...(permissionMode ? { permissionMode } : {}),
    ...(modelId ? { modelId } : {}),
  };
}

export type TvCanvasNodeRef = {
  id: string;
  type: string;
  label: string;
  prompt?: string;
  model?: string;
  status?: string;
};

export type TvCanvasAttachPayload = {
  handoffId?: string;
  projectId?: string;
  canvasId?: string;
  nodes: TvCanvasNodeRef[];
};

const MAX_TV_ATTACH_NODES = 20;

/**
 * Validates and normalizes an incoming `opentv:attach-nodes` postMessage payload
 * sent from an embedded TV Canvas split-pane into the host SuperAgent composer.
 */
export function parseTvCanvasAttachMessage(raw: unknown): TvCanvasAttachPayload | null {
  if (!raw || typeof raw !== 'object') return null;
  const payload = raw as Record<string, unknown>;
  if (payload.type !== 'opentv:attach-nodes' || !Array.isArray(payload.nodes)) return null;

  const nodes: TvCanvasNodeRef[] = [];
  const seen = new Set<string>();
  for (const item of payload.nodes) {
    if (nodes.length >= MAX_TV_ATTACH_NODES) break;
    if (!item || typeof item !== 'object') continue;
    const rec = item as Record<string, unknown>;
    const id = typeof rec.id === 'string' ? rec.id.trim().slice(0, 128) : '';
    const type = typeof rec.type === 'string' ? rec.type.trim().slice(0, 32) : '';
    if (!id || !type || seen.has(id)) continue;
    seen.add(id);
    const label = typeof rec.label === 'string' && rec.label.trim()
      ? rec.label.trim().slice(0, 120)
      : id;
    const prompt = typeof rec.prompt === 'string' && rec.prompt.trim()
      ? rec.prompt.trim().slice(0, 240)
      : undefined;
    const model = typeof rec.model === 'string' && rec.model.trim()
      ? rec.model.trim().slice(0, 120)
      : undefined;
    const status = typeof rec.status === 'string' && rec.status.trim()
      ? rec.status.trim().slice(0, 32)
      : undefined;
    nodes.push({
      id,
      type,
      label,
      ...(prompt ? { prompt } : {}),
      ...(model ? { model } : {}),
      ...(status ? { status } : {}),
    });
  }
  if (nodes.length === 0) return null;

  const handoffId = typeof payload.handoffId === 'string' && payload.handoffId.trim()
    ? payload.handoffId.trim().slice(0, 128)
    : undefined;
  const projectId = typeof payload.projectId === 'string' && payload.projectId.trim()
    ? payload.projectId.trim().slice(0, 128)
    : undefined;
  const canvasId = typeof payload.canvasId === 'string' && payload.canvasId.trim()
    ? payload.canvasId.trim().slice(0, 128)
    : undefined;

  return {
    ...(handoffId ? { handoffId } : {}),
    ...(projectId ? { projectId } : {}),
    ...(canvasId ? { canvasId } : {}),
    nodes,
  };
}

export function formatTvCanvasNodesContext(
  nodes: readonly TvCanvasNodeRef[],
  labels?: {
    multiTitle?: string;
    header?: string;
    moreSuffix?: string;
  },
): { title: string; subtitle: string; comment: string } {
  const title = nodes.length === 1
    ? nodes[0].label
    : (labels?.multiTitle || `${nodes.length} Canvas Nodes`);
  const extraCount = nodes.length > 3 ? nodes.length - 3 : 0;
  const subtitle = nodes.slice(0, 3).map(n => n.label).join(', ')
    + (extraCount > 0 ? (labels?.moreSuffix || ` +${extraCount}`) : '');
  const lines = nodes.map(n => {
    const meta = [n.type, n.model, n.status].filter(Boolean).join(', ');
    const promptPart = n.prompt ? ` — "${n.prompt}"` : '';
    return `- [${n.id}] ${n.label}${meta ? ` (${meta})` : ''}${promptPart}`;
  });
  const header = labels?.header || 'Selected TV Canvas nodes:';
  return {
    title,
    subtitle,
    comment: `${header}\n${lines.join('\n')}`,
  };
}

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { GameEditableKind, GameRemixState } from '../shared/game-contract.ts';

export const REWRITABLE_TEXT_FILE = /\.(?:html?|css|m?js|cjs|json|svg|webmanifest)$/i;
const DOCUMENT_RELATIVE_URL_FILE = /\.(?:m?js|cjs|json)$/i;
// Keep the existing share matcher. Offline exports also check for unsupported references in the Studio API namespace.
const SHARE_MEDIA_URL = /(?:(https?:\/\/[^/"'`\s<>\\]+))?\/(?:motion-api|cloud-api|api)\/(assets\/[A-Za-z0-9_-]+\/versions\/[A-Za-z0-9_-]+\/(?:file|media))(?:\?[^"'`\s)\\]*)?/g;
const STUDIO_URL = /(?<![\w./:%-])((?:https?:)?\/\/[^/"'`\s<>\\]+)?\/(?:motion-api|cloud-api|api)\/(assets\/[^?#"'`\s<>),\\]*|games\/[^/"'`\s<>\\]+\/play\/[^?#"'`\s<>),\\]*)(?:\?[^#"'`\s<>),\\]*)?/g;
const VERSION_FILE = /^assets\/([A-Za-z0-9_-]+)\/versions\/([A-Za-z0-9_-]+)\/(?:file|media)$/;
const MIME_EXTENSIONS: Record<string, string> = {
  'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif', 'image/svg+xml': '.svg',
  'video/mp4': '.mp4', 'video/webm': '.webm', 'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/wav': '.wav',
  'audio/ogg': '.ogg', 'audio/mp4': '.m4a', 'model/gltf-binary': '.glb',
};

export function publishAssetExtension(filename: string, mimeType: string): string {
  const ext = path.extname(filename) || MIME_EXTENSIONS[mimeType] || '';
  return /^\.[A-Za-z0-9]{1,10}$/.test(ext) ? ext.toLowerCase() : '';
}

export function allocatePublishAssetPath(assetId: string, versionId: string, ext: string, paths: Set<string>): string {
  const base = `_shared-assets/${assetId}-${versionId}`;
  let target = base + ext;
  let index = 1;
  while (paths.has(target)) target = `${base}-${index++}${ext}`;
  paths.add(target);
  return target;
}

export function relativePosixPath(fromFilePath: string, targetFilePath: string): string {
  const rel = path.posix.relative(path.posix.dirname(fromFilePath), targetFilePath);
  return rel.startsWith('.') ? rel : `./${rel}`;
}

// Runtime URL strings in JS and JSON resolve against document.baseURI. Stylesheets and markup own their URLs.
export function runtimeUrlBase(file: string, entry: string): string {
  return DOCUMENT_RELATIVE_URL_FILE.test(file) ? entry : file;
}

export async function rewritePublishAssetRefs(text: string, base: string, options: {
  appOrigin?: string;
  modulePath?: string;
  resolveAssetPath(assetId: string, versionId: string): Promise<string | null>;
  unresolved(url: string): void;
  rejectOtherStudioRefs?: boolean;
}): Promise<string> {
  const replacements = new Map<string, string>();
  const matcher = options.rejectOtherStudioRefs ? STUDIO_URL : SHARE_MEDIA_URL;
  for (const [url, authority, route] of text.matchAll(matcher)) {
    if (replacements.has(url)) continue;
    if (authority) {
      const origin = authority.startsWith('//') ? (options.appOrigin?.split(':')[0] ?? 'http') + ':' + authority : authority;
      if (origin !== options.appOrigin && !/^https?:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?$/i.test(origin)) {
        if (options.rejectOtherStudioRefs && VERSION_FILE.test(route)) options.unresolved(url);
        continue;
      }
    }
    const version = VERSION_FILE.exec(route);
    if (!version) {
      if (options.rejectOtherStudioRefs) options.unresolved(url);
      continue;
    }
    const target = await options.resolveAssetPath(version[1], version[2]);
    if (target) replacements.set(url, target);
    else options.unresolved(url);
  }
  if (!replacements.size) return text;
  return text.replace(matcher, (url, _origin, _route, offset: number) => {
    const target = replacements.get(url);
    if (!target) return url;
    // A URL literal relative to import.meta.url has an explicit module base.
    const end = offset + url.length;
    if (options.modulePath && /^["'`]\s*,\s*import\.meta\.url\b/.test(text.slice(end, end + 64))) {
      return relativePosixPath(options.modulePath, target);
    }
    return relativePosixPath(base, target);
  });
}

export const ASSET_TEXT_SCAN_FILE = /\.(?:html?|css|m?js|cjs|json|svg|webmanifest|csv|md)$/i;

/**
 * Pure static matcher for literal workspace AssetLibrary URLs embedded in project source files.
 * Matches `/motion-api/assets/<assetId>/versions/<versionId>/(media|file)` (plus `/api/` or `/cloud-api/`
 * and optional localhost/127.0.0.1 loopback origin prefixes).
 */
export const WORKSPACE_ASSET_URL_RE =
  /(?:https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?)?\/(?:motion-api|cloud-api|api)\/assets\/([A-Za-z0-9_-]+)\/versions\/([A-Za-z0-9_-]+)\/(?:media|file)(?:\?[^"'`\s)<>\]]*)?/g;

const OPENGAME_KIT_ID_RE = /\bopengame-kits:([a-z0-9_-]+\/[a-z0-9_-]+)\b/gi;
const OPENGAME_KIT_PREVIEW_RE = /\/(?:motion-api|api)\/model-catalog\/kit-preview\/([a-z0-9_-]+)\/([a-z0-9_-]+)\.[a-z0-9]+/gi;

const MAX_SCAN_TEXT_BYTES = 512 * 1024;
const SKIP_SCAN_PATH_RE =
  /^(?:vendor|node_modules|trailer|publish|exports|wechat-minigame|openpaas-minigame|assets\/playtests|assets-raw)(?:\/|$)/i;
const LOCAL_ASSET_EXCLUDED_RE = /^assets\/playtests(?:\/|$)/i;
const SPLIT_PART_FILE_RE = /\.part\d+$/i;

const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.webp', '.gif', '.avif', '.svg', '.ico']);
const MODEL3D_EXTS = new Set(['.glb', '.gltf']);
const AUDIO_EXTS = new Set(['.mp3', '.wav', '.ogg', '.m4a', '.aac', '.flac', '.opus']);

const MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.flac': 'audio/flac',
  '.opus': 'audio/opus',
};

const FORMAT_BY_MIME: Readonly<Record<string, string>> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
  'image/svg+xml': 'svg',
  'image/x-icon': 'ico',
  'model/gltf-binary': 'glb',
  'model/gltf+json': 'gltf',
  'audio/mpeg': 'mp3',
  'audio/mp3': 'mp3',
  'audio/wav': 'wav',
  'audio/x-wav': 'wav',
  'audio/ogg': 'ogg',
  'audio/mp4': 'm4a',
  'audio/aac': 'aac',
  'audio/flac': 'flac',
  'audio/opus': 'opus',
};

export type GameAssetKind = 'image' | 'model3d' | 'audio';
export type GameAssetSource = 'local' | 'workspace' | 'catalog';

export type GameAssetManifestEntry = {
  id: string;
  path?: string;
  url?: string;
  assetId?: string;
  versionId?: string;
  remixSlot?: string;
  name?: string;
  kind: GameAssetKind;
  source: GameAssetSource;
  replaceable: boolean;
  referencedIn: string[];
  format?: string;
  mimeType?: string;
  sizeBytes?: number;
  width?: number;
  height?: number;
  durationSec?: number;
};

export type GameAssetManifestSummary = {
  total: number;
  byKind: Record<GameAssetKind, number>;
  bySource: Record<GameAssetSource, number>;
  skippedReason?: 'compiled-bundle';
};

export type GameAssetManifest = {
  skippedReason?: 'compiled-bundle';
  assets: GameAssetManifestEntry[];
  summary: GameAssetManifestSummary;
};

export type WorkspaceAssetMetaLookup = {
  modality?: 'image' | 'video' | 'audio' | '3d';
  name?: string;
  filename?: string;
  mimeType?: string;
  bytes?: number;
  width?: number;
  height?: number;
  duration?: number;
};

export type WorkspaceAssetRefMatch = {
  url: string;
  assetId: string;
  versionId: string;
  context: string;
};

export type ScanGameAssetManifestInput = {
  editableKind?: GameEditableKind;
  files: ReadonlyArray<{ path: string; bytes: number }>;
  textFiles: ReadonlyArray<{ path: string; content: string }>;
  remixState?: GameRemixState;
  workspaceAssetMeta?: ReadonlyMap<string, WorkspaceAssetMetaLookup>;
};

function normalizePosix(raw: string): string | null {
  const cleaned = raw.replace(/\\/g, '/').trim();
  if (!cleaned) return null;
  const withoutOrigin = cleaned.replace(/^\/+/, '');
  const normalized = path.posix.normalize(withoutOrigin);
  if (!normalized || normalized === '.' || normalized.startsWith('..')) return null;
  return normalized;
}

export function inferGameAssetKindFromPath(filePath: string): GameAssetKind | null {
  const clean = filePath.split(/[?#]/)[0]?.toLowerCase() ?? '';
  if (!clean || SPLIT_PART_FILE_RE.test(clean)) return null;
  const ext = path.posix.extname(clean);
  if (IMAGE_EXTS.has(ext)) return 'image';
  if (MODEL3D_EXTS.has(ext)) return 'model3d';
  if (AUDIO_EXTS.has(ext)) return 'audio';
  return null;
}

const VIDEO_EXT_RE = /\.(?:mp4|webm|mov|m4v|ogv)(?:\b|[?#]|$)/i;

function isVideoAssetMeta(meta: WorkspaceAssetMetaLookup | undefined): boolean {
  if (!meta) return false;
  if (meta.modality === 'video') return true;
  if (meta.mimeType?.toLowerCase().startsWith('video/')) return true;
  if (meta.filename && VIDEO_EXT_RE.test(meta.filename)) return true;
  return false;
}

function inferGameAssetKindFromMeta(meta: WorkspaceAssetMetaLookup | undefined): GameAssetKind | null {
  if (!meta) return null;
  if (isVideoAssetMeta(meta)) return null;
  if (meta.modality === 'image') return 'image';
  if (meta.modality === '3d') return 'model3d';
  if (meta.modality === 'audio') return 'audio';
  if (meta.filename) {
    const byName = inferGameAssetKindFromPath(meta.filename);
    if (byName) return byName;
  }
  const mime = meta.mimeType?.toLowerCase() ?? '';
  if (mime.startsWith('image/')) return 'image';
  if (mime.startsWith('model/')) return 'model3d';
  if (mime.startsWith('audio/')) return 'audio';
  return null;
}

function inferWorkspaceAssetKindFromContext(context: string, url?: string): GameAssetKind | null {
  const urlPos = url ? context.indexOf(url) : -1;
  const before = urlPos >= 0 ? context.slice(0, urlPos) : context;
  const after = urlPos >= 0 ? context.slice(urlPos + url!.length) : '';

  // <video poster="..."> is always an image even when adjacent to a <video> tag.
  if (/\bposter\s*=\s*['"`]?$/i.test(before)) {
    return 'image';
  }

  // If the URL sits inside an HTML opening tag, classify from that tag without bleeding into sibling tags.
  const lastLt = before.lastIndexOf('<');
  const lastGt = before.lastIndexOf('>');
  if (lastLt > lastGt) {
    const tagPrefix = before.slice(lastLt);
    const afterGt = after.indexOf('>');
    const tagText = `${tagPrefix}${afterGt >= 0 ? after.slice(0, afterGt + 1) : after}`.toLowerCase();
    const tagMatch = /^<([a-z][a-z0-9-]*)\b/.exec(tagText);
    const tagName = tagMatch?.[1];
    if (tagName === 'video') return null;
    if (tagName === 'img') return 'image';
    if (tagName === 'audio') return 'audio';
    if (tagName === 'source') {
      const beforeTagLower = before.slice(0, lastLt).toLowerCase();
      const openVideoIdx = beforeTagLower.lastIndexOf('<video');
      const closeVideoIdx = beforeTagLower.lastIndexOf('</video');
      if (/\bvideo\/(?:mp4|webm|quicktime|ogg)\b/.test(tagText) || VIDEO_EXT_RE.test(tagText) || openVideoIdx > closeVideoIdx) {
        return null;
      }
      const openAudioIdx = beforeTagLower.lastIndexOf('<audio');
      const closeAudioIdx = beforeTagLower.lastIndexOf('</audio');
      if (/\baudio\//.test(tagText) || openAudioIdx > closeAudioIdx) {
        return 'audio';
      }
    }
  }

  // Outside an enclosing HTML tag, keep the trailing window on the current line so neighboring elements do not bleed.
  const afterLine = after.split(/\r?\n/, 1)[0] ?? '';
  const localBeforeLine = before.split(/\r?\n/).pop() ?? '';
  const localLine = `${localBeforeLine} ${afterLine}`.toLowerCase();
  const scopedSample = `${before} ${afterLine}`.toLowerCase();

  if (/\b(?:gltfloader|dracoloader|loadglb|loadgltf|loadmodel|model3d|mesh|skeleton|rig)\b|\.(?:glb|gltf)\b/.test(scopedSample)) {
    return 'model3d';
  }

  // Detect unmatched workspace video refs (<video, createElement('video'), video/*, .mp4/.webm/.mov) and skip them.
  const beforeLower = before.toLowerCase();
  const videoCreateMatches = [...beforeLower.matchAll(/createelement\s*\(\s*['"`]video['"`]\s*\)/g)];
  const lastVideoCreateIdx =
    videoCreateMatches.length > 0 ? (videoCreateMatches[videoCreateMatches.length - 1]?.index ?? -1) : -1;
  const hasOtherMediaCtorAfterVideo =
    lastVideoCreateIdx >= 0
    && /(?:createelement\s*\(\s*['"`](?!video['"`])[a-z0-9-]+['"`]\s*\)|new\s+(?:image|audio)\s*\()/.test(
      beforeLower.slice(lastVideoCreateIdx + 1),
    );
  const openVideoIdx = beforeLower.lastIndexOf('<video');
  const closeVideoIdx = beforeLower.lastIndexOf('</video');
  if (
    openVideoIdx > closeVideoIdx
    || (lastVideoCreateIdx >= 0 && !hasOtherMediaCtorAfterVideo)
    || /\bvideo\/(?:mp4|webm|quicktime|ogg)\b/.test(localLine)
    || VIDEO_EXT_RE.test(localLine)
  ) {
    return null;
  }

  if (/\b(?:new\s+audio|audio|bgm|sfx|sound|music|decodeaudiodata|howl|audiocontext|soundeffect)\b|<audio\b|\.(?:mp3|wav|ogg|m4a|aac|flac|opus)\b/.test(scopedSample)) {
    return 'audio';
  }
  return 'image';
}

function formatFromPath(filePath: string): string | undefined {
  const ext = path.posix.extname(filePath.split(/[?#]/)[0] ?? '').toLowerCase();
  if (!ext) return undefined;
  return ext.slice(1) === 'jpeg' ? 'jpg' : ext.slice(1);
}

function mimeFromPath(filePath: string): string | undefined {
  const ext = path.posix.extname(filePath.split(/[?#]/)[0] ?? '').toLowerCase();
  return MIME_BY_EXT[ext];
}

function formatFromMeta(meta: WorkspaceAssetMetaLookup | undefined): string | undefined {
  if (!meta) return undefined;
  if (meta.filename) {
    const fromName = formatFromPath(meta.filename);
    if (fromName) return fromName;
  }
  if (meta.mimeType) {
    return FORMAT_BY_MIME[meta.mimeType.toLowerCase()];
  }
  return undefined;
}

/** Extract all literal `/motion-api/assets/<assetId>/versions/<versionId>/(media|file)` URLs from text. */
export function extractWorkspaceAssetRefs(text: string): WorkspaceAssetRefMatch[] {
  const matches: WorkspaceAssetRefMatch[] = [];
  const re = new RegExp(WORKSPACE_ASSET_URL_RE.source, 'g');
  for (const match of text.matchAll(re)) {
    const rawUrl = match[0];
    const assetId = match[1];
    const versionId = match[2];
    if (!assetId || !versionId) continue;
    const normalizedUrl = rawUrl
      .replace(/^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?/i, '')
      .split('?')[0];
    const idx = match.index ?? 0;
    const context = text.slice(Math.max(0, idx - 120), Math.min(text.length, idx + rawUrl.length + 120));
    matches.push({ url: normalizedUrl, assetId, versionId, context });
  }
  return matches;
}

/** Extract all `opengame-kits:<category>/<name>` or kit preview references from text. */
export function extractOpenGameKitRefs(text: string): string[] {
  const found = new Set<string>();
  const idRe = new RegExp(OPENGAME_KIT_ID_RE.source, 'gi');
  for (const match of text.matchAll(idRe)) {
    const slug = match[1]?.toLowerCase();
    if (slug) found.add(`opengame-kits:${slug}`);
  }
  const previewRe = new RegExp(OPENGAME_KIT_PREVIEW_RE.source, 'gi');
  for (const match of text.matchAll(previewRe)) {
    const category = match[1]?.toLowerCase();
    const name = match[2]?.toLowerCase();
    if (category && name) found.add(`opengame-kits:${category}/${name}`);
  }
  return [...found].sort();
}

function extractRelativePathTokens(sourcePath: string, content: string): Set<string> {
  const resolved = new Set<string>();
  const sourceDir = path.posix.dirname(sourcePath);

  const recordCandidate = (rawToken: string) => {
    const clean = rawToken.split(/[?#]/)[0]?.trim();
    if (!clean || clean.length > 400) return;
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(clean)) return;
    // Direct / root-relative resolution (standard for JS/JSON resolved against document.baseURI)
    const rootNormalized = normalizePosix(clean);
    if (rootNormalized) resolved.add(rootNormalized.toLowerCase());
    // File-relative resolution (standard for CSS url(...) and nested HTML/module paths)
    if (!clean.startsWith('/') && sourceDir && sourceDir !== '.') {
      const joined = normalizePosix(path.posix.join(sourceDir, clean));
      if (joined) resolved.add(joined.toLowerCase());
    }
  };

  for (const match of content.matchAll(/["'`]([^"'`\r\n]{1,500})["'`]/g)) {
    if (match[1]) recordCandidate(match[1]);
  }
  for (const match of content.matchAll(/url\(\s*([^"'()\s]{1,500})\s*\)/gi)) {
    if (match[1]) recordCandidate(match[1]);
  }
  for (const match of content.matchAll(/\b(?:src|href)\s*=\s*([^\s"'<>]{1,500})/gi)) {
    if (match[1]) recordCandidate(match[1]);
  }
  return resolved;
}

function emptySummary(skippedReason?: 'compiled-bundle'): GameAssetManifestSummary {
  return {
    total: 0,
    byKind: { image: 0, model3d: 0, audio: 0 },
    bySource: { local: 0, workspace: 0, catalog: 0 },
    ...(skippedReason ? { skippedReason } : {}),
  };
}

/**
 * Pure static Game Asset Manifest scanner.
 * Merges:
 *  (a) local files under `assets/` and `characters/` (images, 3D `.glb`/`.gltf`, audio)
 *  (b) literal `/motion-api/assets/<assetId>/versions/<versionId>/(media|file)` URLs referenced in source files
 *  (c) `remixState.assets` / `remixState.hero` and `opengame-kits` references when present
 *
 * Skips minified compiled engine bundles (`editableKind === 'compiled-bundle'`) cleanly.
 */
export function scanGameAssetManifest(input: ScanGameAssetManifestInput): GameAssetManifest {
  if (input.editableKind === 'compiled-bundle') {
    return {
      skippedReason: 'compiled-bundle',
      assets: [],
      summary: emptySummary('compiled-bundle'),
    };
  }

  const fileSizeByLower = new Map<string, number>();
  const filePathByLower = new Map<string, string>();
  for (const file of input.files) {
    const normalized = normalizePosix(file.path);
    if (!normalized) continue;
    const lower = normalized.toLowerCase();
    fileSizeByLower.set(lower, file.bytes);
    filePathByLower.set(lower, normalized);
  }

  type MutableEntry = Omit<GameAssetManifestEntry, 'referencedIn'> & { referencedIn: Set<string> };
  const localByLower = new Map<string, MutableEntry>();
  const workspaceByKey = new Map<string, MutableEntry>();
  const catalogById = new Map<string, MutableEntry>();

  // (a) Local files under assets/ (excluding diagnostic assets/playtests/) and root characters/ (e.g. coop-3d Knight.glb/Mage.glb)
  for (const file of input.files) {
    const normalized = normalizePosix(file.path);
    if (!normalized) continue;
    const lower = normalized.toLowerCase();
    const inLocalAssetDir = lower.startsWith('assets/') || lower.startsWith('characters/');
    if (!inLocalAssetDir || LOCAL_ASSET_EXCLUDED_RE.test(lower)) continue;
    const kind = inferGameAssetKindFromPath(normalized);
    if (!kind) continue;
    const format = formatFromPath(normalized);
    const mimeType = mimeFromPath(normalized);
    localByLower.set(lower, {
      id: normalized,
      path: normalized,
      kind,
      source: 'local',
      replaceable: true,
      referencedIn: new Set<string>(),
      ...(format ? { format } : {}),
      ...(mimeType ? { mimeType } : {}),
      sizeBytes: file.bytes,
    });
  }

  const recordWorkspaceAssetRef = (
    ref: WorkspaceAssetRefMatch,
    sourcePath: string,
    remixSlot?: string,
  ) => {
    const key = `${ref.assetId}:${ref.versionId}`;
    const existing = workspaceByKey.get(key);
    if (existing) {
      existing.referencedIn.add(sourcePath);
      if (remixSlot && !existing.remixSlot) existing.remixSlot = remixSlot;
      return;
    }
    const meta = input.workspaceAssetMeta?.get(key);
    if (isVideoAssetMeta(meta)) return;
    const kind = inferGameAssetKindFromMeta(meta) ?? inferWorkspaceAssetKindFromContext(ref.context, ref.url);
    if (!kind) return;
    const format = formatFromMeta(meta);
    workspaceByKey.set(key, {
      id: `workspace:${ref.assetId}@${ref.versionId}`,
      url: ref.url,
      assetId: ref.assetId,
      versionId: ref.versionId,
      ...(remixSlot ? { remixSlot } : {}),
      ...(meta?.name ? { name: meta.name } : {}),
      kind,
      source: 'workspace',
      replaceable: true,
      referencedIn: new Set<string>([sourcePath]),
      ...(format ? { format } : {}),
      ...(meta?.mimeType ? { mimeType: meta.mimeType } : {}),
      ...(typeof meta?.bytes === 'number' ? { sizeBytes: meta.bytes } : {}),
      ...(typeof meta?.width === 'number' ? { width: meta.width } : {}),
      ...(typeof meta?.height === 'number' ? { height: meta.height } : {}),
      ...(typeof meta?.duration === 'number' ? { durationSec: meta.duration } : {}),
    });
  };

  // (c.1) remixState.hero and remixState.assets overrides (when present)
  const registerRemixAsset = (slot: string, rawSrc: string) => {
    const trimmed = rawSrc.trim();
    if (!trimmed) return;
    // Route literal /motion-api/assets/.../(media|file) URLs into workspace assets instead of fake local paths.
    const workspaceRefs = extractWorkspaceAssetRefs(trimmed);
    if (workspaceRefs.length > 0) {
      for (const ref of workspaceRefs) {
        recordWorkspaceAssetRef(
          { ...ref, context: `${slot} ${ref.context}` },
          'game.json#remixState',
          slot,
        );
      }
      return;
    }
    // Skip inline data:/blob: URIs and external http(s):// or protocol-relative // URLs.
    if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(trimmed)) return;
    const normalized = normalizePosix(trimmed);
    if (!normalized) return;
    const lower = normalized.toLowerCase();
    const existing = localByLower.get(lower);
    if (existing) {
      existing.remixSlot ??= slot;
      existing.referencedIn.add('game.json#remixState');
      return;
    }
    const kind = inferGameAssetKindFromPath(normalized) ?? 'image';
    const canonicalPath = filePathByLower.get(lower) ?? normalized;
    const sizeBytes = fileSizeByLower.get(lower);
    const format = formatFromPath(canonicalPath);
    const mimeType = mimeFromPath(canonicalPath);
    localByLower.set(lower, {
      id: canonicalPath,
      path: canonicalPath,
      remixSlot: slot,
      kind,
      source: 'local',
      replaceable: true,
      referencedIn: new Set<string>(['game.json#remixState']),
      ...(format ? { format } : {}),
      ...(mimeType ? { mimeType } : {}),
      ...(sizeBytes !== undefined ? { sizeBytes } : {}),
    });
  };

  if (input.remixState?.hero) {
    registerRemixAsset(input.remixState.heroAsset || 'hero', input.remixState.hero);
  }
  if (input.remixState?.assets) {
    for (const slot of Object.keys(input.remixState.assets).sort()) {
      const override = input.remixState.assets[slot];
      if (override?.src) registerRemixAsset(slot, override.src);
    }
  }

  // Scan text files in deterministic path order
  const sortedTextFiles = [...input.textFiles]
    .map(file => ({ path: normalizePosix(file.path) ?? file.path, content: file.content }))
    .sort((a, b) => a.path.localeCompare(b.path));

  for (const textFile of sortedTextFiles) {
    const sourcePath = textFile.path;
    const content = textFile.content;

    // Cross-reference local assets against tokens in this source file
    if (localByLower.size > 0) {
      const tokens = extractRelativePathTokens(sourcePath, content);
      for (const token of tokens) {
        const localEntry = localByLower.get(token);
        if (localEntry) localEntry.referencedIn.add(sourcePath);
      }
    }

    // (b) Literal /motion-api/assets/<assetId>/versions/<versionId>/(media|file) references
    for (const ref of extractWorkspaceAssetRefs(content)) {
      recordWorkspaceAssetRef(ref, sourcePath);
    }

    // (c.2) opengame-kits references
    for (const kitRef of extractOpenGameKitRefs(content)) {
      const existing = catalogById.get(kitRef);
      if (existing) {
        existing.referencedIn.add(sourcePath);
        continue;
      }
      catalogById.set(kitRef, {
        id: kitRef,
        kind: 'model3d',
        source: 'catalog',
        replaceable: true,
        referencedIn: new Set<string>([sourcePath]),
        format: 'glb',
        mimeType: 'model/gltf-binary',
      });
    }
  }

  const sourceOrder: Record<GameAssetSource, number> = { local: 0, workspace: 1, catalog: 2 };
  const allEntries: GameAssetManifestEntry[] = [
    ...localByLower.values(),
    ...workspaceByKey.values(),
    ...catalogById.values(),
  ]
    .map(entry => ({
      ...entry,
      referencedIn: [...entry.referencedIn].sort(),
    }))
    .sort((a, b) => sourceOrder[a.source] - sourceOrder[b.source] || a.id.localeCompare(b.id));

  const byKind: Record<GameAssetKind, number> = { image: 0, model3d: 0, audio: 0 };
  const bySource: Record<GameAssetSource, number> = { local: 0, workspace: 0, catalog: 0 };
  for (const entry of allEntries) {
    byKind[entry.kind] += 1;
    bySource[entry.source] += 1;
  }

  return {
    assets: allEntries,
    summary: {
      total: allEntries.length,
      byKind,
      bySource,
    },
  };
}

/**
 * Lightweight read-only directory collector for on-demand Game Asset Manifest generation.
 * Never writes to disk, never reads binary media bytes, and never invokes `buildPublishBundle`.
 */
export async function collectGameAssetManifestFromDir(options: {
  dir: string;
  allFiles: ReadonlyArray<{ path: string; bytes: number }>;
  editableKind: GameEditableKind;
  remixState?: GameRemixState;
  preloadedTextFiles?: ReadonlyMap<string, string>;
  readTextFile?: (relativePath: string) => Promise<string | null>;
  resolveWorkspaceAssetMeta?: (assetId: string, versionId: string) => Promise<WorkspaceAssetMetaLookup | null>;
}): Promise<GameAssetManifest> {
  if (options.editableKind === 'compiled-bundle') {
    return scanGameAssetManifest({
      editableKind: 'compiled-bundle',
      files: [],
      textFiles: [],
    });
  }

  const textFiles: Array<{ path: string; content: string }> = [];
  const resolvedRoot = path.resolve(options.dir);

  for (const file of options.allFiles) {
    const normalized = normalizePosix(file.path);
    if (!normalized) continue;
    if (SKIP_SCAN_PATH_RE.test(normalized)) continue;
    if (!ASSET_TEXT_SCAN_FILE.test(normalized)) continue;
    if (file.bytes > MAX_SCAN_TEXT_BYTES) continue;

    const cached = options.preloadedTextFiles?.get(normalized);
    if (typeof cached === 'string') {
      textFiles.push({ path: normalized, content: cached });
      continue;
    }

    if (options.readTextFile) {
      try {
        const content = await options.readTextFile(normalized);
        if (typeof content === 'string') textFiles.push({ path: normalized, content });
      } catch {
        // Skip unreadable files without failing read-only manifest scans.
      }
      continue;
    }

    const fullPath = path.resolve(resolvedRoot, normalized);
    if (!fullPath.startsWith(resolvedRoot + path.sep)) continue;
    try {
      const content = await readFile(fullPath, 'utf8');
      textFiles.push({ path: normalized, content });
    } catch {
      // Skip unreadable files without failing read-only manifest scans.
    }
  }

  let workspaceAssetMeta: Map<string, WorkspaceAssetMetaLookup> | undefined;
  if (options.resolveWorkspaceAssetMeta) {
    const uniqueRefs = new Map<string, { assetId: string; versionId: string }>();
    const collectRefsFromText = (text: string) => {
      for (const ref of extractWorkspaceAssetRefs(text)) {
        const key = `${ref.assetId}:${ref.versionId}`;
        if (!uniqueRefs.has(key)) {
          uniqueRefs.set(key, { assetId: ref.assetId, versionId: ref.versionId });
        }
      }
    };
    for (const file of textFiles) {
      collectRefsFromText(file.content);
    }
    if (options.remixState?.hero) collectRefsFromText(options.remixState.hero);
    if (options.remixState?.assets) {
      for (const override of Object.values(options.remixState.assets)) {
        if (override?.src) collectRefsFromText(override.src);
      }
    }
    if (uniqueRefs.size > 0) {
      workspaceAssetMeta = new Map<string, WorkspaceAssetMetaLookup>();
      await Promise.all(
        [...uniqueRefs.entries()].map(async ([key, ref]) => {
          try {
            const meta = await options.resolveWorkspaceAssetMeta!(ref.assetId, ref.versionId);
            if (meta) workspaceAssetMeta!.set(key, meta);
          } catch {
            // Leave metadata absent when AssetLibrary record does not exist locally.
          }
        }),
      );
    }
  }

  return scanGameAssetManifest({
    editableKind: options.editableKind,
    files: options.allFiles,
    textFiles,
    remixState: options.remixState,
    workspaceAssetMeta,
  });
}

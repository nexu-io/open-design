import { createHash } from 'node:crypto';
import { decodeAuthoredAttribute, scanHtmlOpeningTags } from '@hyperframes/parsers';
import { decodedUrlPath } from '@hyperframes/parsers/asset-paths';
import { IMAGE_EXT, VIDEO_EXT } from '../../../shared/asset-names.ts';
import { extractIndexHeadMarkup, isNonVisualPreviewFile } from '../../../shared/preview-impact.ts';
import { resolveVirtualPath, virtualDirname } from '../virtual-project-store.ts';

export { extractIndexHeadMarkup };

export const COMPOSITION_FILMSTRIP_VERSION = 1 as const;
export const MAX_FILMSTRIP_FRAMES = 8;
export const MIN_FILMSTRIP_FRAME_WIDTH = 32;
export const MAX_FILMSTRIP_FRAME_WIDTH = 320;
export const MIN_FILMSTRIP_FRAME_HEIGHT = 24;
export const MAX_FILMSTRIP_FRAME_HEIGHT = 320;
export const MAX_FILMSTRIP_JPEG_BYTES = 512 * 1024;
export const MIN_FILMSTRIP_ASPECT = 0.1;
export const MAX_FILMSTRIP_ASPECT = 10;

export const FILMSTRIP_HEADER_FRAMES = 'x-openmotion-filmstrip-frames';
export const FILMSTRIP_HEADER_WIDTH = 'x-openmotion-filmstrip-width';
export const FILMSTRIP_HEADER_HEIGHT = 'x-openmotion-filmstrip-height';
export const FILMSTRIP_HEADER_ASPECT = 'x-openmotion-filmstrip-aspect';
export const FILMSTRIP_HEADER_SHA256 = 'x-openmotion-filmstrip-sha256';
export const FILMSTRIP_HEADER_RENDER_KEY = 'x-openmotion-filmstrip-render-key';
export const FILMSTRIP_HEADER_SCOPE = 'x-openmotion-filmstrip-scope';
export const FILMSTRIP_HEADER_SOURCE = 'x-openmotion-filmstrip-source';

export interface FilmstripDependencyFile {
  readonly path: string;
  readonly blobScope: string;
  readonly sha256: string;
  readonly isText: boolean;
  readonly sizeBytes?: number;
}

export function isHtmlCompositionPath(filePath: string): boolean {
  return /\.html?$/i.test(filePath);
}

export function isVisualMediaPath(filePath: string): boolean {
  return IMAGE_EXT.test(filePath) || VIDEO_EXT.test(filePath);
}

export function isStyleOrScriptCodePath(filePath: string): boolean {
  return /\.(?:css|m?js)$/i.test(filePath);
}

export function isVendorOrMinifiedScriptPath(filePath: string): boolean {
  return /(?:^|\/)(?:vendor\/.*\.m?js$|[^/]+\.min\.m?js$)/i.test(filePath);
}

export const MAX_DEPENDENCY_SCAN_CODE_BYTES = 256 * 1024;

const CSS_URL_EXTRACT_RE = /url\(\s*(?:"([^"]+)"|'([^']+)'|([^)"'\s]+))\s*\)/gi;
const CSS_IMPORT_EXTRACT_RE = /@import\s+(?:url\(\s*(?:"([^"]+)"|'([^']+)'|([^)"'\s]+))\s*\)|"([^"]+)"|'([^']+)')/gi;
const CSS_IMAGE_SET_EXTRACT_RE = /(?:-webkit-)?image-set\(\s*([\s\S]*?)\)/gi;
const CSS_QUOTED_STRING_RE = /"([^"\\\r\n]+)"|'([^'\\\r\n]+)'/g;
const JS_STRING_LITERAL_RE = /(?:'([^'\\\r\n]{1,512})'|"([^"\\\r\n]{1,512})"|`([^`$\\\r\n]{1,512})`)/g;
const SCRIPT_TAG_RE = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
const STYLE_TAG_RE = /<style\b[^>]*>([\s\S]*?)<\/style>/gi;
const DYNAMIC_EMBED_TAG_RE = /<(?:iframe|object|embed)\b/i;
const DYNAMIC_MEDIA_LOAD_RE =
  /\b(?:fetch\s*\(|XMLHttpRequest\b|import\s*\()|\+\s*['"`]\.(?:png|jpe?g|webp|gif|svg|avif|ico|mp4|mov|webm|mkv|m4v)\b/i;
const DYNAMIC_TEMPLATE_MEDIA_RE =
  /`[^`]*\$\{[^}]*\}[^`]*(?:\.(?:png|jpe?g|webp|gif|svg|avif|ico|mp4|mov|webm|mkv|m4v)\b|(?:assets|images|img|media|video|videos|photos)\/)|`[^`]*(?:assets|images|img|media|video|videos|photos)\/[^`]*\$\{/i;
const HTML_MEDIA_ATTRS = new Set(['src', 'poster', 'href', 'xlink:href', 'data', 'data-src', 'data-poster']);

function resolveProjectRef(
  owner: string,
  rawRef: string,
  knownPaths: ReadonlySet<string>,
): string | null {
  const trimmed = rawRef.trim();
  if (!trimmed || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(trimmed)) return null;
  const pathOnly = decodedUrlPath(trimmed.split(/[?#]/)[0] ?? '');
  if (!pathOnly) return null;
  const strippedLeading = pathOnly.replace(/^\/+/, '');
  if (!strippedLeading) return null;
  if (owner) {
    const local = resolveVirtualPath(virtualDirname(owner), pathOnly);
    if (local && knownPaths.has(local)) return local;
  }
  const fromRoot = resolveVirtualPath('', strippedLeading);
  if (fromRoot && knownPaths.has(fromRoot)) return fromRoot;
  return null;
}

function collectCssRefs(
  owner: string,
  css: string,
  knownPaths: ReadonlySet<string>,
  outRefs: Set<string>,
): void {
  CSS_URL_EXTRACT_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = CSS_URL_EXTRACT_RE.exec(css)) !== null) {
    const raw = match[1] ?? match[2] ?? match[3] ?? '';
    const resolved = resolveProjectRef(owner, raw, knownPaths);
    if (resolved) outRefs.add(resolved);
  }
  CSS_IMPORT_EXTRACT_RE.lastIndex = 0;
  while ((match = CSS_IMPORT_EXTRACT_RE.exec(css)) !== null) {
    const raw = match[1] ?? match[2] ?? match[3] ?? match[4] ?? match[5] ?? '';
    const resolved = resolveProjectRef(owner, raw, knownPaths);
    if (resolved) outRefs.add(resolved);
  }
  CSS_IMAGE_SET_EXTRACT_RE.lastIndex = 0;
  while ((match = CSS_IMAGE_SET_EXTRACT_RE.exec(css)) !== null) {
    const body = match[1] ?? '';
    CSS_QUOTED_STRING_RE.lastIndex = 0;
    let strMatch: RegExpExecArray | null;
    while ((strMatch = CSS_QUOTED_STRING_RE.exec(body)) !== null) {
      const raw = strMatch[1] ?? strMatch[2] ?? '';
      const resolved = resolveProjectRef(owner, raw, knownPaths);
      if (resolved) outRefs.add(resolved);
    }
  }
}

function scanScriptRefs(
  owner: string,
  script: string,
  knownPaths: ReadonlySet<string>,
  outRefs: Set<string>,
): { dynamic: boolean } {
  const dynamic = DYNAMIC_MEDIA_LOAD_RE.test(script) || DYNAMIC_TEMPLATE_MEDIA_RE.test(script);
  JS_STRING_LITERAL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = JS_STRING_LITERAL_RE.exec(script)) !== null) {
    const raw = match[1] ?? match[2] ?? match[3] ?? '';
    if (!raw) continue;
    const resolved = resolveProjectRef(owner, raw, knownPaths);
    if (resolved) outRefs.add(resolved);
  }
  return { dynamic };
}

function scanHtmlStaticRefs(
  owner: string,
  html: string,
  knownPaths: ReadonlySet<string>,
  outRefs: Set<string>,
  forPublication = false,
): { dynamic: boolean } {
  if (!forPublication && DYNAMIC_EMBED_TAG_RE.test(html)) {
    return { dynamic: true };
  }
  for (const tag of scanHtmlOpeningTags(html)) {
    for (const attr of tag.attributes) {
      if (attr.kind !== 'value') continue;
      const name = attr.name.toLowerCase();
      if (forPublication && tag.name.toLowerCase() === 'a' && name === 'href') continue;
      if (HTML_MEDIA_ATTRS.has(name) || (forPublication && name === 'data-composition-src')) {
        const resolved = resolveProjectRef(owner, decodeAuthoredAttribute(attr.value), knownPaths);
        if (resolved) outRefs.add(resolved);
      } else if (name === 'srcset') {
        const decoded = decodeAuthoredAttribute(attr.value);
        for (const candidate of decoded.split(',')) {
          const urlToken = candidate.trim().split(/\s+/)[0] ?? '';
          const resolved = resolveProjectRef(owner, urlToken, knownPaths);
          if (resolved) outRefs.add(resolved);
        }
      } else if (name === 'style') {
        collectCssRefs(owner, decodeAuthoredAttribute(attr.value), knownPaths, outRefs);
      }
    }
  }
  STYLE_TAG_RE.lastIndex = 0;
  let styleMatch: RegExpExecArray | null;
  while ((styleMatch = STYLE_TAG_RE.exec(html)) !== null) {
    collectCssRefs(owner, styleMatch[1] ?? '', knownPaths, outRefs);
  }
  SCRIPT_TAG_RE.lastIndex = 0;
  let scriptMatch: RegExpExecArray | null;
  while ((scriptMatch = SCRIPT_TAG_RE.exec(html)) !== null) {
    const body = scriptMatch[2] ?? '';
    if (body && scanScriptRefs(owner, body, knownPaths, outRefs).dynamic && !forPublication) {
      return { dynamic: true };
    }
  }
  return { dynamic: false };
}

/** Static project-local resources used by one document, stylesheet or script during shared playback. */
export function motionPlaybackReferences(owner: string, source: string, paths: ReadonlySet<string>): Set<string> {
  const refs = new Set<string>();
  if (/\.(?:html?|svg)$/i.test(owner)) scanHtmlStaticRefs(owner, source, paths, refs, true);
  else if (/\.css$/i.test(owner)) collectCssRefs(owner, source, paths, refs);
  else scanScriptRefs(owner, source, paths, refs);
  return refs;
}

/**
 * Extract project-local non-vendor CSS/JS paths referenced directly by `indexHead` and
 * the given HTML documents so routes/workers can load only those small text files
 * before computing precise visual media dependencies.
 */
export function extractReferencedCodeAssetPaths(input: {
  readonly files: ReadonlyArray<{ readonly path: string; readonly sizeBytes?: number }>;
  readonly indexHead?: string | null;
  readonly htmlSources: ReadonlyMap<string, string | null>;
}): string[] {
  const knownPaths = new Set<string>();
  const sizeByPath = new Map<string, number | undefined>();
  for (const f of input.files) {
    knownPaths.add(f.path);
    sizeByPath.set(f.path, f.sizeBytes);
  }
  const refs = new Set<string>();
  if (input.indexHead) {
    scanHtmlStaticRefs('index.html', input.indexHead, knownPaths, refs);
  }
  for (const [owner, html] of input.htmlSources) {
    if (!html) continue;
    scanHtmlStaticRefs(owner, html, knownPaths, refs);
  }
  const codePaths: string[] = [];
  for (const ref of refs) {
    if (!isStyleOrScriptCodePath(ref) || isVendorOrMinifiedScriptPath(ref)) continue;
    const size = sizeByPath.get(ref);
    if (typeof size === 'number' && size > MAX_DEPENDENCY_SCAN_CODE_BYTES) continue;
    codePaths.push(ref);
  }
  return codePaths.sort((a, b) => a.localeCompare(b));
}

/**
 * Transitively prefetch small non-vendor CSS/JS code assets referenced from `indexHead`
 * and `htmlSources` (expanding both CSS `@import` and JS/MJS string refs directly, with
 * zero `<style>` wrapper hacks) so `projects.ts`, `composition-filmstrips.ts`, and
 * `catalog-filmstrip-bake.ts` all compute byte-identical `depsSha256` / revisions.
 */
export async function preloadTransitiveReferencedCodeAssets(input: {
  readonly files: ReadonlyArray<{ readonly path: string; readonly sizeBytes?: number }>;
  readonly indexHead?: string | null;
  readonly htmlSources: ReadonlyMap<string, string | null>;
  readonly hasLoaded?: (filePath: string) => boolean;
  readonly loadCodeText: (filePath: string) => Promise<string | null>;
}): Promise<Map<string, string | null>> {
  const loaded = new Map<string, string | null>();
  if (!input.files.some((f) => isVisualMediaPath(f.path))) {
    return loaded;
  }
  const knownPaths = new Set<string>();
  const sizeByPath = new Map<string, number | undefined>();
  for (const f of input.files) {
    knownPaths.add(f.path);
    sizeByPath.set(f.path, f.sizeBytes);
  }
  const visited = new Set<string>();
  const queue = extractReferencedCodeAssetPaths({
    files: input.files,
    indexHead: input.indexHead,
    htmlSources: input.htmlSources,
  });

  while (queue.length > 0) {
    const codePath = queue.shift()!;
    if (visited.has(codePath)) continue;
    visited.add(codePath);
    if (input.hasLoaded?.(codePath)) continue;
    const size = sizeByPath.get(codePath);
    if (typeof size === 'number' && size > MAX_DEPENDENCY_SCAN_CODE_BYTES) continue;

    const text = await input.loadCodeText(codePath);
    loaded.set(codePath, text);
    if (!text || Buffer.byteLength(text, 'utf8') > MAX_DEPENDENCY_SCAN_CODE_BYTES) continue;

    const childRefs = new Set<string>();
    if (/\.css$/i.test(codePath)) {
      collectCssRefs(codePath, text, knownPaths, childRefs);
    } else if (scanScriptRefs(codePath, text, knownPaths, childRefs).dynamic) {
      continue;
    }
    for (const ref of childRefs) {
      if (
        visited.has(ref) ||
        !isStyleOrScriptCodePath(ref) ||
        isVendorOrMinifiedScriptPath(ref)
      ) {
        continue;
      }
      const refSize = sizeByPath.get(ref);
      if (typeof refSize === 'number' && refSize > MAX_DEPENDENCY_SCAN_CODE_BYTES) continue;
      queue.push(ref);
    }
  }

  return loaded;
}

/**
 * Determine the exact set of visual media paths (`IMAGE_EXT` / `VIDEO_EXT`) reachable from
 * `compPath`, its `includedComps`, `indexHead`, and transitively referenced non-vendor CSS/JS.
 *
 * Returns `null` (fail closed -> caller includes all visual media) whenever any required
 * HTML or referenced non-vendor CSS/JS text cannot be read or contains dynamic asset loading.
 */
export function resolveReferencedVisualMediaPaths(input: {
  readonly compPath: string;
  readonly includedComps: ReadonlySet<string>;
  readonly files: ReadonlyArray<{ readonly path: string; readonly sizeBytes?: number }>;
  readonly indexHead?: string | null;
  readonly readText?: (filePath: string) => string | null;
}): ReadonlySet<string> | null {
  if (!input.readText) return null;
  const knownPaths = new Set<string>();
  const sizeByPath = new Map<string, number | undefined>();
  let hasVisualMedia = false;
  for (const f of input.files) {
    knownPaths.add(f.path);
    sizeByPath.set(f.path, f.sizeBytes);
    if (!hasVisualMedia && isVisualMediaPath(f.path)) {
      hasVisualMedia = true;
    }
  }
  if (!hasVisualMedia) return new Set();

  const refs = new Set<string>();
  if (input.indexHead !== undefined && input.indexHead !== null) {
    if (scanHtmlStaticRefs('index.html', input.indexHead, knownPaths, refs).dynamic) {
      return null;
    }
  } else if (input.compPath !== 'index.html' && knownPaths.has('index.html')) {
    return null;
  }

  const htmlOwners = [input.compPath, ...input.includedComps];
  for (const owner of htmlOwners) {
    const html = input.readText(owner);
    if (html === null) return null;
    if (scanHtmlStaticRefs(owner, html, knownPaths, refs).dynamic) {
      return null;
    }
  }

  // Follow referenced non-vendor CSS/JS transitively (handles CSS @import + url() + JS asset strings).
  const visitedCode = new Set<string>();
  const codeQueue: string[] = [];
  const enqueueCodeRefs = () => {
    for (const ref of refs) {
      if (!isStyleOrScriptCodePath(ref) || isVendorOrMinifiedScriptPath(ref) || visitedCode.has(ref)) {
        continue;
      }
      visitedCode.add(ref);
      codeQueue.push(ref);
    }
  };
  enqueueCodeRefs();
  while (codeQueue.length > 0) {
    const codePath = codeQueue.shift()!;
    const size = sizeByPath.get(codePath);
    if (typeof size === 'number' && size > MAX_DEPENDENCY_SCAN_CODE_BYTES) return null;
    const text = input.readText(codePath);
    if (text === null) return null;
    if (size === undefined && Buffer.byteLength(text, 'utf8') > MAX_DEPENDENCY_SCAN_CODE_BYTES) {
      return null;
    }
    if (/\.css$/i.test(codePath)) {
      collectCssRefs(codePath, text, knownPaths, refs);
    } else if (scanScriptRefs(codePath, text, knownPaths, refs).dynamic) {
      return null;
    }
    enqueueCodeRefs();
  }

  const media = new Set<string>();
  for (const ref of refs) {
    if (isVisualMediaPath(ref)) media.add(ref);
  }
  return media;
}

function resolveNestedCompRef(
  owner: string,
  rawRef: string,
  byPath: ReadonlyMap<string, FilmstripDependencyFile>,
): string | null {
  const trimmed = rawRef.trim();
  if (!trimmed || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(trimmed)) return null;
  const pathOnly = decodedUrlPath(trimmed.split(/[?#]/)[0] ?? '');
  if (!pathOnly) return null;
  const local = resolveVirtualPath(virtualDirname(owner), pathOnly);
  if (local && byPath.has(local)) return local;
  const fromRoot = resolveVirtualPath('', pathOnly);
  if (fromRoot && byPath.has(fromRoot)) return fromRoot;
  return null;
}

export function extractNestedCompositionRefs(
  ownerPath: string,
  html: string | null | undefined,
  byPath: ReadonlyMap<string, FilmstripDependencyFile>,
): string[] {
  if (!html || !/data-composition-src/i.test(html)) return [];
  const targets: string[] = [];
  const seen = new Set<string>();
  for (const tag of scanHtmlOpeningTags(html)) {
    const attr = tag.attributes.find((a) => a.name.toLowerCase() === 'data-composition-src');
    if (!attr || attr.kind !== 'value') continue;
    const target = resolveNestedCompRef(ownerPath, decodeAuthoredAttribute(attr.value), byPath);
    if (!target || seen.has(target)) continue;
    seen.add(target);
    targets.push(target);
  }
  return targets;
}

function collectIncludedCompsForDigest(input: {
  readonly compPath: string;
  readonly files: readonly FilmstripDependencyFile[];
  readonly byPath: ReadonlyMap<string, FilmstripDependencyFile>;
  readonly readText?: (filePath: string) => string | null;
}): Set<string> {
  const includedComps = new Set<string>();
  if (input.compPath === 'index.html') {
    for (const f of input.files) {
      if (f.path !== 'index.html' && f.isText && isHtmlCompositionPath(f.path)) {
        includedComps.add(f.path);
      }
    }
  } else if (input.readText) {
    const visited = new Set<string>([input.compPath]);
    const queue = [input.compPath];
    while (queue.length > 0) {
      const current = queue.shift()!;
      const html = input.readText(current);
      for (const target of extractNestedCompositionRefs(current, html, input.byPath)) {
        if (visited.has(target)) continue;
        visited.add(target);
        includedComps.add(target);
        queue.push(target);
      }
    }
  }
  return includedComps;
}

/**
 * Legacy v1 dependency digest kept solely for read-only S3 fallback lookups of
 * pre-existing catalog filmstrips baked prior to precise visual dependency filtering.
 */
export function computeLegacyV1CompositionFilmstripDepsDigest(input: {
  readonly compPath: string;
  readonly files: readonly FilmstripDependencyFile[];
  readonly indexHead?: string | null;
  readonly readText?: (filePath: string) => string | null;
}): { readonly depsSha256: string; readonly allDepsCatalog: boolean } {
  const byPath = new Map<string, FilmstripDependencyFile>();
  for (const f of input.files) {
    byPath.set(f.path, f);
  }
  const includedComps = collectIncludedCompsForDigest({
    compPath: input.compPath,
    files: input.files,
    byPath,
    readText: input.readText,
  });

  let allDepsCatalog = true;
  const hash = createHash('sha256');
  hash.update('omfs-deps-v1\n');

  const indexFile = byPath.get('index.html');
  if (input.indexHead !== undefined && input.indexHead !== null) {
    hash.update('head:');
    hash.update(input.indexHead);
    hash.update('\n');
    if (indexFile && indexFile.blobScope !== 'catalog') {
      allDepsCatalog = false;
    }
  } else if (indexFile && input.compPath !== 'index.html') {
    hash.update('index:');
    hash.update(indexFile.sha256);
    hash.update('\n');
    if (indexFile.blobScope !== 'catalog') {
      allDepsCatalog = false;
    }
  }

  const sorted = [...input.files].sort((a, b) => a.path.localeCompare(b.path));
  for (const file of sorted) {
    if (file.path === input.compPath || file.path === 'index.html') continue;
    const isComp = file.isText && isHtmlCompositionPath(file.path);
    if (isComp && !includedComps.has(file.path)) continue;
    hash.update(file.path);
    hash.update(':');
    hash.update(file.sha256);
    hash.update('\n');
    if (file.blobScope !== 'catalog') {
      allDepsCatalog = false;
    }
  }

  return { depsSha256: hash.digest('hex'), allDepsCatalog };
}

/**
 * Compute a deterministic sha256 fingerprint of every project input beyond `compPath`'s
 * own HTML bytes that visually affects how `compPath` renders:
 * - `index.html` `<head>` markup (shared stylesheets/fonts/links; ignores `<body>` clip timing)
 * - shared non-media visual files (CSS, fonts, scripts, manifests, shaders), ignoring pure audio
 *   and non-preview metadata (`isNonVisualPreviewFile`)
 * - visual media (`IMAGE_EXT`/`VIDEO_EXT`) referenced by `indexHead`, `compPath`, nested scenes,
 *   or referenced CSS/JS (failing closed to all visual media if sources are unreadable or dynamic)
 * - all nested compositions referenced via `data-composition-src` (or all sibling HTML scenes for `index.html`)
 */
export function computeCompositionFilmstripDepsDigest(input: {
  readonly compPath: string;
  readonly files: readonly FilmstripDependencyFile[];
  readonly indexHead?: string | null;
  readonly readText?: (filePath: string) => string | null;
}): { readonly depsSha256: string; readonly allDepsCatalog: boolean } {
  const byPath = new Map<string, FilmstripDependencyFile>();
  for (const f of input.files) {
    byPath.set(f.path, f);
  }

  const includedComps = collectIncludedCompsForDigest({
    compPath: input.compPath,
    files: input.files,
    byPath,
    readText: input.readText,
  });
  const referencedMedia = resolveReferencedVisualMediaPaths({
    compPath: input.compPath,
    includedComps,
    files: input.files,
    indexHead: input.indexHead,
    readText: input.readText,
  });

  let allDepsCatalog = true;
  const hash = createHash('sha256');
  hash.update('omfs-deps-v2\n');

  const indexFile = byPath.get('index.html');
  if (input.indexHead !== undefined && input.indexHead !== null) {
    hash.update('head:');
    hash.update(input.indexHead);
    hash.update('\n');
    if (indexFile && indexFile.blobScope !== 'catalog') {
      allDepsCatalog = false;
    }
  } else if (indexFile && input.compPath !== 'index.html') {
    hash.update('index:');
    hash.update(indexFile.sha256);
    hash.update('\n');
    if (indexFile.blobScope !== 'catalog') {
      allDepsCatalog = false;
    }
  }

  const sorted = [...input.files].sort((a, b) => a.path.localeCompare(b.path));
  for (const file of sorted) {
    if (file.path === input.compPath || file.path === 'index.html') continue;
    if (isNonVisualPreviewFile(file.path)) continue;
    const isComp = file.isText && isHtmlCompositionPath(file.path);
    if (isComp && !includedComps.has(file.path)) continue;
    if (!isComp && referencedMedia !== null && isVisualMediaPath(file.path) && !referencedMedia.has(file.path)) {
      continue;
    }
    hash.update(file.path);
    hash.update(':');
    hash.update(file.sha256);
    hash.update('\n');
    if (file.blobScope !== 'catalog') {
      allDepsCatalog = false;
    }
  }

  return { depsSha256: hash.digest('hex'), allDepsCatalog };
}

/**
 * Compute the authoritative 64-hex cache identity for a project composition filmstrip,
 * combining path, storage scope, composition bytes sha256, and rendered dependency digest.
 */
export function computeCompositionFilmstripRenderKey(input: {
  readonly compPath: string;
  readonly fileSha256: string;
  readonly blobScope: string;
  readonly depsSha256: string;
}): string {
  return createHash('sha256')
    .update(`omfs-render-v1\n${input.compPath}\n${input.blobScope}\n${input.fileSha256}\n${input.depsSha256}`)
    .digest('hex');
}

const COMMENT_PREFIX = 'OMFS1:';

export interface CompositionFilmstripMeta {
  readonly version: 1;
  readonly frameCount: number;
  readonly frameWidth: number;
  readonly frameHeight: number;
  readonly aspect: number;
}

export function validateFilmstripMeta(raw: {
  frameCount: number;
  frameWidth: number;
  frameHeight: number;
  aspect?: number;
}): CompositionFilmstripMeta | null {
  const { frameCount, frameWidth, frameHeight } = raw;
  if (
    !Number.isInteger(frameCount) ||
    frameCount < 1 ||
    frameCount > MAX_FILMSTRIP_FRAMES ||
    !Number.isInteger(frameWidth) ||
    frameWidth < MIN_FILMSTRIP_FRAME_WIDTH ||
    frameWidth > MAX_FILMSTRIP_FRAME_WIDTH ||
    !Number.isInteger(frameHeight) ||
    frameHeight < MIN_FILMSTRIP_FRAME_HEIGHT ||
    frameHeight > MAX_FILMSTRIP_FRAME_HEIGHT
  ) {
    return null;
  }
  const derivedAspect = frameWidth / frameHeight;
  const aspect =
    typeof raw.aspect === 'number' &&
    Number.isFinite(raw.aspect) &&
    raw.aspect >= MIN_FILMSTRIP_ASPECT &&
    raw.aspect <= MAX_FILMSTRIP_ASPECT
      ? Number(raw.aspect.toFixed(4))
      : Number(derivedAspect.toFixed(4));
  return {
    version: COMPOSITION_FILMSTRIP_VERSION,
    frameCount,
    frameWidth,
    frameHeight,
    aspect,
  };
}

function isSofMarker(marker: number): boolean {
  return (
    (marker >= 0xc0 && marker <= 0xc3) ||
    (marker >= 0xc5 && marker <= 0xc7) ||
    (marker >= 0xc9 && marker <= 0xcb) ||
    (marker >= 0xcd && marker <= 0xcf)
  );
}

function isStandaloneMarker(marker: number): boolean {
  return marker === 0x01 || (marker >= 0xd0 && marker <= 0xd9);
}

interface ParsedJpegInfo {
  readonly width: number;
  readonly height: number;
  readonly commentMeta: CompositionFilmstripMeta | null;
  readonly commentRanges: ReadonlyArray<readonly [number, number]>;
}

function parseFilmstripComment(text: string): CompositionFilmstripMeta | null {
  if (!text.startsWith(COMMENT_PREFIX)) return null;
  const parts = text.slice(COMMENT_PREFIX.length).split(':');
  if (parts.length !== 4) return null;
  const frameCount = Number.parseInt(parts[0]!, 10);
  const frameWidth = Number.parseInt(parts[1]!, 10);
  const frameHeight = Number.parseInt(parts[2]!, 10);
  const aspect = Number.parseFloat(parts[3]!);
  if (
    String(frameCount) !== parts[0] ||
    String(frameWidth) !== parts[1] ||
    String(frameHeight) !== parts[2] ||
    !Number.isFinite(aspect)
  ) {
    return null;
  }
  return validateFilmstripMeta({ frameCount, frameWidth, frameHeight, aspect });
}

function inspectJpeg(bytes: Buffer): ParsedJpegInfo | null {
  if (
    bytes.byteLength < 6 ||
    bytes[0] !== 0xff ||
    bytes[1] !== 0xd8 ||
    bytes[bytes.byteLength - 2] !== 0xff ||
    bytes[bytes.byteLength - 1] !== 0xd9
  ) {
    return null;
  }
  let offset = 2;
  let width = 0;
  let height = 0;
  let commentMeta: CompositionFilmstripMeta | null = null;
  const commentRanges: Array<readonly [number, number]> = [];

  while (offset < bytes.byteLength) {
    if (bytes[offset] !== 0xff) return null;
    const segmentStart = offset;
    while (offset < bytes.byteLength && bytes[offset] === 0xff) offset++;
    if (offset >= bytes.byteLength) return null;
    const marker = bytes[offset]!;
    offset++;

    if (marker === 0xd9) break; // EOI
    if (marker === 0xda) {
      // SOS: entropy-coded scan follows; headers are complete.
      break;
    }
    if (isStandaloneMarker(marker)) continue;

    if (offset + 2 > bytes.byteLength) return null;
    const segmentLength = bytes.readUInt16BE(offset);
    if (segmentLength < 2 || offset + segmentLength > bytes.byteLength) return null;
    const payloadStart = offset + 2;
    const segmentEnd = offset + segmentLength;

    if (isSofMarker(marker)) {
      if (segmentLength < 7) return null;
      height = bytes.readUInt16BE(offset + 3);
      width = bytes.readUInt16BE(offset + 5);
    } else if (marker === 0xfe) {
      const text = bytes.subarray(payloadStart, segmentEnd).toString('utf8');
      if (text.startsWith(COMMENT_PREFIX)) {
        commentRanges.push([segmentStart, segmentEnd]);
        if (!commentMeta) {
          commentMeta = parseFilmstripComment(text);
        }
      }
    }
    offset = segmentEnd;
  }

  if (width <= 0 || height <= 0) return null;
  return { width, height, commentMeta, commentRanges };
}

/** Extract true SOF pixel dimensions from a valid JPEG buffer, or null if malformed. */
export function parseJpegSofDimensions(bytes: Buffer): { width: number; height: number } | null {
  const info = inspectJpeg(bytes);
  return info ? { width: info.width, height: info.height } : null;
}

/**
 * Validate a horizontal sprite JPEG against `meta`, strip any prior `OMFS1:` COM markers,
 * and insert a canonical `OMFS1:<frameCount>:<frameWidth>:<frameHeight>:<aspect>` COM marker
 * immediately after SOI (`FF D8`). Returns null when bytes are not a valid matching JPEG.
 */
export function embedFilmstripComment(
  jpegBytes: Buffer,
  meta: CompositionFilmstripMeta,
): Buffer | null {
  if (jpegBytes.byteLength === 0 || jpegBytes.byteLength > MAX_FILMSTRIP_JPEG_BYTES) {
    return null;
  }
  const validated = validateFilmstripMeta(meta);
  if (!validated) return null;

  const info = inspectJpeg(jpegBytes);
  if (!info) return null;
  if (
    info.width !== validated.frameCount * validated.frameWidth ||
    info.height !== validated.frameHeight
  ) {
    return null;
  }

  const commentText = `${COMMENT_PREFIX}${validated.frameCount}:${validated.frameWidth}:${validated.frameHeight}:${validated.aspect.toFixed(4)}`;
  const commentPayload = Buffer.from(commentText, 'utf8');
  const commentSegment = Buffer.allocUnsafe(4 + commentPayload.byteLength);
  commentSegment[0] = 0xff;
  commentSegment[1] = 0xfe;
  commentSegment.writeUInt16BE(commentPayload.byteLength + 2, 2);
  commentPayload.copy(commentSegment, 4);

  const chunks: Buffer[] = [jpegBytes.subarray(0, 2), commentSegment];
  let cursor = 2;
  for (const [start, end] of info.commentRanges) {
    if (start > cursor) {
      chunks.push(jpegBytes.subarray(cursor, start));
    }
    cursor = end;
  }
  if (cursor < jpegBytes.byteLength) {
    chunks.push(jpegBytes.subarray(cursor));
  }

  const output = Buffer.concat(chunks);
  if (output.byteLength > MAX_FILMSTRIP_JPEG_BYTES) return null;
  return output;
}

/**
 * Extract and cross-verify `OMFS1:` composition filmstrip metadata from a JPEG sprite buffer.
 * Returns null if the JPEG is malformed, lacks a valid `OMFS1:` comment, or its SOF pixel
 * dimensions do not equal `(frameCount * frameWidth) x frameHeight`.
 */
export function extractFilmstripMeta(jpegBytes: Buffer): CompositionFilmstripMeta | null {
  if (jpegBytes.byteLength === 0 || jpegBytes.byteLength > MAX_FILMSTRIP_JPEG_BYTES) {
    return null;
  }
  const info = inspectJpeg(jpegBytes);
  if (!info || !info.commentMeta) return null;
  if (
    info.width !== info.commentMeta.frameCount * info.commentMeta.frameWidth ||
    info.height !== info.commentMeta.frameHeight
  ) {
    return null;
  }
  return info.commentMeta;
}

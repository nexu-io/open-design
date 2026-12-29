const ALLOWED_HTML_BUNDLE_EXTENSIONS: ReadonlySet<string> = new Set([
  'html', 'htm', 'css', 'js', 'mjs', 'cjs', 'json', 'csv', 'xml', 'txt', 'md',
  'svg', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'avif', 'ico',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'mp3', 'wav', 'ogg', 'm4a', 'mp4', 'webm',
  'glb', 'gltf', 'bin', 'wasm', 'glsl', 'vert', 'frag', 'wgsl',
  'atlas', 'fnt', 'tmx', 'plist', 'webmanifest',
]);

const IGNORED_EXACT_SEGMENTS = new Set([
  'node_modules',
  '__macosx',
  '__pycache__',
  'thumbs.db',
  'desktop.ini',
]);

export const GRAPH_TRAVERSABLE_EXTS = new Set([
  '.html', '.htm', '.css', '.js', '.mjs', '.cjs', '.svg',
  '.webmanifest', '.gltf', '.json', '.atlas', '.fnt', '.tmx', '.plist', '.xml',
]);

const KNOWN_ASSET_EXT_PATTERN =
  'png|webp|jpg|jpeg|gif|svg|avif|ico|json|mp3|ogg|wav|m4a|mp4|webm|glb|gltf|bin|wasm|js|mjs|cjs|css|html|htm|woff|woff2|ttf|otf|txt|xml|csv|atlas|fnt|tmx|plist';

export const DYNAMIC_ASSET_SUFFIX_RE = new RegExp(`\\.(?:${KNOWN_ASSET_EXT_PATTERN})$`, 'i');
export const STRING_WITH_EXTENSION_RE = /\.[a-z0-9]{1,10}$/i;
const REMOTE_OR_SPECIAL_URI_RE = /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i;
const UNCOMPILED_SCRIPT_ATTR_RE = /\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i;
const UNCOMPILED_EXT_RE = /\.(?:ts|tsx|jsx|vue|svelte)$/i;
export const ROOT_BUILT_ENTRY_CANDIDATES = [
  'dist/index.html',
  'dist/index.htm',
  'build/index.html',
  'build/index.htm',
  'out/index.html',
  'out/index.htm',
] as const;

export function readAttrValue(attrs: string, name: string): string | null {
  const re = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const match = re.exec(attrs);
  if (!match) return null;
  return (match[1] ?? match[2] ?? match[3] ?? '').trim();
}

export function normalizeBundlePosixPath(raw: string): string {
  const unified = raw.replace(/\\/g, '/').trim();
  const parts: string[] = [];
  for (const part of unified.split('/')) {
    if (!part || part === '.') continue;
    parts.push(part);
  }
  return parts.join('/');
}

export function dirnamePosix(relPath: string): string {
  const idx = relPath.lastIndexOf('/');
  return idx <= 0 ? '' : relPath.slice(0, idx);
}

export function extnamePosix(relPath: string): string {
  const baseStart = relPath.lastIndexOf('/') + 1;
  const dot = relPath.lastIndexOf('.');
  return dot > baseStart ? relPath.slice(dot).toLowerCase() : '';
}

export function basenamePosix(relPath: string): string {
  const idx = relPath.lastIndexOf('/');
  return idx < 0 ? relPath : relPath.slice(idx + 1);
}

export function normalizePosixSegments(raw: string): string | null {
  const parts = raw.replace(/\\/g, '/').split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length === 0) return null;
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

export function stripQueryAndHash(rawRef: string): string {
  let clean = rawRef.trim();
  const qIdx = clean.indexOf('?');
  const hIdx = clean.indexOf('#');
  let cut = clean.length;
  if (qIdx >= 0 && qIdx < cut) cut = qIdx;
  if (hIdx >= 0 && hIdx < cut) cut = hIdx;
  clean = clean.slice(0, cut).trim();
  if (!clean) return '';
  try {
    return decodeURIComponent(clean);
  } catch {
    return clean;
  }
}

export function isRemoteOrSpecialUri(rawRef: string): boolean {
  const trimmed = rawRef.trim();
  if (!trimmed) return true;
  return REMOTE_OR_SPECIAL_URI_RE.test(trimmed);
}

export function decodeUtf8(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

export function isIgnoredBundlePath(relPath: string): boolean {
  const clean = normalizeBundlePosixPath(relPath);
  if (!clean) return true;
  for (const seg of clean.split('/')) {
    if (!seg || seg.startsWith('.') || IGNORED_EXACT_SEGMENTS.has(seg.toLowerCase())) {
      return true;
    }
  }
  return false;
}

export function isAllowedHtmlBundlePath(relPath: string): boolean {
  if (!relPath || relPath.includes('\0') || relPath.includes(':')) return false;
  if (relPath.replace(/\\/g, '/').split('/').some(seg => seg === '..')) return false;
  const clean = normalizeBundlePosixPath(relPath);
  if (!clean || clean.length > 300 || isIgnoredBundlePath(clean)) return false;
  const ext = extnamePosix(clean).slice(1).toLowerCase();
  return !ext || ALLOWED_HTML_BUNDLE_EXTENSIONS.has(ext);
}

export function extractHtmlUncompiledEntryRefs(
  entryHtml: string,
  entryPath: string,
  rawInputPaths: Iterable<string>,
): string[] {
  const normalizedRaw = [...rawInputPaths].map(normalizeBundlePosixPath).filter(Boolean);
  if (normalizedRaw.length === 0) return [];

  const candidateLookup = new Map<string, string>();
  const register = (key: string, orig: string) => {
    if (!candidateLookup.has(key)) candidateLookup.set(key, orig);
    const lower = key.toLowerCase();
    if (!candidateLookup.has(lower)) candidateLookup.set(lower, orig);
  };
  for (const raw of normalizedRaw) register(raw, raw);

  const firstSegments = new Set(normalizedRaw.map(p => (p.includes('/') ? p.slice(0, p.indexOf('/')) : p)));
  if (firstSegments.size === 1) {
    const prefix = `${[...firstSegments][0]!}/`;
    if (normalizedRaw.every(p => p.startsWith(prefix))) {
      for (const raw of normalizedRaw) register(raw.slice(prefix.length), raw);
    }
  }

  const stripped = entryHtml.replace(/<!--[\s\S]*?-->/g, '');
  const entryDir = dirnamePosix(normalizeBundlePosixPath(entryPath));
  const matched: string[] = [];
  const seen = new Set<string>();

  for (const match of stripped.matchAll(/<script\b([^>]*)>/gi)) {
    const src = readAttrValue(match[1] ?? '', 'src');
    if (!src || isRemoteOrSpecialUri(src)) continue;
    const clean = stripQueryAndHash(src);
    if (!clean || !UNCOMPILED_EXT_RE.test(clean)) continue;
    const target = clean.startsWith('/')
      ? normalizePosixSegments(clean.replace(/^\/+/, ''))
      : normalizePosixSegments(entryDir ? `${entryDir}/${clean}` : clean);
    if (!target) continue;
    const hit = candidateLookup.get(target) ?? candidateLookup.get(target.toLowerCase());
    if (hit && !seen.has(hit)) {
      seen.add(hit);
      matched.push(hit);
    }
  }
  return matched.sort((a, b) => a.localeCompare(b));
}

function looksLikeTiledXml(content: string): boolean {
  const head = content.slice(0, 400).trimStart();
  return /^<\?xml\b/i.test(head) || /^<tileset\b/i.test(head);
}

export function findUncompiledSourceFiles(
  paths: Iterable<string>,
  readText?: (relPath: string) => string | undefined,
): string[] {
  const hits: string[] = [];
  for (const relPath of paths) {
    const ext = extnamePosix(relPath);
    if (!UNCOMPILED_EXT_RE.test(ext)) continue;
    if (ext === '.tsx' && readText) {
      const content = readText(relPath);
      if (content && looksLikeTiledXml(content)) continue;
    }
    hits.push(relPath);
  }
  return hits.sort((a, b) => a.localeCompare(b));
}

export function unwrapSingleRootFromPaths(
  paths: readonly string[],
): { prefix: string | null; mapped: Map<string, string> } {
  const mapped = new Map<string, string>();
  if (paths.length === 0) return { prefix: null, mapped };

  const hasRootHtml = paths.some(p => !p.includes('/') && /\.html?$/i.test(p));
  if (hasRootHtml) {
    for (const p of paths) mapped.set(p, p);
    return { prefix: null, mapped };
  }

  const firstSegments = new Set<string>();
  for (const p of paths) {
    const slash = p.indexOf('/');
    firstSegments.add(slash >= 0 ? p.slice(0, slash) : p);
  }

  if (firstSegments.size === 1) {
    const onlySeg = [...firstSegments][0]!;
    const prefixWithSlash = `${onlySeg}/`;
    if (paths.every(p => p.startsWith(prefixWithSlash) && p.length > prefixWithSlash.length)) {
      for (const p of paths) mapped.set(p, p.slice(prefixWithSlash.length));
      return { prefix: onlySeg, mapped };
    }
  }

  for (const p of paths) mapped.set(p, p);
  return { prefix: null, mapped };
}

export function computeCommonDirectoryPrefix(paths: readonly string[]): string | null {
  if (paths.length === 0) return null;
  const firstSlash = paths[0]!.indexOf('/');
  if (firstSlash <= 0) return null;
  const firstSeg = paths[0]!.slice(0, firstSlash);
  const prefix = `${firstSeg}/`;
  return paths.every(p => p.startsWith(prefix) && p.length > prefix.length) ? firstSeg : null;
}

export function htmlHasUncompiledScriptRef(html: string): boolean {
  const stripped = html.replace(/<!--[\s\S]*?-->/g, '');
  for (const match of stripped.matchAll(/<script\b([^>]*)>/gi)) {
    const srcMatch = UNCOMPILED_SCRIPT_ATTR_RE.exec(match[1] ?? '');
    const src = srcMatch?.[1] ?? srcMatch?.[2] ?? srcMatch?.[3] ?? '';
    if (src && UNCOMPILED_EXT_RE.test(stripQueryAndHash(src))) return true;
  }
  return false;
}

export class TreeShakeError extends Error {
  readonly code: 'MISSING_HTML_ENTRY';
  constructor(code: 'MISSING_HTML_ENTRY', message: string) {
    super(message);
    this.name = 'TreeShakeError';
    this.code = code;
  }
}

export function listSortedHtmlCandidates(
  candidatePaths: readonly string[],
  requestedEntry?: string,
): { requestedHit: string | null; htmlCandidates: string[] } {
  if (requestedEntry?.trim()) {
    const clean = normalizeBundlePosixPath(requestedEntry);
    const lowerClean = clean.toLowerCase();
    const hit = candidatePaths.find(p => p === clean) ?? candidatePaths.find(p => p.toLowerCase() === lowerClean);
    if (hit && /\.html?$/i.test(hit)) {
      return { requestedHit: hit, htmlCandidates: [hit] };
    }
  }
  const htmlCandidates = candidatePaths
    .filter(p => /\.html?$/i.test(p))
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b));
  if (htmlCandidates.length === 0) {
    throw new TreeShakeError('MISSING_HTML_ENTRY', 'MISSING_HTML_ENTRY: HTML upload must include an .html or .htm entry file');
  }
  return { requestedHit: null, htmlCandidates };
}

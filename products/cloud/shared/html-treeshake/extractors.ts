import { extractJsReferences, looksLikeExplicitAssetString } from './js-scanner.ts';
import {
  basenamePosix,
  dirnamePosix,
  DYNAMIC_ASSET_SUFFIX_RE,
  extnamePosix,
  isRemoteOrSpecialUri,
  normalizePosixSegments,
  readAttrValue,
  stripQueryAndHash,
} from './paths.ts';
import type { BundleResolver, ImportMapData } from './resolver.ts';

const URL_ATTRS_TO_CHECK = [
  'src', 'href', 'xlink:href', 'poster', 'data',
  'data-src', 'data-href', 'data-poster', 'data-bg', 'data-background',
  'data-background-image', 'data-url', 'data-model', 'data-file', 'data-asset',
];

const SRCSET_ATTRS = ['srcset', 'imagesrcset', 'data-srcset'];
const STATIC_ASSET_TAGS = new Set(['script', 'img', 'source', 'audio', 'video', 'iframe', 'embed', 'track']);
const STATIC_LINK_RELS = new Set(['stylesheet', 'icon', 'shortcut icon', 'apple-touch-icon', 'manifest', 'modulepreload', 'preload']);

function parseSrcsetUrls(raw: string): string[] {
  const out: string[] = [];
  for (const part of raw.split(',')) {
    const candidate = part.trim();
    if (!candidate || /^data:/i.test(candidate)) continue;
    const firstSpace = candidate.search(/\s/);
    const urlPart = firstSpace >= 0 ? candidate.slice(0, firstSpace) : candidate;
    if (urlPart) out.push(urlPart);
  }
  return out;
}

function extractCssUrls(
  css: string,
  fromCssPath: string,
  resolver: BundleResolver,
  extraDirs: readonly string[] = [],
): string[] {
  const cssDir = dirnamePosix(fromCssPath);
  const cleaned = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const found = new Set<string>();
  const addRef = (rawRef: string) => {
    const hit = resolver.resolveExact(cssDir, rawRef, extraDirs);
    if (hit) found.add(hit);
  };

  for (const match of cleaned.matchAll(/@import\s+(?:url\(\s*)?(?:"([^"]*)"|'([^']*)'|([^)\s;"']+))/gi)) {
    const raw = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (raw) addRef(raw);
  }
  for (const match of cleaned.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)/gi)) {
    const raw = (match[1] ?? match[2] ?? match[3] ?? '').trim();
    if (raw) addRef(raw);
  }
  for (const match of cleaned.matchAll(/(?:-webkit-)?image-set\(\s*([\s\S]*?)\)/gi)) {
    for (const strMatch of (match[1] ?? '').matchAll(/(?:"([^"]*)"|'([^']*)')/g)) {
      const raw = (strMatch[1] ?? strMatch[2] ?? '').trim();
      if (raw) addRef(raw);
    }
  }
  return [...found];
}

function collectImportMapUrls(map: ImportMapData, baseDir: string, resolver: BundleResolver, found: Set<string>) {
  for (const target of Object.values(map.imports ?? {})) {
    if (typeof target !== 'string' || target.endsWith('/')) continue;
    const hit = resolver.resolveExact(baseDir, target);
    if (hit) found.add(hit);
  }
  for (const scopeTable of Object.values(map.scopes ?? {})) {
    for (const target of Object.values(scopeTable ?? {})) {
      if (typeof target !== 'string' || target.endsWith('/')) continue;
      const hit = resolver.resolveExact(baseDir, target);
      if (hit) found.add(hit);
    }
  }
}

function extractJsonReferences(
  rawJson: string,
  fromPath: string,
  entryPath: string,
  resolver: BundleResolver,
): string[] {
  if (rawJson.length > 2 * 1024 * 1024) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    // fail-open: skip malformed JSON files when tracing bundle asset refs
    return [];
  }
  const dir = dirnamePosix(fromPath);
  const entryDir = dirnamePosix(entryPath);
  const found = new Set<string>();
  const stack: unknown[] = [parsed];
  let visited = 0;

  while (stack.length > 0 && visited < 20_000) {
    const val = stack.pop();
    visited += 1;
    if (typeof val === 'string') {
      if (looksLikeExplicitAssetString(val)) {
        const hit = resolver.resolveExact(dir, val, entryDir ? [entryDir] : []);
        if (hit) found.add(hit);
      }
    } else if (Array.isArray(val)) {
      for (const item of val) stack.push(item);
    } else if (val && typeof val === 'object') {
      for (const item of Object.values(val)) stack.push(item);
    }
  }
  return [...found];
}

function extractHtmlReferences(
  html: string,
  fromHtmlPath: string,
  entryPath: string,
  importMaps: ImportMapData[],
  resolver: BundleResolver,
  filteredPathsLookup?: ReadonlySet<string>,
): { refs: string[]; missingRefs: string[] } {
  const htmlDir = dirnamePosix(fromHtmlPath);
  const entryDir = dirnamePosix(entryPath);
  const found = new Set<string>();
  const missing: string[] = [];

  const htmlComments: Array<[number, number]> = [];
  for (const m of html.matchAll(/<!--[\s\S]*?-->/g)) {
    const start = m.index ?? 0;
    htmlComments.push([start, start + m[0].length]);
  }
  const insideComment = (idx: number) => htmlComments.some(([s, e]) => idx >= s && idx < e);

  let baseDir = htmlDir;
  for (const match of html.matchAll(/<base\b([^>]*)>/gi)) {
    if (insideComment(match.index ?? 0)) continue;
    const href = readAttrValue(match[1] ?? '', 'href');
    if (href && !isRemoteOrSpecialUri(href)) {
      const clean = stripQueryAndHash(href).replace(/\/+$/, '');
      baseDir = href.startsWith('/')
        ? normalizePosixSegments(clean.replace(/^\/+/, '')) ?? ''
        : normalizePosixSegments(htmlDir ? `${htmlDir}/${clean}` : clean) ?? htmlDir;
      break;
    }
  }

  const inlineStyleBodies: string[] = [];
  const inlineScriptBlocks: Array<{ type: string; body: string }> = [];

  for (const match of html.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    if (!insideComment(match.index ?? 0) && match[1]) inlineStyleBodies.push(match[1]);
  }

  for (const match of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi)) {
    if (insideComment(match.index ?? 0)) continue;
    const type = (readAttrValue(match[1] ?? '', 'type') ?? '').trim().toLowerCase();
    const body = match[2] ?? '';
    if (type === 'importmap') {
      try {
        const parsed = JSON.parse(body) as ImportMapData;
        if (parsed && typeof parsed === 'object') {
          importMaps.push(parsed);
          collectImportMapUrls(parsed, baseDir, resolver, found);
        }
      } catch {
        // fail-open: ignore malformed importmap JSON while scanning HTML deps
      }
    } else if (body.trim()) {
      inlineScriptBlocks.push({ type, body });
    }
  }

  const strippedHtml = html
    .replace(/<script\b([^>]*)>[\s\S]*?<\/script\s*>/gi, (_m, attrs: string) => `<script${attrs}></script>`)
    .replace(/<style\b([^>]*)>[\s\S]*?<\/style\s*>/gi, (_m, attrs: string) => `<style${attrs}></style>`)
    .replace(/<!--[\s\S]*?-->/g, '');

  const resolveLinkTarget = (rawRef: string): string | null => {
    const direct = resolver.resolveExact(baseDir, rawRef);
    if (direct) return direct;
    const clean = stripQueryAndHash(rawRef);
    if (!clean || isRemoteOrSpecialUri(clean)) return null;
    if (clean.endsWith('/') || !extnamePosix(clean)) {
      const stripped = clean.replace(/\/+$/, '');
      for (const suffix of ['index.html', 'index.htm']) {
        const dirHit = resolver.resolveExact(baseDir, stripped ? `${stripped}/${suffix}` : suffix);
        if (dirHit) return dirHit;
      }
    }
    return null;
  };

  const isFilteredTarget = (dir: string, rawRef: string): boolean => {
    if (!filteredPathsLookup || filteredPathsLookup.size === 0) return false;
    const clean = stripQueryAndHash(rawRef);
    if (!clean || isRemoteOrSpecialUri(clean)) return false;
    const candidates: string[] = [];
    if (clean.startsWith('/')) {
      const stripped = normalizePosixSegments(clean.replace(/^\/+/, ''));
      if (stripped) candidates.push(stripped);
      if (entryDir) {
        const scoped = normalizePosixSegments(`${entryDir}/${clean.replace(/^\/+/, '')}`);
        if (scoped) candidates.push(scoped);
      }
    } else {
      for (const searchDir of [dir, entryDir, '']) {
        const norm = normalizePosixSegments(searchDir ? `${searchDir}/${clean}` : clean);
        if (norm) candidates.push(norm);
      }
    }
    return candidates.some(c => filteredPathsLookup.has(c) || filteredPathsLookup.has(c.toLowerCase()));
  };

  for (const tagMatch of strippedHtml.matchAll(/<([a-z][a-z0-9-]*)\b([^>]*)>/gi)) {
    const tag = (tagMatch[1] ?? '').toLowerCase();
    const attrs = tagMatch[2] ?? '';
    if (!attrs) continue;

    for (const attr of URL_ATTRS_TO_CHECK) {
      const rawVal = readAttrValue(attrs, attr);
      if (!rawVal || isRemoteOrSpecialUri(rawVal)) continue;
      const hit = attr === 'href' && tag === 'a' ? resolveLinkTarget(rawVal) : resolver.resolveExact(baseDir, rawVal);
      if (hit) found.add(hit);
      else if (!isFilteredTarget(baseDir, rawVal)) {
        const isStatic =
          (STATIC_ASSET_TAGS.has(tag) && (attr === 'src' || attr === 'poster' || attr === 'data'))
          || (tag === 'link' && attr === 'href' && STATIC_LINK_RELS.has((readAttrValue(attrs, 'rel') ?? '').toLowerCase()));
        if (isStatic) missing.push(rawVal);
      }
    }

    for (const srcsetAttr of SRCSET_ATTRS) {
      const rawSrcset = readAttrValue(attrs, srcsetAttr);
      if (!rawSrcset) continue;
      for (const candidate of parseSrcsetUrls(rawSrcset)) {
        if (isRemoteOrSpecialUri(candidate)) continue;
        const hit = resolver.resolveExact(baseDir, candidate);
        if (hit) found.add(hit);
        else if (!isFilteredTarget(baseDir, candidate)) missing.push(candidate);
      }
    }

    if (tag === 'meta') {
      const metaKey = (readAttrValue(attrs, 'property') ?? readAttrValue(attrs, 'name') ?? '').toLowerCase();
      if (metaKey === 'og:image' || metaKey === 'twitter:image' || metaKey === 'msapplication-tileimage' || metaKey === 'msapplication-config') {
        const content = readAttrValue(attrs, 'content');
        if (content && !isRemoteOrSpecialUri(content)) {
          const hit = resolver.resolveExact(baseDir, content);
          if (hit) found.add(hit);
        }
      }
    }

    const inlineStyle = readAttrValue(attrs, 'style');
    if (inlineStyle && /url\s*\(/i.test(inlineStyle)) {
      for (const cssRef of extractCssUrls(inlineStyle, fromHtmlPath, resolver, baseDir !== htmlDir ? [baseDir] : [])) {
        found.add(cssRef);
      }
    }
  }

  for (const styleBody of inlineStyleBodies) {
    for (const cssRef of extractCssUrls(styleBody, fromHtmlPath, resolver, baseDir !== htmlDir ? [baseDir] : [])) {
      found.add(cssRef);
    }
  }

  for (const block of inlineScriptBlocks) {
    if (block.type === 'application/json' || block.type === 'application/ld+json') {
      for (const jsonRef of extractJsonReferences(block.body, fromHtmlPath, entryPath, resolver)) found.add(jsonRef);
      continue;
    }
    if (block.type && !block.type.includes('javascript') && block.type !== 'module') continue;
    const virtualImporter = baseDir ? `${baseDir}/${basenamePosix(fromHtmlPath)}` : basenamePosix(fromHtmlPath);
    for (const jsRef of extractJsReferences(block.body, virtualImporter, entryPath, importMaps, resolver)) found.add(jsRef);
  }

  return { refs: [...found], missingRefs: missing };
}

function extractSvgReferences(svg: string, fromSvgPath: string, resolver: BundleResolver): string[] {
  const svgDir = dirnamePosix(fromSvgPath);
  const found = new Set<string>();
  const stripped = svg.replace(/<!--[\s\S]*?-->/g, '');
  for (const match of stripped.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style\s*>/gi)) {
    for (const cssRef of extractCssUrls(match[1] ?? '', fromSvgPath, resolver)) found.add(cssRef);
  }
  for (const tagMatch of stripped.matchAll(/<[a-z][a-z0-9:-]*\b([^>]*)>/gi)) {
    const attrs = tagMatch[1] ?? '';
    for (const attr of ['href', 'xlink:href', 'src']) {
      const val = readAttrValue(attrs, attr);
      if (val && !isRemoteOrSpecialUri(val)) {
        const hit = resolver.resolveExact(svgDir, val);
        if (hit) found.add(hit);
      }
    }
    const inlineStyle = readAttrValue(attrs, 'style');
    if (inlineStyle && /url\s*\(/i.test(inlineStyle)) {
      for (const cssRef of extractCssUrls(inlineStyle, fromSvgPath, resolver)) found.add(cssRef);
    }
  }
  return [...found];
}

function extractWebManifestReferences(rawJson: string, fromPath: string, resolver: BundleResolver): string[] {
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(rawJson) as Record<string, unknown>;
  } catch {
    // fail-open: skip malformed webmanifest JSON during asset discovery
    return [];
  }
  if (!parsed || typeof parsed !== 'object') return [];
  const dir = dirnamePosix(fromPath);
  const found = new Set<string>();
  const add = (val: unknown) => {
    if (typeof val !== 'string' || isRemoteOrSpecialUri(val)) return;
    const hit = resolver.resolveExact(dir, val);
    if (hit) found.add(hit);
  };
  add(parsed.start_url);
  for (const list of [parsed.icons, parsed.screenshots]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) add((item as { src?: unknown })?.src);
  }
  if (Array.isArray(parsed.shortcuts)) {
    for (const shortcut of parsed.shortcuts as Array<{ url?: unknown; icons?: Array<{ src?: unknown }> }>) {
      add(shortcut?.url);
      if (Array.isArray(shortcut?.icons)) {
        for (const icon of shortcut.icons) add(icon?.src);
      }
    }
  }
  return [...found];
}

function extractGltfReferences(rawJson: string, fromPath: string, resolver: BundleResolver): string[] {
  let parsed: { buffers?: Array<{ uri?: unknown }>; images?: Array<{ uri?: unknown }> };
  try {
    parsed = JSON.parse(rawJson) as typeof parsed;
  } catch {
    // fail-open: skip malformed glTF JSON during asset discovery
    return [];
  }
  if (!parsed || typeof parsed !== 'object') return [];
  const dir = dirnamePosix(fromPath);
  const found = new Set<string>();
  for (const list of [parsed.buffers, parsed.images]) {
    if (!Array.isArray(list)) continue;
    for (const item of list) {
      if (typeof item?.uri === 'string' && !isRemoteOrSpecialUri(item.uri)) {
        const hit = resolver.resolveExact(dir, item.uri);
        if (hit) found.add(hit);
      }
    }
  }
  return [...found];
}

function extractDescriptorReferences(
  text: string,
  fromPath: string,
  entryPath: string,
  resolver: BundleResolver,
): string[] {
  const dir = dirnamePosix(fromPath);
  const entryDir = dirnamePosix(entryPath);
  const extraDirs = entryDir ? [entryDir] : [];
  const ext = extnamePosix(fromPath);
  const found = new Set<string>();

  if (ext === '.atlas') {
    for (const line of text.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.includes(':') || !DYNAMIC_ASSET_SUFFIX_RE.test(trimmed)) continue;
      const hit = resolver.resolveExact(dir, trimmed, extraDirs);
      if (hit) found.add(hit);
    }
    return [...found];
  }
  if (ext === '.fnt') {
    for (const match of text.matchAll(/\bfile\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]+))/gi)) {
      const raw = (match[1] ?? match[2] ?? match[3] ?? '').trim();
      if (raw && !isRemoteOrSpecialUri(raw)) {
        const hit = resolver.resolveExact(dir, raw, extraDirs);
        if (hit) found.add(hit);
      }
    }
    return [...found];
  }
  for (const attrMatch of text.matchAll(/\b(?:source|file|image|href|src)\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    const raw = (attrMatch[1] ?? attrMatch[2] ?? '').trim();
    if (raw && !isRemoteOrSpecialUri(raw)) {
      const hit = resolver.resolveExact(dir, raw, extraDirs);
      if (hit) found.add(hit);
    }
  }
  for (const tagMatch of text.matchAll(/<string>([^<\r\n]{1,260})<\/string>/gi)) {
    const raw = (tagMatch[1] ?? '').trim();
    if (looksLikeExplicitAssetString(raw)) {
      const hit = resolver.resolveExact(dir, raw, extraDirs);
      if (hit) found.add(hit);
    }
  }
  return [...found];
}

export function extractDepsForFile(
  relPath: string,
  text: string,
  entryPath: string,
  importMaps: ImportMapData[],
  resolver: BundleResolver,
  filteredPathsLookup?: ReadonlySet<string>,
): { deps: string[]; missingRefs: string[] } {
  const ext = extnamePosix(relPath);
  if (ext === '.html' || ext === '.htm') {
    const res = extractHtmlReferences(text, relPath, entryPath, importMaps, resolver, filteredPathsLookup);
    return { deps: res.refs, missingRefs: res.missingRefs };
  }
  if (ext === '.css') return { deps: extractCssUrls(text, relPath, resolver), missingRefs: [] };
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    return { deps: extractJsReferences(text, relPath, entryPath, importMaps, resolver), missingRefs: [] };
  }
  if (ext === '.svg') return { deps: extractSvgReferences(text, relPath, resolver), missingRefs: [] };
  if (ext === '.webmanifest' || basenamePosix(relPath).toLowerCase() === 'manifest.json') {
    return { deps: extractWebManifestReferences(text, relPath, resolver), missingRefs: [] };
  }
  if (ext === '.gltf') return { deps: extractGltfReferences(text, relPath, resolver), missingRefs: [] };
  if (ext === '.json') return { deps: extractJsonReferences(text, relPath, entryPath, resolver), missingRefs: [] };
  if (ext === '.atlas' || ext === '.fnt' || ext === '.tmx' || ext === '.plist' || ext === '.xml' || ext === '.tsx') {
    return { deps: extractDescriptorReferences(text, relPath, entryPath, resolver), missingRefs: [] };
  }
  return { deps: [], missingRefs: [] };
}

import { createHash } from 'node:crypto';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import type { Node as AcornNode } from 'acorn';
import type { WebPublishOptimizationSummary } from '../shared/web-publish.ts';
import { transcodeRasterToWebp } from './glb-optimize.ts';

export const MAX_GAME_CLOUD_FILES = 500;
export const VFS_PACK_FILE_THRESHOLD = 40;

const MAX_OPTIMIZE_RASTER_IMAGES = 36;
const RASTER_CONCURRENCY = 4;
const RASTER_MIN_BYTES_NORMAL = 128 * 1024;
const RASTER_MIN_BYTES_PRESSURE = 64 * 1024;
const BYTE_PRESSURE_THRESHOLD = 25 * 1024 * 1024;
const STANDALONE_JS_MINIFY_MIN_BYTES = 512;
const BOOT_BUDGET_RAW_BYTES = 2.5 * 1024 * 1024;
const BOOT_SMALL_DATA_MAX_BYTES = 32 * 1024;
const BOOT_PACK_TARGET_BYTES = 1.5 * 1024 * 1024;
const PACK_TARGET_BYTES = 2 * 1024 * 1024;
const MAX_TARGET_PACKS = 40;

export interface StagedPublishFileInput {
  file: string;
  data: Buffer;
}

export type GamePublishBundleMode = 'default' | 'es2017';

export interface GamePublishOptimizeInput {
  entryPath: string;
  files: StagedPublishFileInput[];
  originalBytes: number;
  originalFileCount: number;
  optimizedGlbCount?: number;
  optimizedRasterCount?: number;
  vfsPackThreshold?: number;
  maxFiles?: number;
  maxBytes?: number;
  bundleMode?: GamePublishBundleMode;
}

export interface GamePublishOptimizeResult {
  files: StagedPublishFileInput[];
  totalBytes: number;
  savedBytes: number;
  optimizedRasterCount: number;
  optimization: WebPublishOptimizationSummary;
  advisories: string[];
}

const MIME_BY_EXT: Record<string, string> = {
  '.json': 'application/json',
  '.atlas': 'text/plain; charset=utf-8',
  '.plist': 'application/xml; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.scml': 'application/xml; charset=utf-8',
  '.fnt': 'text/plain; charset=utf-8',
  '.tmx': 'application/xml; charset=utf-8',
  '.tsx': 'application/xml; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.cconb': 'application/octet-stream',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.cjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.wasm': 'application/wasm',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
};

const UNPACKED_RASTER_MIN_BYTES = 256 * 1024;
const DYNAMIC_RASTER_EXT_RE = /(?:\+\s*['"`]\.(?:png|jpe?g)['"`]|\$\{[^}]+\}\.(?:png|jpe?g)\b)/i;
const TEXT_CORPUS_RE = /\.(?:html?|css|m?js|cjs|json|svg|webmanifest)$/i;
const EXTRA_REWRITABLE_TEXT_RE = /\.(?:atlas|plist|xml|txt|tmx|tsx|fnt|scml|ya?ml|toml|ini|cfg|csv|md|glsl|vert|frag|wgsl)$/i;
const MEDIA_BINARY_EXT_RE = /\.(?:png|jpe?g|webp|gif|avif|ico|mp3|wav|ogg|m4a|mp4|webm|woff2?|ttf|otf|glb|gltf)$/i;
const DEAD_ARTIFACT_RE = /(?:^|\/)(?:thumbs\.db|desktop\.ini)$|\.(?:map|d\.ts|bak|orig)$/i;
const ROOT_DOC_ARTIFACT_RE = /^(?:readme|license|changelog)(?:\.[^/]+)?$/i;
const ROOT_COVER_RE = /^cover\.(?:webp|png|jpe?g)$/i;
const NESTED_STUDIO_COVER_RE = /^assets\/cover\.(?:webp|png|jpe?g)$/i;
const ALREADY_MINIFIED_JS_RE = /(?:[.-]min|\.part\d+)\.(?:m?js|cjs)$/i;
const COMPRESSIBLE_PACK_RE = /\.(?:json|atlas|plist|cconb|bin|svg|xml|txt|scml|fnt|tmx|tsx|wav|gltf|glb|m?js|cjs|part\d+)$/i;
const AUDIO_EXT_RE = /\.(?:mp3|wav|ogg|m4a)(?:\.part\d+)?$/i;
const ALWAYS_PINNED_EXT_RE = /\.(?:html?|css|m?js|cjs|wasm|ttf|otf|woff2?|ico|webmanifest)$/i;
const MEDIA_PART_RE = /\.(?:json|atlas|plist|cconb|bin|svg|xml|txt|wav|mp3|ogg|png|jpe?g|webp)\.part\d+$/i;

function mimeForPath(relPath: string, overrides: Map<string, string>): string {
  const overridden = overrides.get(relPath);
  if (overridden) return overridden;
  const lower = relPath.toLowerCase();
  const partMatch = lower.match(/(\.[a-z0-9]+)\.part\d+$/i);
  if (partMatch && MIME_BY_EXT[partMatch[1]]) {
    return MIME_BY_EXT[partMatch[1]];
  }
  const ext = path.posix.extname(lower);
  return MIME_BY_EXT[ext] ?? 'application/octet-stream';
}

function isPinnedUnpacked(
  relPath: string,
  entryPath: string,
  extraPinned: Set<string>,
  allowJsPack = false,
): boolean {
  if (relPath === entryPath) return true;
  if (relPath.startsWith('_om_chunks/') || relPath.startsWith('_om_packs/')) return true;
  if (extraPinned.has(relPath)) return true;
  if (MEDIA_PART_RE.test(relPath)) return false;
  if (allowJsPack && /\.(?:m?js|cjs)$/i.test(relPath)) {
    return false;
  }
  return ALWAYS_PINNED_EXT_RE.test(relPath);
}

function isRemoteOrSpecialRef(ref: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref.trim());
}

function resolveRelativePosix(fromFile: string, rawRef: string): string | null {
  const clean = rawRef.split(/[?#]/)[0]?.trim() ?? '';
  if (!clean || isRemoteOrSpecialRef(clean)) return null;
  const trimmed = clean.replace(/^\/+/, '');
  const baseDir = path.posix.dirname(fromFile);
  const combined = clean.startsWith('/') ? trimmed : baseDir === '.' ? trimmed : path.posix.join(baseDir, trimmed);
  const normalized = path.posix.normalize(combined);
  if (!normalized || normalized.startsWith('..')) return null;
  return normalized;
}

function relativePosixFrom(fromFile: string, targetFile: string): string {
  const fromDir = path.posix.dirname(fromFile);
  const rel = path.posix.relative(fromDir === '.' ? '' : fromDir, targetFile);
  return rel.startsWith('.') ? rel : `./${rel}`;
}

export function rebaseCssUrls(cssText: string, fromCssPath: string, toCssPath: string): string {
  return cssText.replace(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)/gi, (full, d: string, s: string, u: string) => {
    const raw = (d ?? s ?? u ?? '').trim();
    if (!raw || isRemoteOrSpecialRef(raw)) return full;
    const resolved = resolveRelativePosix(fromCssPath, raw);
    if (!resolved) return full;
    const rebased = relativePosixFrom(toCssPath, resolved) + (raw.match(/[?#].*$/)?.[0] ?? '');
    const quote = d !== undefined ? '"' : s !== undefined ? "'" : '';
    return `url(${quote}${rebased}${quote})`;
  });
}

function fallbackMinifyCss(css: string): string {
  return css
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/\s+/g, ' ')
    .replace(/\s*([{}:;,>+~])\s*/g, '$1')
    .replace(/;}/g, '}')
    .trim();
}

function buildTextCorpus(fileMap: Map<string, Buffer>, excludePaths: Set<string>): string {
  const chunks: string[] = [];
  for (const [relPath, buf] of fileMap.entries()) {
    if (excludePaths.has(relPath) || !TEXT_CORPUS_RE.test(relPath)) continue;
    if (buf.length > 2 * 1024 * 1024) continue;
    chunks.push(buf.toString('utf8'));
  }
  return chunks.join('\n');
}

function findReferencedPaths(corpus: string, candidates: Iterable<string>): Set<string> {
  const referenced = new Set<string>();
  for (const candidate of candidates) {
    const base = path.posix.basename(candidate);
    if (corpus.includes(candidate) || corpus.includes(base)) {
      referenced.add(candidate);
    }
  }
  return referenced;
}

type EsbuildModule = typeof import('esbuild');
let cachedEsbuild: Promise<EsbuildModule | null> | null = null;
async function loadEsbuild(): Promise<EsbuildModule | null> {
  if (!cachedEsbuild) {
    cachedEsbuild = import('esbuild').catch(() => null);
  }
  return cachedEsbuild;
}

type AcornModule = typeof import('acorn');
let cachedAcorn: Promise<AcornModule | null> | null = null;
async function loadAcorn(): Promise<AcornModule | null> {
  if (!cachedAcorn) {
    cachedAcorn = import('acorn').catch(() => null);
  }
  return cachedAcorn;
}

const LOCAL_IMPORT_RE = /(?:^|[^A-Za-z0-9_$])(?:import|export)\s+(?:[^"'`]*?\s+from\s+)?(["'])(\.[^"'`]+)\1|import\(\s*(["'])(\.[^"'`]+)\3\s*\)/m;

function hasLocalImportStatement(code: string, entryRel: string, fileMap: Map<string, Buffer>): boolean {
  const matches = code.matchAll(new RegExp(LOCAL_IMPORT_RE.source, 'gm'));
  for (const match of matches) {
    const spec = match[2] ?? match[4];
    if (!spec) continue;
    const baseDir = path.posix.dirname(entryRel);
    const joined = path.posix.normalize(baseDir === '.' ? spec : `${baseDir}/${spec}`);
    for (const candidate of [joined, `${joined}.js`, `${joined}.mjs`, `${joined}/index.js`]) {
      if (fileMap.has(candidate)) return true;
    }
  }
  return false;
}

function readAttr(attrs: string, name: string): string | null {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i');
  const m = attrs.match(re);
  return m ? (m[1] ?? m[2] ?? m[3] ?? '') : null;
}

type ImportMapData = {
  imports?: Record<string, string>;
  scopes?: Record<string, Record<string, string>>;
};

const IMPORTMAP_BASE = 'https://om.local/';

function extractImportMaps(html: string): ImportMapData[] {
  const maps: ImportMapData[] = [];
  const re = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  for (const match of html.matchAll(re)) {
    const type = (readAttr(match[1] ?? '', 'type') ?? '').trim().toLowerCase();
    if (type !== 'importmap') continue;
    try {
      const parsed = JSON.parse(match[2] ?? '{}') as ImportMapData;
      if (parsed && typeof parsed === 'object') maps.push(parsed);
    } catch {
      /* Ignore malformed importmap JSON; conversion fails safely if bare specifiers stay unresolved. */
    }
  }
  return maps;
}

function normalizeImportMapKey(rawKey: string, entryDirUrl: string): string {
  return /^(?:\.{1,2}\/|\/)/.test(rawKey) ? new URL(rawKey, entryDirUrl).href : rawKey;
}

function lookupImportMapTable(
  table: Record<string, string> | undefined,
  specifiers: string[],
  entryDirUrl: string,
): string | null {
  if (!table) return null;
  let prefixMatch: [number, string] | null = null;
  for (const [rawKey, target] of Object.entries(table)) {
    if (typeof target !== 'string') continue;
    const key = normalizeImportMapKey(rawKey, entryDirUrl);
    for (const specifier of specifiers) {
      if (specifier === key) return target;
      if (key.endsWith('/') && specifier.startsWith(key) && (!prefixMatch || key.length > prefixMatch[0])) {
        prefixMatch = [key.length, target + specifier.slice(key.length)];
      }
    }
  }
  return prefixMatch?.[1] ?? null;
}

function resolveImportMapTarget(
  specifier: string,
  importerRelPath: string,
  entryPath: string,
  maps: readonly ImportMapData[],
): string | null {
  if (!maps.length) return null;
  const entryDir = path.posix.dirname(entryPath);
  const entryDirUrl = new URL(entryDir === '.' ? '' : `${entryDir}/`, IMPORTMAP_BASE).href;
  const importerUrl = new URL(importerRelPath, IMPORTMAP_BASE).href;
  const specifiers = /^(?:\.{1,2}\/|\/)/.test(specifier)
    ? [specifier, new URL(specifier, importerUrl).href]
    : [specifier];
  for (const map of maps) {
    const scopes = Object.entries(map.scopes ?? {})
      .map(([scope, table]) => [new URL(scope, entryDirUrl).href, table] as const)
      .sort((a, b) => b[0].length - a[0].length);
    for (const [scopeUrl, table] of scopes) {
      if (importerUrl.startsWith(scopeUrl)) {
        const hit = lookupImportMapTable(table, specifiers, entryDirUrl);
        if (hit !== null) return hit;
      }
    }
    const topHit = lookupImportMapTable(map.imports, specifiers, entryDirUrl);
    if (topHit !== null) return topHit;
  }
  return null;
}

function decodeDataModuleUri(uri: string): { contents: string; loader: 'js' | 'json' } | null {
  const match = /^data:([^,;]+)?(?:;(base64))?,([\s\S]*)$/i.exec(uri);
  if (!match) return null;
  const mime = (match[1] ?? 'text/javascript').toLowerCase();
  const rawPayload = match[3].split('#')[0];
  const contents = match[2]
    ? Buffer.from(rawPayload, 'base64').toString('utf8')
    : decodeURIComponent(rawPayload);
  return { contents, loader: mime.includes('json') ? 'json' : 'js' };
}

/**
 * Rewrites `import.meta.url` and `new URL('...', import.meta.url)` before `esbuild` bundles
 * ES modules into classic IIFE scripts so relative asset lookups keep working offline.
 */
function rewriteImportMetaForClassic(
  source: string,
  relPath: string,
  fileMap: ReadonlyMap<string, Buffer>,
  acorn: AcornModule | null,
): string {
  if (!source.includes('import.meta') || !acorn) return source;
  let program: AcornNode;
  try {
    program = acorn.parse(source, { ecmaVersion: 'latest', sourceType: 'module' });
  } catch {
    return source;
  }
  type LooseNode = AcornNode & {
    object?: LooseNode;
    meta?: { name?: string };
    property?: { name?: string };
    computed?: boolean;
    callee?: LooseNode & { name?: string };
    arguments?: LooseNode[];
    value?: unknown;
  };
  const isMetaUrl = (node?: LooseNode) =>
    node?.type === 'MemberExpression'
    && !node.computed
    && node.object?.type === 'MetaProperty'
    && node.object.meta?.name === 'import'
    && node.property?.name === 'url';

  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  const pending: LooseNode[] = [program as LooseNode];
  while (pending.length) {
    const node = pending.pop()!;
    const [first, second] = node.arguments ?? [];
    if (
      node.type === 'NewExpression'
      && node.callee?.type === 'Identifier'
      && node.callee.name === 'URL'
      && first?.type === 'Literal'
      && typeof first.value === 'string'
      && isMetaUrl(second)
      && node.arguments!.length === 2
    ) {
      const asset = first.value;
      const cleanAsset = asset.split(/[?#]/)[0];
      const suffix = asset.slice(cleanAsset.length);
      const relClean = isRemoteOrSpecialRef(asset) ? null : resolveRelativePosix(relPath, cleanAsset);
      if (relClean && fileMap.has(relClean)) {
        const targetRel = `./${relClean}${suffix}`;
        edits.push({
          start: node.start,
          end: node.end,
          replacement: `(function(u){try{return new URL(u,document.baseURI)}catch(e){return {href:u,toString:function(){return u}}}}(${JSON.stringify(targetRel)}))`,
        });
        continue;
      }
    }
    if (isMetaUrl(node)) {
      const fullRel = `./${relPath}`;
      const cut = Math.max(1, fullRel.length - 4);
      const partsLiteral = JSON.stringify([fullRel.slice(0, cut), fullRel.slice(cut)]);
      edits.push({
        start: node.start,
        end: node.end,
        replacement: `(function(u){try{return new URL(u,document.baseURI).href}catch(e){return u}}(${partsLiteral}.join("")))`,
      });
      continue;
    }
    for (const value of Object.values(node)) {
      for (const child of Array.isArray(value) ? value : [value]) {
        if (child && typeof child === 'object' && typeof (child as LooseNode).type === 'string') {
          pending.push(child as LooseNode);
        }
      }
    }
  }
  if (!edits.length) return source;
  edits.sort((a, b) => b.start - a.start);
  let out = source;
  for (const edit of edits) {
    out = out.slice(0, edit.start) + edit.replacement + out.slice(edit.end);
  }
  return out;
}

const ES2017_STDLIB_POLYFILL = [
  '(function(){',
  '"use strict";',
  'if(typeof globalThis==="undefined"){',
  'var _g=typeof self!=="undefined"?self:typeof window!=="undefined"?window:typeof global!=="undefined"?global:this;',
  'if(_g)_g.globalThis=_g;',
  '}',
  'if(!Object.fromEntries){Object.fromEntries=function(it){var o={};if(!it)return o;var arr=Array.isArray(it)?it:Array.from(it);for(var i=0;i<arr.length;i++){var e=arr[i];if(e!=null)o[e[0]]=e[1];}return o;};}',
  'if(!Object.hasOwn){var _hop=Object.prototype.hasOwnProperty;Object.hasOwn=function(o,k){if(o==null)throw new TypeError("Cannot convert undefined or null to object");return _hop.call(Object(o),k);};}',
  'if(!Array.prototype.flat){Object.defineProperty(Array.prototype,"flat",{configurable:true,writable:true,value:function(d){var dp=d===undefined?1:Number(d);var r=[];(function fl(a,n){for(var i=0;i<a.length;i++){if(!(i in a))continue;var v=a[i];if(n>0&&Array.isArray(v))fl(v,n-1);else r.push(v);}})(Object(this),dp);return r;}});}',
  'if(!Array.prototype.flatMap){Object.defineProperty(Array.prototype,"flatMap",{configurable:true,writable:true,value:function(fn,ta){var a=Object(this),len=a.length>>>0,r=[];for(var i=0;i<len;i++){if(!(i in a))continue;var m=fn.call(ta,a[i],i,a);if(Array.isArray(m)){for(var j=0;j<m.length;j++){if(j in m)r.push(m[j]);}}else r.push(m);}return r;}});}',
  'if(!String.prototype.replaceAll){Object.defineProperty(String.prototype,"replaceAll",{configurable:true,writable:true,value:function(s,r){var str=String(this);if(s instanceof RegExp){if(!s.global)throw new TypeError("replaceAll must be called with a global RegExp");return str.replace(s,r);}return str.replace(new RegExp(String(s).replace(/[.*+?^${}()|[\\]\\\\]/g,"\\\\$&"),"g"),r);}});}',
  'if(typeof Promise!=="undefined"&&!Promise.prototype.finally){Object.defineProperty(Promise.prototype,"finally",{configurable:true,writable:true,value:function(fn){var P=this.constructor||Promise;return this.then(function(v){return P.resolve(typeof fn==="function"?fn():undefined).then(function(){return v;});},function(e){return P.resolve(typeof fn==="function"?fn():undefined).then(function(){throw e;});});}});}',
  'if(typeof Promise!=="undefined"&&!Promise.allSettled){Promise.allSettled=function(it){var arr=Array.from(it||[]);return Promise.all(arr.map(function(p){return Promise.resolve(p).then(function(v){return{status:"fulfilled",value:v};},function(r){return{status:"rejected",reason:r};});}));};}',
  '})();',
].join('\n');

function htmlCommentRanges(html: string): Array<[number, number]> {
  const ranges: Array<[number, number]> = [];
  for (const m of html.matchAll(/<!--[\s\S]*?-->/g)) {
    const start = m.index ?? 0;
    ranges.push([start, start + m[0].length]);
  }
  return ranges;
}

function insideHtmlComment(index: number, ranges: ReadonlyArray<readonly [number, number]>): boolean {
  return ranges.some(([s, e]) => index >= s && index < e);
}

function allocateUniqueAssetPath(
  fileMap: ReadonlyMap<string, Buffer>,
  snapshot: ReadonlyMap<string, Buffer>,
  buildName: (seq: number) => string,
): string {
  let seq = 1;
  let candidate = buildName(seq);
  while (fileMap.has(candidate) || snapshot.has(candidate)) {
    seq += 1;
    candidate = buildName(seq);
  }
  return candidate;
}

async function bundleEs2017EntryModules(
  entryPath: string,
  html: string,
  fileMap: Map<string, Buffer>,
  esbuild: EsbuildModule | null,
): Promise<{ html: string; treeShakenModules: number; minifiedFiles: number; bundledPaths: Set<string> }> {
  if (!esbuild) return { html, treeShakenModules: 0, minifiedFiles: 0, bundledPaths: new Set() };
  const acorn = await loadAcorn();
  const sourceSnapshot = new Map(fileMap);
  const importMaps = extractImportMaps(html);
  const comments = htmlCommentRanges(html);
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;

  type ModuleTag = { start: number; end: number; attrs: string; content: string; src: string | null };
  const moduleTags: ModuleTag[] = [];
  for (const match of html.matchAll(scriptRe)) {
    const start = match.index ?? 0;
    if (insideHtmlComment(start, comments)) continue;
    const attrs = match[1] ?? '';
    if ((readAttr(attrs, 'type') ?? '').trim().toLowerCase() !== 'module') continue;
    moduleTags.push({
      start,
      end: start + match[0].length,
      attrs,
      content: match[2] ?? '',
      src: readAttr(attrs, 'src'),
    });
  }

  let allConverted = true;
  let treeShakenModules = 0;
  let minifiedFiles = 0;
  const keptEntryFiles = new Set<string>();
  const allAbsorbed = new Set<string>();
  const replacements = new Map<number, { outPath: string; injectSrc?: string }>();
  let inlineSeq = 0;

  for (const tag of moduleTags) {
    if (tag.src && /^(?:https?:|\/\/)/i.test(tag.src.trim())) {
      allConverted = false;
      continue;
    }

    let virtualEntryPath: string;
    let virtualEntryDir = '/';
    let entryRelPath: string | null = null;
    let inlineEntryCode: string | null = null;

    if (tag.src) {
      const rel = resolveRelativePosix(entryPath, tag.src);
      if (!rel || !sourceSnapshot.has(rel)) {
        allConverted = false;
        continue;
      }
      entryRelPath = rel;
      virtualEntryPath = rel;
      const dir = path.posix.dirname(rel);
      virtualEntryDir = dir === '.' ? '/' : `/${dir}`;
    } else {
      inlineSeq += 1;
      virtualEntryPath = `__om_inline_module_${inlineSeq}.js`;
      inlineEntryCode = rewriteImportMetaForClassic(tag.content, entryPath, sourceSnapshot, acorn);
    }

    let abortExternal = false;
    const es2017VfsPlugin = {
      name: 'om-es2017-vfs',
      setup(build: import('esbuild').PluginBuild) {
        build.onResolve({ filter: /.*/ }, args => {
          if (args.kind === 'entry-point') {
            if (inlineEntryCode !== null && args.path === virtualEntryPath) {
              return { path: virtualEntryPath, namespace: 'om-inline' };
            }
            const cleanEntry = path.posix.normalize(args.path.replace(/^\/+/, ''));
            if (sourceSnapshot.has(cleanEntry)) {
              return { path: cleanEntry, namespace: 'om-vfs' };
            }
          }

          const cleanResolveDir = args.resolveDir.replace(/^\/+/, '');
          const importerRel = args.importer
            ? args.importer.replace(/^om-(?:vfs|inline|data):/, '').replace(/^\/+/, '')
            : (entryRelPath ?? entryPath);
          const effectiveImporter = importerRel.startsWith('__om_inline_module_') ? entryPath : importerRel;

          const mapped = resolveImportMapTarget(args.path, effectiveImporter, entryPath, importMaps);
          const candidateSpec = mapped ?? args.path;

          if (/^data:/i.test(candidateSpec)) {
            if (decodeDataModuleUri(candidateSpec)) return { path: candidateSpec, namespace: 'om-data' };
            abortExternal = true;
            return { path: candidateSpec, external: true };
          }
          if (/^(?:https?:|blob:|mailto:|\/\/)/i.test(candidateSpec)) {
            abortExternal = true;
            return { path: candidateSpec, external: true };
          }

          const fromImportMap = mapped !== null;
          if (!candidateSpec.startsWith('.') && !candidateSpec.startsWith('/')) {
            abortExternal = true;
            return { path: candidateSpec, external: true };
          }
          const entryBaseDir = path.posix.dirname(entryPath);
          const base = candidateSpec.startsWith('/')
            ? path.posix.normalize(candidateSpec.replace(/^\/+/, ''))
            : fromImportMap
              ? path.posix.normalize(entryBaseDir === '.' ? candidateSpec : `${entryBaseDir}/${candidateSpec}`)
              : path.posix.normalize(cleanResolveDir && cleanResolveDir !== '.' ? `${cleanResolveDir}/${candidateSpec}` : candidateSpec);

          for (const candidate of [base, `${base}.js`, `${base}.mjs`, `${base}/index.js`]) {
            if (sourceSnapshot.has(candidate)) return { path: candidate, namespace: 'om-vfs' };
          }
          abortExternal = true;
          return { path: candidateSpec, external: true };
        });

        build.onLoad({ filter: /.*/, namespace: 'om-inline' }, () => ({
          contents: inlineEntryCode ?? '',
          loader: 'js',
          resolveDir: virtualEntryDir,
        }));
        build.onLoad({ filter: /.*/, namespace: 'om-data' }, args => {
          const decoded = decodeDataModuleUri(args.path);
          return decoded ? { contents: decoded.contents, loader: decoded.loader, resolveDir: '/' } : null;
        });
        build.onLoad({ filter: /.*/, namespace: 'om-vfs' }, args => {
          const data = sourceSnapshot.get(args.path);
          if (!data) return null;
          const dir = path.posix.dirname(args.path);
          const raw = data.toString('utf8');
          const isJson = args.path.endsWith('.json');
          return {
            contents: isJson ? raw : rewriteImportMetaForClassic(raw, args.path, sourceSnapshot, acorn),
            loader: isJson ? 'json' : 'js',
            resolveDir: dir === '.' ? '/' : `/${dir}`,
          };
        });
      },
    };

    try {
      const result = await esbuild.build({
        entryPoints: [virtualEntryPath],
        absWorkingDir: '/',
        bundle: true,
        treeShaking: true,
        minifyWhitespace: true,
        minifySyntax: true,
        minifyIdentifiers: false,
        format: 'iife',
        splitting: false,
        target: ['es2017'],
        outdir: '/',
        write: false,
        metafile: true,
        logLevel: 'silent',
        plugins: [es2017VfsPlugin],
      });

      if (abortExternal || !result.outputFiles?.length) {
        allConverted = false;
        continue;
      }

      const bundledBytes = Buffer.from(result.outputFiles[0].contents);
      for (const key of Object.keys(result.metafile?.inputs ?? {})) {
        const clean = key.replace(/^om-vfs:/, '').replace(/^\/+/, '');
        if (clean !== entryRelPath && sourceSnapshot.has(clean)) allAbsorbed.add(clean);
      }

      if (entryRelPath) {
        fileMap.set(entryRelPath, bundledBytes);
        keptEntryFiles.add(entryRelPath);
        replacements.set(tag.start, { outPath: entryRelPath });
      } else {
        const outPath = allocateUniqueAssetPath(fileMap, sourceSnapshot, n => `_om_xhs_mod_${n}.js`);
        fileMap.set(outPath, bundledBytes);
        keptEntryFiles.add(outPath);
        replacements.set(tag.start, { outPath, injectSrc: relativePosixFrom(entryPath, outPath) });
      }
      minifiedFiles += 1;
    } catch {
      allConverted = false;
    }
  }

  if (replacements.size === 0) {
    return { html, treeShakenModules, minifiedFiles, bundledPaths: keptEntryFiles };
  }

  let cursor = 0;
  const parts: string[] = [];
  for (const match of html.matchAll(scriptRe)) {
    const start = match.index ?? 0;
    if (insideHtmlComment(start, comments)) continue;
    const end = start + match[0].length;
    const attrs = match[1] ?? '';
    const type = (readAttr(attrs, 'type') ?? '').trim().toLowerCase();

    if (type === 'importmap' && allConverted && replacements.size > 0) {
      parts.push(html.slice(cursor, start));
      cursor = end;
      continue;
    }

    const rep = replacements.get(start);
    if (!rep) continue;

    parts.push(html.slice(cursor, start));
    cursor = end;

    const cleanAttrs = attrs
      .replace(/\s*\btype\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s*\bcrossorigin(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?/gi, '')
      .replace(/\s*\bintegrity\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\s*\bnomodule\b/gi, '');
    const hasDefer = /\bdefer\b/i.test(cleanAttrs);
    const srcAttr = rep.injectSrc ? ` src="${rep.injectSrc}"` : '';
    parts.push(`<script${hasDefer ? '' : ' defer'}${cleanAttrs}${srcAttr}></script>`);
  }
  parts.push(html.slice(cursor));
  let nextHtml = parts.join('');
  if (allConverted) {
    nextHtml = nextHtml.replace(/<link\b[^>]*rel\s*=\s*(?:"[^"]*\bmodulepreload\b[^"]*"|'[^']*\bmodulepreload\b[^']*'|modulepreload)[^>]*>\s*/gi, '');
  }
  fileMap.set(entryPath, Buffer.from(nextHtml, 'utf8'));

  for (const mod of keptEntryFiles) allAbsorbed.delete(mod);
  if (allAbsorbed.size > 0) {
    const corpus = buildTextCorpus(fileMap, allAbsorbed);
    const stillReferenced = findReferencedPaths(corpus, allAbsorbed);
    for (const mod of allAbsorbed) {
      if (!stillReferenced.has(mod)) {
        fileMap.delete(mod);
        treeShakenModules += 1;
      }
    }
  }
  return { html: nextHtml, treeShakenModules, minifiedFiles, bundledPaths: keptEntryFiles };
}

/**
 * Extracts classic inline `<script>` tags into external files and lowers them to ES2017
 * for strict no-inline-script containers such as Xiaohongshu Mini Tools.
 */
async function externalizeAndTranspileInlineScripts(
  entryPath: string,
  html: string,
  fileMap: Map<string, Buffer>,
  esbuild: EsbuildModule | null,
): Promise<{ html: string; minifiedFiles: number; externalPaths: Set<string> }> {
  const comments = htmlCommentRanges(html);
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
  const parts: string[] = [];
  let cursor = 0;
  let minifiedFiles = 0;
  const externalPaths = new Set<string>();

  for (const match of html.matchAll(scriptRe)) {
    const start = match.index ?? 0;
    if (insideHtmlComment(start, comments)) continue;
    const end = start + match[0].length;
    const attrs = match[1] ?? '';
    if (readAttr(attrs, 'src') !== null) continue;
    const type = (readAttr(attrs, 'type') ?? '').trim().toLowerCase();
    if (type && !/^(?:text|application)\/javascript$/i.test(type)) continue;

    parts.push(html.slice(cursor, start));
    cursor = end;

    const body = match[2] ?? '';
    const cleanAttrs = attrs.replace(/\s*\bintegrity\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
    if (!body.trim() && !cleanAttrs.trim()) continue;

    let code = body;
    if (esbuild && body.trim()) {
      try {
        const res = await esbuild.transform(body, {
          loader: 'js',
          target: ['es2017'],
          minifyWhitespace: true,
          minifySyntax: true,
          minifyIdentifiers: false,
          logLevel: 'silent',
        });
        code = res.code;
      } catch {
        // Keep original source so downstream ES2017 AST checks report the exact failure.
      }
    }

    const scriptPath = allocateUniqueAssetPath(fileMap, fileMap, n => `script-${n}.js`);
    fileMap.set(scriptPath, Buffer.from(code, 'utf8'));
    externalPaths.add(scriptPath);
    minifiedFiles += 1;
    parts.push(`<script${cleanAttrs} src="${relativePosixFrom(entryPath, scriptPath)}"></script>`);
  }

  if (cursor === 0) return { html, minifiedFiles: 0, externalPaths };
  parts.push(html.slice(cursor));
  const nextHtml = parts.join('');
  fileMap.set(entryPath, Buffer.from(nextHtml, 'utf8'));
  return { html: nextHtml, minifiedFiles, externalPaths };
}

function injectEs2017Polyfill(entryPath: string, fileMap: Map<string, Buffer>): string {
  const polyfillPath = allocateUniqueAssetPath(
    fileMap,
    fileMap,
    n => (n === 1 ? '_om_es2017_polyfill.js' : `_om_es2017_polyfill_${n}.js`),
  );
  fileMap.set(polyfillPath, Buffer.from(ES2017_STDLIB_POLYFILL, 'utf8'));
  const htmlBuf = fileMap.get(entryPath);
  if (!htmlBuf) return polyfillPath;

  let html = htmlBuf.toString('utf8');
  const tag = `<script src="${relativePosixFrom(entryPath, polyfillPath)}"></script>`;
  if (/<head\b[^>]*>/i.test(html)) {
    html = html.replace(/<head\b[^>]*>/i, match => `${match}\n${tag}`);
  } else if (/<html\b[^>]*>/i.test(html)) {
    html = html.replace(/<html\b[^>]*>/i, match => `${match}\n<head>\n${tag}\n</head>`);
  } else if (/<!doctype[^>]*>/i.test(html)) {
    html = html.replace(/<!doctype[^>]*>/i, match => `${match}\n${tag}`);
  } else {
    html = `${tag}\n${html}`;
  }
  fileMap.set(entryPath, Buffer.from(html, 'utf8'));
  return polyfillPath;
}

const ES2017_DOC_ARTIFACT_RE = /(?:^|\/)(?:design|readme|license|notice|changelog)(?:[-_.][^/]*)?\.(?:md|txt)$/i;

function isEsModuleSource(code: string, acorn: AcornModule | null): boolean {
  if (acorn) {
    try {
      const program = acorn.parse(code, { ecmaVersion: 'latest', sourceType: 'module' }) as AcornNode & {
        body?: Array<{ type?: string }>;
      };
      return (program.body ?? []).some(
        stmt => typeof stmt.type === 'string' && (stmt.type.startsWith('Import') || stmt.type.startsWith('Export')),
      );
    } catch {
      // Fall through to lexical fallback if syntax is malformed.
    }
  }
  return /(?:^|[\n;{}])\s*(?:import(?:\s|['"{*])|export(?:\s|[{*]))/m.test(code);
}

async function bundleEntryModulesAndStyles(
  entryPath: string,
  fileMap: Map<string, Buffer>,
  esbuild: EsbuildModule | null,
  bundleMode: GamePublishBundleMode = 'default',
): Promise<{ treeShakenModules: number; minifiedFiles: number; skipJsPaths: Set<string> }> {
  const htmlBuf = fileMap.get(entryPath);
  if (!htmlBuf) return { treeShakenModules: 0, minifiedFiles: 0, skipJsPaths: new Set() };
  let html = htmlBuf.toString('utf8');
  let treeShakenModules = 0;
  let minifiedFiles = 0;
  const skipJsPaths = new Set<string>();

  // 1. ES Module bundling + tree-shaking + dynamic import() code splitting (or ES2017 classic collapse)
  if (bundleMode === 'es2017') {
    const modResult = await bundleEs2017EntryModules(entryPath, html, fileMap, esbuild);
    html = modResult.html;
    treeShakenModules += modResult.treeShakenModules;
    minifiedFiles += modResult.minifiedFiles;
    for (const bundledPath of modResult.bundledPaths) skipJsPaths.add(bundledPath);

    const extResult = await externalizeAndTranspileInlineScripts(entryPath, html, fileMap, esbuild);
    html = extResult.html;
    minifiedFiles += extResult.minifiedFiles;
    for (const extPath of extResult.externalPaths) skipJsPaths.add(extPath);

    const polyfillPath = injectEs2017Polyfill(entryPath, fileMap);
    skipJsPaths.add(polyfillPath);
    html = fileMap.get(entryPath)?.toString('utf8') ?? html;

    // Iteratively prune unreferenced dead ESM helper/vendor modules (e.g. unused starter kits/*.js,
    // logic.js, or absorbed/unused vendor/three.module.min.js whose minified `export{...}` would
    // otherwise trip strict no-ESM upload checks).
    const acorn = await loadAcorn();
    for (let pass = 0; pass < 6; pass += 1) {
      const unreferencedEsmCandidates = new Set<string>();
      for (const [relPath, buf] of fileMap.entries()) {
        if (skipJsPaths.has(relPath) || !/\.(?:m?js)$/i.test(relPath)) continue;
        if (isEsModuleSource(buf.toString('utf8'), acorn)) {
          unreferencedEsmCandidates.add(relPath);
        }
      }
      if (unreferencedEsmCandidates.size === 0) break;
      const corpus = buildTextCorpus(fileMap, unreferencedEsmCandidates);
      const stillReferenced = findReferencedPaths(corpus, unreferencedEsmCandidates);
      let removed = 0;
      for (const relPath of unreferencedEsmCandidates) {
        if (!stillReferenced.has(relPath)) {
          fileMap.delete(relPath);
          treeShakenModules += 1;
          removed += 1;
        }
      }
      if (removed === 0) break;
    }

    // Strip unreferenced documentation/license sidecar files (e.g. DESIGN.md, vendor/LICENSE*.txt,
    // vendor/NOTICE*.md) AFTER dead ESM helpers are removed so comments in unused vendor files do not
    // pin sidecar `.md`/`.txt` files that strict containers like Xiaohongshu Builder Hub reject.
    const unreferencedDocCandidates = new Set<string>();
    for (const relPath of fileMap.keys()) {
      if (ES2017_DOC_ARTIFACT_RE.test(relPath)) {
        unreferencedDocCandidates.add(relPath);
      }
    }
    if (unreferencedDocCandidates.size > 0) {
      const corpus = buildTextCorpus(fileMap, unreferencedDocCandidates);
      const stillReferenced = findReferencedPaths(corpus, unreferencedDocCandidates);
      for (const relPath of unreferencedDocCandidates) {
        if (!stillReferenced.has(relPath)) {
          fileMap.delete(relPath);
        }
      }
    }
  } else {
  const usesImportMap = /<script\b[^>]*type=["']importmap["']/i.test(html) || /\bSystem\.import\b/.test(html);
  if (esbuild && !usesImportMap) {
    const scriptRe = /<script\b([^>]*)>\s*<\/script>/gi;
    const entryScripts: string[] = [];
    for (const match of html.matchAll(scriptRe)) {
      const attrs = match[1] ?? '';
      const type = (readAttr(attrs, 'type') ?? '').trim().toLowerCase();
      const src = readAttr(attrs, 'src');
      if (type !== 'module' || !src) continue;
      const rel = resolveRelativePosix(entryPath, src);
      if (!rel || !fileMap.has(rel)) continue;
      entryScripts.push(rel);
    }

    for (const entryRel of entryScripts) {
      const entryBuf = fileMap.get(entryRel);
      if (!entryBuf) continue;
      const entryCode = entryBuf.toString('utf8');
      if (!hasLocalImportStatement(entryCode, entryRel, fileMap)) continue;

      let abortUnresolvedBare = false;
      const vfsPlugin = {
        name: 'om-game-vfs',
        setup(build: import('esbuild').PluginBuild) {
          build.onResolve({ filter: /.*/ }, args => {
            if (args.kind === 'entry-point') {
              const entryClean = path.posix.normalize(args.path.replace(/^\/+/, ''));
              if (fileMap.has(entryClean)) {
                return { path: entryClean, namespace: 'om-vfs' };
              }
            }
            if (/^(?:https?:|data:|blob:|mailto:)/i.test(args.path)) {
              return { path: args.path, external: true };
            }
            if (!args.path.startsWith('.') && !args.path.startsWith('/')) {
              abortUnresolvedBare = true;
              return { path: args.path, external: true };
            }
            const cleanResolveDir = args.resolveDir.replace(/^\/+/, '');
            const base = args.path.startsWith('/')
              ? path.posix.normalize(args.path.replace(/^\/+/, ''))
              : path.posix.normalize(cleanResolveDir && cleanResolveDir !== '.' ? `${cleanResolveDir}/${args.path}` : args.path);
            for (const candidate of [base, `${base}.js`, `${base}.mjs`, `${base}/index.js`]) {
              if (fileMap.has(candidate)) {
                return { path: candidate, namespace: 'om-vfs' };
              }
            }
            return { path: args.path, external: true };
          });
          build.onLoad({ filter: /.*/, namespace: 'om-vfs' }, args => {
            const data = fileMap.get(args.path);
            if (!data) return null;
            const dir = path.posix.dirname(args.path);
            return {
              contents: data.toString('utf8'),
              loader: args.path.endsWith('.json') ? 'json' : 'js',
              resolveDir: dir === '.' ? '/' : `/${dir}`,
            };
          });
        },
      };

      try {
        const result = await esbuild.build({
          entryPoints: [entryRel],
          absWorkingDir: '/',
          outbase: '.',
          entryNames: '[dir]/[name]',
          chunkNames: '_om_chunks/[name]-[hash]',
          bundle: true,
          treeShaking: true,
          minify: true,
          format: 'esm',
          splitting: true,
          target: ['es2020'],
          outdir: '/',
          write: false,
          metafile: true,
          logLevel: 'silent',
          plugins: [vfsPlugin],
        });

        if (abortUnresolvedBare || !result.outputFiles?.length) continue;

        const absorbed = new Set<string>();
        for (const key of Object.keys(result.metafile?.inputs ?? {})) {
          const clean = key.replace(/^om-vfs:/, '').replace(/^\/+/, '');
          if (clean !== entryRel && fileMap.has(clean)) {
            absorbed.add(clean);
          }
        }

        if (absorbed.size === 0) continue;

        for (const out of result.outputFiles) {
          const relOut = out.path.replace(/^\/+/, '');
          fileMap.set(relOut, Buffer.from(out.contents));
        }
        minifiedFiles += 1;

        const corpus = buildTextCorpus(fileMap, absorbed);
        const stillReferenced = findReferencedPaths(corpus, absorbed);
        for (const mod of absorbed) {
          if (!stillReferenced.has(mod)) {
            fileMap.delete(mod);
          }
        }
        treeShakenModules += absorbed.size;
      } catch {
        /* Preserve unbundled modules gracefully when source syntax relies on non-standard constructs. */
      }
    }
  }
  }

  // 2. Multi-stylesheet merge + URL rebasing into one minified CSS bundle
  const linkRe = /<link\b([^>]*)>/gi;
  const cssLinks: Array<{ fullMatch: string; start: number; end: number; relPath: string }> = [];
  for (const match of html.matchAll(linkRe)) {
    const attrs = match[1] ?? '';
    const rel = (readAttr(attrs, 'rel') ?? '').trim().toLowerCase().split(/\s+/);
    if (!rel.includes('stylesheet') || rel.includes('alternate')) continue;
    if (/\bdisabled\b/i.test(attrs)) continue;
    const media = (readAttr(attrs, 'media') ?? '').trim().toLowerCase();
    if (media && media !== 'all' && media !== 'screen') continue;
    const href = readAttr(attrs, 'href');
    if (!href) continue;
    const resolved = resolveRelativePosix(entryPath, href);
    if (!resolved || !fileMap.has(resolved)) continue;
    cssLinks.push({
      fullMatch: match[0],
      start: match.index ?? 0,
      end: (match.index ?? 0) + match[0].length,
      relPath: resolved,
    });
  }

  if (cssLinks.length >= 2) {
    let targetCssPath = '_om_bundle.css';
    let suffixIdx = 0;
    while (fileMap.has(targetCssPath) && !cssLinks.some(c => c.relPath === targetCssPath)) {
      targetCssPath = `_om_bundle_${++suffixIdx}.css`;
    }

    const mergedParts: string[] = [];
    for (const link of cssLinks) {
      const cssRaw = fileMap.get(link.relPath)!.toString('utf8');
      mergedParts.push(rebaseCssUrls(cssRaw, link.relPath, targetCssPath));
    }
    let mergedCss = mergedParts.join('\n');
    if (esbuild) {
      try {
        const res = await esbuild.transform(mergedCss, { loader: 'css', minify: true, logLevel: 'silent' });
        if (res.code && res.code.length < mergedCss.length) mergedCss = res.code;
      } catch {
        mergedCss = fallbackMinifyCss(mergedCss);
      }
    } else {
      mergedCss = fallbackMinifyCss(mergedCss);
    }

    const replacementHref = relativePosixFrom(entryPath, targetCssPath);
    const updatedParts: string[] = [];
    let cursor = 0;
    cssLinks.forEach((link, idx) => {
      updatedParts.push(html.slice(cursor, link.start));
      if (idx === 0) {
        updatedParts.push(`<link rel="stylesheet" href="${replacementHref}">`);
      }
      cursor = link.end;
    });
    updatedParts.push(html.slice(cursor));
    html = updatedParts.join('');

    const mergedSet = new Set(cssLinks.map(c => c.relPath));
    fileMap.set(entryPath, Buffer.from(html, 'utf8'));
    fileMap.set(targetCssPath, Buffer.from(mergedCss, 'utf8'));
    minifiedFiles += 1;

    const corpus = buildTextCorpus(fileMap, mergedSet);
    const stillReferenced = findReferencedPaths(corpus, mergedSet);
    for (const cssPath of mergedSet) {
      if (cssPath !== targetCssPath && !stillReferenced.has(cssPath)) {
        fileMap.delete(cssPath);
      }
    }
  } else {
    fileMap.set(entryPath, Buffer.from(html, 'utf8'));
  }

  return { treeShakenModules, minifiedFiles, skipJsPaths };
}

async function minifyTextAssets(
  entryPath: string,
  fileMap: Map<string, Buffer>,
  esbuild: EsbuildModule | null,
  bundleMode: GamePublishBundleMode = 'default',
  skipJsPaths: ReadonlySet<string> = new Set(),
): Promise<number> {
  let minifiedFiles = 0;
  for (const [relPath, buf] of [...fileMap.entries()]) {
    if (relPath === entryPath) continue;

    if (/\.json$/i.test(relPath)) {
      try {
        const raw = buf.toString('utf8');
        const compact = JSON.stringify(JSON.parse(raw));
        const nextBuf = Buffer.from(compact, 'utf8');
        if (nextBuf.length < buf.length) {
          fileMap.set(relPath, nextBuf);
          minifiedFiles += 1;
        }
      } catch {
        /* Skip non-standard JSON comments cleanly. */
      }
      continue;
    }

    if (/\.css$/i.test(relPath) && !relPath.startsWith('_om_bundle')) {
      const raw = buf.toString('utf8');
      let compact = raw;
      if (esbuild) {
        try {
          const res = await esbuild.transform(raw, { loader: 'css', minify: true, logLevel: 'silent' });
          compact = res.code;
        } catch {
          compact = fallbackMinifyCss(raw);
        }
      } else {
        compact = fallbackMinifyCss(raw);
      }
      const nextBuf = Buffer.from(compact, 'utf8');
      if (nextBuf.length > 0 && nextBuf.length < buf.length) {
        fileMap.set(relPath, nextBuf);
        minifiedFiles += 1;
      }
      continue;
    }

    const isEs2017 = bundleMode === 'es2017';
    if (
      /\.(?:m?js|cjs)$/i.test(relPath)
      && !relPath.startsWith('_om_chunks/')
      && !skipJsPaths.has(relPath)
      && (isEs2017 || (!ALREADY_MINIFIED_JS_RE.test(relPath) && buf.length >= STANDALONE_JS_MINIFY_MIN_BYTES))
      && esbuild
    ) {
      const raw = buf.toString('utf8');
      try {
        const res = await esbuild.transform(raw, {
          loader: 'js',
          ...(isEs2017 ? { target: ['es2017'] } : {}),
          minifyWhitespace: true,
          minifySyntax: true,
          minifyIdentifiers: false,
          logLevel: 'silent',
        });
        const nextBuf = Buffer.from(res.code, 'utf8');
        if (nextBuf.length > 0 && (isEs2017 ? res.code !== raw : nextBuf.length < buf.length)) {
          fileMap.set(relPath, nextBuf);
          minifiedFiles += 1;
        }
      } catch {
        /* Leave parse errors untouched so legacy scripts are never broken. */
      }
    }
  }
  return minifiedFiles;
}

async function compressPackedRastersToWebp(
  fileMap: Map<string, Buffer>,
  mimeOverrides: Map<string, string>,
  entryPath: string,
  pinned: Set<string>,
): Promise<number> {
  const totalBytes = [...fileMap.values()].reduce((sum, b) => sum + b.length, 0);
  const minBytes = totalBytes > BYTE_PRESSURE_THRESHOLD ? RASTER_MIN_BYTES_PRESSURE : RASTER_MIN_BYTES_NORMAL;

  const candidates = [...fileMap.entries()]
    .filter(([relPath, buf]) => {
      if (isPinnedUnpacked(relPath, entryPath, pinned)) return false;
      if (!/\.(?:png|jpe?g)$/i.test(relPath)) return false;
      return buf.length >= minBytes;
    })
    .sort((a, b) => b[1].length - a[1].length)
    .slice(0, MAX_OPTIMIZE_RASTER_IMAGES);

  if (candidates.length === 0) return 0;

  let converted = 0;
  let cursor = 0;
  const worker = async () => {
    while (cursor < candidates.length) {
      const idx = cursor++;
      const [relPath, orig] = candidates[idx];
      const isPng = /\.png$/i.test(relPath);
      const webp = await transcodeRasterToWebp(orig, orig, isPng ? 'image/png' : 'image/jpeg', {
        losslessPng: false,
        quality: 82,
      });
      if (webp && webp.length > 0 && webp.length < orig.length) {
        fileMap.set(relPath, webp);
        mimeOverrides.set(relPath, 'image/webp');
        converted += 1;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(RASTER_CONCURRENCY, candidates.length) }, () => worker()));
  return converted;
}

async function compressUnpackedRastersToWebp(
  fileMap: Map<string, Buffer>,
  entryPath: string,
): Promise<number> {
  const textEntries: Array<[string, string]> = [];
  const unrewritableFiles: Array<[string, Buffer]> = [];
  for (const [relPath, buf] of fileMap.entries()) {
    const isRewritableText = (TEXT_CORPUS_RE.test(relPath) || EXTRA_REWRITABLE_TEXT_RE.test(relPath)) && !buf.includes(0);
    if (isRewritableText) {
      const text = buf.toString('utf8');
      // Skip renaming unpacked local images if code dynamically synthesizes `.png`/`.jpg` extensions.
      if (DYNAMIC_RASTER_EXT_RE.test(text)) return 0;
      textEntries.push([relPath, text]);
    } else if (!MEDIA_BINARY_EXT_RE.test(relPath)) {
      unrewritableFiles.push([relPath, buf]);
    }
  }
  const refPatternFor = (relPath: string): RegExp => {
    const escaped = relPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(?<![A-Za-z0-9_-])${escaped}(?![A-Za-z0-9_.-])`, 'g');
  };
  const corpus = textEntries.map(([, text]) => text).join('\n');
  const rawCandidates = [...fileMap.entries()]
    .filter(([relPath, buf]) => {
      if (relPath === entryPath) return false;
      if (relPath.startsWith('_shared-assets/') || relPath.startsWith('_om_packs/') || relPath.startsWith('_om_chunks/')) return false;
      if (!/\.(?:png|jpe?g)$/i.test(relPath)) return false;
      if (buf.length < UNPACKED_RASTER_MIN_BYTES) return false;
      const webpPath = relPath.replace(/\.(?:png|jpe?g)$/i, '.webp');
      if (fileMap.has(webpPath)) return false;
      if (!refPatternFor(relPath).test(corpus)) return false;
      // Never rename a raster if any non-text / binary bundle file embeds its raw path bytes.
      const pathBytes = Buffer.from(relPath, 'utf8');
      if (unrewritableFiles.some(([, otherBuf]) => otherBuf.includes(pathBytes))) return false;
      return true;
    })
    .sort((a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]));

  // Keep a strict 1-to-1 source -> target `.webp` mapping so sibling `.png`/`.jpg` pairs never overwrite each other.
  const claimedWebpTargets = new Set<string>();
  const candidates: Array<[string, Buffer]> = [];
  for (const entry of rawCandidates) {
    const webpPath = entry[0].replace(/\.(?:png|jpe?g)$/i, '.webp');
    if (claimedWebpTargets.has(webpPath)) continue;
    claimedWebpTargets.add(webpPath);
    candidates.push(entry);
    if (candidates.length >= MAX_OPTIMIZE_RASTER_IMAGES) break;
  }

  if (candidates.length === 0) return 0;

  const renames = new Map<string, { webpPath: string; bytes: Buffer }>();
  let cursor = 0;
  const worker = async () => {
    while (cursor < candidates.length) {
      const idx = cursor++;
      const [relPath, orig] = candidates[idx];
      const isPng = /\.png$/i.test(relPath);
      const webp = await transcodeRasterToWebp(orig, orig, isPng ? 'image/png' : 'image/jpeg', {
        losslessPng: false,
        quality: 82,
      });
      if (webp && webp.length > 0 && webp.length < orig.length) {
        renames.set(relPath, {
          webpPath: relPath.replace(/\.(?:png|jpe?g)$/i, '.webp'),
          bytes: webp,
        });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(RASTER_CONCURRENCY, candidates.length) }, () => worker()));
  if (renames.size === 0) return 0;

  for (const [oldPath, { webpPath, bytes }] of renames.entries()) {
    fileMap.delete(oldPath);
    fileMap.set(webpPath, bytes);
  }
  for (const [relPath, originalText] of textEntries) {
    let nextText = originalText;
    for (const [oldPath, { webpPath }] of renames.entries()) {
      if (!nextText.includes(oldPath)) continue;
      nextText = nextText.replace(refPatternFor(oldPath), webpPath);
    }
    if (nextText !== originalText) {
      fileMap.set(relPath, Buffer.from(nextText, 'utf8'));
    }
  }
  return renames.size;
}

function applyHtmlPerformanceHints(entryPath: string, fileMap: Map<string, Buffer>): void {
  const buf = fileMap.get(entryPath);
  if (!buf) return;
  let html = buf.toString('utf8');

  // Add decoding="async" and loading="lazy" on native <img> tags missing those attributes.
  html = html.replace(/<img\b([^>]*?)(\s*\/?)>/gi, (_m, attrs: string, selfClose: string) => {
    let nextAttrs = attrs;
    if (!/\bdecoding\s*=/i.test(nextAttrs)) nextAttrs += ' decoding="async"';
    if (!/\bloading\s*=/i.test(nextAttrs)) nextAttrs += ' loading="lazy"';
    return `<img${nextAttrs}${selfClose}>`;
  });

  if (/<\/head>/i.test(html)) {
    const preloads: string[] = [];
    for (const m of html.matchAll(/<script\b([^>]*)>/gi)) {
      const attrs = m[1] ?? '';
      const type = (readAttr(attrs, 'type') ?? '').trim().toLowerCase();
      const src = readAttr(attrs, 'src');
      if (type !== 'module' || !src || isRemoteOrSpecialRef(src)) continue;
      if (html.includes(`href="${src}"`) && /rel=["'][^"']*modulepreload/i.test(html)) continue;
      preloads.push(`<link rel="modulepreload" href="${src}">`);
    }
    if (preloads.length > 0) {
      html = html.replace(/<\/head>/i, m => `${preloads.join('')}\n${m}`);
    }
  }

  fileMap.set(entryPath, Buffer.from(html, 'utf8'));
}

function collectPinnedAssets(entryPath: string, fileMap: Map<string, Buffer>): Set<string> {
  const pinned = new Set<string>();
  const addRef = (fromFile: string, raw: string | null) => {
    if (!raw) return;
    const rel = resolveRelativePosix(fromFile, raw);
    if (rel && fileMap.has(rel) && !MEDIA_PART_RE.test(rel)) {
      pinned.add(rel);
    }
  };
  const addCssUrls = (fromFile: string, cssText: string) => {
    for (const m of cssText.matchAll(/url\(\s*(?:"([^"]*)"|'([^']*)'|([^)\s"']+))\s*\)/gi)) {
      addRef(fromFile, m[1] ?? m[2] ?? m[3] ?? null);
    }
    for (const m of cssText.matchAll(/@import\s+(?:"([^"]+)"|'([^']+)')/gi)) {
      addRef(fromFile, m[1] ?? m[2] ?? null);
    }
  };
  const addSrcset = (fromFile: string, srcset: string | null) => {
    if (!srcset) return;
    for (const part of srcset.split(',')) {
      const candidate = part.trim().split(/\s+/)[0] ?? '';
      if (candidate) addRef(fromFile, candidate);
    }
  };

  const entryHtml = fileMap.get(entryPath)?.toString('utf8') ?? '';
  for (const m of entryHtml.matchAll(/<(?:img|link|source|audio|video|track|script)\b([^>]*)>/gi)) {
    const attrs = m[1] ?? '';
    addRef(entryPath, readAttr(attrs, 'src'));
    addRef(entryPath, readAttr(attrs, 'href'));
    addRef(entryPath, readAttr(attrs, 'poster'));
    addSrcset(entryPath, readAttr(attrs, 'srcset'));
  }
  for (const m of entryHtml.matchAll(/\bstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/gi)) {
    addCssUrls(entryPath, m[1] ?? m[2] ?? '');
  }
  for (const m of entryHtml.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/gi)) {
    addCssUrls(entryPath, m[1] ?? '');
  }
  for (const [relPath, buf] of fileMap.entries()) {
    if (!/\.css$/i.test(relPath)) continue;
    addCssUrls(relPath, buf.toString('utf8'));
  }
  return pinned;
}

type PackTier = 0 | 1 | 2;
interface PackGroupItem {
  relPath: string;
  mime: string;
  hash: string;
  data: Buffer;
}

function classifyPackItem(relPath: string, bytes: number, currentBootBytes: number): { tier: PackTier; category: string } {
  const lower = relPath.toLowerCase();
  const base = path.posix.basename(lower);
  const compressible = COMPRESSIBLE_PACK_RE.test(lower);

  if (AUDIO_EXT_RE.test(lower)) {
    return { tier: 2, category: compressible ? '2:wav' : '2:audio' };
  }
  const isBootConfig =
    /^(?:config|settings|import-map|project)\b.*\.json$/i.test(base)
    || lower.startsWith('assets/internal/')
    || lower.startsWith('assets/main/')
    || (bytes <= BOOT_SMALL_DATA_MAX_BYTES && /\.(?:json|atlas|plist|cconb|xml|fnt)$/i.test(lower));

  if (isBootConfig && currentBootBytes + bytes <= BOOT_BUDGET_RAW_BYTES) {
    return { tier: 0, category: compressible ? '0:boot-data' : '0:boot-media' };
  }
  const parts = lower.split('/');
  const topDir = parts.length > 2 ? `${parts[0]}/${parts[1]}` : parts[0] || 'root';
  return { tier: 1, category: `1:${compressible ? 'data' : 'media'}:${topDir}` };
}

function buildVfsRuntimeScript(manifest: {
  packs: Array<[string, number, 0 | 1, PackTier]>;
  mimes: string[];
  dirs: string[];
  entries: Array<[number, string, number, number, number, number]>;
}): string {
  const manifestJson = JSON.stringify(manifest);
  return `(function(){
"use strict";
var G=window;if(G.__omVfsInit)return;G.__omVfsInit=1;
var V=${manifestJson};
var P=V.packs,M=V.mimes,D=V.dirs,E=V.entries;
var B="";
try{
  var cs=document.currentScript;
  if(cs&&cs.src){B=cs.src.split(/[?#]/)[0].replace(/\\/_om_packs\\/vfs\\.js$/i,"/");}
}catch(e){}
if(!B){
  try{var bu=String(document.baseURI||G.location.href||"").split(/[?#]/)[0];B=bu.slice(0,bu.lastIndexOf("/")+1);}catch(e){}
}
var DM=Object.create(null);
for(var i=0;i<E.length;i++){
  var e=E[i],dn=D[e[0]],fp=dn?dn+"/"+e[1]:e[1];
  DM[fp]=[e[2],e[3],e[4],e[5]];
}
function cleanRel(raw){
  if(typeof raw!=="string"||!raw)return null;
  if(/^(?:data:|blob:|mailto:|javascript:|about:)/i.test(raw))return null;
  var s=raw.split(/[?#]/)[0];
  if(!s)return null;
  if(/^(?:https?:)?\\/\\//i.test(s)){
    try{
      if(B&&s.indexOf(B)===0){s=s.slice(B.length);}
      else{
        var u=new URL(s,B||G.location.href);
        if(B&&/^https?:/i.test(B)){
          var bp=new URL(B);
          if(u.origin!==bp.origin)return null;
          s=u.pathname.indexOf(bp.pathname)===0?u.pathname.slice(bp.pathname.length):u.pathname.replace(/^\\/+/, "");
        }else{
          s=u.pathname.replace(/^\\/+/, "");
        }
      }
    }catch(err){return null;}
  }else if(B&&/^https?:/i.test(B)&&s.charAt(0)==="/"){
    try{
      var bp2=new URL(B);
      s=s.indexOf(bp2.pathname)===0?s.slice(bp2.pathname.length):s.replace(/^\\/+/, "");
    }catch(err){s=s.replace(/^\\/+/, "");}
  }else{
    s=s.replace(/^\\.\\//,"").replace(/^\\/+/, "");
  }
  if(!s||s.indexOf("_om_packs/")===0)return null;
  var segs=s.split("/"),out=[];
  for(var k=0;k<segs.length;k++){
    var seg=segs[k];
    if(!seg||seg===".")continue;
    if(seg===".."){if(out.length)out.pop();continue;}
    try{out.push(decodeURIComponent(seg));}catch(err){out.push(seg);}
  }
  var key=out.join("/");
  return DM[key]?key:null;
}
var OF=typeof G.fetch==="function"?G.fetch.bind(G):null;
var PC=new Array(P.length),PP=new Array(P.length),BC=Object.create(null);
function lp(idx){
  if(PC[idx])return Promise.resolve(PC[idx]);
  if(PP[idx])return PP[idx];
  var meta=P[idx],url=(B?B:"./")+"_om_packs/"+meta[0];
  var pr=(OF?OF(url):Promise.reject(new Error("no fetch"))).then(function(res){
    if(!res.ok)throw new Error("Pack "+idx+" HTTP "+res.status);
    if(!meta[2])return res.arrayBuffer();
    if(res.body&&typeof DecompressionStream!=="undefined"){
      return new Response(res.body.pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
    }
    return res.arrayBuffer().then(function(buf){
      if(typeof DecompressionStream!=="undefined"){
        return new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer();
      }
      throw new Error("DecompressionStream unavailable");
    });
  }).then(function(buf){
    var u8=new Uint8Array(buf);PC[idx]=u8;PP[idx]=null;return u8;
  },function(err){
    PP[idx]=null;throw err;
  });
  PP[idx]=pr;
  return pr;
}
function gf(key){
  var rec=DM[key];
  return lp(rec[0]).then(function(pack){
    var off=rec[1],len=rec[2],view=pack.subarray(off,off+len);
    return {bytes:view,mime:M[rec[3]]||"application/octet-stream"};
  });
}
function gurl(key){
  if(BC[key])return Promise.resolve(BC[key]);
  return gf(key).then(function(r){
    if(BC[key])return BC[key];
    var ab=r.bytes.buffer.slice(r.bytes.byteOffset,r.bytes.byteOffset+r.bytes.byteLength);
    var u=URL.createObjectURL(new Blob([ab],{type:r.mime}));
    BC[key]=u;return u;
  });
}
for(var pi=0;pi<P.length;pi++){if(P[pi][3]===0)void lp(pi);}
function prefetchScene(){
  var q=[];for(var j=0;j<P.length;j++){if(P[j][3]===1&&!PC[j]&&!PP[j])q.push(j);}
  function step(){if(!q.length)return;var id=q.shift();lp(id).then(step,step);}
  step();
}
G.addEventListener("load",function(){
  if(typeof G.requestIdleCallback==="function")G.requestIdleCallback(prefetchScene,{timeout:1500});
  else setTimeout(prefetchScene,700);
},{once:true});
if(OF){
  G.fetch=function(input,init){
    var u=typeof input==="string"?input:(input&&typeof input==="object"&&input.url)||"";
    var method=(init&&init.method)||(input&&typeof input==="object"&&input.method)||"GET";
    var mUpper=String(method).toUpperCase();
    var k=(mUpper==="GET"||mUpper==="HEAD")?cleanRel(u):null;
    if(!k)return OF(input,init);
    return gf(k).then(function(r){
      var hdrs={"Content-Type":r.mime,"Content-Length":String(r.bytes.byteLength)};
      if(mUpper==="HEAD")return new Response(null,{status:200,headers:hdrs});
      var ab=r.bytes.buffer.slice(r.bytes.byteOffset,r.bytes.byteOffset+r.bytes.byteLength);
      return new Response(ab,{status:200,headers:hdrs});
    });
  };
}
if(typeof XMLHttpRequest!=="undefined"){
  var X=XMLHttpRequest,OP=X.prototype.open,SP=X.prototype.send,AP=X.prototype.abort;
  var GRP=X.prototype.getResponseHeader,GARP=X.prototype.getAllResponseHeaders,OMP=X.prototype.overrideMimeType;
  X.prototype.open=function(m,u){
    this.__omUrl=u;this.__omMethod=String(m||"GET").toUpperCase();
    this.__omKey=(this.__omMethod==="GET"||this.__omMethod==="HEAD")?cleanRel(typeof u==="string"?u:String(u||"")):null;
    this.__omAbort=false;this.__omHdrs=null;
    return OP.apply(this,arguments);
  };
  X.prototype.overrideMimeType=function(mt){
    this.__omOverrideMime=mt;
    if(!this.__omKey&&OMP)return OMP.apply(this,arguments);
  };
  X.prototype.abort=function(){
    this.__omAbort=true;
    if(this.__omKey){
      try{Object.defineProperty(this,"readyState",{configurable:true,value:0});}catch(e){}
      try{this.dispatchEvent(new Event("abort"));}catch(e){}
      try{this.dispatchEvent(new Event("loadend"));}catch(e){}
      return;
    }
    return AP.apply(this,arguments);
  };
  X.prototype.getResponseHeader=function(name){
    if(this.__omHdrs&&name)return this.__omHdrs[String(name).toLowerCase()]||null;
    return GRP?GRP.apply(this,arguments):null;
  };
  X.prototype.getAllResponseHeaders=function(){
    if(this.__omHdrs){
      var lines=[];for(var h in this.__omHdrs)lines.push(h+": "+this.__omHdrs[h]);
      return lines.join("\\r\\n");
    }
    return GARP?GARP.apply(this,arguments):"";
  };
  X.prototype.send=function(){
    var self=this,key=self.__omKey;
    if(!key)return SP.apply(self,arguments);
    self.__omAbort=false;
    gf(key).then(function(r){
      if(self.__omAbort)return;
      var mime=self.__omOverrideMime||r.mime;
      self.__omHdrs={"content-type":mime,"content-length":String(r.bytes.byteLength)};
      var ab=r.bytes.buffer.slice(r.bytes.byteOffset,r.bytes.byteOffset+r.bytes.byteLength);
      var rt=self.responseType||"",val=ab;
      if(self.__omMethod==="HEAD"){
        val=(rt===""||rt==="text")?"":null;
      }else if(rt===""||rt==="text"){
        val=new TextDecoder("utf-8").decode(r.bytes);
      }else if(rt==="json"){
        try{val=JSON.parse(new TextDecoder("utf-8").decode(r.bytes));}catch(e){val=null;}
      }else if(rt==="blob"){
        val=new Blob([ab],{type:mime});
      }else if(rt==="document"){
        try{val=new DOMParser().parseFromString(new TextDecoder("utf-8").decode(r.bytes),mime.indexOf("svg")>=0?"image/svg+xml":"text/html");}catch(e){val=null;}
      }
      var absUrl=String(self.__omUrl||"");
      try{absUrl=new URL(absUrl,B||G.location.href).href;}catch(e){}
      Object.defineProperty(self,"readyState",{configurable:true,value:4});
      Object.defineProperty(self,"status",{configurable:true,value:200});
      Object.defineProperty(self,"statusText",{configurable:true,value:"OK"});
      Object.defineProperty(self,"responseURL",{configurable:true,value:absUrl});
      Object.defineProperty(self,"response",{configurable:true,value:val});
      if(rt===""||rt==="text"){Object.defineProperty(self,"responseText",{configurable:true,value:val});}
      try{self.dispatchEvent(new ProgressEvent("progress",{lengthComputable:true,loaded:r.bytes.byteLength,total:r.bytes.byteLength}));}catch(e){}
      self.dispatchEvent(new Event("readystatechange"));
      self.dispatchEvent(new Event("load"));
      try{self.dispatchEvent(new Event("loadend"));}catch(e){}
    },function(){
      if(self.__omAbort)return;
      Object.defineProperty(self,"readyState",{configurable:true,value:4});
      Object.defineProperty(self,"status",{configurable:true,value:404});
      self.dispatchEvent(new Event("readystatechange"));
      self.dispatchEvent(new Event("error"));
      try{self.dispatchEvent(new Event("loadend"));}catch(e){}
    });
  };
}
function wrapSrc(Proto,isMedia){
  var sd=Object.getOwnPropertyDescriptor(Proto,"src"),sa=Proto.setAttribute,ga=Proto.getAttribute;
  if(!sd||!sd.set||!sd.get)return;
  function apply(el,val){
    var key=cleanRel(val);
    if(!key){
      el.__omRawSrc=undefined;
      return sd.set.call(el,val);
    }
    el.__omRawSrc=String(val);
    var seq=(el.__omSeq=(el.__omSeq||0)+1);
    if(BC[key]){
      sd.set.call(el,BC[key]);
      if(isMedia&&el.__omWantPlay){el.__omWantPlay=false;try{origPlay&&origPlay.call(el);}catch(e){}}
      return;
    }
    gurl(key).then(function(u){
      if(el.__omSeq!==seq)return;
      sd.set.call(el,u);
      if(isMedia){
        if(el.__omWantLoad){el.__omWantLoad=false;try{origLoad&&origLoad.call(el);}catch(e){}}
        if(el.__omWantPlay){el.__omWantPlay=false;try{origPlay&&origPlay.call(el);}catch(e){}}
      }
    },function(){
      if(el.__omSeq!==seq)return;
      sd.set.call(el,val);
    });
  }
  Object.defineProperty(Proto,"src",{
    configurable:true,enumerable:true,
    get:function(){return this.__omRawSrc!==undefined?this.__omRawSrc:sd.get.call(this);},
    set:function(v){apply(this,v);}
  });
  Proto.setAttribute=function(n,v){
    if(String(n).toLowerCase()==="src"){
      if(cleanRel(v)){apply(this,v);return;}
      this.__omRawSrc=undefined;
    }
    return sa.call(this,n,v);
  };
  Proto.getAttribute=function(n){
    if(String(n).toLowerCase()==="src"&&this.__omRawSrc!==undefined)return this.__omRawSrc;
    return ga.call(this,n);
  };
}
if(typeof HTMLImageElement!=="undefined")wrapSrc(HTMLImageElement.prototype,false);
var origLoad=typeof HTMLMediaElement!=="undefined"?HTMLMediaElement.prototype.load:null;
var origPlay=typeof HTMLMediaElement!=="undefined"?HTMLMediaElement.prototype.play:null;
if(typeof HTMLMediaElement!=="undefined"){
  wrapSrc(HTMLMediaElement.prototype,true);
  HTMLMediaElement.prototype.load=function(){
    if(this.__omRawSrc&&!sdReady(this)){this.__omWantLoad=true;return;}
    return origLoad?origLoad.apply(this,arguments):undefined;
  };
  HTMLMediaElement.prototype.play=function(){
    if(this.__omRawSrc&&!sdReady(this)){this.__omWantPlay=true;return Promise.resolve();}
    return origPlay?origPlay.apply(this,arguments):Promise.resolve();
  };
}
function sdReady(el){
  try{var d=Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,"currentSrc")||Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype,"src");return Boolean(el.currentSrc||(d&&d.get&&String(d.get.call(el)||"").indexOf("blob:")===0));}catch(e){return true;}
}
var OA=Node.prototype.appendChild,OI=Node.prototype.insertBefore;
function handleScript(parent,el,ref,origFn){
  if(el&&el.tagName==="SCRIPT"){
    var src=el.getAttribute?el.getAttribute("src"):el.src;
    var key=cleanRel(src);
    if(key){
      el.removeAttribute("src");
      gf(key).then(function(r){
        el.textContent=new TextDecoder("utf-8").decode(r.bytes);
        origFn.call(parent,el,ref);
        try{el.dispatchEvent(new Event("load"));}catch(e){}
      },function(){
        try{el.dispatchEvent(new Event("error"));}catch(e){}
      });
      return el;
    }
  }
  return origFn.call(parent,el,ref);
}
Node.prototype.appendChild=function(el){return handleScript(this,el,undefined,function(c){return OA.call(this,c);});};
Node.prototype.insertBefore=function(el,ref){return handleScript(this,el,ref,OI);};
})();`;
}

function packAssetsIntoChunks(
  entryPath: string,
  fileMap: Map<string, Buffer>,
  mimeOverrides: Map<string, string>,
  pinned: Set<string>,
  targetMaxPacks = MAX_TARGET_PACKS,
  allowJsPack = false,
): { packCount: number; packedAssetCount: number; deduplicatedCount: number; totalPackedFileBytesSaved: number } {
  const rawPackables: Array<{ relPath: string; data: Buffer; mime: string }> = [];
  for (const [relPath, data] of fileMap.entries()) {
    if (isPinnedUnpacked(relPath, entryPath, pinned, allowJsPack)) continue;
    rawPackables.push({ relPath, data, mime: mimeForPath(relPath, mimeOverrides) });
  }
  if (rawPackables.length === 0) {
    return { packCount: 0, packedAssetCount: 0, deduplicatedCount: 0, totalPackedFileBytesSaved: 0 };
  }

  rawPackables.sort((a, b) => a.relPath.localeCompare(b.relPath));

  let bootBytes = 0;
  const groups = new Map<string, PackGroupItem[]>();
  const uniqueByHash = new Map<string, { data: Buffer; mime: string }>();
  const pathToHash = new Map<string, { hash: string; mime: string }>();
  let deduplicatedCount = 0;
  let totalPreDedupBytes = 0;

  for (const item of rawPackables) {
    totalPreDedupBytes += item.data.length;
    const hash = createHash('sha256')
      .update(item.data)
      .update('\0')
      .update(item.mime)
      .digest('hex');
    pathToHash.set(item.relPath, { hash, mime: item.mime });
    if (uniqueByHash.has(hash)) {
      deduplicatedCount += 1;
      continue;
    }
    uniqueByHash.set(hash, { data: item.data, mime: item.mime });

    const { tier, category } = classifyPackItem(item.relPath, item.data.length, bootBytes);
    if (tier === 0) bootBytes += item.data.length;
    const bucket = groups.get(category) ?? [];
    bucket.push({ relPath: item.relPath, mime: item.mime, hash, data: item.data });
    groups.set(category, bucket);
  }

  const totalUniqueBytes = [...uniqueByHash.values()].reduce((sum, u) => sum + u.data.length, 0);
  const effectivePackTarget = Math.max(PACK_TARGET_BYTES, Math.ceil(totalUniqueBytes / Math.max(4, targetMaxPacks - 4)));

  const packs: Array<{
    name: string;
    bytes: Buffer;
    compressed: 0 | 1;
    tier: PackTier;
    placements: Map<string, { packIdx: number; offset: number; length: number }>;
  }> = [];

  const sortedCategories = [...groups.keys()].sort();
  for (const cat of sortedCategories) {
    const items = groups.get(cat)!;
    const tier = Number(cat[0]) as PackTier;
    const isCompressible = cat.includes('boot-data') || cat.includes('data') || cat.endsWith(':wav');
    const chunkTarget = tier === 0 ? Math.max(BOOT_PACK_TARGET_BYTES, effectivePackTarget * 0.75) : effectivePackTarget;

    let current: PackGroupItem[] = [];
    let currentSize = 0;
    const flushChunk = () => {
      if (current.length === 0) return;
      const packIdx = packs.length;
      const placements = new Map<string, { packIdx: number; offset: number; length: number }>();
      let offset = 0;
      for (const entry of current) {
        placements.set(entry.hash, { packIdx, offset, length: entry.data.length });
        offset += entry.data.length;
      }
      const rawConcat = Buffer.concat(current.map(c => c.data), offset);
      let compressed: 0 | 1 = 0;
      let finalBytes = rawConcat;
      if (isCompressible && rawConcat.length > 0) {
        const gz = gzipSync(rawConcat, { level: 6 });
        if (gz.length < rawConcat.length * 0.92) {
          compressed = 1;
          finalBytes = gz;
        }
      }
      packs.push({
        name: `p${packIdx}.ompack`,
        bytes: finalBytes,
        compressed,
        tier,
        placements,
      });
      current = [];
      currentSize = 0;
    };

    for (const item of items) {
      if (current.length > 0 && currentSize + item.data.length > chunkTarget) {
        flushChunk();
      }
      current.push(item);
      currentSize += item.data.length;
    }
    flushChunk();
  }

  const hashLocations = new Map<string, { packIdx: number; offset: number; length: number }>();
  for (const pack of packs) {
    for (const [hash, loc] of pack.placements.entries()) {
      hashLocations.set(hash, loc);
    }
  }

  const mimes: string[] = [];
  const mimeIdxMap = new Map<string, number>();
  const getMimeIdx = (m: string) => {
    const existing = mimeIdxMap.get(m);
    if (existing !== undefined) return existing;
    const next = mimes.length;
    mimes.push(m);
    mimeIdxMap.set(m, next);
    return next;
  };

  const dirs: string[] = [];
  const dirIdxMap = new Map<string, number>();
  const getDirIdx = (d: string) => {
    const existing = dirIdxMap.get(d);
    if (existing !== undefined) return existing;
    const next = dirs.length;
    dirs.push(d);
    dirIdxMap.set(d, next);
    return next;
  };

  const entries: Array<[number, string, number, number, number, number]> = [];
  for (const item of rawPackables) {
    const info = pathToHash.get(item.relPath)!;
    const loc = hashLocations.get(info.hash)!;
    const dir = path.posix.dirname(item.relPath);
    const normDir = dir === '.' ? '' : dir;
    const fileName = path.posix.basename(item.relPath);
    entries.push([getDirIdx(normDir), fileName, loc.packIdx, loc.offset, loc.length, getMimeIdx(info.mime)]);
    fileMap.delete(item.relPath);
  }

  for (const pack of packs) {
    fileMap.set(`_om_packs/${pack.name}`, pack.bytes);
  }

  const vfsSource = buildVfsRuntimeScript({
    packs: packs.map(p => [p.name, p.bytes.length, p.compressed, p.tier]),
    mimes,
    dirs,
    entries,
  });
  fileMap.set('_om_packs/vfs.js', Buffer.from(vfsSource, 'utf8'));

  // Inject <link rel="preload"> for Tier-0 packs and synchronous <script src=".../_om_packs/vfs.js"> FIRST in <head>.
  const htmlBuf = fileMap.get(entryPath);
  if (htmlBuf) {
    let html = htmlBuf.toString('utf8');
    const relVfs = relativePosixFrom(entryPath, '_om_packs/vfs.js');
    const relPacksBase = relativePosixFrom(entryPath, '_om_packs');
    const preloads = packs
      .filter(p => p.tier === 0)
      .map(p => `<link rel="preload" href="${relPacksBase}/${p.name}" as="fetch" crossorigin>`)
      .join('');
    const snippet = `${preloads}<script src="${relVfs}"></script>`;
    if (/<head\b[^>]*>/i.test(html)) {
      html = html.replace(/<head\b[^>]*>/i, match => `${match}\n${snippet}`);
    } else if (/<!doctype[^>]*>/i.test(html)) {
      html = html.replace(/<!doctype[^>]*>/i, match => `${match}\n${snippet}`);
    } else {
      html = `${snippet}\n${html}`;
    }
    fileMap.set(entryPath, Buffer.from(html, 'utf8'));
  }

  const packedOutputBytes = packs.reduce((sum, p) => sum + p.bytes.length, 0) + Buffer.byteLength(vfsSource, 'utf8');
  return {
    packCount: packs.length,
    packedAssetCount: rawPackables.length,
    deduplicatedCount,
    totalPackedFileBytesSaved: Math.max(0, totalPreDedupBytes - packedOutputBytes),
  };
}

/**
 * Optimizes a staged game bundle for OpenDesign Cloud publication:
 * - Prunes dead editor artifacts & unused root covers
 * - Bundles & tree-shakes multi-file ES module entry scripts + merges CSS stylesheets
 * - Minifies JSON, CSS & standalone JS
 * - Transcodes oversized packed PNG/JPEG textures to WebP preserving exact virtual paths
 * - Injects preload / lazy-loading hints
 * - Packs >40-file games into priority-tiered gzipped `.ompack` archives with a synchronous
 *   zero-config VFS runtime (`_om_packs/vfs.js`) so games always publish well under 500 files.
 */
export async function optimizeGamePublishBundle(input: GamePublishOptimizeInput): Promise<GamePublishOptimizeResult> {
  const fileMap = new Map<string, Buffer>();
  for (const item of input.files) {
    fileMap.set(item.file, item.data);
  }
  const mimeOverrides = new Map<string, string>();
  const esbuild = await loadEsbuild();
  const bundleMode: GamePublishBundleMode = input.bundleMode ?? 'default';
  const maxFiles = input.maxFiles ?? MAX_GAME_CLOUD_FILES;
  const vfsThreshold = input.vfsPackThreshold ?? VFS_PACK_FILE_THRESHOLD;

  // Stage 1: Dead/non-runtime artifact pruning
  const unusedCandidates = new Set<string>();
  for (const [relPath, buf] of fileMap.entries()) {
    if (relPath === input.entryPath) continue;
    if (
      DEAD_ARTIFACT_RE.test(relPath)
      || ROOT_DOC_ARTIFACT_RE.test(relPath)
      || ROOT_COVER_RE.test(relPath)
      || (NESTED_STUDIO_COVER_RE.test(relPath) && buf.length >= UNPACKED_RASTER_MIN_BYTES)
    ) {
      unusedCandidates.add(relPath);
    }
  }
  if (unusedCandidates.size > 0) {
    const corpus = buildTextCorpus(fileMap, unusedCandidates);
    const keep = findReferencedPaths(corpus, unusedCandidates);
    for (const candidate of unusedCandidates) {
      if (!keep.has(candidate)) {
        fileMap.delete(candidate);
      }
    }
  }

  // Stage 2: ES module bundling, tree-shaking & code splitting + multi-CSS merge
  const stage2Stats = await bundleEntryModulesAndStyles(input.entryPath, fileMap, esbuild, bundleMode);

  // Stage 3: JSON, CSS & standalone JS minification (and ES2017 lowering when bundleMode === 'es2017')
  const stage3Minified = await minifyTextAssets(input.entryPath, fileMap, esbuild, bundleMode, stage2Stats.skipJsPaths);

  // Decide whether VFS packing will run before running raster compression
  // Xiaohongshu (es2017) forbids .ompack VFS packs and Chrome 61 lacks DecompressionStream.
  const willPackVfs = bundleMode !== 'es2017' && (fileMap.size > vfsThreshold || fileMap.size > maxFiles);
  const pinned = willPackVfs ? collectPinnedAssets(input.entryPath, fileMap) : new Set<string>();

  // Stage 4: Game-local raster compression to WebP (in-place inside VFS, or safe path-rewritten WebP when unpacked)
  const packedRasterCount = willPackVfs
    ? await compressPackedRastersToWebp(fileMap, mimeOverrides, input.entryPath, pinned)
    : await compressUnpackedRastersToWebp(fileMap, input.entryPath);

  // Stage 5: HTML preload & lazy-loading hints
  applyHtmlPerformanceHints(input.entryPath, fileMap);

  // Stage 6: Tiered Lazy-Loaded VFS Asset Packing
  let packCount = 0;
  let packedAssetCount = 0;
  let deduplicatedCount = 0;
  if (willPackVfs) {
    // Check if non-packable pinned files alone would still leave us close to MAX_PUBLISH_FILES;
    // if so, allow non-entry JS files and entry assets into emergency overflow packing as well.
    let unpackedCount = 0;
    for (const relPath of fileMap.keys()) {
      if (isPinnedUnpacked(relPath, input.entryPath, pinned)) unpackedCount += 1;
    }
    const allowOverflowJs = unpackedCount > maxFiles - 40;
    const effectivePinned = allowOverflowJs ? new Set<string>() : pinned;
    const packResult = packAssetsIntoChunks(
      input.entryPath,
      fileMap,
      mimeOverrides,
      effectivePinned,
      MAX_TARGET_PACKS,
      allowOverflowJs,
    );
    packCount = packResult.packCount;
    packedAssetCount = packResult.packedAssetCount;
    deduplicatedCount = packResult.deduplicatedCount;
  }

  const finalFiles: StagedPublishFileInput[] = [...fileMap.entries()]
    .map(([file, data]) => ({ file, data }))
    .sort((a, b) => a.file.localeCompare(b.file));
  const totalBytes = finalFiles.reduce((sum, item) => sum + item.data.length, 0);
  const savedBytes = Math.max(0, input.originalBytes - totalBytes);
  const optimizedRasterCount = (input.optimizedRasterCount ?? 0) + packedRasterCount;
  const totalMediaCount = (input.optimizedGlbCount ?? 0) + optimizedRasterCount;

  const optimization: WebPublishOptimizationSummary = {
    originalFileCount: input.originalFileCount,
    optimizedFileCount: finalFiles.length,
    originalBytes: input.originalBytes,
    optimizedBytes: totalBytes,
    savedBytes,
    packCount,
    packedAssetCount,
    deduplicatedCount,
    treeShakenModules: stage2Stats.treeShakenModules,
    minifiedFiles: stage2Stats.minifiedFiles + stage3Minified,
    optimizedMediaCount: totalMediaCount,
  };

  const advisories: string[] = [];
  if (bundleMode === 'es2017' && !esbuild) {
    advisories.push('esbuild is unavailable; ES2017 module bundling and syntax transpilation could not run.');
  }
  if (input.maxBytes && totalBytes > 15 * 1024 * 1024) {
    advisories.push(`Bundle is ${(totalBytes / (1024 * 1024)).toFixed(2)} MiB; consider downscaling oversized audio or textures for even faster cold starts.`);
  }

  return {
    files: finalFiles,
    totalBytes,
    savedBytes,
    optimizedRasterCount,
    optimization,
    advisories,
  };
}

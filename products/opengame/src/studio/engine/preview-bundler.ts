import { collectSceneScripts, createScriptMerger, versionLargeScript } from './preview-scripts.ts';
import { compactScriptBodies } from './preview-script-bodies.ts';
import { previewInlineBudget } from './preview-sources.ts';
import { isRelativeUrl, withRootPathsRelative } from './preview-root-paths.ts';
import { formatFileVersion } from '../etag.ts';
import { standaloneHtmlSources } from './standalone-html-sources.ts';
import { isPassivePreviewTag, isPreviewDataScript, staticPreviewHtmlSources } from './preview-html-sources.ts';
import { preparePreviewEdits } from './preview-live-edits.ts';
import { bridgeDocumentTags, previewBuildBusyScript } from './preview-bridge.ts';
import { posix } from 'node:path';
import { decodeAuthoredAttribute, scanHtmlOpeningTags } from '@hyperframes/parsers';
import { createHash } from 'node:crypto';
import {
  AFTER_FONTS_SCRIPT_TYPE,
  CSS_URL_RE,
  RUNTIME_BOOTSTRAP_ATTR,
  assignBundledRuntimeCompositionIds,
  assignMediaRenderIds,
  compileTimingAttrs,
  compositionStyle,
  cssStyleMergeKey,
  dedupeFontFaceRules,
  deferScriptsUntilFonts,
  emitMountedModuleScripts,
  emitRootCompositionVariableStyles,
  emitVariablesByCompScript,
  ensureExternalLinkTag,
  extractStandaloneEntryFromIndex,
  headStyleRuns,
  inlineScriptRuns,
  inlineSubCompositions,
  insertBeforeCloseTag,
  insertRuntimeTag,
  isAlwaysAppliedStyle,
  isNonRelativeUrl,
  isTemplateEntry,
  parseHTMLContent,
  parseHostVariableValues,
  prepareFlattenedInnerRoot,
  readDeclaredDefaults,
  stripEmbeddedRuntimeScripts,
  styleElementsFor,
  type CompositionStyle,
} from '@hyperframes/core/compiler';
import {
  escapeInlineScriptSource,
  findStartTags,
  injectTagsAtHeadStart,
  isFullHtmlDocument,
} from '@hyperframes/core/compiler/html-document';
import { preparePreviewFonts } from './preview-font-budget.ts';
import {
  GSAP_BASE_URL_META,
  gsapCdnDist,
  motionPathPluginUrl,
  normalizeGsapBaseUrl,
} from '@hyperframes/core/gsap-cdn';
import {
  STUDIO_PREVIEW_CAPTURE_MODE,
  STUDIO_PREVIEW_ERRORS,
  STUDIO_PREVIEW_LAZY_ATTR,
  STUDIO_PREVIEW_MARK_META,
} from '@hyperframes/core/studio-preview-mark';
import {
  decodeCssEscapes,
  decodeWellFormedEscapes,
  decodedUrlPath,
  encodeUrlPath,
  rewriteAssetPath,
  splitUrlSuffix,
} from '@hyperframes/parsers/asset-paths';
import { ensureHfIds } from '../../../packages/edit-core/hf-ids.ts';
import {
  STUDIO_MANUAL_EDITS_PATH,
  createStudioManualEditsRenderBodyScript,
} from '@hyperframes/studio-server/manual-edits-render-script';
import {
  STUDIO_MOTION_PATH,
  createStudioMotionRenderBodyScript,
} from '@hyperframes/studio-server/studio-motion-render-script';
import { repairCodeExtrudeMaterial } from '../../../shared/registry-material-compat.ts';
import {
  normalizeVirtualPath,
  resolveCompositionReference,
  resolveVirtualPath,
  virtualDirname,
  type VirtualProjectReader,
} from '../virtual-project-store.ts';

const PROJECT_SIGNATURE_META = 'hyperframes-project-signature';
const GSAP_FALLBACK_ATTR = 'data-hf-gsap-fallback';
const CSS_IMPORT_RE = /@import\s+(?:url\(\s*(["']?)([^)"']+)\1\s*\)|(["'])([^"']+)\3)\s*([^;]*);\s*/g;
const CSS_COMMENT_RE = /\/\*[\s\S]*?\*\//g;
const IMPORT_MAP_TYPE = /\btype\s*=\s*["']?importmap["']?(?=[\s/>])/i;

const EARLY_ERRORS_SCRIPT = `<script>(function(){var seen=window.${STUDIO_PREVIEW_ERRORS}=[];addEventListener("error",function(e){seen.push(e.message||String(e))});})();</script>`;

export interface FontCssCachePort {
  getFontCss(hash: string): Promise<string | null>;
  setFontCss(hash: string, css: string, ttlSec?: number): Promise<boolean>;
}

export interface BundlePreviewOptions {
  readonly entryFile?: string;
  /** Origin serving Studio's static bridge, only for a token-enabled document. */
  readonly bridgeOrigin?: string;
  readonly studioOrigin?: string;
  /** Serve large project scripts through the authorized, versioned asset base. */
  readonly cacheProjectScripts?: boolean;
  readonly runtimeUrl?: string;
  readonly apiPrefix?: string;
  readonly baseHref?: string;
  readonly gsapBaseUrl?: string;
  readonly capture?: boolean;
  readonly variables?: Record<string, unknown> | null;
  readonly fontCssCache?: FontCssCachePort;
  readonly onFontFallback?: () => void;
  readonly fetchImpl?: typeof fetch;
  /** Skip network Google Fonts injection (useful for deterministic offline unit tests). */
  readonly skipDeterministicFonts?: boolean;
}

/** The compiler asks for every nested host from the entry's directory. Translate
 * the authored relative path before the host is lifted out of its own file. */
function scopeNestedSources(project: VirtualProjectReader, owner: string, entryDir: string, html: string): string {
  if (!/data-composition-src/i.test(html)) return html;
  const parts: string[] = [];
  let start = 0;
  for (const tag of scanHtmlOpeningTags(html)) {
    const att = tag.attributes.find(attr => attr.name === 'data-composition-src');
    if (att?.kind !== 'value' || !isRelativeUrl(att.value)) continue;
    const target = resolveCompositionReference(project, owner, decodedUrlPath(decodeAuthoredAttribute(att.value)));
    if (!target) continue;
    const scoped = encodeUrlPath(posix.relative('/' + entryDir, '/' + target));
    if (scoped === att.value) continue;
    parts.push(html.slice(start, att.valueStart), scoped);
    start = att.valueEnd;
  }
  return parts.length ? parts.join('') + html.slice(start) : html;
}

function isProjectLocalMediaUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (isRelativeUrl(trimmed)) return true;
  // Same-origin app paths (e.g. /api/projects/:id/preview/..., /motion-api/..., /assets/...),
  // excluding protocol-relative external URLs (`//cdn.example.com/...`).
  return trimmed.startsWith('/') && !trimmed.startsWith('//');
}

function shouldInjectPreviewMediaCrossOrigin(el: Element): boolean {
  if (Array.from(el.attributes).some((attr) => attr.name.toLowerCase() === 'crossorigin')) {
    return false;
  }
  const urls: string[] = [];
  const directSrc = el.getAttribute('src')?.trim();
  if (directSrc) urls.push(directSrc);
  for (const source of Array.from(el.querySelectorAll('source[src]'))) {
    const src = source.getAttribute('src')?.trim();
    if (src) urls.push(src);
  }
  return urls.length > 0 && urls.every((url) => isProjectLocalMediaUrl(url));
}

const CAPTURE_VIDEO_PRESERVED_ATTRS = new Set([
  'id',
  'class',
  'style',
  'width',
  'height',
  'title',
  'alt',
  'role',
  'aria-label',
  'aria-hidden',
  'crossorigin',
]);

/**
 * Lighten hidden `?capture=1` preview documents so offscreen thumbnail iframes:
 * 1. Never stream `<video>`/`<audio>` media bytes (`preload="none"`, no `autoplay`).
 * 2. Replace `<video poster="...">` elements with matching `<img>` tags so SnapDOM
 *    captures the real video poster frame instead of an excluded black hole while
 *    keeping `#id`/`.clip`/`data-*` attributes intact for GSAP animations.
 */
function prepareCaptureMediaElements(root: ParentNode): boolean {
  const ownerDoc =
    'createElement' in root && typeof (root as Document).createElement === 'function'
      ? (root as Document)
      : (root as Element).ownerDocument;
  if (!ownerDoc) return false;
  let changed = false;

  for (const audio of Array.from(root.querySelectorAll('audio'))) {
    if (audio.getAttribute('preload') !== 'none') {
      audio.setAttribute('preload', 'none');
      changed = true;
    }
    if (audio.hasAttribute('autoplay')) {
      audio.removeAttribute('autoplay');
      changed = true;
    }
  }

  for (const video of Array.from(root.querySelectorAll('video'))) {
    const poster = video.getAttribute('poster')?.trim();
    if (poster) {
      const img = ownerDoc.createElement('img');
      img.setAttribute('src', poster);
      img.setAttribute('decoding', 'sync');
      for (const attr of Array.from(video.attributes)) {
        const lower = attr.name.toLowerCase();
        if (CAPTURE_VIDEO_PRESERVED_ATTRS.has(lower) || lower.startsWith('data-')) {
          img.setAttribute(attr.name, attr.value);
        }
      }
      img.setAttribute('data-om-capture-video-poster', '1');
      video.replaceWith(img);
      changed = true;
      continue;
    }
    if (video.getAttribute('preload') !== 'none') {
      video.setAttribute('preload', 'none');
      changed = true;
    }
    if (video.hasAttribute('autoplay')) {
      video.removeAttribute('autoplay');
      changed = true;
    }
  }

  for (const tpl of Array.from(root.querySelectorAll('template'))) {
    const raw = tpl.innerHTML;
    if (!/<(?:audio|video)\b/i.test(raw)) continue;
    const tplDoc = parseHTMLContent(`<!DOCTYPE html><html><head></head><body>${raw}</body></html>`);
    if (prepareCaptureMediaElements(tplDoc.body)) {
      tpl.innerHTML = tplDoc.body.innerHTML;
      changed = true;
    }
  }
  return changed;
}

/**
 * Cloud preview serves project binary assets via same-origin `/api/projects/:id/preview/*`
 * URLs that `302` redirect to cross-origin presigned S3/R2 URLs (with canonical S3 CORS).
 * Without `crossorigin="anonymous"`, Chromium loads redirected media in no-CORS mode, so
 * Web Audio `createMediaElementSource()` permanently outputs silence even though
 * `el.currentSrc` looks same-origin pre-redirect.
 */
function ensurePreviewMediaCrossOrigin(root: ParentNode, includeImages = false): boolean {
  let changed = false;
  const selector = includeImages ? 'audio, video, img' : 'audio, video';
  for (const el of Array.from(root.querySelectorAll(selector))) {
    if (el.tagName === 'IMG' && el.hasAttribute('srcset')) continue;
    if (shouldInjectPreviewMediaCrossOrigin(el)) {
      el.setAttribute('crossorigin', 'anonymous');
      changed = true;
    }
  }
  const tplPattern = includeImages ? /<(?:audio|video|img)\b/i : /<(?:audio|video)\b/i;
  for (const tpl of Array.from(root.querySelectorAll('template'))) {
    const raw = tpl.innerHTML;
    if (!tplPattern.test(raw)) continue;
    const tplDoc = parseHTMLContent(`<!DOCTYPE html><html><head></head><body>${raw}</body></html>`);
    if (ensurePreviewMediaCrossOrigin(tplDoc.body, includeImages)) {
      tpl.innerHTML = tplDoc.body.innerHTML;
      changed = true;
    }
  }
  return changed;
}

function cssAttributeSelector(attr: string, value: string): string {
  const escaped = value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/</g, '\\3c ');
  return `[${attr}="${escaped}"]`;
}

function escapeGsapUrl(url: string): string {
  return url.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

function resolveGsapDistUrl(baseUrl: string): string {
  if (baseUrl.startsWith('/')) {
    return baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  }
  return gsapCdnDist(undefined, baseUrl);
}

function gsapScriptTag(file: string, baseUrl: string): string {
  return `<script src="${escapeGsapUrl(resolveGsapDistUrl(baseUrl) + file)}"></script>`;
}

function resolvePreviewGsapBaseUrl(override?: string): string {
  const configured = override ?? process.env.HYPERFRAMES_GSAP_BASE_URL;
  if (typeof configured === 'string') {
    const trimmed = configured.trim();
    if (trimmed.startsWith('/')) {
      if (
        trimmed.includes('?') ||
        trimmed.includes('#') ||
        trimmed.includes('..') ||
        trimmed.includes('\\') ||
        /[\x00-\x1f]/.test(trimmed)
      ) {
        throw new Error('Root-relative GSAP base URL must not contain query, fragment, or traversal.');
      }
      return trimmed.endsWith('/') ? trimmed : `${trimmed}/`;
    }
  }
  return normalizeGsapBaseUrl(configured);
}

function rebaseCssUrlsVirtual(css: string, cssFileDir: string): string {
  if (!cssFileDir) return css;
  return css.replace(CSS_URL_RE, (full: string, quote: string, urlValue: string) => {
    const decoded = decodeCssEscapes(urlValue);
    if (!decoded || !isRelativeUrl(decoded)) return full;
    const { basePath, suffix } = splitUrlSuffix(decoded);
    if (!basePath) return full;
    const resolved = resolveVirtualPath(cssFileDir, decodeWellFormedEscapes(basePath));
    if (!resolved) return full;
    const rebased = encodeUrlPath(resolved);
    if (rebased === basePath) return full;
    return `url(${quote || ''}${rebased}${suffix}${quote || ''})`;
  });
}

function inlineCssVirtual(
  project: VirtualProjectReader,
  css: string,
  cssFileDir: string,
  activeImports: Set<string>,
  account: (text: string) => void,
): string {
  account(css);
  const comments: string[] = [];
  const stripped = css.replace(CSS_COMMENT_RE, (match) => {
    const idx = comments.length;
    comments.push(match);
    return `/*__hf_c${idx}__*/`;
  });

  const importPlaceholders: string[] = [];
  const withPlaceholders = stripped.replace(
    CSS_IMPORT_RE,
    (full: string, _q1: string, urlPath: string | undefined, _q2: string, barePath: string | undefined, mediaQuery: string) => {
      const importPath = urlPath ?? barePath;
      if (!importPath || !isRelativeUrl(importPath)) return full;
      const resolved = resolveVirtualPath(cssFileDir, decodedUrlPath(importPath));
      if (!resolved) return full;
      if (activeImports.has(resolved)) return '';
      const importedContent = project.readText(resolved);
      if (importedContent === null) return full;
      activeImports.add(resolved);
      const inlined = inlineCssVirtual(project, importedContent, virtualDirname(resolved), activeImports, account);
      activeImports.delete(resolved);
      const trimmedMedia = (mediaQuery || '').trim();
      const block = trimmedMedia ? `@media ${trimmedMedia} {\n${inlined}\n}\n` : `${inlined}\n`;
      const idx = importPlaceholders.length;
      importPlaceholders.push(block);
      return `/*__hf_import_${idx}__*/`;
    },
  );

  let rebased = rebaseCssUrlsVirtual(withPlaceholders, cssFileDir);
  for (let i = 0; i < comments.length; i++) {
    rebased = rebased.replace(`/*__hf_c${i}__*/`, comments[i]);
  }
  for (let i = 0; i < importPlaceholders.length; i++) {
    rebased = rebased.replace(`/*__hf_import_${i}__*/`, importPlaceholders[i]);
  }
  return rebased;
}

function joinCssHoistingImports(sheets: readonly string[]): string {
  const imports = new Set<string>();
  const parts: string[] = [];
  for (const sheet of sheets) {
    const rest = sheet.trim().replace(CSS_IMPORT_RE, (match) => {
      imports.add(match.trim());
      return '';
    });
    if (rest.trim()) parts.push(rest.trim());
  }
  return [...imports, ...parts].join('\n\n').trim();
}

// Font preparation reads inline @font-face declarations. Keep their URLs relative
// to the originating stylesheet when moving them into the preview document.
function inlineLocalStylesheets(
  document: Document, project: VirtualProjectReader, sourceDir: string, account: (text: string) => void,
): boolean {
  let changed = false;
  for (const el of document.querySelectorAll('link[rel="stylesheet"]')) {
    const href = el.getAttribute('href');
    if (!href || !isRelativeUrl(href) || cssStyleMergeKey(el) === undefined) continue;
    if (el.hasAttribute('disabled') || el.getAttribute('integrity')?.trim()) continue;
    const cssPath = resolveVirtualPath(sourceDir, decodedUrlPath(href));
    if (!cssPath) continue;
    const css = project.readText(cssPath);
    if (css === null) continue;
    const style = document.createElement('style');
    for (const name of ['media', 'title']) {
      const val = el.getAttribute(name);
      if (val !== null) style.setAttribute(name, val);
    }
    style.textContent = inlineCssVirtual(project, css, virtualDirname(cssPath), new Set([cssPath]), account);
    el.replaceWith(style);
    changed = true;
  }
  return changed;
}

function withRootImportMap(html: string, base: string): string {
  const ours: Record<string, string> = { '/': base, [base]: base };
  let own: { start: number; end: number; json: string } | null = null;
  for (const at of findStartTags(html, 'script')) {
    const open = /^<script\b[^>]*>/i.exec(html.slice(at));
    if (!open || !IMPORT_MAP_TYPE.test(open[0])) continue;
    const start = at + open[0].length;
    const end = html.toLowerCase().indexOf('</script', start);
    if (end !== -1) {
      own = { start, end, json: html.slice(start, end) };
      break;
    }
  }
  if (!own) {
    return injectTagsAtHeadStart(
      html,
      `<script type="importmap">${JSON.stringify({ imports: ours })}</script>`,
    );
  }
  try {
    const map = JSON.parse(own.json) as {
      imports?: Record<string, string>;
      scopes?: Record<string, Record<string, string>>;
      [k: string]: unknown;
    };
    if (!map || typeof map !== 'object') return html;
    const under = (p: string) => (p.startsWith('/') && !p.startsWith(base) ? `${base}${p.slice(1)}` : p);
    const moved = (entries: Record<string, string> = {}) =>
      Object.fromEntries(Object.entries(entries).map(([k, v]) => [k, under(String(v))]));
    const merged: Record<string, unknown> = { ...map, imports: { ...ours, ...moved(map.imports) } };
    if (map.scopes) {
      merged.scopes = Object.fromEntries(
        Object.entries(map.scopes).map(([scope, entries]) => [under(scope), moved(entries)]),
      );
    }
    return html.slice(0, own.start) + JSON.stringify(merged) + html.slice(own.end);
  } catch {
    return html;
  }
}

function withPreviewBase(html: string, baseHref: string, apiPrefix = ''): string {
  const mapped = withRootImportMap(withRootPathsRelative(html, baseHref, apiPrefix), baseHref);
  const doc = parseHTMLContent(mapped);
  const base = doc.querySelector('base[href]');
  if (!base) return injectTagsAtHeadStart(mapped, `<base href="${baseHref}">`);
  const href = base.getAttribute('href') ?? '';
  if (/^https?:\/\//i.test(baseHref) && !isNonRelativeUrl(href)) {
    base.setAttribute('href', new URL(href, baseHref).href);
    return doc.toString();
  }
  return mapped;
}

function lazyPreviewImages(html: string): string {
  if (!/<!doctype|<html[\s>]/i.test(html)) return html;
  const doc = parseHTMLContent(html);
  const images = [...doc.querySelectorAll('img')];
  const tags = findStartTags(html, 'img');
  if (tags.length !== images.length) return html;

  const startsAfterZero = (el: Element): boolean => {
    for (let node: Element | null = el; node; node = node.parentElement) {
      if (Number(node.getAttribute('data-start')) > 0) return true;
    }
    return false;
  };

  const parts: string[] = [];
  let from = 0;
  images.forEach((img, index) => {
    const hasLoading = Array.from(img.attributes).some((attr) => attr.name.toLowerCase() === 'loading');
    if (hasLoading || !startsAfterZero(img)) return;
    const at = (tags[index] ?? 0) + 4;
    parts.push(html.slice(from, at), ` loading="lazy" ${STUDIO_PREVIEW_LAZY_ATTR}`);
    from = at;
  });
  parts.push(html.slice(from));
  return parts.join('');
}

function injectProjectSignature(html: string, signature: string): string {
  const tag = `<meta name="${PROJECT_SIGNATURE_META}" content="${signature}">`;
  if (html.includes(`name="${PROJECT_SIGNATURE_META}"`)) {
    return html.replace(
      new RegExp(`<meta\\s+name=["']${PROJECT_SIGNATURE_META}["'][^>]*>`, 'i'),
      tag,
    );
  }
  return insertBeforeCloseTag(html, 'head', `${tag}\n`) ?? `${tag}\n${html}`;
}

function injectPreviewVariables(html: string, values: Record<string, unknown>): string {
  const json = JSON.stringify(values).replace(/</g, '\\u003c');
  const tag = `<script data-hf-preview-variables>window.__hfVariables=${json};</script>`;
  for (const pattern of [/<head/i, /<html/i, /^\s*<!doctype/i]) {
    const match = pattern.exec(html);
    if (match) {
      const end = html.indexOf('>', match.index + match[0].length);
      if (end < 0) continue;
      const at = end + 1;
      return html.slice(0, at) + tag + html.slice(at);
    }
  }
  return tag + html;
}

// Avoid two full lower-case copies when neither HTML delimiter is present.
function escapePreviewScript(source: string) {
  return /<\/script|<!--/i.test(source) ? escapeInlineScriptSource(source) : source;
}

function htmlHasGsapCore(html: string): boolean {
  return /<script\b[^>]*src=["'][^"']*gsap(?:\.min)?\.js/i.test(html) || /\bwindow\.gsap\b/.test(html);
}

function htmlHasCustomEase(html: string): boolean {
  return /<script\b[^>]*src=["'][^"']*CustomEase/i.test(html) || /\bwindow\.CustomEase\b/.test(html);
}

function htmlUsesMotionPath(html: string): boolean {
  return /motionPath\s*[:{]/.test(html);
}

function htmlHasMotionPathPlugin(html: string): boolean {
  return /<script\b[^>]*src=["'][^"']*MotionPathPlugin/i.test(html) || /\bwindow\.MotionPathPlugin\b/.test(html);
}

function gsapCdnFallbackScript(baseUrl: string): string {
  return `<script ${GSAP_FALLBACK_ATTR}>(function(){var cdnBase=${JSON.stringify(resolveGsapDistUrl(baseUrl)).replace(/</g, '\\u003c')};var loaded={};function loadFallback(file){if(loaded[file])return loaded[file];return loaded[file]=new Promise(function(ok,fail){var s=document.createElement("script");s.src=cdnBase+file;s.hfGsapFallback=true;s.onload=ok;s.onerror=fail;document.head.appendChild(s);});}document.addEventListener("error",function(e){var t=e.target;if(!t||t.tagName!=="SCRIPT"||!t.src||t.hfGsapFallback)return;var m=t.src.match(/gsap[^/]*\\/dist\\/(.+\\.js)/);if(m)loadFallback(m[1]).catch(function(){});},true);})();</script>`;
}

function injectGsapCdnFallback(html: string, baseUrl: string): string {
  if (html.includes(GSAP_FALLBACK_ATTR)) return html;
  const script = gsapCdnFallbackScript(baseUrl);
  if (html.includes('<head>')) return html.replace('<head>', `<head>${script}`);
  return injectTagsAtHeadStart(html, script);
}

function injectMotionPathPluginIfNeeded(html: string, baseUrl: string, scripts: ReturnType<typeof compactScriptBodies>): string {
  if (!htmlUsesMotionPath(html) && !scripts.some(htmlUsesMotionPath)) return html;
  if (htmlHasMotionPathPlugin(html) || scripts.some(htmlHasMotionPathPlugin)) return html;
  const pluginUrl = baseUrl.startsWith('/')
    ? `${resolveGsapDistUrl(baseUrl)}MotionPathPlugin.min.js`
    : motionPathPluginUrl(undefined, baseUrl);
  const tag = `<script src="${escapeGsapUrl(pluginUrl)}"></script>`;
  return insertBeforeCloseTag(html, 'head', `${tag}\n`) ?? `${tag}\n${html}`;
}

function injectBodyScript(html: string, scriptBody: string, deferred = true): string {
  const safe = scriptBody.replace(/<\/script/gi, '<\\/script');
  const tag = deferred
    ? `<script type="${AFTER_FONTS_SCRIPT_TYPE}">${safe}</script>`
    : `<script>${safe}</script>`;
  return insertBeforeCloseTag(html, 'body', `${tag}\n`) ?? `${html}\n${tag}`;
}

export function createPreviewBuildBusyHtml(projectId: string, retryAfterSeconds: number, studioOrigin?: string): string {
  return injectBodyScript('<!doctype html><html><body>Preview builders are busy.</body></html>',
    previewBuildBusyScript(projectId, retryAfterSeconds, studioOrigin), false);
}

/**
 * Create a Redis-cached Google Fonts `fetchImpl` so `injectDeterministicFontFaces` runs with
 * `allowSystemFontCapture: false`. The font library still caches downloaded woff2 files on local disk;
 * the API bounds that cache in `src/observability/scratch-disk.ts`.
 */
export function createCachedFontFetch(
  fontCssCache?: FontCssCachePort,
  baseFetch: typeof fetch = fetch,
): typeof fetch {
  return async (input, init) => {
    const url = input instanceof Request ? input.url : String(input);
    let parsed: URL | null = null;
    try {
      parsed = new URL(url);
    } catch {
      parsed = null;
    }

    if (fontCssCache && parsed && parsed.origin === 'https://fonts.googleapis.com' && parsed.pathname === '/css2') {
      const headers = new Headers(input instanceof Request ? input.headers : undefined);
      new Headers(init?.headers).forEach((value, key) => headers.set(key, value));
      const ua = headers.get('user-agent') ?? '';
      const cacheHash = createHash('sha256').update(`${url}\n${ua}`).digest('hex').slice(0, 48);
      try {
        const cached = await fontCssCache.getFontCss(cacheHash);
        if (cached !== null) {
          return new Response(cached, {
            status: 200,
            headers: { 'Content-Type': 'text/css; charset=utf-8' },
          });
        }
      } catch {
        // Cache read failure falls through cleanly to upstream fetch.
      }
      const response = await baseFetch(input, init);
      if (response.ok) {
        const body = await response.text();
        if (/@font-face\s*\{/i.test(body)) {
          void fontCssCache.setFontCss(cacheHash, body, 86_400).catch(() => {});
        }
        return new Response(body, {
          status: response.status,
          headers: { 'Content-Type': response.headers.get('content-type') ?? 'text/css; charset=utf-8' },
        });
      }
      return response;
    }

    return baseFetch(input, init);
  };
}

async function applyDeterministicFonts(html: string, options: BundlePreviewOptions): Promise<{ html: string; tags?: string }> {
  if (options.skipDeterministicFonts) return { html };
  const fetchImpl = createCachedFontFetch(options.fontCssCache, options.fetchImpl);
  return preparePreviewFonts(html, fetchImpl, Boolean(options.capture), options.onFontFallback);
}

// User code can sample timing once at startup. Rebinding the runtime alone cannot replay its effects.
function hasOnlyDeclarativeMarkup(doc: Document, runtimeUrl: string, includeFormatting = false): boolean {
  const runtime = Array.from(doc.querySelectorAll('script')).find(el => el.hasAttribute(RUNTIME_BOOTSTRAP_ATTR) &&
    el.getAttribute('src') === runtimeUrl && !el.textContent?.trim());
  if (!runtime) return false;
  return ![...doc.querySelectorAll('*')].some(el =>
    (el !== runtime && el.localName !== 'canvas' && !isPassivePreviewTag(el.localName, includeFormatting) && !isPreviewDataScript(el)) ||
    el.hasAttribute('http-equiv') ||
    el.getAttributeNames().some(name => name.toLowerCase().startsWith('on')));
}

// Inspect the assembled tree, not the parked DOM: a repeated mount or a nested
// dependency cannot participate in the sibling-paint fast path.
function independentSceneFiles(doc: Document, mounted: ReadonlySet<string>): string[] | undefined {
  const leaves = new Map<string, boolean>();
  for (const host of doc.querySelectorAll('[data-composition-file]')) {
    const path = host.getAttribute('data-composition-file')!;
    leaves.set(path, !leaves.has(path) && mounted.has(path) && !host.parentElement?.closest('[data-composition-file]') &&
      !host.querySelector('[data-composition-file],[data-composition-src]'));
  }
  const files = [...leaves].filter(([, leaf]) => leaf).map(([path]) => path);
  return files.length > 1 ? files : undefined;
}

function applyStudioPreviewAugmentations(
  html: string,
  project: VirtualProjectReader,
  activeCompositionPath: string,
  edits: NonNullable<Awaited<ReturnType<typeof preparePreviewEdits>>>,
  options: { capture: boolean; gsapBaseUrl: string; scripts: ReturnType<typeof compactScriptBodies>; standalone?: boolean; bridgeOrigin?: string; studioOrigin?: string; canRebindTiming?: boolean; declarativePlacement?: boolean; smallMountedSources?: string[]; independentSceneFiles?: () => string[] | undefined; htmlSources?: string[]; variables?: Record<string, unknown> | null },
): string {
  const { motionManifest, manualEditsManifest, authoredLayout, reviewed } = edits;
  let out = repairCodeExtrudeMaterial(html);
  let bridgeScript: string | undefined;

  // 1. Studio preview marker + early error capture + lazy images
  out = options.capture
    ? injectTagsAtHeadStart(
        out,
        `<meta name="${STUDIO_PREVIEW_MARK_META}" content="${STUDIO_PREVIEW_CAPTURE_MODE}">` +
          `<script>(function(){var o=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(t,a){if(t==='webgl'||t==='webgl2'||t==='experimental-webgl'){a=Object.assign({},a||{},{preserveDrawingBuffer:true});}return o.call(this,t,a);};})();</script>`,
      )
    : injectTagsAtHeadStart(
        lazyPreviewImages(out),
        `<meta name="${STUDIO_PREVIEW_MARK_META}">${EARLY_ERRORS_SCRIPT}`,
      );

  // The document owns the project data. The same bridge code can be reused
  // across revisions, token renewals, nested compositions and other projects.
  const versions = () => Object.fromEntries(project.listFiles().filter(file => /\.html?$/i.test(file.path))
    .map(file => [file.path, file.blobScope === 'patch' ? formatFileVersion(file.blobScope, file.sha256) : file.sha256]));
  if (options.bridgeOrigin) {
    let liveEdits;
    let independentSceneFiles;
    if (authoredLayout && !options.canRebindTiming) {
      liveEdits = options.declarativePlacement ? { ...reviewed, position: true as const, cssLayoutOffset: true as const } : reviewed;
      if (reviewed?.position || (options.htmlSources && options.declarativePlacement)) independentSceneFiles = options.independentSceneFiles?.();
    }
    const tags = bridgeDocumentTags(options.bridgeOrigin, project.projectId, activeCompositionPath, versions(), {
      studioOrigin: options.studioOrigin, canRebindTiming: options.canRebindTiming, htmlSources: options.htmlSources, liveEdits,
      smallMountedSources: authoredLayout ? options.smallMountedSources : undefined,
      independentSceneFiles,
    });
    const snapdomPreload = options.capture
      ? `<link rel="preload" as="script" href="${new URL('/api/vendor/snapdom.js', options.bridgeOrigin).href}">`
      : '';
    out = injectTagsAtHeadStart(out, `${tags.preload}${snapdomPreload}`);
    bridgeScript = tags.script;
  } else if (!options.capture) {
    // Pin same-origin edits to the source that was actually used to construct this document.
    const data = JSON.stringify({ projectId: project.projectId, sourceVersions: versions() }).replace(/</g, '\\u003c');
    out = injectTagsAtHeadStart(out, `<script type="application/json" data-openmotion-source-versions>${data}</script>`);
  }

  const { scripts } = options;

  // 3. GSAP base URL meta + project signature meta + CDN fallback
  out = injectTagsAtHeadStart(
    out,
    `<meta name="${GSAP_BASE_URL_META}" content="${escapeGsapUrl(options.gsapBaseUrl)}">`,
  );
  out = injectProjectSignature(out, project.revision);
  if (!scripts.some(source => source.includes(GSAP_FALLBACK_ATTR))) out = injectGsapCdnFallback(out, options.gsapBaseUrl);

  // 4. Studio motion manifest (.hyperframes/studio-motion.json)
  if (motionManifest.trim()) {
    const motionScript = createStudioMotionRenderBodyScript(motionManifest, {
      activeCompositionPath,
    });
    if (motionScript) {
      if (!htmlHasGsapCore(out) && !scripts.some(htmlHasGsapCore)) {
        out =
          insertBeforeCloseTag(out, 'head', `${gsapScriptTag('gsap.min.js', options.gsapBaseUrl)}\n`) ??
          `${gsapScriptTag('gsap.min.js', options.gsapBaseUrl)}\n${out}`;
      }
      try {
        const parsed = JSON.parse(motionManifest) as { motions?: Array<{ customEase?: unknown }> };
        const hasCustomEase = Array.isArray(parsed.motions) && parsed.motions.some((m) => Boolean(m?.customEase));
        if (hasCustomEase && !htmlHasCustomEase(out) && !scripts.some(htmlHasCustomEase)) {
          out =
            insertBeforeCloseTag(out, 'head', `${gsapScriptTag('CustomEase.min.js', options.gsapBaseUrl)}\n`) ?? out;
        }
      } catch {
        // Ignore malformed motion manifest JSON.
      }
      out = injectBodyScript(out, motionScript, true);
    }
  }

  // 5. Studio manual edits manifest (.hyperframes/studio-manual-edits.json)
  if (manualEditsManifest.trim()) {
    const manualEditsScript = createStudioManualEditsRenderBodyScript(manualEditsManifest, {
      activeCompositionPath,
    });
    if (manualEditsScript) {
      out = injectBodyScript(out, manualEditsScript, true);
    }
  }

  // 6. MotionPath plugin auto-injection when needed
  out = injectMotionPathPluginIfNeeded(out, options.gsapBaseUrl, scripts);

  // 7. Preview variable overrides
  if (options.variables && Object.keys(options.variables).length > 0) {
    out = injectPreviewVariables(out, options.variables);
  }

  // The preload pins the bridge implementation. Its per-file version receipts
  // change after a scene edit without changing the shared film.
  if (!options.standalone) out = scripts.manifest(out, `meta[name="${PROJECT_SIGNATURE_META}"]`);
  return bridgeScript ? insertBeforeCloseTag(out, 'body', bridgeScript) ?? out + bridgeScript : out;
}

/**
 * Pure in-memory equivalent of `@hyperframes/core`'s `bundleToSingleHtml` + Studio preview
 * augmentations. Performs ZERO local filesystem reads or writes.
 */
export async function bundlePreviewInMemory(
  project: VirtualProjectReader,
  options: BundlePreviewOptions = {},
): Promise<string | null> {
  const entryFile = normalizeVirtualPath(options.entryFile ?? 'index.html');
  const rawEntry = project.readText(entryFile);
  if (rawEntry === null) return null;

  const runtimeUrl = options.runtimeUrl ?? '/api/runtime.js';
  const baseHref = options.baseHref ?? `/api/projects/${encodeURIComponent(project.projectId)}/preview/`;
  const gsapBaseUrl = resolvePreviewGsapBaseUrl(options.gsapBaseUrl);

  // If entry is a <template> sub-composition, mount it inside index.html shell if present.
  let entryHtml = rawEntry;
  let sourceDir = virtualDirname(entryFile);
  if (isTemplateEntry(rawEntry) && entryFile !== 'index.html') {
    const indexHtml = project.readText('index.html');
    if (indexHtml !== null) {
      const shell = extractStandaloneEntryFromIndex(indexHtml, entryFile, rawEntry);
      if (shell) {
        entryHtml = shell;
        sourceDir = '';
      }
    }
  }

  const account = previewInlineBudget();
  account(entryHtml);
  // Stamp deterministic data-hf-id attributes in memory, then compile timing attributes purely in memory.
  const stampedHtml = ensureHfIds(entryHtml);
  const compiledResult = compileTimingAttrs(stampedHtml);
  const compiledHtml = compiledResult.html;

  // Replace any embedded runtime script with the placeholder tag pointing to `/api/runtime.js`.
  const sanitized = stripEmbeddedRuntimeScripts(compiledHtml);
  const runtimeTag = `<script ${RUNTIME_BOOTSTRAP_ATTR}="1" src="${runtimeUrl}"></script>`;
  const withRuntime = insertRuntimeTag(sanitized, runtimeTag);

  const document = parseHTMLContent(withRuntime);
  const canRebindTiming = Boolean(options.bridgeOrigin && !options.capture && entryFile === 'index.html' &&
    !Object.keys(options.variables ?? {}).length &&
    !project.exists(STUDIO_MOTION_PATH) && !project.exists(STUDIO_MANUAL_EDITS_PATH) &&
    !document.querySelector('[data-composition-src]') && hasOnlyDeclarativeMarkup(document, runtimeUrl));

  const htmlSources = options.bridgeOrigin && !options.capture && entryFile === 'index.html' &&
    !Object.keys(options.variables ?? {}).length && !project.exists(STUDIO_MOTION_PATH) && !project.exists(STUDIO_MANUAL_EDITS_PATH)
    ? staticPreviewHtmlSources(entryFile, document, runtimeUrl) : undefined;

  inlineLocalStylesheets(document, project, sourceDir, account);

  // Inline sub-compositions using pure `@hyperframes/core/compiler` virtual callbacks.
  const trackedHosts = Array.from(document.querySelectorAll('[data-composition-src], [data-composition-id]')).filter(
    (host) => {
      if (host.hasAttribute('data-composition-src')) return true;
      const id = (host.getAttribute('data-hf-original-composition-id') || host.getAttribute('data-composition-id') || '').trim();
      return Boolean(id && document.getElementById(`${id}-template`));
    },
  );
  const hostIdentityMap = assignBundledRuntimeCompositionIds(trackedHosts);
  const subCompHosts = trackedHosts.filter((host) => host.hasAttribute('data-composition-src'));

  // Nested mounts already use paths relative to the preview entry. Use the same
  // spelling at the top level so aliases such as "./scene.html" share an ancestry key.
  for (const host of subCompHosts) {
    const path = host.getAttribute('data-composition-src')!;
    if (!isRelativeUrl(path)) continue;
    const resolved = resolveVirtualPath(sourceDir, decodedUrlPath(path));
    if (resolved) host.setAttribute('data-composition-src', encodeUrlPath(posix.relative('/' + sourceDir, '/' + resolved)));
  }
  const circularSources = new Set<string>();
  const rootSource = entryHtml === rawEntry ? entryFile : 'index.html';
  let allCompositionsResolved = true;
  const smallMountedSources = new Set<string>();
  const subCompResult = inlineSubCompositions(document, subCompHosts, {
    resolveHtml: (srcPath) => {
      if (!isRelativeUrl(srcPath)) return null;
      const resolved = resolveVirtualPath(sourceDir, decodedUrlPath(srcPath));
      if (!resolved) return null;
      if (resolved === rootSource) {
        circularSources.add(srcPath);
        return null;
      }
      htmlSources?.add(resolved);
      const html = project.readText(resolved);
      if (options.bridgeOrigin && !options.capture && html !== null) smallMountedSources.add(resolved);
      return html === null ? null : scopeNestedSources(project, resolved, sourceDir, ensureHfIds(html));
    },
    parseHtml: html => {
      const doc = parseHTMLContent(html);
      htmlSources?.inspect(doc);
      return doc;
    },
    hostIdentityMap,
    rewriteInlineStyles: true,
    assetExists: (assetPath) => {
      const resolved = resolveVirtualPath(sourceDir, decodedUrlPath(assetPath));
      return resolved !== null && project.exists(resolved);
    },
    flattenInnerRoot: root => {
      const mounted = prepareFlattenedInnerRoot(root);
      account(mounted.outerHTML);
      return mounted;
    },
    tagScenes: true,
    readProjectScript: (scriptPath) => {
      if (!isRelativeUrl(scriptPath)) return null;
      const resolved = resolveVirtualPath(sourceDir, decodedUrlPath(scriptPath));
      return resolved ? project.readText(resolved) : null;
    },
    readVariableDefaults: readDeclaredDefaults,
    parseHostVariables: parseHostVariableValues,
    buildScopeSelector: (compId) => cssAttributeSelector('data-composition-id', compId),
    scriptErrorLabel: '[HyperFrames] composition script error:',
    onMissingComposition: (path, reason) => {
      allCompositionsResolved = false;
      htmlSources?.markUnknown();
      if (reason === 'circular composition reference') circularSources.add(path);
    },
  });

  // The compiler leaves skipped hosts in place. Only disable a repeated mount in this
  // preview copy; sibling instances and the editable project source stay intact.
  if (circularSources.size) {
    for (const host of document.querySelectorAll('[data-composition-src]')) {
      const path = host.getAttribute('data-composition-src')!;
      if (!circularSources.has(path)) continue;
      const repeatsRoot = resolveVirtualPath(sourceDir, decodedUrlPath(path)) === rootSource;
      if (repeatsRoot || host.parentElement?.closest(cssAttributeSelector('data-composition-file', path))) host.removeAttribute('data-composition-src');
    }
  }

  // Inline local classic <script src="..."> scripts from VirtualProjectReader.
  for (const el of [...document.querySelectorAll('script[src]')]) {
    const src = el.getAttribute('src');
    if (!src || !isRelativeUrl(src)) continue;
    if ((el.getAttribute('type') || '').trim().toLowerCase() === 'module') continue;
    if (el.getAttribute('integrity')?.trim()) continue;
    const jsPath = resolveVirtualPath(sourceDir, decodedUrlPath(src));
    if (!jsPath) continue;
    if (options.cacheProjectScripts && versionLargeScript(el, project, jsPath, baseHref)) continue;
    const js = project.readText(jsPath);
    if (js === null) continue;
    account(js);
    el.removeAttribute('src');
    el.textContent = escapePreviewScript(js);
  }

  for (const link of subCompResult.externalLinks) {
    ensureExternalLinkTag(document, link);
  }

  const scriptRuns = collectSceneScripts(document, subCompResult.scriptItems, {
    sourceDir, project, account,
  });

  const edits = await preparePreviewEdits(project, options, canRebindTiming);
  if (!edits) return null;
  emitVariablesByCompScript(document, subCompResult.variablesByComp);

  const compStyles: CompositionStyle[] = subCompResult.styles;
  if (compStyles.length > 0) {
    for (const styleEl of styleElementsFor(document, compStyles, joinCssHoistingImports)) {
      document.head.appendChild(styleEl);
    }
  }

  const mergeScripts = createScriptMerger();
  for (const { scene, chunks } of scriptRuns) {
    const joined = await mergeScripts(chunks);
    const pieces = joined === null ? chunks : [joined];
    for (const piece of pieces) {
      const script = document.createElement('script');
      if (scene) script.setAttribute('data-hf-scene', scene);
      script.textContent = escapePreviewScript(piece);
      document.body.appendChild(script);
    }
  }

  emitMountedModuleScripts(document, subCompResult.importMaps, subCompResult.moduleScripts);
  emitRootCompositionVariableStyles(document, subCompResult.variablesByComp);
  // A composition tree can be CSS-only even though rebinding the root timeline is unsupported.
  const declarativePlacement = Boolean(htmlSources && !canRebindTiming && allCompositionsResolved &&
    hasOnlyDeclarativeMarkup(document, runtimeUrl, true));

  // Coalesce head styles & dedupe @font-face rules
  const allHeadStyles = [...document.querySelectorAll('head style')];
  for (const run of allHeadStyles.length > 1 ? headStyleRuns(allHeadStyles, () => false) : []) {
    const merged = joinCssHoistingImports(run.map((el) => el.textContent || ''));
    if (!merged) continue;
    run[0].textContent = merged;
    for (const el of run.slice(1)) el.remove();
  }

  // Coalesce inline body scripts safely
  const isPinned = (el: Element) => el.hasAttribute(RUNTIME_BOOTSTRAP_ATTR) || el.hasAttribute('data-hf-scene');
  for (const { members, anchor } of inlineScriptRuns([...document.querySelectorAll('body script')], isPinned)) {
    const mergedJs = await mergeScripts(members.map((el) => el.textContent || ''));
    if (!mergedJs) continue;
    for (const el of members) el.remove();
    const inlineScript = document.createElement('script');
    inlineScript.textContent = escapePreviewScript(mergedJs);
    if (anchor) anchor.before(inlineScript);
    else document.body.appendChild(inlineScript);
  }

  // Defer user scripts until fonts are ready
  deferScriptsUntilFonts(document, (el) => el.hasAttribute(RUNTIME_BOOTSTRAP_ATTR));

  // Subpixel text-rendering parity rule
  if (document.head && !document.querySelector('style[data-hyperframes-text-rendering]')) {
    const trStyle = document.createElement('style');
    trStyle.setAttribute('data-hyperframes-text-rendering', 'true');
    trStyle.textContent = 'html,body,*{text-rendering:geometricPrecision}';
    document.head.insertBefore(trStyle, document.head.firstChild);
  }

  // Dedupe @font-face rules
  const liveStyles = [...document.querySelectorAll('style')].filter((el) => isAlwaysAppliedStyle(el));
  const deduped = dedupeFontFaceRules(liveStyles.map((el) => el.textContent || ''));
  liveStyles.forEach((el, index) => {
    el.textContent = deduped[index] ?? '';
  });

  // Assign deterministic media render IDs and opt project-local media into CORS for S3 302 redirects
  assignMediaRenderIds(document);
  if (options.capture) {
    prepareCaptureMediaElements(document);
  }
  ensurePreviewMediaCrossOrigin(document, Boolean(options.capture));

  const scripts = compactScriptBodies(document, baseHref, options.apiPrefix);
  let html = document.toString();
  html = withPreviewBase(html, baseHref, options.apiPrefix);
  const fonts = await applyDeterministicFonts(html, options);
  html = ensureHfIds(fonts.html);
  html = applyStudioPreviewAugmentations(html, project, entryFile, edits, {
    capture: Boolean(options.capture),
    gsapBaseUrl,
    variables: options.variables,
    bridgeOrigin: options.bridgeOrigin,
    studioOrigin: options.studioOrigin,
    canRebindTiming,
    declarativePlacement,
    smallMountedSources: [...smallMountedSources],
    independentSceneFiles: allCompositionsResolved && smallMountedSources.size > 1 ? () => independentSceneFiles(document, smallMountedSources) : undefined,
    scripts,
    htmlSources: htmlSources?.paths(),
  });
  if (fonts.tags) html = insertBeforeCloseTag(html, 'head', fonts.tags) ?? html;
  return scripts.restore(html);
}

function rewriteSubCompDomPaths(doc: Document, compPath: string, project: VirtualProjectReader): void {
  const exists = (candidate: string) => project.exists(candidate);
  for (const el of [...doc.querySelectorAll('[src], [href], [poster]')]) {
    for (const attr of ['src', 'href', 'poster']) {
      const value = el.getAttribute(attr);
      if (!value || !isRelativeUrl(value)) continue;
      el.setAttribute(attr, rewriteAssetPath(compPath, value, exists));
    }
  }
  for (const styleEl of [...doc.querySelectorAll('style')]) {
    styleEl.textContent = rebaseCssUrlsVirtual(styleEl.textContent || '', virtualDirname(compPath));
  }
}

/**
 * Pure in-memory standalone sub-composition HTML builder for `GET /api/projects/:id/preview/comp/*`.
 */
export async function buildSubCompositionHtmlInMemory(
  project: VirtualProjectReader,
  compPathInput: string,
  options: BundlePreviewOptions = {},
): Promise<string | null> {
  const compPath = normalizeVirtualPath(compPathInput);
  const rawComp = project.readText(compPath);
  if (rawComp === null) return null;

  const runtimeUrl = options.runtimeUrl ?? '/api/runtime.js';
  const baseHref = options.baseHref ?? `/api/projects/${encodeURIComponent(project.projectId)}/preview/`;
  const gsapBaseUrl = resolvePreviewGsapBaseUrl(options.gsapBaseUrl);
  const stamped = ensureHfIds(rawComp);

  let compHeadContent = '';
  let rewrittenContent = stamped;
  let htmlAttrs = '';
  let bodyAttrs = '';

  const templateMatch = /<template\b[^>]*>([\s\S]*?)<\/template>/i.exec(stamped);
  if (templateMatch) {
    const innerDoc = parseHTMLContent(`<!DOCTYPE html><html><head></head><body>${templateMatch[1]}</body></html>`);
    rewriteSubCompDomPaths(innerDoc, compPath, project);
    const tplIdMatch = /<template\b[^>]*\bid=["']([^"']+)-template["']/i.exec(stamped);
    const compRoot = innerDoc.body.querySelector('[data-composition-id]');
    if (tplIdMatch && !compRoot && innerDoc.body.firstElementChild) {
      innerDoc.body.firstElementChild.setAttribute('data-composition-id', tplIdMatch[1]);
    }
    rewrittenContent = innerDoc.body.innerHTML || templateMatch[1];
  } else if (isFullHtmlDocument(stamped)) {
    const fullDoc = parseHTMLContent(stamped);
    rewriteSubCompDomPaths(fullDoc, compPath, project);
    compHeadContent = fullDoc.head?.innerHTML ?? '';
    rewrittenContent = fullDoc.body?.innerHTML ?? '';
    htmlAttrs = Array.from(fullDoc.documentElement?.attributes ?? [])
      .map((a) => `${a.name}="${a.value.replace(/"/g, '&quot;')}"`)
      .join(' ');
    bodyAttrs = Array.from(fullDoc.body?.attributes ?? [])
      .map((a) => `${a.name}="${a.value.replace(/"/g, '&quot;')}"`)
      .join(' ');
  } else {
    const fragDoc = parseHTMLContent(`<!DOCTYPE html><html><head></head><body>${stamped}</body></html>`);
    rewriteSubCompDomPaths(fragDoc, compPath, project);
    rewrittenContent = fragDoc.body.innerHTML || stamped;
  }

  const indexHtml = project.readText('index.html') ?? '';
  let headContent = indexHtml.match(/<head[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? '';
  if (compHeadContent) headContent += `\n${compHeadContent}`;
  headContent = stripEmbeddedRuntimeScripts(headContent);
  const htmlOpen = htmlAttrs ? `<html ${htmlAttrs}>` : '<html>';
  const bodyOpen = bodyAttrs ? `<body ${bodyAttrs}>` : '<body>';
  rewrittenContent = stripEmbeddedRuntimeScripts(rewrittenContent);
  const scriptsDoc = parseHTMLContent(`<!DOCTYPE html>${htmlOpen}<head>${headContent}</head>${bodyOpen}${rewrittenContent}</body></html>`);
  // A standalone clip inherits index.html's head. Certify the authored markup before
  // adding player scripts. Nested compositions and dynamic inputs stay unscoped.
  const htmlSources = options.bridgeOrigin && !options.capture && !Object.keys(options.variables ?? {}).length &&
    !project.exists(STUDIO_MOTION_PATH) && !project.exists(STUDIO_MANUAL_EDITS_PATH)
    ? await standaloneHtmlSources(project, compPath, scriptsDoc) : undefined;
  let headChanged = inlineLocalStylesheets(scriptsDoc, project, '', previewInlineBudget());
  if (options.cacheProjectScripts) {
    // The inherited head and the rebased clip body now use project-root paths.
    for (const el of scriptsDoc.querySelectorAll('script[src]')) {
      const src = el.getAttribute('src');
      if (!src || !isRelativeUrl(src)) continue;
      const jsPath = resolveVirtualPath('', decodedUrlPath(src));
      if (jsPath && versionLargeScript(el, project, jsPath, baseHref) && scriptsDoc.head.contains(el)) headChanged = true;
    }
  }
  const edits = await preparePreviewEdits(project, options);
  if (!edits) return null;
  if (headChanged) headContent = scriptsDoc.head.innerHTML;
  // Only the inherited and authored head suppresses the default GSAP tag. Snapshot it
  // before deferring body scripts, which may insert a fallback into the DOM head.
  const hasGsap = htmlHasGsapCore(headContent);
  const scripts = compactScriptBodies(scriptsDoc, baseHref, options.apiPrefix);
  if (scripts.headChanged) headContent = scriptsDoc.head.innerHTML;
  deferScriptsUntilFonts(scriptsDoc);
  if (options.capture) {
    prepareCaptureMediaElements(scriptsDoc.body);
  }
  ensurePreviewMediaCrossOrigin(scriptsDoc.body, Boolean(options.capture));
  const rootComp = scriptsDoc.body.querySelector('[data-composition-id]');
  if (rootComp && !rootComp.getAttribute('data-composition-file')) {
    rootComp.setAttribute('data-composition-file', compPath);
  }
  rewrittenContent = scriptsDoc.body.innerHTML;

  headContent += `\n<script ${RUNTIME_BOOTSTRAP_ATTR}="1" src="${runtimeUrl}"></script>`;
  if (!hasGsap) {
    headContent += `\n${gsapScriptTag('gsap.min.js', gsapBaseUrl)}`;
  }

  let html = `<!DOCTYPE html>\n${htmlOpen}\n<head>\n${headContent}\n</head>\n${bodyOpen}\n<script>window.__timelines=window.__timelines||{};</script>\n${rewrittenContent}\n</body>\n</html>`;

  html = withPreviewBase(html, baseHref, options.apiPrefix);
  const fonts = await applyDeterministicFonts(html, options);
  html = ensureHfIds(fonts.html);
  html = applyStudioPreviewAugmentations(html, project, compPath, edits, {
    scripts, standalone: true,
    capture: Boolean(options.capture),
    gsapBaseUrl,
    variables: options.variables,
    bridgeOrigin: options.bridgeOrigin,
    studioOrigin: options.studioOrigin,
    htmlSources,
  });
  if (fonts.tags) html = insertBeforeCloseTag(html, 'head', fonts.tags) ?? html;
  return scripts.restore(html);
}

export function previewEtag(
  signature: string,
  options: { compPath?: string; gsapBaseUrl?: string; rawVariables?: string; capture?: boolean } = {},
): string {
  const gsapSalt = createHash('sha1')
    .update(resolvePreviewGsapBaseUrl(options.gsapBaseUrl))
    .digest('hex')
    .slice(0, 12);
  const varsSalt = options.rawVariables
    ? `:vars:${createHash('sha1').update(options.rawVariables).digest('hex').slice(0, 12)}`
    : '';
  const captureSalt = options.capture ? ':capture' : '';
  if (options.compPath) {
    const pathHash = createHash('sha1').update(options.compPath).digest('hex');
    return `"comp:v3:${pathHash}:${signature}:gsap:${gsapSalt}${varsSalt}${captureSalt}"`;
  }
  return `"preview:v2:${signature}:gsap:${gsapSalt}${varsSalt}${captureSalt}"`;
}

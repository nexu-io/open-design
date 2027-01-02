import { parse, type DefaultTreeAdapterMap } from 'parse5';
import { findRealTagOffset, HTML_TAG_PATTERNS } from '../../runtime/html-injection-points';
import { PREVIEW_SLIDE_SELECTORS } from '../../runtime/speaker-notes';
import { resolveRelativeAssetPath, rootRelativeProjectAssetPath } from '../file-viewer-preview-assets';
import { PREVIEW_SCREENSHOT_SCRIPT } from './preview-screenshot';
import type { PreviewDataFile } from './usePreviewAssets';

export const STATIC_PREVIEW_STYLE_ATTR = 'data-od-preview-static';
const LOCAL_MODULE_SPECIFIER_PREFIX = '@od-local/';
const LOCAL_MODULE_IMPORT_RE =
  /\/\/[^\n]*|\/\*[\s\S]*?\*\/|(\bfrom\s*)(['"])((?:\.\.?\/|\/)[^'"\r\n]+\.m?js(?:[?#][^'"\r\n]*)?)\2|(\bimport\s*\(\s*)(['"])((?:\.\.?\/|\/)[^'"\r\n]+\.m?js(?:[?#][^'"\r\n]*)?)\5|(\bimport\s*)(['"])((?:\.\.?\/|\/)[^'"\r\n]+\.m?js(?:[?#][^'"\r\n]*)?)\8/g;

function resolveLocalModulePath(
  owner: string,
  specifier: string,
  paths: ReadonlySet<string>,
): string | undefined {
  const clean = specifier.trim().split(/[?#]/, 1)[0] ?? '';
  if (!clean || !/\.(?:m?js)$/i.test(clean)) return undefined;
  const resolved = rootRelativeProjectAssetPath(clean, paths) ?? resolveRelativeAssetPath(owner, clean);
  return resolved && paths.has(resolved) ? resolved : undefined;
}

/** Collect project-local `.js`/`.mjs` module paths referenced by relative static or dynamic imports. */
export function collectLocalModulePaths(
  code: string,
  owner: string,
  paths: ReadonlySet<string>,
): string[] {
  if (!paths.size || !/\b(?:import|from)\b/.test(code)) return [];
  const deps = new Set<string>();
  LOCAL_MODULE_IMPORT_RE.lastIndex = 0;
  for (let m; (m = LOCAL_MODULE_IMPORT_RE.exec(code)); ) {
    const spec = m[3] ?? m[6] ?? m[9];
    if (!spec) continue;
    const resolved = resolveLocalModulePath(owner, spec, paths);
    if (resolved) deps.add(resolved);
  }
  return [...deps];
}

/** Rewrite relative project `.js`/`.mjs` module imports to canonical `@od-local/<path>` specifiers. */
export function rewriteLocalModuleSpecifiers(
  code: string,
  owner: string,
  paths: ReadonlySet<string>,
): { code: string; deps: string[] } {
  if (!paths.size || !/\b(?:import|from)\b/.test(code)) return { code, deps: [] };
  const deps = new Set<string>();
  LOCAL_MODULE_IMPORT_RE.lastIndex = 0;
  const rewritten = code.replace(
    LOCAL_MODULE_IMPORT_RE,
    (full, fromPfx, fromQ, fromSpec, dynPfx, dynQ, dynSpec, barePfx, bareQ, bareSpec) => {
      const pfx = fromPfx ?? dynPfx ?? barePfx;
      const q = fromQ ?? dynQ ?? bareQ;
      const spec = fromSpec ?? dynSpec ?? bareSpec;
      if (!spec) return full;
      const resolved = resolveLocalModulePath(owner, spec, paths);
      if (!resolved) return full;
      deps.add(resolved);
      return `${pfx}${q}${LOCAL_MODULE_SPECIFIER_PREFIX}${resolved}${q}`;
    },
  );
  return { code: rewritten, deps: [...deps] };
}

/** Collect local `.js`/`.mjs` files referenced from inline `<script type="module">` or `<script type="importmap">`. */
export function collectInlineModulePaths(
  markup: string,
  owner: string,
  paths: ReadonlySet<string>,
): string[] {
  if (!paths.size || !/<script\b/i.test(markup)) return [];
  const found = new Set<string>();
  const nodes: DefaultTreeAdapterMap['node'][] = [parse(markup, { sourceCodeLocationInfo: true })];
  while (nodes.length) {
    const node = nodes.pop()!;
    if ('childNodes' in node) {
      for (const child of node.childNodes) nodes.push(child);
    }
    if (!('tagName' in node) || node.tagName !== 'script') continue;
    const attrs = new Map(node.attrs.map(attr => [attr.name.toLowerCase(), attr.value]));
    if (attrs.has('src')) continue;
    const type = attrs.get('type')?.trim().toLowerCase();
    const text = node.childNodes
      .map(child => ('value' in child ? child.value : ''))
      .join('');
    if (!text.trim()) continue;
    if (type === 'module') {
      for (const dep of collectLocalModulePaths(text, owner, paths)) found.add(dep);
    } else if (type === 'importmap') {
      try {
        const parsed = JSON.parse(text) as { imports?: Record<string, unknown> };
        if (parsed && typeof parsed.imports === 'object' && parsed.imports) {
          for (const target of Object.values(parsed.imports)) {
            if (typeof target !== 'string') continue;
            const resolved = resolveLocalModulePath(owner, target, paths);
            if (resolved) found.add(resolved);
          }
        }
      } catch {
        // Ignore malformed author importmap JSON.
      }
    }
  }
  return [...found];
}

// CloudPreview keeps the iframe scriptless (`sandbox="allow-same-origin"` without
// `allow-scripts`) so the host can inspect the DOM without XSS risk. Templates
// that hide sections until IntersectionObserver/JS runs (`.reveal`, `[data-reveal]`,
// `[data-aos]`, `[data-anim]`) would otherwise remain stuck at `opacity: 0`.
// Keeping these rules non-`!important` lets Visual Edit inline styles win cleanly.
const STATIC_PREVIEW_FALLBACK_CSS = [
  'html:root body .reveal,',
  'html:root body [data-aos],',
  'html:root body [data-anim] {',
  '  opacity: 1;',
  '  transform: none;',
  '  translate: none;',
  '  filter: none;',
  '  transition: none;',
  '}',
  'html:root body [data-reveal] {',
  '  opacity: 1;',
  '  translate: 0 0;',
  '  scale: 1;',
  '  filter: none;',
  '  transition: none;',
  '}',
  'html:root body [data-od-preview-reveal-slide="1"] {',
  '  opacity: 1;',
  '  visibility: visible;',
  '  transform: none;',
  '  translate: none;',
  '  transition: none;',
  '  animation: none;',
  '}',
  'html:root body [data-od-preview-active-slide="1"] {',
  '  opacity: 1;',
  '  visibility: visible;',
  '  pointer-events: auto;',
  '  transform: none;',
  '  translate: none;',
  '  transition: none;',
  '  animation: none;',
  '  z-index: 2;',
  '}',
  'html:root body [data-od-preview-inactive-slide="1"] {',
  '  opacity: 0;',
  '  visibility: hidden;',
  '  pointer-events: none;',
  '  transition: none;',
  '  animation: none;',
  '  z-index: 0;',
  '}',
  'html:root body [data-od-preview-show-block="1"] {',
  '  display: flex;',
  '  flex-direction: column;',
  '}',
  'html:root body deck-stage {',
  '  display: block;',
  '  position: relative;',
  '  width: 100%;',
  '  visibility: visible;',
  '}',
  'deck-stage > section,',
  'deck-stage > [data-screen-label] {',
  '  display: block;',
  '  position: relative;',
  '  width: 100%;',
  '  aspect-ratio: 16 / 9;',
  '  overflow: hidden;',
  '}',
  'html:root body deck-stage[data-od-preview-fit-deck-stage="1"] {',
  '  width: var(--od-deck-design-w, 1920px);',
  '  zoom: var(--od-deck-scale, 1);',
  '  margin: 0 auto;',
  '}',
  'html:root body deck-stage[data-od-preview-fit-deck-stage="1"] > section,',
  'html:root body deck-stage[data-od-preview-fit-deck-stage="1"] > [data-screen-label] {',
  '  width: var(--od-deck-design-w, 1920px);',
  '  height: var(--od-deck-design-h, 1080px);',
  '  aspect-ratio: auto;',
  '  overflow: hidden;',
  '}',
  'html:root[data-od-preview-fit-deck-stage="1"],',
  'html:root[data-od-preview-fit-deck-stage="1"] body {',
  '  overflow-x: hidden;',
  '}',
  'html:root body [data-od-preview-fit-stacked-deck="1"] {',
  '  width: var(--od-stacked-deck-w, 1328px);',
  '  zoom: var(--od-stacked-deck-scale, 1);',
  '  margin: 0 auto;',
  '  box-sizing: border-box;',
  '}',
  'html:root[data-od-preview-fit-stacked-deck="1"],',
  'html:root[data-od-preview-fit-stacked-deck="1"] body {',
  '  overflow-x: hidden;',
  '}',
  'html:root body [data-od-preview-fit-stage="1"],',
  'html:root body #stage[data-od-preview-fit-stage="1"],',
  'html:root body #deck[data-od-preview-fit-stage="1"] {',
  '  position: fixed;',
  '  left: 50%;',
  '  top: 50%;',
  '  margin: 0;',
  '  transform-origin: center center;',
  '  transform: translate(-50%, -50%) scale(var(--od-preview-stage-scale, 1));',
  '}',
].join('\n');

const INTERACTIVE_FIXED_DECK_STAGE_FIT_SCRIPT = `<script data-od-preview-stage-fit="1">(function(){function fit(){var vw=window.innerWidth||0,vh=window.innerHeight||0;if(vw<=0||vh<=0)return;var cands=document.querySelectorAll('#stage,.stage,.deck-stage,.slide-stage,#deck,.deck,#poster,.poster,.poster-stage,#artboard,.artboard,.canvas-stage');var bOv=document.body?getComputedStyle(document.body).overflowY:'';var hOv=document.documentElement?getComputedStyle(document.documentElement).overflowY:'';var nonScroll=(bOv==='hidden'||hOv==='hidden');for(var i=0;i<cands.length;i++){var el=cands[i];var sw=el.offsetWidth||0,sh=el.offsetHeight||0;if(sw<600||sh<500)continue;var ratio=sw/sh;var isDeck=sw>=1000&&sh>=500&&ratio>=1.3&&ratio<=2.2&&el.querySelectorAll('.slide,[data-slide],section').length>=2;var isPoster=!isDeck&&nonScroll&&sw>=600&&sh>=600&&ratio>=0.35&&ratio<=2.5;if(!isDeck&&!isPoster)continue;if(sw<=vw*1.02&&sh<=vh*1.02)continue;var r=el.getBoundingClientRect();var cx=(r.left+r.right)/2;var cy=(r.top+r.bottom)/2;var bad=r.left<-8||r.right>vw+8||r.top<-8||r.bottom>vh+8||Math.abs(cx-vw/2)>24||Math.abs(cy-vh/2)>24;if(bad){var pad=isDeck?1:0.96;var sc=Math.min((vw*pad)/sw,(vh*pad)/sh);el.style.position='fixed';el.style.left='50%';el.style.top='50%';el.style.margin='0';el.style.transformOrigin='center center';el.style.transform='translate(-50%,-50%) scale('+sc+')';}}}function schedule(){fit();requestAnimationFrame(fit);setTimeout(fit,80);}if(document.readyState==='loading'){document.addEventListener('DOMContentLoaded',schedule);}else{schedule();}window.addEventListener('load',schedule);window.addEventListener('resize',schedule);})();</script>`;

function looksLikeFixedDimensionDeck(html: string): boolean {
  const isDeck = /(?:id|class)\s*=\s*["'][^"']*\b(?:stage|deck-stage|slide-stage|deck)\b/i.test(html)
    && /\b(?:1920|1280)\s*px\b/i.test(html);
  if (isDeck) return true;
  return /(?:id|class)\s*=\s*["'][^"']*\b(?:stage|poster|poster-stage|artboard|canvas-stage)\b/i.test(html)
    && /overflow\s*:\s*hidden/i.test(html)
    && /\bwidth\s*:\s*(?:7\d{2}|8\d{2}|9\d{2}|1\d{3}|2\d{3})\s*px\b/i.test(html)
    && /\bheight\s*:\s*(?:7\d{2}|8\d{2}|9\d{2}|1\d{3}|2\d{3})\s*px\b/i.test(html);
}

/**
 * In script-paused static preview modes (Speaker Notes, Comments, Visual Edit),
 * fixed-pixel 16:9 deck stages (e.g. 1920x1080 `#stage`) and fixed-pixel posters
 * (e.g. 1080x1440 `.stage`) lose their JS scale handler and overflow narrow preview
 * panes. Detect and center-scale them cleanly without touching normal responsive pages.
 */
export function fitFixedDeckStageInDoc(doc: Document): boolean {
  const vw = doc.documentElement?.clientWidth || 0;
  const vh = doc.documentElement?.clientHeight || 0;
  if (vw <= 0 || vh <= 0) return false;
  // `<deck-stage>` decks author slides at fixed desktop pixels (default 1920x1080) and rely on
  // custom-element JS scaling. In script-paused static preview (Speaker Notes, Comments, Visual
  // Edit), scale the stage uniformly to the narrow pane width so 16:9 slides never clip vertically.
  const deckStage = doc.querySelector<HTMLElement>('deck-stage');
  if (deckStage) {
    const rawW = Number(deckStage.getAttribute('width'));
    const rawH = Number(deckStage.getAttribute('height'));
    const designW = Number.isFinite(rawW) && rawW >= 600 ? rawW : 1920;
    const designH = Number.isFinite(rawH) && rawH >= 360 ? rawH : 1080;
    if (vw < designW) {
      const scale = Math.min(1, vw / designW);
      deckStage.setAttribute('data-od-preview-fit-deck-stage', '1');
      doc.documentElement.setAttribute('data-od-preview-fit-deck-stage', '1');
      doc.documentElement.style.setProperty('--od-deck-design-w', `${designW}px`);
      doc.documentElement.style.setProperty('--od-deck-design-h', `${designH}px`);
      doc.documentElement.style.setProperty('--od-deck-scale', String(scale));
      return true;
    }
    deckStage.removeAttribute('data-od-preview-fit-deck-stage');
    doc.documentElement.removeAttribute('data-od-preview-fit-deck-stage');
    return false;
  }
  const view = doc.defaultView;
  // Responsive stacked 16:9 decks (e.g. `.deck > .slide { width: 100%; max-width: 1280px;
  // aspect-ratio: 16/9; overflow: hidden; }`) collapse to ~360x200 inside narrow split panes
  // when Speaker Notes or Comments open, clipping desktop-sized headlines and wrapping headers.
  const stackedDecks = doc.querySelectorAll<HTMLElement>('.deck, #deck, .slides, #slides');
  for (const deckEl of stackedDecks) {
    const slides = deckEl.querySelectorAll<HTMLElement>('.slide, [data-slide]');
    if (slides.length < 2) continue;
    const firstSlide = slides[0]!;
    const slideStyle = view?.getComputedStyle?.(firstSlide);
    if (slideStyle && (slideStyle.position === 'absolute' || slideStyle.position === 'fixed')) continue;
    const isClippedSlide = slideStyle
      ? (slideStyle.overflow === 'hidden' || slideStyle.overflowY === 'hidden' || /16\s*\/\s*9/.test(slideStyle.aspectRatio || ''))
      : true;
    if (!isClippedSlide) continue;
    const parsedMaxW = slideStyle ? Number.parseFloat(slideStyle.maxWidth) : NaN;
    const authoredSlideW = Number.isFinite(parsedMaxW) && parsedMaxW >= 960 && parsedMaxW <= 2400 ? parsedMaxW : 1280;
    const deckStyle = view?.getComputedStyle?.(deckEl);
    const padX = deckStyle
      ? (Number.parseFloat(deckStyle.paddingLeft) || 0) + (Number.parseFloat(deckStyle.paddingRight) || 0)
      : 48;
    const targetW = authoredSlideW + padX;
    if (vw < Math.min(960, targetW)) {
      const scale = Math.min(1, vw / targetW);
      deckEl.setAttribute('data-od-preview-fit-stacked-deck', '1');
      doc.documentElement.setAttribute('data-od-preview-fit-stacked-deck', '1');
      doc.documentElement.style.setProperty('--od-stacked-deck-w', `${targetW}px`);
      doc.documentElement.style.setProperty('--od-stacked-deck-scale', String(scale));
      return true;
    }
    deckEl.removeAttribute('data-od-preview-fit-stacked-deck');
    doc.documentElement.removeAttribute('data-od-preview-fit-stacked-deck');
  }
  const candidates = doc.querySelectorAll<HTMLElement>(
    '#stage, .stage, .deck-stage, .slide-stage, #deck, .deck, #poster, .poster, .poster-stage, #artboard, .artboard, .canvas-stage',
  );
  const bodyOv = doc.body && view ? view.getComputedStyle(doc.body).overflowY : '';
  const htmlOv = doc.documentElement && view ? view.getComputedStyle(doc.documentElement).overflowY : '';
  const nonScroll = bodyOv === 'hidden' || htmlOv === 'hidden';
  for (const el of candidates) {
    const sw = el.offsetWidth || 0;
    const sh = el.offsetHeight || 0;
    if (sw < 600 || sh < 500) continue;
    const ratio = sw / sh;
    const isDeck = sw >= 1000 && sh >= 500 && ratio >= 1.3 && ratio <= 2.2
      && el.querySelectorAll('.slide, [data-slide], section').length >= 2;
    const isPoster = !isDeck && nonScroll && sw >= 600 && sh >= 600 && ratio >= 0.35 && ratio <= 2.5;
    if (!isDeck && !isPoster) continue;
    if (sw <= vw * 1.02 && sh <= vh * 1.02) {
      el.removeAttribute('data-od-preview-fit-stage');
      continue;
    }
    const pad = isDeck ? 1 : 0.96;
    const scale = Math.min((vw * pad) / sw, (vh * pad) / sh);
    el.setAttribute('data-od-preview-fit-stage', '1');
    doc.documentElement.style.setProperty('--od-preview-stage-scale', String(scale));
    return true;
  }
  return false;
}

/**
 * Remove author-supplied `<meta http-equiv="Content-Security-Policy">` tags using
 * HTML AST offsets so the preview document enforces strictly one authoritative CSP
 * without corrupting script/style text or comments.
 */
export function stripDocumentCspMetas(html: string): string {
  if (!/content-security-policy/i.test(html)) return html;
  const spans: Array<{ start: number; end: number }> = [];
  const nodes: DefaultTreeAdapterMap['node'][] = [parse(html, { sourceCodeLocationInfo: true })];
  while (nodes.length) {
    const node = nodes.pop()!;
    if ('childNodes' in node) {
      for (const child of node.childNodes) nodes.push(child);
    }
    if (!('tagName' in node) || node.tagName !== 'meta' || !node.sourceCodeLocation) continue;
    const httpEquiv = node.attrs.find(attr => attr.name.toLowerCase() === 'http-equiv')?.value.trim().toLowerCase();
    if (httpEquiv === 'content-security-policy' || httpEquiv === 'content-security-policy-report-only') {
      spans.push({
        start: node.sourceCodeLocation.startOffset,
        end: node.sourceCodeLocation.endOffset,
      });
    }
  }
  if (!spans.length) return html;
  spans.sort((a, b) => a.start - b.start);
  let output = '';
  let cursor = 0;
  for (const span of spans) {
    if (span.start < cursor) continue;
    output += html.slice(cursor, span.start);
    cursor = span.end;
  }
  return output + html.slice(cursor);
}

const EXECUTABLE_SCRIPT_TYPES = new Set([
  '',
  'module',
  'importmap',
  'text/javascript',
  'application/javascript',
  'application/ecmascript',
  'application/x-ecmascript',
  'application/x-javascript',
  'text/ecmascript',
  'text/javascript1.0',
  'text/javascript1.1',
  'text/javascript1.2',
  'text/javascript1.3',
  'text/javascript1.4',
  'text/javascript1.5',
  'text/jscript',
  'text/livescript',
  'text/x-ecmascript',
  'text/x-javascript',
]);

/**
 * Neutralize executable `<script>` opening tags in scriptless static `srcdoc`
 * previews (`sandbox="allow-same-origin"` without `allow-scripts`) so browsers do
 * not log `Blocked script execution in 'about:srcdoc'` console errors while keeping
 * DOM node positions (`:nth-child`) intact for Visual Edit and Annotations.
 */
export function neutralizeStaticPreviewScripts(html: string): string {
  if (!/<script\b/i.test(html)) return html;
  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  const nodes: DefaultTreeAdapterMap['node'][] = [parse(html, { sourceCodeLocationInfo: true })];
  while (nodes.length) {
    const node = nodes.pop()!;
    if ('childNodes' in node) {
      for (const child of node.childNodes) nodes.push(child);
    }
    if (!('tagName' in node) || node.tagName !== 'script' || !node.sourceCodeLocation?.startTag) continue;
    const rawType = node.attrs.find(attr => attr.name.toLowerCase() === 'type')?.value.trim().toLowerCase() ?? '';
    const mime = rawType.split(';', 1)[0]?.trim() ?? '';
    const hasSrc = node.attrs.some(attr => attr.name.toLowerCase() === 'src');
    if (!hasSrc && !EXECUTABLE_SCRIPT_TYPES.has(mime)) continue;
    const { startOffset, endOffset } = node.sourceCodeLocation.startTag;
    edits.push({
      start: startOffset,
      end: endOffset,
      replacement: '<script type="text/plain" data-od-static-script="1">',
    });
  }
  if (!edits.length) return html;
  edits.sort((a, b) => a.start - b.start);
  let output = '';
  let cursor = 0;
  for (const edit of edits) {
    if (edit.start < cursor) continue;
    output += html.slice(cursor, edit.start) + edit.replacement;
    cursor = edit.end;
  }
  return output + html.slice(cursor);
}

function injectBeforeClose(html: string, snippet: string): string {
  const bodyClose = findRealTagOffset(html, HTML_TAG_PATTERNS.bodyClose);
  const headClose = bodyClose >= 0 ? -1 : findRealTagOffset(html, HTML_TAG_PATTERNS.headClose);
  const insertAt = bodyClose >= 0 ? bodyClose : headClose;
  return insertAt >= 0
    ? `${html.slice(0, insertAt)}${snippet}${html.slice(insertAt)}`
    : `${html}${snippet}`;
}

function buildInlinedDataFetchShimScript(
  dataFiles: ReadonlyMap<string, PreviewDataFile>,
  entryPath = 'index.html',
): string {
  if (!dataFiles.size) return '';
  const entries: Record<string, { t: string; c: string }> = {};
  for (const [filePath, entry] of dataFiles.entries()) {
    const norm = filePath.replace(/^\/+/, '');
    if (!norm) continue;
    entries[norm] = { t: entry.text, c: entry.contentType };
  }
  if (!Object.keys(entries).length) return '';
  const baseDir = entryPath.includes('/') ? entryPath.slice(0, entryPath.lastIndexOf('/') + 1) : '';
  const safePayload = JSON.stringify({ baseDir, entries })
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `<script data-od-preview-data-shim="1">(function(){var cfg=${safePayload};var map=Object.create(null);for(var k in cfg.entries){if(Object.prototype.hasOwnProperty.call(cfg.entries,k))map[k]=cfg.entries[k];}function norm(raw){if(typeof raw!=='string')return null;var s=raw.trim();if(!s)return null;if(/^(?:data:|blob:|javascript:|mailto:|#)/i.test(s))return null;if(/^[a-z][a-z0-9+.-]*:/i.test(s)){try{var u=new URL(s);if(u.protocol==='http:'||u.protocol==='https:')return null;s=u.pathname;}catch(e){return null;}}var p=s.split(/[?#]/,1)[0];try{p=decodeURIComponent(p);}catch(e){}p=p.replace(/\\\\/g,'/');var rooted=p.charAt(0)==='/';var parts=(rooted?p.slice(1):(cfg.baseDir+p)).split('/');var out=[];for(var i=0;i<parts.length;i++){var seg=parts[i];if(!seg||seg==='.')continue;if(seg==='..'){if(!out.length)return null;out.pop();}else out.push(seg);}var key=out.join('/');return map[key]?key:null;}var origFetch=typeof window.fetch==='function'?window.fetch.bind(window):null;if(origFetch){window.fetch=function(input,init){var url=typeof input==='string'?input:(input&&typeof input.url==='string'?input.url:(input&&typeof input.href==='string'?input.href:''));var hit=norm(url);if(hit){var rec=map[hit];return Promise.resolve(new Response(rec.t,{status:200,statusText:'OK',headers:{'Content-Type':rec.c}}));}return origFetch(input,init);};}if(typeof XMLHttpRequest==='function'){var X=XMLHttpRequest.prototype;var oOpen=X.open;var oSend=X.send;X.open=function(m,u){this.__odHit=norm(typeof u==='string'?u:String(u||''));return oOpen.apply(this,arguments);};X.send=function(){if(this.__odHit){var rec=map[this.__odHit];var self=this;var deliver=function(){try{Object.defineProperty(self,'readyState',{configurable:true,value:4});Object.defineProperty(self,'status',{configurable:true,value:200});Object.defineProperty(self,'statusText',{configurable:true,value:'OK'});Object.defineProperty(self,'responseText',{configurable:true,value:rec.t});Object.defineProperty(self,'response',{configurable:true,value:self.responseType==='json'?JSON.parse(rec.t):rec.t});}catch(e){}if(typeof self.onreadystatechange==='function')self.onreadystatechange();if(typeof self.onload==='function')self.onload();self.dispatchEvent(new Event('load'));self.dispatchEvent(new Event('loadend'));};Promise.resolve().then(deliver);return;}return oSend.apply(this,arguments);};}})();</script>`;
}

function buildInlinedModuleMap(
  html: string,
  jsByPath: ReadonlyMap<string, string>,
  entryPath: string,
  manifestPaths?: ReadonlySet<string>,
): { html: string; bootstrapScript: string } {
  if (!jsByPath.size || !/<script\b/i.test(html)) return { html, bootstrapScript: '' };
  const paths = manifestPaths ?? new Set(jsByPath.keys());
  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  const needed = new Set<string>();
  const importAliases: Record<string, string> = {};
  const externalImports: Record<string, string> = {};
  let hasRewrittenImportMap = false;

  const nodes: DefaultTreeAdapterMap['node'][] = [parse(html, { sourceCodeLocationInfo: true })];
  while (nodes.length) {
    const node = nodes.pop()!;
    if ('childNodes' in node) {
      for (const child of node.childNodes) nodes.push(child);
    }
    if (!('tagName' in node) || node.tagName !== 'script' || !node.sourceCodeLocation) continue;
    const attrs = new Map(node.attrs.map(attr => [attr.name.toLowerCase(), attr.value]));
    if (attrs.has('src')) continue;
    const type = attrs.get('type')?.trim().toLowerCase();
    const { startTag, endTag, startOffset, endOffset } = node.sourceCodeLocation;
    if (!startTag || !endTag) continue;
    const rawBody = html.slice(startTag.endOffset, endTag.startOffset);

    if (type === 'importmap') {
      try {
        const parsed = JSON.parse(rawBody) as { imports?: Record<string, unknown> };
        if (parsed && typeof parsed.imports === 'object' && parsed.imports) {
          let matchedLocal = false;
          for (const [spec, target] of Object.entries(parsed.imports)) {
            if (typeof target !== 'string') continue;
            const resolved = resolveLocalModulePath(entryPath, target, paths);
            if (resolved && jsByPath.has(resolved)) {
              matchedLocal = true;
              needed.add(resolved);
              importAliases[spec] = `${LOCAL_MODULE_SPECIFIER_PREFIX}${resolved}`;
            } else {
              externalImports[spec] = target;
            }
          }
          if (matchedLocal) {
            hasRewrittenImportMap = true;
            edits.push({ start: startOffset, end: endOffset, replacement: '' });
          }
        }
      } catch {
        // Leave malformed author importmap untouched.
      }
      continue;
    }

    if (type !== 'module') continue;
    // Inline module scripts authored in the entry HTML need relative imports rewritten against entryPath.
    // Already-inlined external module scripts (`data-inlined`) were rewritten relative to their own path.
    if (!attrs.has('data-inlined')) {
      const { code, deps } = rewriteLocalModuleSpecifiers(rawBody, entryPath, paths);
      for (const dep of deps) needed.add(dep);
      if (code !== rawBody) {
        edits.push({
          start: startTag.endOffset,
          end: endTag.startOffset,
          replacement: code.replace(/<\/script/gi, s => '<\\/' + s.slice(2)),
        });
      }
    } else {
      for (const m of rawBody.matchAll(/@od-local\/([^'"\s`]+)/g)) {
        if (m[1] && jsByPath.has(m[1])) needed.add(m[1]);
      }
    }
  }

  // BFS transitive local module dependencies.
  const queue = [...needed];
  const bundled: Record<string, string> = {};
  const visited = new Set<string>();
  while (queue.length) {
    const modPath = queue.shift()!;
    if (visited.has(modPath)) continue;
    visited.add(modPath);
    const raw = jsByPath.get(modPath);
    if (raw === undefined) continue;
    const { code, deps } = rewriteLocalModuleSpecifiers(raw, modPath, paths);
    bundled[`${LOCAL_MODULE_SPECIFIER_PREFIX}${modPath}`] = code;
    for (const dep of deps) {
      if (!visited.has(dep) && jsByPath.has(dep)) queue.push(dep);
    }
  }

  if (!Object.keys(bundled).length && !hasRewrittenImportMap) {
    return { html, bootstrapScript: '' };
  }

  let patchedHtml = html;
  if (edits.length) {
    edits.sort((a, b) => a.start - b.start);
    let out = '';
    let cursor = 0;
    for (const edit of edits) {
      if (edit.start < cursor) continue;
      out += html.slice(cursor, edit.start) + edit.replacement;
      cursor = edit.end;
    }
    patchedHtml = out + html.slice(cursor);
  }

  const safePayload = JSON.stringify({
    modules: bundled,
    aliases: importAliases,
    passthrough: externalImports,
  })
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  const bootstrapScript =
    `<script data-od-preview-module-map="1">(function(){var cfg=${safePayload};var imp={};for(var p in cfg.passthrough){if(Object.prototype.hasOwnProperty.call(cfg.passthrough,p))imp[p]=cfg.passthrough[p];}for(var k in cfg.modules){if(Object.prototype.hasOwnProperty.call(cfg.modules,k)){imp[k]=URL.createObjectURL(new Blob([cfg.modules[k]],{type:'text/javascript'}));}}for(var a in cfg.aliases){if(Object.prototype.hasOwnProperty.call(cfg.aliases,a)&&imp[cfg.aliases[a]]){imp[a]=imp[cfg.aliases[a]];}}var s=document.createElement('script');s.type='importmap';s.textContent=JSON.stringify({imports:imp});(document.head||document.documentElement).appendChild(s);})();</script>`;

  return { html: patchedHtml, bootstrapScript };
}

function injectIntoHeadStart(html: string, snippet: string): string {
  if (!snippet) return html;
  const headOpen = /<head\b[^>]*>/i.exec(html);
  if (headOpen && headOpen.index !== undefined) {
    const idx = headOpen.index + headOpen[0].length;
    return html.slice(0, idx) + snippet + html.slice(idx);
  }
  const firstScript = /<script\b/i.exec(html);
  if (firstScript && firstScript.index !== undefined) {
    return html.slice(0, firstScript.index) + snippet + html.slice(firstScript.index);
  }
  return snippet + html;
}

const PREVIEW_RUNTIME_ASSET_EXTS = /\.(?:svg|png|jpe?g|webp|gif|avif|bmp|ico|jfif|mp3|wav|ogg|mp4|webm)$/i;

function buildInlinedAssetMapScript(
  assetUrls: ReadonlyMap<string, string>,
  entryPath: string | undefined,
  html: string,
  jsByPath?: ReadonlyMap<string, string>,
): string {
  if (!assetUrls.size || !/<script\b/i.test(html)) return '';
  let scriptText = '';
  for (const m of html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    if (m[1]) scriptText += m[1] + '\n';
  }
  if (jsByPath?.size) {
    for (const code of jsByPath.values()) scriptText += code + '\n';
  }
  if (!scriptText) return '';
  const entries: Record<string, string> = {};
  let totalBytes = 0;
  const MAX_TOTAL_MAP_BYTES = 24 * 1024 * 1024;
  for (const [rawPath, url] of assetUrls) {
    if (!PREVIEW_RUNTIME_ASSET_EXTS.test(rawPath)) continue;
    if (!url || (!url.startsWith('data:') && !url.startsWith('blob:'))) continue;
    const cleanPath = rawPath.replace(/^\/+/, '');
    const baseName = cleanPath.slice(cleanPath.lastIndexOf('/') + 1);
    if (!baseName || (!scriptText.includes(baseName) && !scriptText.includes(cleanPath))) continue;
    if (totalBytes + url.length > MAX_TOTAL_MAP_BYTES) continue;
    totalBytes += url.length;
    entries[cleanPath] = url;
  }
  if (!Object.keys(entries).length) return '';
  const entry = (entryPath ?? 'index.html').replace(/^\/+/, '');
  const baseDir = entry.includes('/') ? entry.slice(0, entry.lastIndexOf('/') + 1) : '';
  const safePayload = JSON.stringify({ baseDir, entries })
    .replace(/</g, '\\u003c')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
  return `<script data-od-preview-asset-map="1">(function(){var cfg=${safePayload};var map=Object.create(null);for(var k in cfg.entries){if(Object.prototype.hasOwnProperty.call(cfg.entries,k))map[k]=cfg.entries[k];}function resolve(raw){if(typeof raw!=='string')return null;var s=raw.trim();if(!s||/^(?:data:|blob:|javascript:|mailto:|#)/i.test(s))return null;if(/^[a-z][a-z0-9+.-]*:/i.test(s)){try{var u=new URL(s);if(u.protocol==='http:'||u.protocol==='https:')return null;s=u.pathname;}catch(e){return null;}}var p=s.split(/[?#]/,1)[0];try{p=decodeURIComponent(p);}catch(e){}p=p.replace(/\\\\/g,'/');var rooted=p.charAt(0)==='/';var parts=(rooted?p.slice(1):(cfg.baseDir+p)).split('/');var out=[];for(var i=0;i<parts.length;i++){var seg=parts[i];if(!seg||seg==='.')continue;if(seg==='..'){if(!out.length)return null;out.pop();}else out.push(seg);}var key=out.join('/');return map[key]||null;}function rewriteHtml(h){if(typeof h!=='string'||h.indexOf('=')===-1)return h;return h.replace(/(\\b(?:src|poster|href|xlink:href)\\s*=\\s*)(["'])([^"']+)\\2/gi,function(all,pre,q,val){var hit=resolve(val);return hit?pre+q+hit+q:all;});}function rewriteCssUrl(val){if(typeof val!=='string'||val.indexOf('url(')===-1)return val;return val.replace(/url\\(\\s*(["']?)([^"')]+)\\1\\s*\\)/gi,function(all,q,raw){var hit=resolve(raw);return hit?'url("'+hit+'")':all;});}function patchProp(proto,prop,fn){if(!proto)return;var d=Object.getOwnPropertyDescriptor(proto,prop);if(!d||typeof d.set!=='function'||!d.configurable)return;Object.defineProperty(proto,prop,{configurable:true,enumerable:d.enumerable,get:d.get,set:function(v){return d.set.call(this,fn(v));}});}function patchUrlProp(proto,prop){patchProp(proto,prop,function(v){var hit=resolve(v);return hit!==null?hit:v;});}if(typeof HTMLImageElement==='function')patchUrlProp(HTMLImageElement.prototype,'src');if(typeof HTMLSourceElement==='function')patchUrlProp(HTMLSourceElement.prototype,'src');if(typeof HTMLMediaElement==='function')patchUrlProp(HTMLMediaElement.prototype,'src');if(typeof HTMLVideoElement==='function')patchUrlProp(HTMLVideoElement.prototype,'poster');if(typeof Element==='function'){var origSetAttr=Element.prototype.setAttribute;if(typeof origSetAttr==='function'){Element.prototype.setAttribute=function(name,value){var n=typeof name==='string'?name.toLowerCase():'';if(n==='src'||n==='poster'||n==='href'||n==='xlink:href'){var hit=resolve(String(value));if(hit!==null)return origSetAttr.call(this,name,hit);}return origSetAttr.call(this,name,value);};}patchProp(Element.prototype,'innerHTML',rewriteHtml);patchProp(Element.prototype,'outerHTML',rewriteHtml);var origAdj=Element.prototype.insertAdjacentHTML;if(typeof origAdj==='function'){Element.prototype.insertAdjacentHTML=function(pos,h){return origAdj.call(this,pos,rewriteHtml(h));};}}if(typeof CSSStyleDeclaration==='function'){var origSetProp=CSSStyleDeclaration.prototype.setProperty;if(typeof origSetProp==='function'){CSSStyleDeclaration.prototype.setProperty=function(prop,value,prio){if(typeof value==='string'&&value.indexOf('url(')!==-1){return origSetProp.call(this,prop,rewriteCssUrl(value),prio);}return origSetProp.call(this,prop,value,prio);};}patchProp(CSSStyleDeclaration.prototype,'backgroundImage',rewriteCssUrl);patchProp(CSSStyleDeclaration.prototype,'background',rewriteCssUrl);}})();</script>`;
}

// The interactive frame has an opaque origin. Report the visible page and accept
// bounded host slide navigation commands without exposing project markup or DOM access.
const SLIDE_REPORTER = `<script data-od-preview-slides>(function () {
  const selectors = ${JSON.stringify(PREVIEW_SLIDE_SELECTORS)};
  let slides = [];
  for (const selector of selectors) {
    slides = Array.from(document.querySelectorAll(selector)).filter(el => !el.parentElement?.closest(selector));
    if (slides.length) break;
  }
  if (slides.length < 2) return;
  let last = -1, pending = false, timer = 0, syntheticKey = false, navGuardUntil = 0, navGuardTarget = -1;
  let pendingKeyTarget = -1, keyTimer = 0;
  function findVisibleIndex() {
    let index = -1, best = 0;
    slides.forEach((el, i) => {
      if (el.hidden || el.getAttribute('aria-hidden') === 'true') return;
      const css = getComputedStyle(el);
      const opacity = Number(css.opacity);
      if (css.display === 'none' || css.visibility === 'hidden' || (Number.isFinite(opacity) && opacity <= 0.01)) return;
      const rect = el.getBoundingClientRect();
      const width = Math.min(innerWidth, rect.right) - Math.max(0, rect.left);
      const height = Math.min(innerHeight, rect.bottom) - Math.max(0, rect.top);
      if (width <= 0 || height <= 0) return;
      const active = el.matches('.active,.is-active,.current,.visible,[aria-current="true"],[data-active="true"],[data-current="true"]');
      const score = width * height * (Number.isFinite(opacity) ? opacity : 1) * (active ? 2 : 1);
      if (score > best) { best = score; index = i; }
    });
    return index;
  }
  function findDeckStage() {
    const stage = slides[0]?.parentElement;
    return stage && stage.localName === 'deck-stage' && typeof stage.goTo === 'function' ? stage : null;
  }
  function findScroller(target, axis) {
    let cur = target.parentElement;
    while (cur && cur !== document.body && cur !== document.documentElement) {
      const cs = getComputedStyle(cur);
      const ov = (axis === 'x' ? cs.overflowX : cs.overflowY) || cs.overflow || '';
      if (/(?:auto|scroll|overlay)/i.test(ov)) {
        if (axis === 'x' ? cur.scrollWidth > cur.clientWidth + 1 : cur.scrollHeight > cur.clientHeight + 1) return cur;
      }
      cur = cur.parentElement;
    }
    return null;
  }
  function scrollState() {
    const s = slides[0];
    const ys = s ? findScroller(s, 'y') : null;
    const xs = s ? findScroller(s, 'x') : null;
    const p = s?.parentElement;
    return {
      x: Math.round(window.scrollX || 0),
      y: Math.round(window.scrollY || 0),
      yt: ys ? Math.round(ys.scrollTop) : 0,
      xl: xs ? Math.round(xs.scrollLeft) : 0,
      tr: p ? getComputedStyle(p).transform : '',
    };
  }
  function didNativeNavigate(beforeIdx, beforePos) {
    if (findVisibleIndex() !== beforeIdx) return true;
    const after = scrollState();
    if (after.tr !== beforePos.tr) return true;
    return Math.abs(after.y - beforePos.y) >= 24
      || Math.abs(after.x - beforePos.x) >= 24
      || Math.abs(after.yt - beforePos.yt) >= 24
      || Math.abs(after.xl - beforePos.xl) >= 24;
  }
  function navigateFallback(targetIndex) {
    const target = slides[targetIndex];
    if (!target) return;
    const stage = findDeckStage();
    if (stage) {
      stage.goTo(targetIndex);
      return;
    }
    const overlaid = slides.some(el => {
      const cs = getComputedStyle(el);
      return cs.position === 'absolute' || cs.position === 'fixed' || cs.display === 'none' || cs.visibility === 'hidden';
    });
    if (overlaid) {
      const classes = ['is-active', 'active', 'current', 'visible'].filter(c => slides.some(el => el.classList.contains(c)));
      const useClasses = classes.length ? classes : ['active'];
      slides.forEach(el => {
        const hit = el === target;
        useClasses.forEach(c => el.classList.toggle(c, hit));
        if (el.hasAttribute('aria-current') || hit) el.setAttribute('aria-current', hit ? 'true' : 'false');
      });
      const tcs = getComputedStyle(target);
      if (tcs.display === 'none' || tcs.visibility === 'hidden' || Number(tcs.opacity) <= 0.01) {
        slides.forEach(el => {
          const hit = el === target;
          el.style.display = hit ? '' : 'none';
          el.style.visibility = hit ? 'visible' : 'hidden';
          el.style.opacity = hit ? '1' : '0';
        });
      }
      return;
    }
    const behavior = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
    const r0 = slides[0].getBoundingClientRect();
    const r1 = slides[1].getBoundingClientRect();
    const horizontal = r1.left > r0.left + 10 && Math.abs(r1.top - r0.top) <= 10;
    if (horizontal) {
      const hs = findScroller(target, 'x');
      if (hs) {
        const raw = target.getBoundingClientRect().left - hs.getBoundingClientRect().left + hs.scrollLeft;
        const nextLeft = targetIndex === 0 && raw <= 48 ? 0 : Math.max(0, Math.round(raw));
        if (typeof hs.scrollTo === 'function') hs.scrollTo({ left: nextLeft, behavior });
        else hs.scrollLeft = nextLeft;
      } else {
        const raw = target.getBoundingClientRect().left + (window.scrollX || 0);
        const nextLeft = targetIndex === 0 && raw <= 48 ? 0 : Math.max(0, Math.round(raw));
        window.scrollTo({ left: nextLeft, top: window.scrollY || 0, behavior });
      }
      return;
    }
    const vs = findScroller(target, 'y');
    if (vs) {
      const raw = target.getBoundingClientRect().top - vs.getBoundingClientRect().top + vs.scrollTop;
      const nextTop = targetIndex === 0 && raw <= 48 ? 0 : Math.max(0, Math.round(raw));
      if (typeof vs.scrollTo === 'function') vs.scrollTo({ top: nextTop, behavior });
      else vs.scrollTop = nextTop;
      return;
    }
    const raw = target.getBoundingClientRect().top + (window.scrollY || 0);
    const nextTop = targetIndex === 0 && raw <= 48 ? 0 : Math.max(0, Math.round(raw));
    if (nextTop === 0 && targetIndex > 0 && typeof target.scrollIntoView === 'function') {
      target.scrollIntoView({ behavior, block: 'start', inline: 'nearest' });
    } else {
      window.scrollTo({ left: window.scrollX || 0, top: nextTop, behavior });
    }
  }
  function stepToSlide(targetIndex, delta) {
    const target = Math.max(0, Math.min(slides.length - 1, targetIndex));
    const stage = findDeckStage();
    // Absolute restores use the same acknowledgement path for native and scroll-only decks.
    if (stage && delta !== 0) {
      stage.goTo(target);
      scheduleInteraction();
      return;
    }
    if (delta === 1 || delta === -1) {
      const beforeIdx = findVisibleIndex();
      const beforePos = scrollState();
      syntheticKey = true;
      try {
        (document.body || document.documentElement || window).dispatchEvent(new KeyboardEvent('keydown', {
          key: delta > 0 ? 'ArrowRight' : 'ArrowLeft',
          bubbles: true,
          cancelable: true,
        }));
      } finally {
        syntheticKey = false;
      }
      setTimeout(() => {
        if (Date.now() >= navGuardUntil && didNativeNavigate(beforeIdx, beforePos)) {
          scheduleInteraction();
          return;
        }
        navGuardTarget = target;
        navGuardUntil = Date.now() + 450;
        navigateFallback(target);
        last = target;
        parent.postMessage({ type: 'od:preview-slide', index: target }, '*');
        scheduleInteraction();
      }, 30);
      return;
    }
    navGuardTarget = target;
    navGuardUntil = Date.now() + 450;
    navigateFallback(target);
    last = target;
    parent.postMessage({ type: 'od:preview-slide', index: target }, '*');
    scheduleInteraction();
  }
  function report() {
    pending = false;
    const index = findVisibleIndex();
    if (index < 0) return;
    if (Date.now() < navGuardUntil && navGuardTarget >= 0 && index !== navGuardTarget) return;
    if (index === navGuardTarget) navGuardUntil = 0;
    if (index !== last) {
      last = index;
      parent.postMessage({ type: 'od:preview-slide', index }, '*');
    }
  }
  function schedule() {
    if (!pending) { pending = true; requestAnimationFrame(report); }
  }
  function scheduleInteraction() {
    schedule();
    clearTimeout(timer);
    timer = setTimeout(schedule, 120);
  }
  const changes = new MutationObserver(schedule);
  const visibility = new IntersectionObserver(schedule, {threshold:[0, .5, 1]});
  slides.forEach(el => {
    changes.observe(el, {attributes:true, attributeFilter:['class','style','hidden','aria-hidden','aria-current','data-active','data-current']});
    visibility.observe(el);
  });
  const containers = new Set();
  for (let node = slides[0].parentElement, depth = 0; node && depth < 3; node = node.parentElement, depth++) {
    containers.add(node);
  }
  if (document.body) containers.add(document.body);
  containers.forEach(node => {
    changes.observe(node, {attributes:true, attributeFilter:['class','style','data-slide','data-index','data-active','data-current']});
  });
  addEventListener('message', ev => {
    if (ev.source !== parent || !ev.data || typeof ev.data !== 'object') return;
    if (ev.data.type !== 'od:preview-step-slide') return;
    const idx = Number(ev.data.index);
    const delta = Number(ev.data.delta) || 0;
    if (!Number.isInteger(idx) || idx < 0 || idx >= slides.length) return;
    clearTimeout(keyTimer);
    pendingKeyTarget = -1;
    stepToSlide(idx, delta);
  });
  const keyStarts = new WeakMap();
  function captureKeyStart(ev) {
    // Capture before document-level author handlers can advance the deck synchronously.
    if (!syntheticKey && ['ArrowLeft', 'ArrowRight', 'PageUp', 'PageDown'].includes(ev.key)) {
      keyStarts.set(ev, { index: findVisibleIndex(), position: scrollState() });
    }
    scheduleInteraction();
  }
  addEventListener('keydown', captureKeyStart, true);
  addEventListener('keydown', ev => {
    if (syntheticKey || ev.defaultPrevented || ev.metaKey || ev.ctrlKey || ev.altKey || ev.shiftKey || ev.isComposing || ev.keyCode === 229) return;
    const t = ev.target;
    if (t?.isContentEditable || t?.closest?.('input, textarea, select, [contenteditable]:not([contenteditable="false"])')) return;
    let delta = 0;
    if (ev.key === 'ArrowRight' || ev.key === 'PageDown') delta = 1;
    else if (ev.key === 'ArrowLeft' || ev.key === 'PageUp') delta = -1;
    if (!delta) return;
    const start = keyStarts.get(ev);
    const beforeIdx = start?.index ?? findVisibleIndex();
    const beforePos = start?.position ?? scrollState();
    const cur = Date.now() < navGuardUntil && navGuardTarget >= 0 ? navGuardTarget : beforeIdx;
    const base = pendingKeyTarget >= 0 ? pendingKeyTarget : cur >= 0 ? cur : Math.max(0, last);
    const target = Math.max(0, Math.min(slides.length - 1, base + delta));
    if (target === base) return;
    ev.preventDefault();
    // Accumulate the burst synchronously, then let native navigation settle before one fallback.
    pendingKeyTarget = target;
    clearTimeout(keyTimer);
    keyTimer = setTimeout(() => {
      pendingKeyTarget = -1;
      if (Date.now() >= navGuardUntil && didNativeNavigate(beforeIdx, beforePos)) { scheduleInteraction(); return; }
      stepToSlide(target, 0);
    }, 30);
  }, false);
  addEventListener('scroll', schedule, true);
  addEventListener('click', scheduleInteraction, true);
  addEventListener('keyup', scheduleInteraction, true);
  addEventListener('hashchange', scheduleInteraction);
  addEventListener('transitionend', schedule, true);
  addEventListener('animationend', schedule, true);
  addEventListener('resize', schedule);
  schedule();
})();</script>`;

function injectPreviewStyleAndSingleCsp(
  body: string,
  policy: string,
  includeFallbackCss: boolean,
  options?: {
    reportSlides?: boolean;
    dataFiles?: ReadonlyMap<string, PreviewDataFile>;
    jsByPath?: ReadonlyMap<string, string>;
    assetUrls?: ReadonlyMap<string, string>;
    paths?: ReadonlySet<string>;
    entryPath?: string;
  },
): string {
  const sanitized = stripDocumentCspMetas(body);
  let patchedBody = sanitized;
  let headPrefix = '';
  if (includeFallbackCss) {
    const styleTag = `<style ${STATIC_PREVIEW_STYLE_ATTR}="1">${STATIC_PREVIEW_FALLBACK_CSS}</style>`;
    patchedBody = neutralizeStaticPreviewScripts(injectBeforeClose(sanitized, styleTag));
  } else {
    headPrefix += PREVIEW_SCREENSHOT_SCRIPT;
    // Keyboard events in the opaque preview cannot bubble to the editor.
    headPrefix += `<script>addEventListener('keydown', event => {
      if (event.key === 'Escape' && !event.isComposing) parent.postMessage({ type: 'od:preview-escape' }, '*');
    });</script>`;
    // srcdoc inherits Studio's base URL. Use the frame's own location for fragments.
    headPrefix += `<script>addEventListener('click', event => {
      if (event.defaultPrevented || event.button || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
      const link = event.target.closest?.('a');
      if (!link || link.hasAttribute('download')) return;
      const href = (link.getAttribute('href') ?? link.getAttribute('xlink:href'))?.trim();
      if (href == null || /^javascript:/i.test(href)) return;
      const target = link.getAttribute('target');
      if (target && target.toLowerCase() !== '_self') return;
      event.preventDefault();
      if (href.startsWith('#')) location.href = location.href.split('#')[0] + href;
    });</script>`;
    if (options?.dataFiles?.size) {
      headPrefix += buildInlinedDataFetchShimScript(options.dataFiles, options.entryPath);
    }
    if (options?.assetUrls?.size) {
      headPrefix += buildInlinedAssetMapScript(options.assetUrls, options.entryPath, patchedBody, options.jsByPath);
    }
    if (options?.jsByPath?.size) {
      const modResult = buildInlinedModuleMap(
        patchedBody,
        options.jsByPath,
        options.entryPath ?? 'index.html',
        options.paths,
      );
      patchedBody = modResult.bootstrapScript
        ? injectIntoHeadStart(modResult.html, modResult.bootstrapScript)
        : modResult.html;
    }
    if (options?.reportSlides) patchedBody = injectBeforeClose(patchedBody, SLIDE_REPORTER);
    if (looksLikeFixedDimensionDeck(patchedBody)) {
      patchedBody = injectBeforeClose(patchedBody, INTERACTIVE_FIXED_DECK_STAGE_FIT_SCRIPT);
    }
  }
  return `<!doctype html><meta http-equiv="Content-Security-Policy" content="${policy}">${headPrefix}${patchedBody}`;
}

export function buildStaticPreviewSrcDoc(body: string, policy: string): string {
  return injectPreviewStyleAndSingleCsp(body, policy, true);
}

/**
 * Build a sandboxed interactive preview document (`sandbox="allow-scripts"`, strictly
 * without `allow-same-origin`) with a single authoritative CSP so inline and inlined
 * project scripts execute cleanly while remaining origin-isolated from the host app.
 */
export function buildInteractivePreviewSrcDoc(
  body: string,
  policy: string,
  options?: {
    reportSlides?: boolean;
    dataFiles?: ReadonlyMap<string, PreviewDataFile>;
    jsByPath?: ReadonlyMap<string, string>;
    assetUrls?: ReadonlyMap<string, string>;
    paths?: ReadonlySet<string>;
    entryPath?: string;
  },
): string {
  return injectPreviewStyleAndSingleCsp(body, policy, false, options);
}

export interface ProjectScriptRef {
  start: number;
  end: number;
  path: string;
  type?: string;
  defer?: boolean;
}

function appendDeferredScripts(html: string, deferred: readonly string[]): string {
  if (!deferred.length) return html;
  const block = deferred.join('\n');
  let lastMatch: RegExpExecArray | null = null;
  const re = /<\/body\s*>/gi;
  for (let m; (m = re.exec(html)); ) lastMatch = m;
  if (lastMatch && lastMatch.index !== undefined) {
    return `${html.slice(0, lastMatch.index)}${block}${html.slice(lastMatch.index)}`;
  }
  return `${html}${block}`;
}

export function projectScripts(markup: string, owner: string, paths: ReadonlySet<string>): ProjectScriptRef[] {
  if (!/<script\b/i.test(markup)) return [];
  const scripts: ProjectScriptRef[] = [];
  const nodes: DefaultTreeAdapterMap['node'][] = [parse(markup, { sourceCodeLocationInfo: true })];
  while (nodes.length) {
    const node = nodes.pop()!;
    if ('childNodes' in node) {
      for (const child of node.childNodes) nodes.push(child);
    }
    if (!('tagName' in node) || node.tagName !== 'script' || !node.sourceCodeLocation) continue;
    const attrs = new Map(node.attrs.map(attr => [attr.name.toLowerCase(), attr.value]));
    const src = attrs.get('src');
    if (!src) continue;
    const path = rootRelativeProjectAssetPath(src, paths) ?? resolveRelativeAssetPath(owner, src);
    if (!path || !paths.has(path) || !/\.(?:m?js)$/i.test(path)) continue;
    scripts.push({
      start: node.sourceCodeLocation.startOffset,
      end: node.sourceCodeLocation.endOffset,
      path,
      type: attrs.get('type'),
      ...(attrs.has('defer') ? { defer: true } : {}),
    });
  }
  return scripts.sort((a, b) => a.start - b.start);
}

export function inlineProjectScripts(
  markup: string,
  scripts: readonly ProjectScriptRef[],
  jsByPath?: ReadonlyMap<string, string>,
): string {
  if (!scripts.length) return markup;
  let result = '';
  let cursor = 0;
  const deferredScripts: string[] = [];
  for (const script of scripts) {
    if (script.start < cursor) continue;
    result += markup.slice(cursor, script.start);
    cursor = script.end;
    const source = jsByPath?.get(script.path);
    if (source === undefined) continue;
    const isModule = script.type?.trim().toLowerCase() === 'module';
    const typeAttr = script.type
      ? ` type="${script.type.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`
      : '';
    const safe = source.replace(/<\/script/gi, s => '<\\/' + s.slice(2));
    if (script.defer && !isModule) {
      deferredScripts.push(
        `<script${typeAttr} data-inlined="${script.path.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}" data-od-deferred="1">${safe}</script>`,
      );
    } else {
      result += `<script${typeAttr} data-inlined="${script.path.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}">${safe}</script>`;
    }
  }
  return appendDeferredScripts(result + markup.slice(cursor), deferredScripts);
}

interface Sheet {
  start: number;
  end: number;
  path?: string;
  media?: string;
  disabled: boolean;
}

// Parse inertly, without initiating requests. Retain source offsets so the rest
// of the document (including its original html/body attributes) stays intact.
export function projectStylesheets(markup: string, owner: string, paths: ReadonlySet<string>): Sheet[] {
  if (!/<link\b|@import/i.test(markup)) return [];
  const sheets: Sheet[] = [];
  const nodes: DefaultTreeAdapterMap['node'][] = [parse(markup, { sourceCodeLocationInfo: true })];
  while (nodes.length) {
    const node = nodes.pop()!;
    if ('childNodes' in node) {
      for (const child of node.childNodes) nodes.push(child);
    }
    if (!('tagName' in node) || !node.sourceCodeLocation) continue;
    const { startTag, endTag } = node.sourceCodeLocation;
    if (node.tagName === 'style' && startTag && endTag) {
      // Keep all original style attributes. Only replace the raw text between the tags.
      sheets.push({ start: startTag.endOffset, end: endTag.startOffset, disabled: false });
    }
    if (node.tagName !== 'link') continue;
    const attrs = new Map(node.attrs.map(attr => [attr.name, attr.value]));
    const rel = attrs.get('rel')?.toLowerCase().split(/\s+/);
    if (!rel?.includes('stylesheet')) continue;
    const href = attrs.get('href') ?? '';
    const path = rootRelativeProjectAssetPath(href, paths) ?? resolveRelativeAssetPath(owner, href);
    if (!path || !paths.has(path) || !/\.css$/i.test(path)) continue;
    const { startOffset, endOffset } = node.sourceCodeLocation;
    sheets.push({ start: startOffset, end: endOffset, path, media: attrs.get('media'),
      disabled: attrs.has('disabled') || rel.includes('alternate') });
  }
  return sheets.sort((a, b) => a.start - b.start);
}

// Expand plain leading project imports in cascade order. The URL rewriter
// already resolved paths relative to each owner. Visit each URL once per
// sheet so cycles and diamond imports cannot grow the output exponentially.
function expandImports(text: string, cssByUrl?: ReadonlyMap<string, string>) {
  const pending = [text];
  const seen = new Set<string>();
  const leading = /^@import\s+url\(\s*(['"]?)(blob:[^'")\s#]+|about:blank)(?:[#?][^'")\s]*)?\1\s*\)\s*;/i;
  const output: string[] = [];
  while (pending.length) {
    const current = pending.pop()!.trimStart();
    const commentEnd = current.startsWith('/*') ? current.indexOf('*/', 2) : -1;
    if (commentEnd >= 0) {
      output.push(current.slice(0, commentEnd + 2));
      pending.push(current.slice(commentEnd + 2));
      continue;
    }
    const match = leading.exec(current);
    if (!match) { output.push(current); continue; }
    pending.push(current.slice(match[0].length));
    const url = match[2]!;
    const imported = cssByUrl?.get(url);
    if (imported && !seen.has(url)) {
      seen.add(url);
      pending.push(imported);
    }
  }
  return output.join('\n');
}

// srcdoc inherits the host CSP. The shell allows inline styles but blocks
// blob: stylesheets. Never place a pending about:blank link in the frame.
export function renderPreviewMarkup(markup: string, sheets: Sheet[],
  assets: { urls: Map<string, string>; cssByUrl: Map<string, string>; jsByPath?: Map<string, string> } | undefined,
  rewrite: (html: string) => string,
  scripts: readonly ProjectScriptRef[] = [],
  paths?: ReadonlySet<string>) {
  type Segment =
    | { kind: 'sheet'; start: number; end: number; sheet: Sheet }
    | { kind: 'script'; start: number; end: number; script: ProjectScriptRef };
  const segments: Segment[] = [
    ...sheets.map(sheet => ({ kind: 'sheet' as const, start: sheet.start, end: sheet.end, sheet })),
    ...scripts.map(script => ({ kind: 'script' as const, start: script.start, end: script.end, script })),
  ].sort((a, b) => a.start - b.start);

  let result = '';
  let cursor = 0;
  const deferredScripts: string[] = [];
  for (const segment of segments) {
    if (segment.start < cursor) continue;
    result += rewrite(markup.slice(cursor, segment.start));
    cursor = segment.end;
    if (segment.kind === 'sheet') {
      const { sheet } = segment;
      const text = sheet.path ? assets?.cssByUrl.get(assets.urls.get(sheet.path) ?? '')
        : rewrite(markup.slice(sheet.start, sheet.end));
      if (sheet.disabled || !text) continue;
      const media = sheet.media ? ` media="${sheet.media.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"` : '';
      // A raw-text end tag in a CSS string or comment must never become markup.
      const safe = expandImports(text, assets?.cssByUrl).replace(/<(?=\/style)/gi, '\\3c ');
      result += sheet.path ? `<style${media}>${safe}</style>` : safe;
    } else {
      const { script } = segment;
      const rawSource = assets?.jsByPath?.get(script.path);
      if (rawSource === undefined) continue;
      const isModule = script.type?.trim().toLowerCase() === 'module';
      const source = isModule && paths
        ? rewriteLocalModuleSpecifiers(rawSource, script.path, paths).code
        : rawSource;
      const typeAttr = script.type
        ? ` type="${script.type.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}"`
        : '';
      const safe = source.replace(/<\/script/gi, s => '<\\/' + s.slice(2));
      if (script.defer && !isModule) {
        deferredScripts.push(
          `<script${typeAttr} data-inlined="${script.path.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}" data-od-deferred="1">${safe}</script>`,
        );
      } else {
        result += `<script${typeAttr} data-inlined="${script.path.replaceAll('&', '&amp;').replaceAll('"', '&quot;')}">${safe}</script>`;
      }
    }
  }
  return appendDeferredScripts(result + rewrite(markup.slice(cursor)), deferredScripts);
}

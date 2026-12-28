import type { BrowserPickedElement } from './browser.ts';
import { DESIGN_ANNOTATION_BRIDGE } from './design-annotation-bridge.ts';
import { DESIGN_DECK_BRIDGE } from './design-deck-bridge.ts';
import { localGamePreviewHostPattern } from './local-game-preview.ts';
import type { SuperAgentBrowserAnnotation, SuperAgentResourceAttachment } from './super-agent.ts';

const BRIDGE_TOKEN_RE = /^[a-zA-Z0-9_-]{8,64}$/;
export const PREVIEW_CAPTURE_MAX_EDGE = 1600;
// Signed preview paths: a game's `/play/~t/<token>/` (or `/play/t/om_gpt_.../`) and a cloud design project's
// `/design/raw/<id>/~t/<token>/` (OPEND-6489). Redaction keeps the prefix and drops the token segment.
const PREVIEW_PATH_TOKEN_RE = /(\/play\/|\/design\/raw\/[^/\s?#)'"]+\/)(?:~t\/[^/\s?#)'"]+|t\/om_gpt_[^/\s?#)'"]+)(?:\/|$)/g;
const PREVIEW_PATH_HAS_TOKEN_RE = /(?:\/play\/|\/design\/raw\/[^/?#]+\/)(?:~t\/[^/?#]+|t\/om_gpt_[^/?#]+)(?:\/|$)/;
const PREVIEW_ROUTE_PATH_RE = /^\/(?:motion-api|cloud-api|api)\/(?:games\/[^/]+\/play|design\/raw\/[^/]+)(?:\/|$)/;
const RAW_PREVIEW_TOKEN_RE = /\bom_(?:gpt|dpt)_[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+(?![A-Za-z0-9_-])/g;
const CLOUDFLARE_BEACON_SCRIPT_RE = /^https:\/\/static\.cloudflareinsights\.com\/beacon\.min\.js(?:\/v[0-9a-fA-F]+)?(?:[?#]|$)/;

export function isValidPreviewBridgeToken(raw: unknown): raw is string {
  return typeof raw === 'string' && BRIDGE_TOKEN_RE.test(raw);
}

function normalizeOrigin(raw: string | null | undefined): string {
  if (!raw || typeof raw !== 'string') return '';
  try {
    return new URL(raw).origin;
  } catch {
    return '';
  }
}

function stripBridgeQueryParams(input: string): string {
  let out = input;
  for (let pass = 0; pass < 4; pass++) {
    const next = out.replace(
      /([?&])(?:omBridge|gpt)=[A-Za-z0-9_.~%-]*(&)?/g,
      (_match, prefix: string, trailingAmp?: string) => {
        if (prefix === '?') return trailingAmp ? '?' : '';
        return trailingAmp ? '&' : '';
      },
    );
    if (next === out) break;
    out = next;
  }
  return out;
}

/**
 * Redact signed game and design preview path tokens (`/~t/om_gpt_.../`, `/t/om_gpt_.../` or
 * `/design/raw/<id>/~t/om_dpt_.../`), query tokens (`omBridge`, `gpt`), and raw `om_gpt_`/`om_dpt_`
 * strings from console messages and stack traces before persisting or forwarding them to an Agent.
 */
export function sanitizePreviewBridgeText(text: string, isolatedOrigin?: string | null): string {
  if (!text) return text;
  let out = text.replace(PREVIEW_PATH_TOKEN_RE, '$1');
  const normalizedIsolated = normalizeOrigin(isolatedOrigin);
  if (normalizedIsolated) {
    const escapedOrigin = normalizedIsolated.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    out = out.replace(new RegExp(`${escapedOrigin}(?=/(?:motion-api|cloud-api|api)/(?:games/[^/\\s]+/play|design/raw/[^/\\s]+)(?:/|$))`, 'g'), '');
  }
  out = out.replace(/http:\/\/opengame-preview-[a-f0-9]{24}\.localhost:\d+(?=\/(?:motion-api|cloud-api|api)\/games\/[^/\s]+\/play(?:\/|$))/gi, '');
  const withoutQueryTokens = stripBridgeQueryParams(out);
  return withoutQueryTokens.replace(RAW_PREVIEW_TOKEN_RE, '[redacted]');
}

/**
 * Redact signed preview tokens (`/~t/om_gpt_.../`) and bridge query parameters (`omBridge`, `gpt`)
 * from preview URLs, and strip isolated preview origins down to canonical app-relative paths
 * before persisting into annotations, UI subtitles, or snapshot requests.
 */
export function sanitizePreviewPageUrl(rawUrl: string, isolatedOrigin?: string | null): string {
  if (!rawUrl) return rawUrl;
  const trimmed = rawUrl.trim();
  const isAbsolute = /^[a-z][a-z0-9+.-]*:/i.test(trimmed);
  if (isAbsolute && !/^https?:/i.test(trimmed)) {
    return trimmed;
  }
  try {
    const base = typeof window !== 'undefined' && window.location?.href ? window.location.href : 'http://localhost';
    const parsed = new URL(trimmed, base);
    const hadPathToken = PREVIEW_PATH_HAS_TOKEN_RE.test(parsed.pathname);
    const normalizedIsolated = normalizeOrigin(isolatedOrigin);
    const isIsolatedOrigin = Boolean(
      isAbsolute && (
        (normalizedIsolated && parsed.origin === normalizedIsolated)
        || localGamePreviewHostPattern.test(parsed.hostname)
        || (hadPathToken && PREVIEW_ROUTE_PATH_RE.test(parsed.pathname))
      ),
    );
    parsed.pathname = parsed.pathname.replace(PREVIEW_PATH_TOKEN_RE, '$1');
    parsed.searchParams.delete('gpt');
    parsed.searchParams.delete('omBridge');
    if (!isAbsolute || isIsolatedOrigin) {
      return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    }
    return parsed.href;
  } catch {
    return sanitizePreviewBridgeText(trimmed, isolatedOrigin);
  }
}

/** Redact preview origins and signed tokens across every string field of a picked DOM element. */
export function sanitizePickedElement(
  element: BrowserPickedElement,
  isolatedOrigin?: string | null,
): BrowserPickedElement {
  const cleanStyles: Record<string, string> = {};
  if (element.styles && typeof element.styles === 'object') {
    for (const [key, value] of Object.entries(element.styles)) {
      cleanStyles[key] = typeof value === 'string'
        ? sanitizePreviewBridgeText(value, isolatedOrigin)
        : String(value);
    }
  }
  return {
    ...element,
    selector: sanitizePreviewBridgeText(element.selector, isolatedOrigin),
    label: sanitizePreviewBridgeText(element.label, isolatedOrigin),
    ...(element.text !== undefined ? { text: sanitizePreviewBridgeText(element.text, isolatedOrigin) } : {}),
    htmlPreview: sanitizePreviewBridgeText(element.htmlPreview, isolatedOrigin),
    styles: cleanStyles,
    pageUrl: sanitizePreviewPageUrl(element.pageUrl, isolatedOrigin),
    ...(element.pageTitle !== undefined ? { pageTitle: sanitizePreviewBridgeText(element.pageTitle, isolatedOrigin) } : {}),
    ...(element.sourceFile !== undefined ? { sourceFile: sanitizePreviewBridgeText(element.sourceFile, isolatedOrigin) } : {}),
  };
}

/** Redact preview origins, `om_gpt_*`, and `omBridge` tokens across an entire browser annotation payload. */
export function sanitizeBrowserAnnotation(
  annotation: SuperAgentBrowserAnnotation,
  isolatedOrigin?: string | null,
): SuperAgentBrowserAnnotation {
  return {
    ...annotation,
    pageUrl: sanitizePreviewPageUrl(annotation.pageUrl, isolatedOrigin),
    ...(annotation.pageTitle !== undefined ? { pageTitle: sanitizePreviewBridgeText(annotation.pageTitle, isolatedOrigin) } : {}),
    ...(annotation.comment !== undefined ? { comment: sanitizePreviewBridgeText(annotation.comment, isolatedOrigin) } : {}),
    ...(annotation.element ? { element: sanitizePickedElement(annotation.element, isolatedOrigin) } : {}),
    ...(annotation.compositionPath !== undefined
      ? { compositionPath: sanitizePreviewBridgeText(annotation.compositionPath, isolatedOrigin) }
      : {}),
    ...(annotation.selectedElements?.length
      ? {
          selectedElements: annotation.selectedElements.map(item => ({
            ...item,
            label: sanitizePreviewBridgeText(item.label, isolatedOrigin),
            selector: sanitizePreviewBridgeText(item.selector, isolatedOrigin),
            ...(item.sourceFile !== undefined ? { sourceFile: sanitizePreviewBridgeText(item.sourceFile, isolatedOrigin) } : {}),
            ...(item.text !== undefined ? { text: sanitizePreviewBridgeText(item.text, isolatedOrigin) } : {}),
          })),
        }
      : {}),
    ...(annotation.timelineClips?.length
      ? {
          timelineClips: annotation.timelineClips.map(item => ({
            ...item,
            label: sanitizePreviewBridgeText(item.label, isolatedOrigin),
            ...(item.sourceFile !== undefined ? { sourceFile: sanitizePreviewBridgeText(item.sourceFile, isolatedOrigin) } : {}),
            ...(item.selector !== undefined ? { selector: sanitizePreviewBridgeText(item.selector, isolatedOrigin) } : {}),
            ...(item.src !== undefined ? { src: sanitizePreviewBridgeText(item.src, isolatedOrigin) } : {}),
          })),
        }
      : {}),
    ...(annotation.consoleErrors?.length
      ? { consoleErrors: annotation.consoleErrors.map(line => sanitizePreviewBridgeText(line, isolatedOrigin)) }
      : {}),
    ...(annotation.filePath !== undefined ? { filePath: sanitizePreviewBridgeText(annotation.filePath, isolatedOrigin) } : {}),
    ...(annotation.codeSnippet !== undefined ? { codeSnippet: sanitizePreviewBridgeText(annotation.codeSnippet, isolatedOrigin) } : {}),
  };
}

/**
 * A browser annotation subtitle is either a preview URL or plain text (an element selector or a page title), so a
 * subtitle only goes through URL normalization when it actually starts an absolute or app-relative URL. Anything else
 * keeps its literal text and only loses embedded tokens.
 */
function sanitizeAnnotationSubtitle(subtitle: string, isolatedOrigin?: string | null): string {
  const trimmed = subtitle.trim();
  if (trimmed && (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('/'))) {
    return sanitizePreviewPageUrl(trimmed, isolatedOrigin);
  }
  return sanitizePreviewBridgeText(subtitle, isolatedOrigin);
}

/** Redact preview tokens inside browser-annotation attachments before persisting or forwarding them. */
export function sanitizeResourceAttachment(
  attachment: SuperAgentResourceAttachment,
  isolatedOrigin?: string | null,
): SuperAgentResourceAttachment {
  if (!attachment || attachment.kind !== 'browser-annotation' || !attachment.annotation) {
    return attachment;
  }
  return {
    ...attachment,
    title: sanitizePreviewBridgeText(attachment.title, isolatedOrigin),
    ...(attachment.subtitle !== undefined ? { subtitle: sanitizeAnnotationSubtitle(attachment.subtitle, isolatedOrigin) } : {}),
    annotation: sanitizeBrowserAnnotation(attachment.annotation, isolatedOrigin),
  };
}

export function buildPreviewBridgeScript(token: string, designAnnotations = false, parentOrigin?: string): string {
  const safeToken = JSON.stringify(token);
  const safeParentOrigin = JSON.stringify(normalizeOrigin(parentOrigin));
  return `<script data-om-preview-bridge>
(function(){
  if (window.__omPreviewBridgeInstalled) return;
  window.__omPreviewBridgeInstalled = true;
  var TOKEN = ${safeToken};
  var PARENT_ORIGIN = ${safeParentOrigin};
  var TARGET_ORIGIN = PARENT_ORIGIN || '*';
${designAnnotations ? DESIGN_ANNOTATION_BRIDGE + DESIGN_DECK_BRIDGE : ''}
  var pick = false;
  var consoleSent = 0;
  var MAX_CONSOLE = 200;

  try {
    var CanvasProto = typeof HTMLCanvasElement !== 'undefined' ? HTMLCanvasElement.prototype : null;
    var origGetContext = CanvasProto && CanvasProto.getContext;
    if (typeof origGetContext === 'function') {
      CanvasProto.getContext = function(type, attrs) {
        if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') {
          var merged = {};
          if (attrs && typeof attrs === 'object') {
            var keys = Object.keys(attrs);
            for (var ki = 0; ki < keys.length; ki++) merged[keys[ki]] = attrs[keys[ki]];
          }
          merged.preserveDrawingBuffer = true;
          try {
            var ctx = origGetContext.call(this, type, merged);
            if (ctx) return ctx;
          } catch (e) {}
        }
        return origGetContext.apply(this, arguments);
      };
    }
  } catch (e) {}

  function sanitizeText(raw) {
    var out = String(raw || '').replace(/(\\/play\\/|\\/design\\/raw\\/[^/\\s?#)'"]+\\/)(?:~t\\/[^/\\s?#)'"]+|t\\/om_gpt_[^/\\s?#)'"]+)(?:\\/|$)/g, '$1');
    if (PARENT_ORIGIN && location && location.origin && location.origin !== 'null') {
      var escapedLoc = location.origin.replace(/[.*+?^$\{\}()|[\\]\\\\]/g, '\\\\$&');
      out = out.replace(new RegExp(escapedLoc + '(?=\\/(?:motion-api|cloud-api|api)\\/(?:games\\/[^/\\\\s]+\\/play|design\\/raw\\/[^/\\\\s]+)(?:\\/|$))', 'g'), '');
    }
    for (var pass = 0; pass < 4; pass++) {
      var next = out.replace(/([?&])(?:omBridge|gpt)=[A-Za-z0-9_.~%-]*(&)?/g, function(_, p, amp) {
        if (p === '?') return amp ? '?' : '';
        return amp ? '&' : '';
      });
      if (next === out) break;
      out = next;
    }
    return out.replace(/\\bom_(?:gpt|dpt)_[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]+(?![A-Za-z0-9_-])/g, '[redacted]');
  }

  function sanitizeUrl(raw) {
    if (!raw) return '';
    try {
      var parsed = new URL(String(raw), location.href);
      var hadToken = /(?:\\/play\\/|\\/design\\/raw\\/[^/?#]+\\/)(?:~t\\/[^/?#]+|t\\/om_gpt_[^/?#]+)(?:\\/|$)/.test(parsed.pathname);
      parsed.pathname = parsed.pathname.replace(/(\\/play\\/|\\/design\\/raw\\/[^/?#]+\\/)(?:~t\\/[^/?#]+|t\\/om_gpt_[^/?#]+)(?:\\/|$)/g, '$1');
      parsed.searchParams.delete('omBridge');
      parsed.searchParams.delete('gpt');
      if (hadToken && /^\\/(?:motion-api|cloud-api|api)\\/(?:games\\/[^/]+\\/play|design\\/raw\\/[^/]+)(?:\\/|$)/.test(parsed.pathname)) {
        return parsed.pathname + parsed.search + parsed.hash;
      }
      return parsed.href;
    } catch (e) {
      return sanitizeText(raw);
    }
  }

  function safeSerialize(val) {
    if (typeof val === 'string') return val;
    if (val instanceof Error) return val.stack || val.message || String(val);
    if (val === null || val === undefined || typeof val === 'number' || typeof val === 'boolean') return String(val);
    try { return JSON.stringify(val); } catch (e) { return String(val); }
  }

  function postConsole(level, text, url, line) {
    if (consoleSent >= MAX_CONSOLE) return;
    consoleSent++;
    var clean = sanitizeText(String(text || '')).replace(/\\s+/g, ' ').trim().slice(0, 600);
    if (!clean) return;
    var cleanUrl = url ? sanitizeUrl(url).slice(0, 400) : undefined;
    try {
      window.parent.postMessage({
        type: 'om:preview-console',
        token: TOKEN,
        level: level,
        text: clean,
        url: cleanUrl,
        line: typeof line === 'number' && isFinite(line) ? line : undefined,
        timestamp: Date.now()
      }, TARGET_ORIGIN);
    } catch (e) {}
  }

  ['error', 'warn', 'log'].forEach(function(method) {
    var orig = console[method];
    if (typeof orig !== 'function') return;
    console[method] = function() {
      try {
        var parts = [];
        for (var i = 0; i < arguments.length; i++) parts.push(safeSerialize(arguments[i]));
        var joined = parts.join(' ').trim();
        if (joined) postConsole(method, joined);
      } catch (e) {}
      return orig.apply(this, arguments);
    };
  });

  window.addEventListener('error', function(e) {
    if (e && e.target && e.target !== window) {
      var t = e.target;
      if (t.localName === 'script' && ${CLOUDFLARE_BEACON_SCRIPT_RE}.test(t.src)) return;
      var src = t.src || t.href || '';
      if (src) postConsole('error', 'Failed to load resource: ' + src, src);
      return;
    }
    postConsole('error', (e && (e.message || (e.error && e.error.message))) || 'Uncaught runtime error', e && e.filename, e && e.lineno);
  }, true);

  window.addEventListener('unhandledrejection', function(e) {
    var reason = e && e.reason;
    var msg = reason instanceof Error ? (reason.stack || reason.message) : safeSerialize(reason);
    postConsole('error', 'Unhandled rejection: ' + msg);
  });

  var userInteractedSent = false;
  function notifyUserInteracted() {
    if (userInteractedSent) return;
    userInteractedSent = true;
    try {
      window.parent.postMessage({ type: 'om:preview-user-interacted', token: TOKEN }, TARGET_ORIGIN);
    } catch (e) {}
    window.removeEventListener('pointerdown', notifyUserInteracted, true);
    window.removeEventListener('keydown', notifyUserInteracted, true);
    window.removeEventListener('touchstart', notifyUserInteracted, true);
  }
  window.addEventListener('pointerdown', notifyUserInteracted, { capture: true, passive: true });
  window.addEventListener('keydown', notifyUserInteracted, { capture: true, passive: true });
  window.addEventListener('touchstart', notifyUserInteracted, { capture: true, passive: true });

  var box = document.createElement('div');
  box.setAttribute('data-om-preview-ui', '1');
  box.style.cssText = 'position:fixed;pointer-events:none;z-index:2147483647;outline:2px solid Highlight;background:color-mix(in srgb, Highlight 14%, transparent);border-radius:4px;display:none;transition:all 60ms ease;';
  var tagPill = document.createElement('span');
  tagPill.setAttribute('data-om-preview-ui', '1');
  tagPill.style.cssText = 'position:absolute;left:0;bottom:calc(100% + 4px);padding:2px 6px;border-radius:4px;background:Highlight;color:HighlightText;font:600 11px/1.3 ui-monospace,SFMono-Regular,Menlo,monospace;white-space:nowrap;max-width:280px;overflow:hidden;text-overflow:ellipsis;';
  box.appendChild(tagPill);

  function mountBox() {
    if (!box.isConnected && document.body) document.body.appendChild(box);
  }
  function hideBox() {
    box.style.display = 'none';
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountBox);
  else mountBox();

  function cleanClasses(node) {
    var out = [];
    var list = node.classList || [];
    for (var i = 0; i < list.length && out.length < 6; i++) {
      var c = list[i];
      if (c && c.length <= 40 && !/^(hover|active|focus|focus-visible|focus-within|js-|om-)/.test(c)) out.push(c);
    }
    return out;
  }

  function escapeIdent(val) {
    if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(val);
    return String(val).replace(/[^a-zA-Z0-9_-]/g, function(ch) { return '\\\\' + ch; });
  }

  function selectorFor(node) {
    if (!node || node.nodeType !== 1) return '';
    if (node.id && !/^\\d/.test(node.id)) return '#' + escapeIdent(node.id);
    var parts = [];
    var cur = node;
    for (var depth = 0; cur && cur.nodeType === 1 && cur !== document.body && cur !== document.documentElement && depth < 5; depth++) {
      if (cur.id && !/^\\d/.test(cur.id)) {
        parts.unshift('#' + escapeIdent(cur.id));
        break;
      }
      var tag = cur.tagName.toLowerCase();
      var classes = cleanClasses(cur).slice(0, 2);
      var seg = tag + (classes.length ? '.' + classes.map(escapeIdent).join('.') : '');
      var parent = cur.parentElement;
      if (parent && !classes.length) {
        var sibs = [];
        for (var k = 0; k < parent.children.length; k++) {
          if (parent.children[k].tagName === cur.tagName) sibs.push(parent.children[k]);
        }
        if (sibs.length > 1) seg += ':nth-of-type(' + (sibs.indexOf(cur) + 1) + ')';
      }
      parts.unshift(seg);
      cur = parent;
    }
    return parts.join(' > ') || node.tagName.toLowerCase();
  }

  function deepElementAt(cx, cy) {
    var cur = document.elementFromPoint(cx, cy);
    for (var d = 0; cur && cur.shadowRoot && d < 8; d++) {
      var inner = cur.shadowRoot.elementFromPoint(cx, cy);
      if (!inner || inner === cur) break;
      cur = inner;
    }
    return cur;
  }

  function describe(el) {
    var rect = el.getBoundingClientRect();
    var computed = getComputedStyle(el);
    var styleKeys = ['display', 'position', 'width', 'height', 'color', 'backgroundColor', 'fontSize', 'fontWeight', 'fontFamily', 'padding', 'margin', 'borderRadius', 'gap', 'zIndex'];
    var styles = {};
    for (var i = 0; i < styleKeys.length; i++) {
      var k = styleKeys[i];
      if (computed[k]) styles[k] = String(computed[k]);
    }
    var componentName, sourceFile, sourceLine, sourceColumn;
    try {
      var ownKeys = Object.keys(el);
      for (var j = 0; j < ownKeys.length; j++) {
        var key = ownKeys[j];
        if (key.indexOf('__reactFiber$') === 0 || key.indexOf('__reactInternalInstance$') === 0) {
          var fiber = el[key];
          for (var h = 0; fiber && h < 16; h++) {
            var ft = fiber.type;
            if (ft && (typeof ft === 'function' || typeof ft === 'object')) {
              var n = ft.displayName || ft.name;
              if (n && !componentName) componentName = String(n);
            }
            var dbg = fiber._debugSource;
            if (dbg && dbg.fileName && !sourceFile) {
              sourceFile = String(dbg.fileName);
              if (typeof dbg.lineNumber === 'number') sourceLine = dbg.lineNumber;
              if (typeof dbg.columnNumber === 'number') sourceColumn = dbg.columnNumber;
            }
            if (componentName && sourceFile) break;
            fiber = fiber.return;
          }
          break;
        }
      }
      if (!componentName || !sourceFile) {
        var vc = el.__vueParentComponent;
        if (vc && vc.type) {
          componentName = componentName || vc.type.__name || vc.type.name;
          sourceFile = sourceFile || vc.type.__file;
        }
      }
      if (!componentName || !sourceFile) {
        var attrEl = el;
        for (var a = 0; attrEl && a < 6; a++) {
          componentName = componentName || attrEl.getAttribute('data-component') || undefined;
          sourceFile = sourceFile || attrEl.getAttribute('data-source-file') || undefined;
          if (componentName && sourceFile) break;
          attrEl = attrEl.parentElement;
        }
      }
    } catch (e) {}

    var tagName = el.tagName.toLowerCase();
    var classes = cleanClasses(el);
    var rawText = sanitizeText(el.innerText || el.textContent || '').replace(/\\s+/g, ' ').trim().slice(0, 240);
    var ariaLabel = sanitizeText(el.getAttribute('aria-label') || '').trim();
    var label = ariaLabel || (rawText ? rawText.slice(0, 48) : tagName);
    var htmlPreview = sanitizeText(el.outerHTML || '').replace(/\\s+/g, ' ').trim().slice(0, 400);
    var safeSourceFile = sourceFile ? sanitizeText(sourceFile) : undefined;
    var safeTitle = sanitizeText(document.title || '').slice(0, 300);
    return {
      tagName: tagName,
      selector: selectorFor(el),
      id: el.id || undefined,
      classes: classes.length ? classes : undefined,
      label: label,
      text: rawText || undefined,
      htmlPreview: htmlPreview,
      styles: styles,
      rect: { x: Math.round(rect.left), y: Math.round(rect.top), width: Math.round(rect.width), height: Math.round(rect.height) },
      viewport: { width: innerWidth, height: innerHeight },
      pageUrl: sanitizeUrl(location.href),
      pageTitle: safeTitle,
      componentName: componentName,
      sourceFile: safeSourceFile,
      sourceLine: sourceLine,
      sourceColumn: sourceColumn
    };
  }

  document.addEventListener('mousemove', function(e) {
    if (!pick) { hideBox(); return; }
    mountBox();
    var el = deepElementAt(e.clientX, e.clientY);
    if (!el || el === box || box.contains(el) || el === document.documentElement || el === document.body) { hideBox(); return; }
    var r = el.getBoundingClientRect();
    box.style.display = 'block';
    box.style.left = r.left + 'px';
    box.style.top = r.top + 'px';
    box.style.width = r.width + 'px';
    box.style.height = r.height + 'px';
    if (r.top < 28) {
      tagPill.style.bottom = 'auto';
      tagPill.style.top = r.bottom + 26 <= innerHeight ? 'calc(100% + 4px)' : '4px';
    } else {
      tagPill.style.top = 'auto';
      tagPill.style.bottom = 'calc(100% + 4px)';
    }
    tagPill.textContent = selectorFor(el);
  }, true);

  document.addEventListener('mouseleave', hideBox, true);

  document.addEventListener('click', function(e) {
    if (!pick) return;
    var el = deepElementAt(e.clientX, e.clientY) || e.target;
    if (!el || el === box || box.contains(el)) return;
    e.preventDefault();
    e.stopPropagation();
    var described = describe(el);
    window.parent.postMessage({
      type: 'om:preview-pick',
      token: TOKEN,
      element: described,
      viewport: described.viewport,
      rect: described.rect${designAnnotations ? ',\n      scroll: designAnnotationScroll(el.parentElement)' : ''}
    }, TARGET_ORIGIN);
  }, true);

  function canvasHasVisiblePixels(canvas) {
    try {
      var probe = document.createElement('canvas');
      probe.width = 16;
      probe.height = 16;
      var pctx = probe.getContext('2d');
      if (!pctx) return true;
      pctx.drawImage(canvas, 0, 0, 16, 16);
      var data = pctx.getImageData(0, 0, 16, 16).data;
      for (var i = 3; i < data.length; i += 4) {
        if (data[i] > 0) return true;
      }
      return false;
    } catch (e) {
      return true;
    }
  }

  function isNonTransparentColor(color) {
    if (!color || color === 'transparent') return false;
    var m = /^rgba\\(\\s*[\\d.]+\\s*,\\s*[\\d.]+\\s*,\\s*[\\d.]+\\s*,\\s*([\\d.]+)\\s*\\)$/i.exec(String(color).trim());
    if (m && parseFloat(m[1]) <= 0.001) return false;
    return true;
  }

  function traceRoundedRect(ctx, x, y, w, h, radius) {
    var r = Math.max(0, Math.min(radius || 0, w / 2, h / 2));
    ctx.beginPath();
    if (r <= 0.5) {
      ctx.rect(x, y, w, h);
      return;
    }
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  function fillBackgroundGradient(ctx, bgImage, x, y, w, h) {
    if (!bgImage || bgImage === 'none' || bgImage.indexOf('gradient(') === -1) return false;
    var colorMatches = bgImage.match(/rgba?\([^)]+\)|#[0-9a-fA-F]{3,8}/g);
    if (!colorMatches || colorMatches.length < 2) return false;
    try {
      var grad = ctx.createLinearGradient(x, y, x, y + h);
      for (var i = 0; i < colorMatches.length; i++) {
        grad.addColorStop(i / (colorMatches.length - 1), colorMatches[i]);
      }
      ctx.fillStyle = grad;
      ctx.fill();
      return true;
    } catch (e) {
      return false;
    }
  }

  function isSkippedCaptureTag(tag) {
    return tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'TEMPLATE' || tag === 'HEAD' || tag === 'META' || tag === 'LINK';
  }

  function hasVisibleDomOverlay(primaryCanvas) {
    try {
      if (!document || !document.body || typeof getComputedStyle !== 'function') return false;
      var vw = innerWidth || (document.documentElement && document.documentElement.clientWidth) || 0;
      var vh = innerHeight || (document.documentElement && document.documentElement.clientHeight) || 0;
      if (vw <= 0 || vh <= 0) return false;
      var nodes = document.body.querySelectorAll('*');
      var limit = Math.min(nodes.length, 400);
      for (var i = 0; i < limit; i++) {
        var el = nodes[i];
        if (!el || el === primaryCanvas || el === box || (box && box.contains && box.contains(el))) continue;
        var tag = el.tagName ? String(el.tagName).toUpperCase() : '';
        if (isSkippedCaptureTag(tag) || tag === 'CANVAS') continue;
        var r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
        if (!r || r.width < 2 || r.height < 2 || r.right <= 0 || r.bottom <= 0 || r.left >= vw || r.top >= vh) continue;
        var cs = getComputedStyle(el);
        if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01) continue;
        var isCanvasAncestor = Boolean(primaryCanvas && el.contains && el.contains(primaryCanvas));
        if (!isCanvasAncestor) {
          if (tag === 'IMG' || tag === 'SVG' || tag === 'BUTTON' || tag === 'INPUT' || tag === 'TEXTAREA') return true;
          if (isNonTransparentColor(cs.backgroundColor) || (cs.backgroundImage && cs.backgroundImage !== 'none')) return true;
          if (parseFloat(cs.borderTopWidth) > 0 && cs.borderTopStyle !== 'none' && isNonTransparentColor(cs.borderTopColor)) return true;
        }
        for (var ci = 0; ci < el.childNodes.length; ci++) {
          var cn = el.childNodes[ci];
          if (cn && cn.nodeType === 3 && String(cn.nodeValue || '').trim()) return true;
        }
      }
      return false;
    } catch (e) {
      return false;
    }
  }

  function captureDomViewport() {
    try {
      if (!document || !document.body || typeof document.createElement !== 'function' || typeof getComputedStyle !== 'function') {
        return null;
      }
      var vw = Math.max(0, innerWidth || (document.documentElement && document.documentElement.clientWidth) || 0);
      var vh = Math.max(0, innerHeight || (document.documentElement && document.documentElement.clientHeight) || 0);
      if (vw <= 0 || vh <= 0) return null;
      var maxEdge = ${PREVIEW_CAPTURE_MAX_EDGE};
      var dpr = Math.min(typeof devicePixelRatio === 'number' && devicePixelRatio > 0 ? devicePixelRatio : 1, 2);
      var scale = Math.min(dpr, maxEdge / Math.max(vw, vh));
      if (!isFinite(scale) || scale <= 0) scale = 1;
      var outW = Math.max(1, Math.min(maxEdge, Math.round(vw * scale)));
      var outH = Math.max(1, Math.min(maxEdge, Math.round(vh * scale)));

      function renderPass(includeExternalMedia) {
        var offscreen = document.createElement('canvas');
        offscreen.width = outW;
        offscreen.height = outH;
        var ctx = offscreen.getContext('2d');
        if (!ctx) return null;
        ctx.save();
        ctx.scale(outW / vw, outH / vh);

        var htmlStyle = document.documentElement ? getComputedStyle(document.documentElement) : null;
        var bodyStyle = getComputedStyle(document.body);
        var rootBg = (bodyStyle && isNonTransparentColor(bodyStyle.backgroundColor) && bodyStyle.backgroundColor)
          || (htmlStyle && isNonTransparentColor(htmlStyle.backgroundColor) && htmlStyle.backgroundColor)
          || '';
        var rootBgImage = (bodyStyle && bodyStyle.backgroundImage && bodyStyle.backgroundImage !== 'none' && bodyStyle.backgroundImage)
          || (htmlStyle && htmlStyle.backgroundImage && htmlStyle.backgroundImage !== 'none' && htmlStyle.backgroundImage)
          || '';
        if (rootBg) {
          ctx.fillStyle = rootBg;
          ctx.fillRect(0, 0, vw, vh);
        }
        if (rootBgImage) {
          traceRoundedRect(ctx, 0, 0, vw, vh, 0);
          fillBackgroundGradient(ctx, rootBgImage, 0, 0, vw, vh);
        }

        var visualCount = 0;
        var visited = 0;
        var MAX_NODES = 1200;

        // Paint visible <canvas> elements first so DOM HUD siblings placed earlier in markup stay visible above the game surface.
        var allCanvases = document.body.querySelectorAll ? document.body.querySelectorAll('canvas') : [];
        for (var ci0 = 0; ci0 < Math.min(allCanvases.length, 32); ci0++) {
          var canvasEl = allCanvases[ci0];
          if (!canvasEl || canvasEl.width <= 0 || canvasEl.height <= 0) continue;
          var ccs = getComputedStyle(canvasEl);
          if (!ccs || ccs.display === 'none' || ccs.visibility === 'hidden') continue;
          var calpha = parseFloat(ccs.opacity);
          if (isNaN(calpha)) calpha = 1;
          if (calpha <= 0.01) continue;
          var cr = canvasEl.getBoundingClientRect ? canvasEl.getBoundingClientRect() : null;
          if (!cr || cr.width <= 0 || cr.height <= 0 || cr.right <= 0 || cr.bottom <= 0 || cr.left >= vw || cr.top >= vh) continue;
          if (canvasHasVisiblePixels(canvasEl)) {
            try {
              if (includeExternalMedia || isCanvasUntainted(canvasEl)) {
                ctx.save();
                ctx.globalAlpha = Math.max(0, Math.min(1, calpha));
                ctx.drawImage(canvasEl, cr.left, cr.top, cr.width, cr.height);
                ctx.restore();
                visualCount++;
              }
            } catch (e) {}
          }
        }

        function paintElement(el, parentAlpha) {
          if (!el || visited >= MAX_NODES) return;
          if (el === box || (box && box.contains && box.contains(el))) return;
          var tag = el.tagName ? String(el.tagName).toUpperCase() : '';
          if (isSkippedCaptureTag(tag)) return;
          visited++;

          var cs = getComputedStyle(el);
          if (!cs || cs.display === 'none' || cs.visibility === 'hidden') return;
          var opacity = parseFloat(cs.opacity);
          if (isNaN(opacity)) opacity = 1;
          var alpha = parentAlpha * Math.max(0, Math.min(1, opacity));
          if (alpha <= 0.01) return;

          var r = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
          var inView = Boolean(r && r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < vw && r.top < vh);

          if (inView) {
            ctx.save();
            ctx.globalAlpha = alpha;
            var radius = parseFloat(cs.borderTopLeftRadius || cs.borderRadius) || 0;
            var isRoot = el === document.body || el === document.documentElement;
            if (!isRoot) {
              var hasBgColor = isNonTransparentColor(cs.backgroundColor);
              var hasBgImage = Boolean(cs.backgroundImage && cs.backgroundImage !== 'none');
              var hasBgGrad = hasBgImage && cs.backgroundImage.indexOf('gradient(') !== -1;
              if (hasBgColor || hasBgGrad) {
                traceRoundedRect(ctx, r.left, r.top, r.width, r.height, radius);
                if (hasBgColor) {
                  ctx.fillStyle = cs.backgroundColor;
                  ctx.fill();
                  visualCount++;
                }
                if (hasBgGrad && fillBackgroundGradient(ctx, cs.backgroundImage, r.left, r.top, r.width, r.height)) {
                  visualCount++;
                }
              } else if (hasBgImage) {
                // Non-gradient CSS background-image (e.g. url(...)) still marks visible DOM art.
                visualCount++;
              }
              var bw = parseFloat(cs.borderTopWidth) || 0;
              if (bw > 0 && cs.borderTopStyle !== 'none' && isNonTransparentColor(cs.borderTopColor)) {
                traceRoundedRect(ctx, r.left + bw / 2, r.top + bw / 2, Math.max(0, r.width - bw), Math.max(0, r.height - bw), radius);
                ctx.lineWidth = bw;
                ctx.strokeStyle = cs.borderTopColor;
                ctx.stroke();
                visualCount++;
              }
            }

            if (tag === 'CANVAS') {
              // Already painted in the base canvas pass above so DOM HUD overlays stay on top.
            } else if (tag === 'IMG' && el.complete && el.naturalWidth > 0) {
              if (includeExternalMedia) {
                try {
                  ctx.drawImage(el, r.left, r.top, r.width, r.height);
                  visualCount++;
                } catch (e) {}
              }
            } else if (tag === 'SVG') {
              var svgShapes = el.querySelectorAll ? el.querySelectorAll('rect,circle,ellipse,path,polygon,polyline,line,text') : [];
              for (var si = 0; si < Math.min(svgShapes.length, 60); si++) {
                var shape = svgShapes[si];
                var sr = shape.getBoundingClientRect ? shape.getBoundingClientRect() : null;
                if (!sr || sr.width <= 0 || sr.height <= 0) continue;
                var scs = getComputedStyle(shape);
                var shapeTag = String(shape.tagName || '').toLowerCase();
                var fill = (scs && scs.fill && scs.fill !== 'none' && isNonTransparentColor(scs.fill)) ? scs.fill : '';
                var stroke = (scs && scs.stroke && scs.stroke !== 'none' && isNonTransparentColor(scs.stroke)) ? scs.stroke : '';
                if (shapeTag === 'text') {
                  var svgTxt = String(shape.textContent || '').replace(/\\s+/g, ' ').trim();
                  if (svgTxt && fill) {
                    ctx.font = ((parseFloat(scs && scs.fontSize) || 14) + 'px sans-serif');
                    ctx.fillStyle = fill;
                    ctx.textBaseline = 'middle';
                    ctx.textAlign = 'left';
                    ctx.fillText(svgTxt.slice(0, 120), sr.left, sr.top + sr.height / 2, Math.max(8, sr.width));
                    visualCount++;
                  }
                  continue;
                }
                if (!fill && !stroke) continue;
                if (shapeTag === 'circle' || shapeTag === 'ellipse') {
                  ctx.beginPath();
                  ctx.ellipse(sr.left + sr.width / 2, sr.top + sr.height / 2, sr.width / 2, sr.height / 2, 0, 0, Math.PI * 2);
                  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
                  if (stroke) { ctx.strokeStyle = stroke; ctx.stroke(); }
                } else {
                  if (fill) { ctx.fillStyle = fill; ctx.fillRect(sr.left, sr.top, sr.width, sr.height); }
                  if (stroke) { ctx.strokeStyle = stroke; ctx.strokeRect(sr.left, sr.top, sr.width, sr.height); }
                }
                visualCount++;
              }
            }

            if (tag !== 'SVG' && isNonTransparentColor(cs.color)) {
              var fontSize = parseFloat(cs.fontSize) || 14;
              var fontStyle = cs.fontStyle && cs.fontStyle !== 'normal' ? cs.fontStyle + ' ' : '';
              var fontWeight = cs.fontWeight && cs.fontWeight !== 'normal' && cs.fontWeight !== '400' ? cs.fontWeight + ' ' : '';
              var fontFamily = cs.fontFamily || 'sans-serif';
              var align = cs.textAlign || 'left';
              ctx.font = fontStyle + fontWeight + fontSize + 'px ' + fontFamily;
              ctx.fillStyle = cs.color;
              ctx.textBaseline = 'middle';

              for (var ni = 0; ni < el.childNodes.length; ni++) {
                var child = el.childNodes[ni];
                if (!child || child.nodeType !== 3) continue;
                var text = String(child.nodeValue || '').replace(/\\s+/g, ' ').trim();
                if (!text) continue;
                var tx = r.left + (parseFloat(cs.paddingLeft) || 0);
                var ty = r.top + r.height / 2;
                var textAlignMode = 'left';
                if (typeof document.createRange === 'function') {
                  try {
                    var range = document.createRange();
                    range.selectNodeContents(child);
                    var rects = range.getClientRects ? range.getClientRects() : null;
                    if (rects && rects.length > 0 && rects[0].width > 0 && rects[0].height > 0) {
                      tx = rects[0].left;
                      ty = rects[0].top + rects[0].height / 2;
                    } else if (align === 'center') {
                      tx = r.left + r.width / 2;
                      textAlignMode = 'center';
                    } else if (align === 'right' || align === 'end') {
                      tx = r.right - (parseFloat(cs.paddingRight) || 0);
                      textAlignMode = 'right';
                    }
                  } catch (e) {}
                } else if (align === 'center') {
                  tx = r.left + r.width / 2;
                  textAlignMode = 'center';
                } else if (align === 'right' || align === 'end') {
                  tx = r.right - (parseFloat(cs.paddingRight) || 0);
                  textAlignMode = 'right';
                }
                ctx.textAlign = textAlignMode;
                ctx.fillText(text.slice(0, 120), tx, ty, Math.max(8, r.width));
                visualCount++;
              }

              if ((tag === 'INPUT' || tag === 'TEXTAREA') && typeof el.value === 'string') {
                var fieldText = (el.value || el.placeholder || '').trim();
                if (fieldText) {
                  ctx.textAlign = 'left';
                  ctx.fillText(fieldText.slice(0, 120), r.left + (parseFloat(cs.paddingLeft) || 6), r.top + r.height / 2, Math.max(8, r.width - 8));
                  visualCount++;
                }
              }
            }
            ctx.restore();
          }

          if (tag !== 'SVG') {
            for (var ci = 0; ci < el.children.length; ci++) {
              paintElement(el.children[ci], alpha);
            }
          }
        }

        paintElement(document.body, 1);
        ctx.restore();
        if (visualCount === 0) return null;
        var url = offscreen.toDataURL('image/png');
        if (typeof url === 'string' && url.indexOf('data:image/png;base64,') === 0) {
          return { dataUrl: url, width: outW, height: outH };
        }
        return null;
      }

      try {
        return renderPass(true);
      } catch (e) {
        try {
          return renderPass(false);
        } catch (e2) {
          return null;
        }
      }
    } catch (e) {
      return null;
    }
  }

  function isCanvasUntainted(canvas) {
    try {
      var probe = document.createElement('canvas');
      probe.width = 2;
      probe.height = 2;
      var pctx = probe.getContext('2d');
      if (!pctx) return false;
      pctx.drawImage(canvas, 0, 0, 2, 2);
      pctx.getImageData(0, 0, 1, 1);
      return true;
    } catch (e) {
      return false;
    }
  }

  function captureLargestCanvas(requestId) {
    requestAnimationFrame(function() {
      try {
        var canvases = Array.from(document.querySelectorAll('canvas'));
        var best = null;
        var bestArea = 0;
        for (var i = 0; i < canvases.length; i++) {
          var c = canvases[i];
          var r = c.getBoundingClientRect();
          var area = (r.width > 0 ? r.width : c.width) * (r.height > 0 ? r.height : c.height);
          if (area > bestArea) { best = c; bestArea = area; }
        }
        var hasDrawnCanvas = Boolean(best && bestArea > 0 && canvasHasVisiblePixels(best));
        if (!hasDrawnCanvas || (typeof hasVisibleDomOverlay === 'function' && hasVisibleDomOverlay(best))) {
          var domShot = typeof captureDomViewport === 'function' ? captureDomViewport() : null;
          if (domShot && domShot.dataUrl) {
            window.parent.postMessage({ type: 'om:preview-capture-result', token: TOKEN, requestId: requestId, dataUrl: domShot.dataUrl, width: domShot.width, height: domShot.height }, TARGET_ORIGIN);
            return;
          }
          if (!hasDrawnCanvas) {
            window.parent.postMessage({ type: 'om:preview-capture-result', token: TOKEN, requestId: requestId, dataUrl: null, width: innerWidth, height: innerHeight }, TARGET_ORIGIN);
            return;
          }
        }
        var srcW = best.width || 0;
        var srcH = best.height || 0;
        var outW = srcW || innerWidth;
        var outH = srcH || innerHeight;
        var dataUrl = null;
        if (srcW > ${PREVIEW_CAPTURE_MAX_EDGE} || srcH > ${PREVIEW_CAPTURE_MAX_EDGE}) {
          try {
            var scale = ${PREVIEW_CAPTURE_MAX_EDGE} / Math.max(srcW, srcH);
            var targetW = Math.max(1, Math.min(${PREVIEW_CAPTURE_MAX_EDGE}, Math.round(srcW * scale)));
            var targetH = Math.max(1, Math.min(${PREVIEW_CAPTURE_MAX_EDGE}, Math.round(srcH * scale)));
            var offscreen = document.createElement('canvas');
            offscreen.width = targetW;
            offscreen.height = targetH;
            var octx = offscreen.getContext('2d');
            if (octx) {
              octx.imageSmoothingEnabled = true;
              if ('imageSmoothingQuality' in octx) octx.imageSmoothingQuality = 'high';
              octx.drawImage(best, 0, 0, targetW, targetH);
              var scaledUrl = offscreen.toDataURL('image/png');
              if (typeof scaledUrl === 'string' && scaledUrl.indexOf('data:image/png;base64,') === 0) {
                dataUrl = scaledUrl;
                outW = targetW;
                outH = targetH;
              }
            }
          } catch (e) {}
        }
        if (!dataUrl) {
          dataUrl = best.toDataURL('image/png');
        }
        window.parent.postMessage({ type: 'om:preview-capture-result', token: TOKEN, requestId: requestId, dataUrl: dataUrl, width: outW, height: outH }, TARGET_ORIGIN);
      } catch (e) {
        var fallbackShot = typeof captureDomViewport === 'function' ? captureDomViewport() : null;
        if (fallbackShot && fallbackShot.dataUrl) {
          window.parent.postMessage({ type: 'om:preview-capture-result', token: TOKEN, requestId: requestId, dataUrl: fallbackShot.dataUrl, width: fallbackShot.width, height: fallbackShot.height }, TARGET_ORIGIN);
          return;
        }
        window.parent.postMessage({ type: 'om:preview-capture-result', token: TOKEN, requestId: requestId, dataUrl: null, width: innerWidth, height: innerHeight }, TARGET_ORIGIN);
      }
    });
  }

  var pendingTuning = Object.create(null);
  var hasPendingTuning = false;
  var tuningReadySent = false;

  function getTuningHook() {
    var g = window.__omGame;
    return g && typeof g === 'object' && g.tuning && typeof g.tuning.set === 'function' ? g.tuning : null;
  }

  function applyTuningPair(id, value) {
    var hook = getTuningHook();
    if (!hook) {
      pendingTuning[id] = value;
      hasPendingTuning = true;
      ensureTuningPoll();
      return false;
    }
    if (hasPendingTuning || !tuningReadySent) {
      flushPendingTuning();
    }
    try {
      hook.set(id, value);
      return true;
    } catch (e) {
      return false;
    }
  }

  function flushPendingTuning() {
    var hook = getTuningHook();
    if (!hook) return false;
    if (hasPendingTuning) {
      var batch = pendingTuning;
      var keys = Object.keys(batch);
      pendingTuning = Object.create(null);
      hasPendingTuning = false;
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        try { hook.set(k, batch[k]); } catch (e) {}
      }
    }
    if (!tuningReadySent) {
      tuningReadySent = true;
      var current;
      try { current = typeof hook.get === 'function' ? hook.get() : undefined; } catch (e) {}
      try {
        window.parent.postMessage({ type: 'om:tuning-ready', token: TOKEN, ready: true, current: current }, TARGET_ORIGIN);
      } catch (e) {}
    }
    return true;
  }

  var tuningPollTimer = null;
  var tuningPollTicks = 0;
  function stopTuningPoll() {
    if (tuningPollTimer !== null) {
      clearTimeout(tuningPollTimer);
      tuningPollTimer = null;
    }
  }
  function scheduleTuningPoll() {
    if (tuningPollTimer !== null) return;
    var delay = tuningPollTicks < 30 ? 100 : 500;
    tuningPollTimer = setTimeout(function() {
      tuningPollTimer = null;
      tuningPollTicks++;
      if (flushPendingTuning() || tuningPollTicks >= 90) {
        stopTuningPoll();
        return;
      }
      scheduleTuningPoll();
    }, delay);
  }
  function ensureTuningPoll() {
    if (tuningReadySent && !hasPendingTuning) return;
    if (tuningPollTicks >= 90) tuningPollTicks = 30;
    scheduleTuningPoll();
  }
  window.addEventListener('pagehide', stopTuningPoll, { once: true });
  if (document.readyState !== 'loading') {
    if (!flushPendingTuning()) scheduleTuningPoll();
  } else {
    document.addEventListener('DOMContentLoaded', function() {
      if (!flushPendingTuning()) scheduleTuningPoll();
    });
    scheduleTuningPoll();
  }

  window.addEventListener('message', function(e) {
    if (e.source !== window.parent) return;
    if (PARENT_ORIGIN && e.origin !== PARENT_ORIGIN) return;
    var m = e.data;
    if (!m || typeof m !== 'object' || m.token !== TOKEN) return;
    if (m.type === 'om:preview-mode' || m.type === 'om:design-mode') {
      pick = Boolean(m.pick);
      if (!pick) hideBox();
      return;
    }
    if (m.type === 'om:preview-capture') {
      captureLargestCanvas(String(m.requestId || ''));
      return;
    }
    if (m.type === 'om:tuning-set' && typeof m.id === 'string') {
      applyTuningPair(m.id, m.value);
      return;
    }
    if (m.type === 'om:tuning-batch' && m.values && typeof m.values === 'object') {
      var batchKeys = Object.keys(m.values);
      for (var bi = 0; bi < batchKeys.length; bi++) {
        var bk = batchKeys[bi];
        applyTuningPair(bk, m.values[bk]);
      }
      return;
    }
    if (m.type === 'om:tuning-probe') {
      var hook = getTuningHook();
      var current;
      if (hook) {
        flushPendingTuning();
        try { current = typeof hook.get === 'function' ? hook.get() : undefined; } catch (e) {}
      }
      try {
        window.parent.postMessage({ type: 'om:tuning-ready', token: TOKEN, ready: Boolean(hook), current: current }, TARGET_ORIGIN);
      } catch (e) {}
    }
  });
})();
</script>`;
}

export function buildViewportGuardScript(): string {
  return `<script data-om-viewport-guard>
(function(){
  if (window.__omViewportGuardInstalled) return;
  window.__omViewportGuardInstalled = true;
  var origAdd = window.addEventListener.bind(window);
  function readSize() {
    var w = window.innerWidth || (document.documentElement && document.documentElement.clientWidth) || 0;
    var h = window.innerHeight || (document.documentElement && document.documentElement.clientHeight) || 0;
    return [w, h];
  }
  var init = readSize();
  var lastW = init[0];
  var lastH = init[1];
  var needsSync = !(lastW > 0 && lastH > 0);
  var hasResizeListener = false;
  var replaying = false;
  var pendingRaf = 0;
  var replayCount = 0;
  var MAX_REPLAYS = 6;
  var seenListeners = typeof WeakSet === 'function' ? new WeakSet() : null;

  function scheduleReplay() {
    if (replaying || pendingRaf || replayCount >= MAX_REPLAYS) return;
    var sz = readSize();
    if (!(sz[0] > 0 && sz[1] > 0)) return;
    pendingRaf = requestAnimationFrame(function() {
      pendingRaf = 0;
      var now = readSize();
      if (!(now[0] > 0 && now[1] > 0)) return;
      lastW = now[0];
      lastH = now[1];
      replayCount++;
      replaying = true;
      try {
        window.dispatchEvent(new Event('resize'));
      } finally {
        replaying = false;
      }
    });
  }

  function noteViewportChange(fromObserver) {
    var sz = readSize();
    var w = sz[0], h = sz[1];
    if (!(w > 0 && h > 0)) {
      needsSync = true;
      replayCount = 0;
      lastW = w;
      lastH = h;
      return;
    }
    var wasZero = !(lastW > 0 && lastH > 0);
    var changed = w !== lastW || h !== lastH;
    if (!changed) return;
    lastW = w;
    lastH = h;
    if (wasZero) {
      needsSync = true;
      replayCount = 0;
      if (fromObserver) scheduleReplay();
    } else if (!hasResizeListener) {
      needsSync = true;
    } else if (!fromObserver) {
      // A real non-zero resize just delivered to all live listeners; no further boot replay needed.
      needsSync = false;
    }
  }

  origAdd('resize', function(event) {
    if (!replaying) {
      var sz = readSize();
      noteViewportChange(false);
      if (!(sz[0] > 0 && sz[1] > 0) && event && typeof event.stopImmediatePropagation === 'function') {
        event.stopImmediatePropagation();
      }
    }
  }, true);

  window.addEventListener = function(type, listener, options) {
    var result = origAdd.apply(window, arguments);
    if (type === 'resize' && listener && !replaying) {
      var sz = readSize();
      if (!hasResizeListener && sz[0] > 0 && sz[1] > 0 && (sz[0] !== lastW || sz[1] !== lastH)) {
        needsSync = true;
        lastW = sz[0];
        lastH = sz[1];
      }
      hasResizeListener = true;
      var trackable = typeof listener === 'function' || typeof listener === 'object';
      var isNew = !seenListeners || !trackable || !seenListeners.has(listener);
      if (seenListeners && trackable) seenListeners.add(listener);
      if (needsSync && isNew && sz[0] > 0 && sz[1] > 0) {
        scheduleReplay();
      }
    }
    return result;
  };

  function observeRoot() {
    if (typeof ResizeObserver !== 'function' || !document.documentElement) return;
    var ro = new ResizeObserver(function() {
      noteViewportChange(true);
    });
    ro.observe(document.documentElement);
  }
  if (document.documentElement) observeRoot();
  else origAdd('DOMContentLoaded', observeRoot);
})();
</script>`;
}

function injectHeadScriptHtml(rawHtml: Buffer | string, script: string): Buffer {
  const buf = Buffer.isBuffer(rawHtml) ? rawHtml : Buffer.from(rawHtml, 'utf8');
  const html = buf.toString('utf8');
  let out: string;
  if (/<head\b[^>]*>/i.test(html)) {
    out = html.replace(/<head\b[^>]*>/i, match => `${match}\n${script}`);
  } else if (/<body\b[^>]*>/i.test(html)) {
    out = html.replace(/<body\b[^>]*>/i, match => `${match}\n${script}`);
  } else if (/<html\b[^>]*>/i.test(html)) {
    out = html.replace(/<html\b[^>]*>/i, match => `${match}\n${script}`);
  } else if (/^\s*<!doctype[^>]*>/i.test(html)) {
    out = html.replace(/^\s*<!doctype[^>]*>/i, match => `${match}\n${script}`);
  } else {
    out = `${script}\n${html}`;
  }
  return Buffer.from(out, 'utf8');
}

export function buildGameAudioBridgeScript(parentOrigin?: string): string {
  const safeParentOrigin = JSON.stringify(normalizeOrigin(parentOrigin));
  return `<script data-om-game-audio-bridge>
(function(){if(window.__omGameAudioBridgeInstalled)return;window.__omGameAudioBridgeInstalled=true;
var parentOrigin=${safeParentOrigin};
var targetOrigin=parentOrigin||'*';
var startMuted=/[?&]audioStartMuted=1(?:&|$)/.test(location.search);
var state={muted:startMuted,volume:startMuted?0:1,hidden:document.visibilityState==='hidden'};
var extMutes=Object.create(null);
function hasExtMute(){for(var k in extMutes){if(extMutes[k]>0)return true;}return false;}
function isEffMuted(){return state.hidden||state.muted||hasExtMute();}
var contexts=new Set();
var gainByCtx=new WeakMap();
var baseVolByEl=new WeakMap();
var mediaEls=new Set();
var origConnect=typeof AudioNode!=='undefined'&&AudioNode.prototype&&AudioNode.prototype.connect;
function clamp(v){return Math.max(0,Math.min(1,Number.isFinite(v)?v:1));}
function effGain(){return isEffMuted()?0:clamp(state.volume);}
function ensureMaster(ctx){
  if(!ctx||!origConnect)return null;
  var g=gainByCtx.get(ctx);
  if(g)return g;
  try{
    var dest=ctx.destination;
    if(!dest)return null;
    g=ctx.createGain();
    g.gain.value=effGain();
    origConnect.call(g,dest);
    gainByCtx.set(ctx,g);
    contexts.add(ctx);
    if(isEffMuted()&&typeof ctx.suspend==='function'){ctx.suspend().catch(function(){});}
    return g;
  }catch(_){return null;}
}
if(origConnect){
  AudioNode.prototype.connect=function(target){
    try{
      if(target&&this.context&&target===this.context.destination){
        var g=ensureMaster(this.context);
        if(g&&this!==g){
          var args=Array.prototype.slice.call(arguments);
          args[0]=g;
          return origConnect.apply(this,args);
        }
      }
    }catch(_){}
    return origConnect.apply(this,arguments);
  };
}
function applyAudio(){
  var effMuted=isEffMuted();
  var gain=effGain();
  contexts.forEach(function(ctx){
    try{
      var g=gainByCtx.get(ctx);
      if(g&&g.gain){
        var now=ctx.currentTime||0;
        if(typeof g.gain.setTargetAtTime==='function'){
          g.gain.setTargetAtTime(gain,now,0.015);
        }else{
          g.gain.value=gain;
        }
      }
      if(effMuted&&ctx.state==='running'&&typeof ctx.suspend==='function'){
        ctx.suspend().catch(function(){});
      }else if(!effMuted&&ctx.state==='suspended'&&typeof ctx.resume==='function'){
        ctx.resume().catch(function(){});
      }
    }catch(_){}
  });
  var list=document.querySelectorAll('audio,video');
  for(var i=0;i<list.length;i++){mediaEls.add(list[i]);}
  mediaEls.forEach(function(el){
    try{
      if(!baseVolByEl.has(el))baseVolByEl.set(el,clamp(el.volume));
      var base=baseVolByEl.get(el);
      el.muted=effMuted||gain<=0;
      el.volume=clamp(base*clamp(state.volume));
    }catch(_){}
  });
}
if(typeof HTMLMediaElement!=='undefined'&&HTMLMediaElement.prototype&&HTMLMediaElement.prototype.play){
  var origPlay=HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play=function(){
    mediaEls.add(this);
    if(!baseVolByEl.has(this))baseVolByEl.set(this,clamp(this.volume));
    applyAudio();
    return origPlay.apply(this,arguments);
  };
}
var userInteractedReported=false;
function wakeOnGesture(){
  if(!userInteractedReported){
    userInteractedReported=true;
    try{window.parent.postMessage(bridgeToken?{type:'om:preview-user-interacted',token:bridgeToken}:{type:'om:preview-user-interacted'},targetOrigin);}catch(_){}
  }
  if(isEffMuted())return;
  contexts.forEach(function(ctx){
    try{
      if(ctx.state==='suspended'&&typeof ctx.resume==='function'){
        ctx.resume().catch(function(){});
      }
    }catch(_){}
  });
}
window.addEventListener('pointerdown',wakeOnGesture,{capture:true,passive:true});
window.addEventListener('keydown',wakeOnGesture,{capture:true,passive:true});
window.addEventListener('touchstart',wakeOnGesture,{capture:true,passive:true});
document.addEventListener('visibilitychange',function(){
  state.hidden=document.visibilityState==='hidden';
  applyAudio();
});
window.addEventListener('pagehide',function(){
  state.hidden=true;
  applyAudio();
});
var bridgeToken='';
try{
  var qs=window.location&&typeof window.location.search==='string'?window.location.search:'';
  if(qs&&typeof URLSearchParams==='function'){bridgeToken=new URLSearchParams(qs).get('omBridge')||'';}
}catch(_){}
window.addEventListener('message',function(ev){
  if(ev.source!==window.parent)return;
  if(parentOrigin&&ev.origin!==parentOrigin)return;
  var d=ev.data;
  if(!d||typeof d!=='object')return;
  if(d.type==='om:preview-audio'){
    if(bridgeToken&&d.token!==bridgeToken)return;
  }else if(d.type!=='vela:game-audio'&&d.type!=='om:game-audio'){
    return;
  }
  if(typeof d.muted==='boolean')state.muted=d.muted;
  if(typeof d.volume==='number'&&Number.isFinite(d.volume))state.volume=clamp(d.volume);
  applyAudio();
});
window.__OM_AUDIO_GUARD_CTRL__={
  acquireMute:function(src){var k=String(src||'default');extMutes[k]=(extMutes[k]||0)+1;applyAudio();},
  releaseMute:function(src){var k=String(src||'default');if(extMutes[k]>1){extMutes[k]-=1;}else{delete extMutes[k];}applyAudio();},
  isMuted:function(){return isEffMuted();}
};
try{window.parent.postMessage(bridgeToken?{type:'vela:game-audio-ready',token:bridgeToken}:{type:'vela:game-audio-ready'},targetOrigin);}catch(_){}
try{window.parent.postMessage(bridgeToken?{type:'om:audio-guard-ready',token:bridgeToken}:{type:'om:audio-guard-ready'},targetOrigin);}catch(_){}
})();
</script>`;
}

export function injectGameAudioBridgeHtml(rawHtml: Buffer | string, parentOrigin?: string): Buffer {
  return injectHeadScriptHtml(rawHtml, buildGameAudioBridgeScript(parentOrigin));
}

export function injectViewportGuardHtml(rawHtml: Buffer | string): Buffer {
  return injectHeadScriptHtml(rawHtml, buildViewportGuardScript());
}

/**
 * Root-level audio guard injected into game preview iframes before any game script runs.
 * Intercepts both Web Audio API (AudioContext / webkitAudioContext destination routing via a
 * private master GainNode) and HTMLMediaElement (<audio>, <video>, new Audio()) so Studio can
 * mute/unmute and scale game volume cleanly even when a game provides no in-game sound toggle.
 */
export function buildAudioGuardScript(parentOrigin?: string): string {
  const safeParentOrigin = JSON.stringify(normalizeOrigin(parentOrigin));
  return `<script data-om-audio-guard="1">
(() => {
  if (window.__OM_AUDIO_GUARD__) return;
  window.__OM_AUDIO_GUARD__ = true;
  var parentOrigin = ${safeParentOrigin};
  var targetOrigin = parentOrigin || '*';

  var bridgeToken = '';
  try {
    var search = window.location && typeof window.location.search === 'string' ? window.location.search : '';
    if (search && typeof URLSearchParams === 'function') {
      bridgeToken = new URLSearchParams(search).get('omBridge') || '';
    }
  } catch {}

  var masterMuted = false;
  var masterVolume = 1;
  var extMutes = Object.create(null);
  var hasExtMute = function() {
    for (var k in extMutes) {
      if (extMutes[k] > 0) return true;
    }
    return false;
  };
  var isEffectiveMuted = function() {
    return masterMuted || hasExtMute();
  };
  var clamp01 = function(v) {
    var n = Number(v);
    if (!Number.isFinite(n)) return 1;
    return n < 0 ? 0 : n > 1 ? 1 : n;
  };
  var effectiveGain = function() {
    return isEffectiveMuted() ? 0 : clamp01(masterVolume);
  };

  // --- 1. Web Audio API master gain interception ---
  var masterGains = new Set();
  var destToMaster = new WeakMap();
  var redirectedNodes = new WeakMap();
  var AudioNodeProto = typeof AudioNode !== 'undefined' ? AudioNode.prototype : null;
  var origConnect = AudioNodeProto ? AudioNodeProto.connect : null;
  var origDisconnect = AudioNodeProto ? AudioNodeProto.disconnect : null;

  function registerContext(ctx) {
    if (!ctx || !origConnect) return ctx;
    try {
      var realDest = ctx.destination;
      if (!realDest || destToMaster.has(realDest)) return ctx;
      var gain = ctx.createGain();
      gain.gain.value = effectiveGain();
      origConnect.call(gain, realDest);
      destToMaster.set(realDest, gain);
      masterGains.add({ ctx: ctx, gain: gain });
    } catch {}
    return ctx;
  }

  if (AudioNodeProto && origConnect) {
    AudioNodeProto.connect = function(destination) {
      if (destination && destToMaster.has(destination)) {
        var redirected = destToMaster.get(destination);
        if (this !== redirected) {
          var args = Array.prototype.slice.call(arguments);
          args[0] = redirected;
          var result = origConnect.apply(this, args);
          var tracked = redirectedNodes.get(this);
          if (!tracked) {
            tracked = new Set();
            redirectedNodes.set(this, tracked);
          }
          tracked.add(destination);
          return result;
        }
      }
      return origConnect.apply(this, arguments);
    };
  }

  if (AudioNodeProto && origDisconnect) {
    AudioNodeProto.disconnect = function(destination) {
      if (arguments.length === 0) {
        redirectedNodes.delete(this);
        return origDisconnect.apply(this, arguments);
      }
      if (destination && typeof destination === 'object' && destToMaster.has(destination)) {
        var redirected = destToMaster.get(destination);
        var tracked = redirectedNodes.get(this);
        if (this !== redirected && tracked && tracked.has(destination)) {
          var args = Array.prototype.slice.call(arguments);
          args[0] = redirected;
          var result = origDisconnect.apply(this, args);
          if (arguments.length === 1) {
            tracked.delete(destination);
          }
          return result;
        }
      }
      return origDisconnect.apply(this, arguments);
    };
  }

  function wrapAudioCtor(name) {
    var NativeCtor = window[name];
    if (typeof NativeCtor !== 'function') return;
    var Wrapped = function() {
      var instance = new (Function.prototype.bind.apply(NativeCtor, [null].concat(Array.prototype.slice.call(arguments))))();
      return registerContext(instance);
    };
    Wrapped.prototype = NativeCtor.prototype;
    try { Object.setPrototypeOf(Wrapped, NativeCtor); } catch {}
    try { window[name] = Wrapped; } catch {}
  }
  wrapAudioCtor('AudioContext');
  wrapAudioCtor('webkitAudioContext');

  // --- 2. HTMLMediaElement (<audio>, <video>, new Audio()) interception ---
  var mediaRefs = typeof WeakRef === 'function' ? new Set() : null;
  var mediaState = new WeakMap();
  var MediaProto = typeof HTMLMediaElement !== 'undefined' ? HTMLMediaElement.prototype : null;
  var origVolDesc = MediaProto ? Object.getOwnPropertyDescriptor(MediaProto, 'volume') : null;
  var origMutedDesc = MediaProto ? Object.getOwnPropertyDescriptor(MediaProto, 'muted') : null;
  var origPlay = MediaProto ? MediaProto.play : null;

  function ensureMediaTracked(el) {
    if (!el || typeof el !== 'object') return null;
    var st = mediaState.get(el);
    if (!st) {
      var initialVol = 1;
      var initialMuted = false;
      try {
        if (origVolDesc && origVolDesc.get) initialVol = clamp01(origVolDesc.get.call(el));
        if (origMutedDesc && origMutedDesc.get) initialMuted = Boolean(origMutedDesc.get.call(el));
      } catch {}
      st = { volume: initialVol, muted: initialMuted };
      mediaState.set(el, st);
      if (mediaRefs) {
        mediaRefs.add(new WeakRef(el));
      }
    }
    return st;
  }

  function applyMedia(el) {
    var st = ensureMediaTracked(el);
    if (!st) return;
    var effMuted = isEffectiveMuted();
    try {
      if (origMutedDesc && origMutedDesc.set) {
        origMutedDesc.set.call(el, effMuted || st.muted);
      }
      if (origVolDesc && origVolDesc.set) {
        origVolDesc.set.call(el, effMuted ? 0 : clamp01(st.volume * masterVolume));
      }
    } catch {}
  }

  if (MediaProto && origVolDesc && origVolDesc.configurable) {
    Object.defineProperty(MediaProto, 'volume', {
      configurable: true,
      enumerable: origVolDesc.enumerable,
      get: function() {
        var st = ensureMediaTracked(this);
        return st ? st.volume : 1;
      },
      set: function(v) {
        var st = ensureMediaTracked(this);
        if (st) st.volume = clamp01(v);
        applyMedia(this);
      }
    });
  }

  if (MediaProto && origMutedDesc && origMutedDesc.configurable) {
    Object.defineProperty(MediaProto, 'muted', {
      configurable: true,
      enumerable: origMutedDesc.enumerable,
      get: function() {
        var st = ensureMediaTracked(this);
        return st ? st.muted : false;
      },
      set: function(v) {
        var st = ensureMediaTracked(this);
        if (st) st.muted = Boolean(v);
        applyMedia(this);
      }
    });
  }

  if (MediaProto && origPlay) {
    MediaProto.play = function() {
      applyMedia(this);
      return origPlay.apply(this, arguments);
    };
  }

  if (typeof window.Audio === 'function') {
    var NativeAudio = window.Audio;
    var WrappedAudio = function(src) {
      var el = arguments.length > 0 ? new NativeAudio(src) : new NativeAudio();
      applyMedia(el);
      return el;
    };
    WrappedAudio.prototype = NativeAudio.prototype;
    try { Object.setPrototypeOf(WrappedAudio, NativeAudio); } catch {}
    try { window.Audio = WrappedAudio; } catch {}
  }

  function scanDomMedia() {
    if (!document || !document.querySelectorAll) return;
    var nodes = document.querySelectorAll('audio, video');
    for (var i = 0; i < nodes.length; i++) applyMedia(nodes[i]);
  }

  function applyAll() {
    var g = effectiveGain();
    masterGains.forEach(function(entry) {
      try {
        if (entry.ctx.state === 'closed') {
          masterGains.delete(entry);
          return;
        }
        if (entry.ctx.state === 'running' && entry.gain.gain.setTargetAtTime) {
          entry.gain.gain.setTargetAtTime(g, entry.ctx.currentTime, 0.015);
        } else {
          entry.gain.gain.value = g;
        }
      } catch {}
    });
    scanDomMedia();
    if (mediaRefs) {
      mediaRefs.forEach(function(ref) {
        var el = ref.deref();
        if (!el) {
          mediaRefs.delete(ref);
          return;
        }
        applyMedia(el);
      });
    }
    if (isEffectiveMuted() && window.speechSynthesis && typeof window.speechSynthesis.cancel === 'function') {
      try { window.speechSynthesis.cancel(); } catch {}
    }
  }

  window.__OM_AUDIO_GUARD_CTRL__ = {
    acquireMute: function(source) {
      var key = String(source || 'default');
      extMutes[key] = (extMutes[key] || 0) + 1;
      applyAll();
    },
    releaseMute: function(source) {
      var key = String(source || 'default');
      if (extMutes[key] > 1) extMutes[key] -= 1;
      else delete extMutes[key];
      applyAll();
    },
    isMuted: function() {
      return isEffectiveMuted();
    }
  };

  window.addEventListener('message', function(event) {
    if (!event || event.source !== window.parent) return;
    if (parentOrigin && event.origin !== parentOrigin) return;
    var msg = event.data;
    if (!msg || typeof msg !== 'object' || msg.type !== 'om:preview-audio') return;
    if (bridgeToken && msg.token !== bridgeToken) return;
    if (typeof msg.muted === 'boolean') masterMuted = msg.muted;
    if (typeof msg.volume === 'number') masterVolume = clamp01(msg.volume);
    applyAll();
  });

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', scanDomMedia, { once: true });
  }
  try {
    parent.postMessage(bridgeToken ? { type: 'om:audio-guard-ready', token: bridgeToken } : { type: 'om:audio-guard-ready' }, targetOrigin);
  } catch {}
})();
</script>`;
}

export function injectAudioGuardHtml(rawHtml: Buffer | string, parentOrigin?: string): Buffer {
  return injectHeadScriptHtml(rawHtml, buildAudioGuardScript(parentOrigin));
}

export function injectPreviewBridgeHtml(rawHtml: Buffer | string, token: string, designAnnotations = false, parentOrigin?: string): Buffer {
  const buf = Buffer.isBuffer(rawHtml) ? rawHtml : Buffer.from(rawHtml, 'utf8');
  if (!isValidPreviewBridgeToken(token)) return buf;
  return injectHeadScriptHtml(buf, buildPreviewBridgeScript(token, designAnnotations, parentOrigin));
}

/**
 * Pure HTML visual-editing engine, live-document inspector, and immutable 50-step
 * undo/redo history stack for CloudDocument.
 *
 * Operates strictly on clean source HTML (never persisting editor overlay artifacts)
 * and keeps the preview iframe scriptless (`sandbox="allow-same-origin"` without
 * `allow-scripts`), letting the parent inspect and apply 60fps live DOM updates
 * directly against `contentDocument`.
 */

import { ownerRelativeAssetPath } from '../components/file-viewer-preview-assets';
import {
  applyExtendedVisualStyles,
  readExtendedVisualStyles,
  type CloudVisualExtendedPatch,
  type CloudVisualExtendedStyles,
} from './cloud-visual-styles';

export const MAX_VISUAL_HISTORY_STEPS = 50;
export const VISUAL_COALESCE_WINDOW_MS = 1500;
export const MAX_STAGED_VISUAL_IMAGE_BYTES = 5 * 1024 * 1024;
export const VISUAL_OUTLINE_ATTR = 'data-od-visual-outline';

export interface CloudVisualStyles extends CloudVisualExtendedStyles {
  color: string;
  backgroundColor: string;
  fontSize: string;
  fontWeight: string;
  textAlign: string;
  lineHeight: string;
  padding: string;
  margin: string;
  borderRadius: string;
  opacity: string;
}

export type CloudVisualStyleProp = keyof CloudVisualStyles;

export interface CloudVisualSelectedElement {
  selector: string;
  elementId?: string;
  tagName: string;
  label: string;
  text: string;
  hasElementChildren: boolean;
  isImage: boolean;
  isTextEditable: boolean;
  imageSrc?: string;
  imageAlt?: string;
  isLinkOrButton: boolean;
  href?: string;
  /** False when deleting this element would leave `<body>` with no remaining visible elements. */
  canDelete?: boolean;
  styles: CloudVisualStyles;
  rect: { x: number; y: number; width: number; height: number };
}

export interface CloudVisualPatch extends CloudVisualExtendedPatch {
  text?: string;
  imageSrc?: string;
  imageAlt?: string;
  href?: string;
  color?: string;
  backgroundColor?: string;
  fontSize?: string;
  fontWeight?: string;
  textAlign?: string;
  lineHeight?: string;
  padding?: string;
  margin?: string;
  borderRadius?: string;
  opacity?: string;
  delete?: boolean;
}

export interface CloudVisualHistory {
  baseHtml: string;
  past: string[];
  present: string;
  future: string[];
  lastCoalesceKey?: string;
  lastCoalesceAt?: number;
}

export interface StagedCloudVisualAsset {
  path: string;
  base64: string;
  dataUrl: string;
  contentType: string;
}

const NON_TEXT_EDITABLE_TAGS = new Set([
  'img', 'svg', 'video', 'audio', 'canvas', 'iframe', 'hr', 'br', 'input', 'select', 'textarea',
  'path', 'circle', 'rect', 'line', 'polygon', 'polyline', 'ellipse', 'g', 'use', 'defs',
]);

/** Raster-only upload allowlist (SVG intentionally excluded to prevent stored XSS). */
const MIME_TO_EXT: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
};

const EXT_TO_MIME: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  avif: 'image/avif',
};

const ALLOWED_HREF_SCHEMES = new Set(['http', 'https', 'mailto', 'tel']);
const RASTER_DATA_URL_RE = /^data:image\/(png|jpe?g|webp|gif|avif);base64,[a-z0-9+/=]+$/i;
const URI_SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i;
const PROTOCOL_RELATIVE_RE = /^[/\\]{2}/;

export function createVisualHistory(initialHtml: string): CloudVisualHistory {
  return { baseHtml: initialHtml, past: [], present: initialHtml, future: [] };
}

export function pushVisualSnapshot(
  history: CloudVisualHistory,
  nextHtml: string,
  options?: { coalesceKey?: string; now?: number },
): CloudVisualHistory {
  if (nextHtml === history.present) return history;
  const coalesceKey = options?.coalesceKey;
  const now = options?.now ?? Date.now();
  const canCoalesce = Boolean(
    coalesceKey
    && history.past.length > 0
    && history.lastCoalesceKey === coalesceKey
    && typeof history.lastCoalesceAt === 'number'
    && now - history.lastCoalesceAt <= VISUAL_COALESCE_WINDOW_MS,
  );
  if (canCoalesce) {
    return {
      ...history,
      present: nextHtml,
      future: [],
      lastCoalesceKey: coalesceKey,
      lastCoalesceAt: now,
    };
  }
  const past = [...history.past, history.present];
  if (past.length > MAX_VISUAL_HISTORY_STEPS) {
    past.splice(0, past.length - MAX_VISUAL_HISTORY_STEPS);
  }
  return {
    ...history,
    past,
    present: nextHtml,
    future: [],
    lastCoalesceKey: coalesceKey,
    lastCoalesceAt: coalesceKey ? now : undefined,
  };
}

export function canUndoVisualHistory(history: CloudVisualHistory): boolean { return history.past.length > 0; }
export function canRedoVisualHistory(history: CloudVisualHistory): boolean { return history.future.length > 0; }
export function isVisualHistoryDirty(history: CloudVisualHistory): boolean { return history.present !== history.baseHtml; }

export function undoVisualHistory(history: CloudVisualHistory): CloudVisualHistory {
  if (history.past.length === 0) return history;
  const previous = history.past[history.past.length - 1]!;
  return {
    ...history,
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
    lastCoalesceKey: undefined,
    lastCoalesceAt: undefined,
  };
}

export function redoVisualHistory(history: CloudVisualHistory): CloudVisualHistory {
  if (history.future.length === 0) return history;
  const next = history.future[0]!;
  return {
    ...history,
    past: [...history.past, history.present],
    present: next,
    future: history.future.slice(1),
    lastCoalesceKey: undefined,
    lastCoalesceAt: undefined,
  };
}

/**
 * Strict allowlist sanitizer for edited link URLs.
 * Allows relative paths / fragments (excluding `//` protocol-relative URLs)
 * and explicit `http:`, `https:`, `mailto:`, `tel:` schemes only.
 * Rejects `javascript:`, `vbscript:`, `data:*` (including `data:image/svg+xml`,
 * `data:application/xhtml+xml`), `blob:`, `file:`, and unknown schemes.
 */
export function sanitizeVisualHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const compact = trimmed.replace(/[\u0000-\u0020]+/g, '');
  if (!compact || PROTOCOL_RELATIVE_RE.test(compact)) return null;
  if (
    compact.startsWith('/')
    || compact.startsWith('./')
    || compact.startsWith('../')
    || compact.startsWith('#')
    || compact.startsWith('?')
  ) {
    return trimmed;
  }
  const schemeMatch = URI_SCHEME_RE.exec(compact);
  if (schemeMatch) {
    return ALLOWED_HREF_SCHEMES.has(schemeMatch[1]!.toLowerCase()) ? trimmed : null;
  }
  return trimmed;
}

/**
 * Strict allowlist sanitizer for edited `<img src>` values aligned with the
 * scriptless preview CSP (`img-src 'self' data: blob:`).
 * Allows project-relative asset paths (no URI scheme, no `//`) and base64 raster
 * data URLs (`png`, `jpeg`, `webp`, `gif`, `avif`). Rejects `data:image/svg+xml`,
 * external `http(s):` URLs (blocked by preview CSP), `javascript:`, `vbscript:`, `file:`, etc.
 */
export function sanitizeVisualImageSrc(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const compact = trimmed.replace(/[\u0000-\u0020]+/g, '');
  if (!compact || PROTOCOL_RELATIVE_RE.test(compact)) return null;
  if (compact.toLowerCase().startsWith('data:')) {
    return RASTER_DATA_URL_RE.test(compact) ? compact : null;
  }
  if (URI_SCHEME_RE.test(compact)) {
    return null;
  }
  return trimmed;
}

let cssValidationNode: HTMLElement | null = null;

/** Test whether the browser/jsdom CSSOM accepts `value` for a given style property (empty clears it). */
export function isCssPropertyValueAccepted(prop: CloudVisualStyleProp, value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed || typeof document === 'undefined') return true;
  if (!cssValidationNode) cssValidationNode = document.createElement('div');
  const style = cssValidationNode.style;
  style[prop] = '';
  style[prop] = trimmed;
  const accepted = style[prop] !== '';
  style[prop] = '';
  return accepted;
}

export function cssColorToHex(value: string | undefined, fallback = '#000000'): string {
  if (!value) return fallback;
  const v = value.trim();
  const hex6 = /^#([0-9a-f]{6})$/i.exec(v);
  if (hex6) return `#${hex6[1]!.toLowerCase()}`;
  const hex3 = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/i.exec(v);
  if (hex3) return `#${hex3[1]}${hex3[1]}${hex3[2]}${hex3[2]}${hex3[3]}${hex3[3]}`.toLowerCase();
  const rgb = /^rgba?\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})(?:\s*,\s*[\d.]+)?\s*\)$/i.exec(v);
  if (rgb) {
    const toHex = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0');
    return `#${toHex(rgb[1]!)}${toHex(rgb[2]!)}${toHex(rgb[3]!)}`;
  }
  return fallback;
}

export function formatVisualColorInput(value: string | undefined): string {
  if (!value) return '';
  const v = value.trim();
  if (!v) return '';
  if (v.toLowerCase() === 'transparent' || /^rgba\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0(?:\.0+)?\s*\)$/i.test(v)) return 'transparent';
  return cssColorToHex(v, '') || v;
}

function escapeCssIdentifier(value: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(value) : value.replace(/([^\w-])/g, '\\$1');
}

function hasUniqueElementId(el: Element, doc: Document): boolean {
  if (!el.id) return false;
  try {
    return doc.querySelectorAll('#' + escapeCssIdentifier(el.id)).length === 1;
  } catch {
    return false;
  }
}

export function isVisualOutlineNode(el: Element | null): boolean {
  return Boolean(
    el && (
      el.hasAttribute(VISUAL_OUTLINE_ATTR)
      || el.hasAttribute('data-om-visual-outline')
      || el.hasAttribute('data-om-hover')
      || el.hasAttribute('data-od-preview-static')
    ),
  );
}

const NON_VISIBLE_BODY_TAGS = new Set([
  'script', 'style', 'link', 'meta', 'title', 'template', 'noscript', 'base', 'head',
]);

function isBodyElementVisible(el: Element): boolean {
  if (isVisualOutlineNode(el)) return false;
  if (NON_VISIBLE_BODY_TAGS.has(el.tagName.toLowerCase())) return false;
  if (el.hasAttribute('hidden')) return false;
  const inlineDisplay = (el as HTMLElement).style?.display?.trim().toLowerCase();
  if (inlineDisplay === 'none') return false;
  return true;
}

/**
 * Guard against deleting the last visible element in `<body>` so visual editing
 * never produces an empty blank document. Pure ancestor wrappers of `target`
 * count as remaining visible content only if they carry non-whitespace text
 * directly outside `target`.
 */
export function canDeleteVisualElement(target: Element, doc: Document = target.ownerDocument): boolean {
  const body = doc?.body;
  if (!body || target === doc.documentElement || target === body || !body.contains(target)) {
    return false;
  }

  const ancestors = new Set<Element>();
  let cur: Element | null = target.parentElement;
  while (cur && cur !== body && cur !== doc.documentElement) {
    ancestors.add(cur);
    cur = cur.parentElement;
  }

  const walk = (parent: Element): boolean => {
    for (const child of Array.from(parent.childNodes)) {
      if (child === target) continue;
      if (child.nodeType === 3) {
        if ((child.nodeValue ?? '').trim().length > 0) return true;
        continue;
      }
      if (child.nodeType !== 1) continue;
      const el = child as Element;
      if (!isBodyElementVisible(el)) continue;
      if (!ancestors.has(el)) return true;
      if (walk(el)) return true;
    }
    return false;
  };

  return walk(body);
}

/**
 * Determine whether an HTML document still has at least one visible body element
 * or non-whitespace body text node (ignoring script/style/meta/hidden/outline nodes).
 * Used to prevent silently saving an empty body document in source or visual edits.
 */
export function hasVisibleBodyContent(sourceHtml: string): boolean {
  if (!sourceHtml.trim()) return false;
  const doc = new DOMParser().parseFromString(sourceHtml, 'text/html');
  const body = doc?.body;
  if (!body) return false;
  for (const child of Array.from(body.childNodes)) {
    if (child.nodeType === 3) {
      if ((child.nodeValue ?? '').trim().length > 0) return true;
      continue;
    }
    if (child.nodeType === 1 && isBodyElementVisible(child as Element)) {
      return true;
    }
  }
  return false;
}

/** Snap SVG child primitives (`<path>`, `<g>`, etc.) up to their enclosing `<svg>` container. */
export function normalizeVisualTarget(el: Element | null): Element | null {
  if (!el || el.nodeType !== 1) return null;
  if (isVisualOutlineNode(el)) return null;
  const tag = el.tagName.toLowerCase();
  if (tag !== 'svg' && typeof el.closest === 'function') {
    const enclosingSvg = el.closest('svg');
    if (enclosingSvg) return enclosingSvg;
  }
  return el;
}

/** Build a stable CSS selector using unique `#id` or `tag:nth-of-type(n)` while skipping overlay elements. */
export function buildVisualCssPath(el: Element, doc: Document = el.ownerDocument): string {
  if (!el || el.nodeType !== 1) return '';
  if (hasUniqueElementId(el, doc)) {
    return '#' + escapeCssIdentifier(el.id);
  }
  const parts: string[] = [];
  let cur: Element | null = el;
  while (cur && cur.nodeType === 1 && cur !== doc.documentElement) {
    if (cur === doc.body) {
      parts.unshift('body');
      break;
    }
    if (hasUniqueElementId(cur, doc)) {
      parts.unshift('#' + escapeCssIdentifier(cur.id));
      break;
    }
    let seg = cur.tagName.toLowerCase();
    if (cur.parentElement) {
      let index = 1;
      for (let sib = cur.previousElementSibling; sib; sib = sib.previousElementSibling) {
        if (isVisualOutlineNode(sib)) continue;
        if (sib.tagName === cur.tagName) index++;
      }
      seg += `:nth-of-type(${index})`;
    }
    parts.unshift(seg);
    cur = cur.parentElement;
  }
  return parts.join(' > ');
}

export function resolveVisualTarget(doc: Document, selector: string, elementId?: string): Element | null {
  if (elementId) {
    try {
      const matches = doc.querySelectorAll('#' + escapeCssIdentifier(elementId));
      if (matches.length === 1 && !isVisualOutlineNode(matches[0]!)) {
        return matches[0]!;
      }
    } catch { /* fall through to selector */ }
  }
  if (selector) {
    try {
      const exact = doc.querySelector(selector);
      if (exact && !isVisualOutlineNode(exact)) return exact;
    } catch { /* ignore invalid selector */ }
  }
  return null;
}

/**
 * Find the sole meaningful direct text node of an element with child elements
 * (e.g. `<button><svg/>Go</button>`). Returns null for pure containers or elements
 * with multiple separate direct text nodes so edits never destroy nested markup.
 */
function findSoleDirectTextNode(target: Element): ChildNode | null {
  const textNodes = Array.from(target.childNodes).filter(
    node => node.nodeType === 3 && (node.nodeValue ?? '').trim().length > 0,
  );
  return textNodes.length === 1 ? textNodes[0]! : null;
}

function isElementTextEditable(el: Element, tagName: string): boolean {
  if (NON_TEXT_EDITABLE_TAGS.has(tagName)) return false;
  if (el.children.length === 0) return true;
  return findSoleDirectTextNode(el) !== null;
}

function readElementText(target: Element): string {
  if (target.children.length > 0) {
    const soleText = findSoleDirectTextNode(target);
    return soleText ? (soleText.nodeValue ?? '') : '';
  }
  return target.textContent ?? '';
}

export function describeVisualElement(
  rawEl: Element,
  doc: Document = rawEl.ownerDocument,
): CloudVisualSelectedElement | null {
  const el = normalizeVisualTarget(rawEl);
  if (!el || el === doc.documentElement || el === doc.body) return null;
  const tagName = el.tagName.toLowerCase();
  const isImage = tagName === 'img';
  const isTextEditable = isElementTextEditable(el, tagName);
  const closestLink = tagName === 'a' ? el : el.closest('a');
  const isLinkOrButton = tagName === 'a' || tagName === 'button' || Boolean(closestLink);
  const text = isTextEditable ? readElementText(el) : '';
  const compactText = (text || el.textContent || '').replace(/\s+/g, ' ').trim();
  const label = el.getAttribute('aria-label')?.trim() || (compactText ? compactText.slice(0, 48) : tagName);

  const htmlEl = el as HTMLElement;
  const win = doc.defaultView;
  const cs = win && typeof win.getComputedStyle === 'function' ? win.getComputedStyle(htmlEl) : null;
  const textAlign = cs?.textAlign || htmlEl.style.textAlign || 'start';
  const rtl = cs?.direction === 'rtl';
  const rect = typeof el.getBoundingClientRect === 'function'
    ? el.getBoundingClientRect()
    : { x: 0, y: 0, width: 0, height: 0 };

  return {
    selector: buildVisualCssPath(el, doc),
    elementId: hasUniqueElementId(el, doc) ? el.id : undefined,
    tagName,
    label,
    text,
    hasElementChildren: el.children.length > 0,
    isImage,
    isTextEditable,
    ...(isImage ? { imageSrc: el.getAttribute('src') ?? '', imageAlt: el.getAttribute('alt') ?? '' } : {}),
    isLinkOrButton,
    ...(isLinkOrButton
      ? { href: closestLink ? (closestLink.getAttribute('href') ?? '') : (el.getAttribute('data-href') ?? '') }
      : {}),
    canDelete: canDeleteVisualElement(el, doc),
    styles: {
      color: htmlEl.style.color || cs?.color || '',
      backgroundColor: htmlEl.style.backgroundColor || cs?.backgroundColor || '',
      fontSize: htmlEl.style.fontSize || cs?.fontSize || '',
      fontWeight: htmlEl.style.fontWeight || cs?.fontWeight || '',
      textAlign: textAlign === 'start' ? (rtl ? 'right' : 'left')
        : textAlign === 'end' ? (rtl ? 'left' : 'right') : textAlign,
      lineHeight: htmlEl.style.lineHeight || cs?.lineHeight || '',
      padding: htmlEl.style.padding || cs?.padding || '',
      margin: htmlEl.style.margin || cs?.margin || '',
      borderRadius: htmlEl.style.borderRadius || cs?.borderRadius || '',
      opacity: htmlEl.style.opacity || cs?.opacity || '',
      ...readExtendedVisualStyles(htmlEl, cs),
    },
    rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
  };
}

/** Apply a visual patch directly to a DOM element (used on both parsed clean HTML and live iframe DOM). */
export function applyVisualPatchToElement(
  target: Element,
  patch: CloudVisualPatch,
  resolveLiveImageSrc?: (rawSrc: string) => string,
): boolean {
  const doc = target.ownerDocument;
  if (!doc || target === doc.documentElement || target === doc.body) return false;

  if (patch.delete) {
    if (!canDeleteVisualElement(target, doc)) return false;
    target.remove();
    return true;
  }

  if (patch.text !== undefined) {
    if (target.children.length > 0) {
      const sole = findSoleDirectTextNode(target);
      if (!sole) return false;
      sole.nodeValue = patch.text;
    } else {
      target.textContent = patch.text;
    }
  }

  const tagName = target.tagName.toLowerCase();
  if (tagName === 'img') {
    if (patch.imageSrc !== undefined) {
      const safeSrc = sanitizeVisualImageSrc(patch.imageSrc);
      if (safeSrc === null) return false;
      const finalSrc = resolveLiveImageSrc ? resolveLiveImageSrc(safeSrc) : safeSrc;
      if (finalSrc) target.setAttribute('src', finalSrc);
      else target.removeAttribute('src');
    }
    if (patch.imageAlt !== undefined) {
      target.setAttribute('alt', patch.imageAlt);
    }
  }

  if (patch.href !== undefined) {
    const safeHref = sanitizeVisualHref(patch.href);
    if (safeHref === null) return false;
    const link = tagName === 'a' ? target : target.closest('a');
    if (link) {
      if (safeHref) link.setAttribute('href', safeHref);
      else link.removeAttribute('href');
    } else if (safeHref) {
      target.setAttribute('data-href', safeHref);
    } else {
      target.removeAttribute('data-href');
    }
  }

  const htmlEl = target as HTMLElement;
  if (patch.color !== undefined) htmlEl.style.color = patch.color;
  if (patch.backgroundColor !== undefined) htmlEl.style.backgroundColor = patch.backgroundColor;
  if (patch.fontSize !== undefined) htmlEl.style.fontSize = patch.fontSize;
  if (patch.fontWeight !== undefined) htmlEl.style.fontWeight = patch.fontWeight;
  if (patch.textAlign !== undefined) htmlEl.style.textAlign = patch.textAlign;
  if (patch.lineHeight !== undefined) htmlEl.style.lineHeight = patch.lineHeight;
  if (patch.padding !== undefined) htmlEl.style.padding = patch.padding;
  if (patch.margin !== undefined) htmlEl.style.margin = patch.margin;
  if (patch.borderRadius !== undefined) htmlEl.style.borderRadius = patch.borderRadius;
  if (patch.opacity !== undefined) htmlEl.style.opacity = patch.opacity;
  applyExtendedVisualStyles(htmlEl, patch);
  return true;
}

function serializeDocument(doc: Document, originalHtml: string): string {
  doc.querySelectorAll(`[${VISUAL_OUTLINE_ATTR}], [data-om-hover], [data-om-visual-outline]`).forEach(n => n.remove());
  doc.querySelectorAll('[data-od-inline-editing]').forEach(n => {
    n.removeAttribute('data-od-inline-editing');
    n.removeAttribute('contenteditable');
  });
  const doctypeMatch = /^\s*(<!doctype\b[^>]*>)/i.exec(originalHtml);
  const doctype = doctypeMatch ? `${doctypeMatch[1]}\n` : '<!DOCTYPE html>\n';
  return `${doctype}${doc.documentElement.outerHTML}`;
}

export function applyVisualPatchToHtml(
  sourceHtml: string,
  selector: string,
  patch: CloudVisualPatch,
  elementId?: string,
): { html: string; applied: boolean } {
  const doc = new DOMParser().parseFromString(sourceHtml, 'text/html');
  const target = resolveVisualTarget(doc, selector, elementId);
  if (!target) return { html: sourceHtml, applied: false };
  const applied = applyVisualPatchToElement(target, patch);
  if (!applied) return { html: sourceHtml, applied: false };
  return { html: serializeDocument(doc, sourceHtml), applied: true };
}

/**
 * Re-inspect a previously selected element inside updated clean HTML.
 * Because `DOMParser` documents have no computed stylesheets, cleared inline styles
 * stay empty (avoiding stale Undo/Discard values) until the reloaded iframe `onLoad`
 * hydrates live `getComputedStyle` values.
 */
export function inspectElementInHtml(
  sourceHtml: string,
  previous: CloudVisualSelectedElement | null,
): CloudVisualSelectedElement | null {
  if (!previous) return null;
  const doc = new DOMParser().parseFromString(sourceHtml, 'text/html');
  const target = resolveVisualTarget(doc, previous.selector, previous.elementId);
  if (!target || target === doc.documentElement || target === doc.body) return null;
  const described = describeVisualElement(target, doc);
  if (!described) return null;
  return {
    ...described,
    rect: previous.rect,
  };
}

export function createStagedVisualAssetPath(
  fileName: string,
  mimeType: string,
  now = Date.now(),
  randomId = typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().slice(0, 8)
    : Math.random().toString(36).slice(2, 10),
): { path: string; contentType: string } {
  const mime = mimeType.trim().toLowerCase();
  const extFromName = /\.([a-z0-9]{2,5})$/i.exec(fileName.trim())?.[1]?.toLowerCase() ?? '';
  const ext = MIME_TO_EXT[mime] ?? (extFromName in EXT_TO_MIME ? (extFromName === 'jpeg' ? 'jpg' : extFromName) : 'png');
  const contentType = MIME_TO_EXT[mime] ? mime : (EXT_TO_MIME[ext] ?? 'image/png');
  return { path: `assets/visual-${now}-${randomId}.${ext}`, contentType };
}

export async function stageUploadedVisualImage(file: File): Promise<StagedCloudVisualAsset> {
  const mime = file.type.trim().toLowerCase();
  const extMatch = /\.([a-z0-9]{2,5})$/i.exec(file.name.trim());
  const ext = extMatch?.[1]?.toLowerCase() ?? '';
  const allowedByMime = mime in MIME_TO_EXT;
  const allowedByExt = !mime && ext in EXT_TO_MIME;
  if (!allowedByMime && !allowedByExt) {
    throw new Error('Only PNG, JPG, WebP, GIF, and AVIF images can be uploaded');
  }
  if (file.size > MAX_STAGED_VISUAL_IMAGE_BYTES) {
    throw new Error(`Image exceeds ${Math.round(MAX_STAGED_VISUAL_IMAGE_BYTES / (1024 * 1024))} MB limit`);
  }
  const { path, contentType } = createStagedVisualAssetPath(file.name, mime);
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Could not read image file'));
    reader.readAsDataURL(file);
  });
  const comma = rawDataUrl.indexOf(',');
  const base64 = comma >= 0 ? rawDataUrl.slice(comma + 1).replace(/\s+/g, '') : '';
  const normalizedDataUrl = base64 ? `data:${contentType};base64,${base64}` : '';
  if (!base64 || !sanitizeVisualImageSrc(normalizedDataUrl)) {
    throw new Error('Unsupported image data');
  }
  return { path, base64, dataUrl: normalizedDataUrl, contentType };
}

/**
 * Emit only staged uploaded assets still referenced in `html` (either by their clean
 * project-relative path or legacy staged data URL) so undone/discarded uploads are
 * never written to Shelf storage.
 */
export function materializeStagedVisualAssets(
  html: string,
  staged: Iterable<StagedCloudVisualAsset>,
  ownerFilePath = 'index.html',
): {
  html: string;
  assetFiles: Array<{ path: string; content: string; encoding: 'base64'; contentType: string }>;
} {
  let nextHtml = html;
  const assetFiles: Array<{ path: string; content: string; encoding: 'base64'; contentType: string }> = [];
  for (const item of staged) {
    const ownerRelPath = ownerRelativeAssetPath(ownerFilePath, item.path);
    let referenced = false;
    if (item.dataUrl && nextHtml.includes(item.dataUrl)) {
      nextHtml = nextHtml.split(item.dataUrl).join(ownerRelPath);
      referenced = true;
    } else if (nextHtml.includes(ownerRelPath) || nextHtml.includes(item.path)) {
      referenced = true;
    }
    if (!referenced) continue;
    assetFiles.push({
      path: item.path,
      content: item.base64,
      encoding: 'base64',
      contentType: item.contentType,
    });
  }
  return { html: nextHtml, assetFiles };
}

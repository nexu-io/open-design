/**
 * Pure-browser PDF and PPTX export pipeline for OpenDesign Cloud.
 *
 * Security & isolation invariants:
 * - Fetches self-contained HTML from `GET /api/design/projects/:id/export?format=html`,
 *   which enforces server-side `project.export` authorization and inlines all
 *   project-local CSS, fonts, images, and SVGs into `data:` URIs.
 * - Renders DOM inside a hidden off-screen iframe with `sandbox="allow-same-origin"`
 *   (strictly NO `allow-scripts`) and `default-src 'none'` CSP — identical to
 *   `CloudPreview`, preventing XSS and cross-origin canvas taint.
 * - Heavy dependencies (`@zumer/snapdom`, `pptxgenjs`) are dynamically imported
 *   so initial Studio load stays unaffected.
 */

import { parse, type DefaultTreeAdapterMap } from 'parse5';
import { wrapMarkdownDocument } from '../artifacts/markdown';
import { buildStaticPreviewSrcDoc } from '../components/cloud/preview-stylesheets';
import { designApiPrefix } from '../platform/hosted-runtime';
import { DesignCloudApiError, type DesignCloudClient } from '../providers/design-cloud-client';
import { findRealTagOffset, HTML_TAG_PATTERNS } from './html-injection-points';
import { buildImagePdfBlob, dataUrlToBytes, type PdfImagePage } from './pdf-writer';
import {
  collectPreviewSlideElements,
  extractSpeakerNotesFromHtml,
  focusPreviewSlide,
  sourceLooksLikeExportableDeck,
} from './speaker-notes';

export interface CloudBrowserExportProgress {
  done: number;
  total: number;
  phase: 'loading' | 'capturing' | 'packaging';
}

export interface CloudBrowserExportOptions {
  client: DesignCloudClient;
  projectId: string;
  filePath: string;
  fallbackTitle: string;
  versionId?: string;
  signal?: AbortSignal;
  onProgress?: (progress: CloudBrowserExportProgress) => void;
}

export interface CapturedExportFrame {
  dataUrl: string;
  widthPx: number;
  heightPx: number;
  note?: string;
}

const EXPORT_PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline' blob:; img-src data: blob:; font-src data: blob:; base-uri 'none'";
// Fast-forward entrance animations and transitions to their final frame during
// off-screen export capture so slide 1 is never caught mid-fade (`opacity: 0`).
const EXPORT_SETTLE_ANIMATIONS_CSS = [
  '*, *::before, *::after {',
  '  animation-duration: 0s !important;',
  '  animation-delay: 0s !important;',
  '  transition-duration: 0s !important;',
  '  transition-delay: 0s !important;',
  '}',
].join('\n');
const MAX_FULL_PAGE_HEIGHT_PX = 16_000;
const MAX_CANVAS_HEIGHT_PX = 14_000;
const MAX_CANVAS_WIDTH_PX = 3_840;
const MAX_PAGINATED_PDF_PAGES = 30;
const PPTX_SLIDE_WIDTH_IN = 13.333;
const JPEG_QUALITY = 0.92;
const FETCH_EXPORT_HTML_TIMEOUT_MS = 30_000;
const FONTS_READY_TIMEOUT_MS = 2_000;
const NEXT_FRAME_FALLBACK_MS = 64;
const SLIDE_CAPTURE_TIMEOUT_MS = 20_000;
const SLIDE_CAPTURE_FALLBACK_TIMEOUT_MS = 15_000;
const PPTX_PACKAGING_TIMEOUT_MS = 30_000;

export function createExportAbortError(): Error {
  const err = new Error('Export cancelled');
  err.name = 'AbortError';
  return err;
}

export function isExportAbortError(cause: unknown): boolean {
  return cause instanceof Error && cause.name === 'AbortError';
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw createExportAbortError();
  }
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  timeoutMessage: string,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    promise.catch(() => undefined);
    return Promise.reject(createExportAbortError());
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(createExportAbortError());
    };
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(timeoutMessage));
    }, timeoutMs);
    signal?.addEventListener('abort', onAbort, { once: true });
    promise.then(
      value => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(value);
      },
      err => {
        if (settled) return;
        settled = true;
        cleanup();
        reject(err);
      },
    );
  });
}

const EXTERNAL_CSS_IMPORT_RE =
  /@import\s+(?:url\(\s*(['"]?)(?:https?:)?\/\/[^)'"]+\1\s*\)|(['"])(?:https?:)?\/\/[^'"]+\2)[^;]*;?/gi;

function isExternalHref(href: string | undefined): boolean {
  return Boolean(href && /^(?:https?:)?\/\//i.test(href.trim()));
}

/**
 * Strip remote stylesheet/font `<link>` tags and external `@import` statements before
 * mounting the static export iframe. The export iframe enforces `default-src 'none'`,
 * so remote stylesheets cannot load inside it anyway, whereas `@zumer/snapdom` scans
 * `<link rel="stylesheet">` from the host window and would otherwise stall trying to
 * fetch blocked/slow CDN font CSS and dozens of CJK woff2 subsets on every slide.
 */
export function stripExternalStylesheetLinks(html: string): string {
  if (!/(?:<link\b|@import)/i.test(html)) return html;
  const edits: Array<{ start: number; end: number; replacement: string }> = [];
  const nodes: DefaultTreeAdapterMap['node'][] = [parse(html, { sourceCodeLocationInfo: true })];
  while (nodes.length) {
    const node = nodes.pop()!;
    if ('childNodes' in node) {
      for (const child of node.childNodes) nodes.push(child);
    }
    if (!('tagName' in node) || !node.sourceCodeLocation) continue;
    if (node.tagName === 'link') {
      const attrs = new Map(node.attrs.map(attr => [attr.name.toLowerCase(), attr.value]));
      const href = attrs.get('href');
      if (!isExternalHref(href)) continue;
      const rel = (attrs.get('rel') ?? '').toLowerCase().split(/\s+/);
      const asAttr = (attrs.get('as') ?? '').toLowerCase();
      const shouldStrip = rel.includes('stylesheet')
        || rel.includes('preconnect')
        || rel.includes('dns-prefetch')
        || (rel.includes('preload') && (asAttr === 'font' || asAttr === 'style'));
      if (shouldStrip) {
        edits.push({
          start: node.sourceCodeLocation.startOffset,
          end: node.sourceCodeLocation.endOffset,
          replacement: '',
        });
      }
    } else if (node.tagName === 'style' && node.sourceCodeLocation.startTag && node.sourceCodeLocation.endTag) {
      const start = node.sourceCodeLocation.startTag.endOffset;
      const end = node.sourceCodeLocation.endTag.startOffset;
      const rawCss = html.slice(start, end);
      if (/@import/i.test(rawCss)) {
        const cleaned = rawCss.replace(EXTERNAL_CSS_IMPORT_RE, '');
        if (cleaned !== rawCss) {
          edits.push({ start, end, replacement: cleaned });
        }
      }
    }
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

function hasEmbeddedFontData(html: string): boolean {
  return /@font-face[\s\S]*?url\(\s*['"]?(?:data:|blob:)/i.test(html);
}

export function sanitizeExportBaseName(raw: string | undefined, fallback = 'design'): string {
  const stripped = (raw || '')
    .replace(/\.(?:html?|md|markdown|pdf|pptx|zip|png|jpe?g)$/i, '')
    .split(/[<>:"/\\|?*\u0000-\u001f]+/)
    .filter(Boolean)
    .join('_')
    .trim();
  return Array.from(stripped).slice(0, 80).join('').replace(/[. ]+$/, '') || fallback;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 10_000);
  }
}

export function wrapMarkdownForExport(markdown: string, title: string): string {
  return wrapMarkdownDocument(markdown, title);
}

export async function fetchSelfContainedExportHtml(
  opts: Pick<CloudBrowserExportOptions, 'client' | 'projectId' | 'filePath' | 'fallbackTitle' | 'versionId' | 'signal'>,
): Promise<string> {
  throwIfAborted(opts.signal);
  if (/\.(?:md|markdown)$/i.test(opts.filePath)) {
    const md = await withTimeout(
      opts.client.readProjectFileText(opts.projectId, opts.filePath, {
        versionId: opts.versionId,
        signal: opts.signal,
      }),
      FETCH_EXPORT_HTML_TIMEOUT_MS,
      'Export file read timed out',
      opts.signal,
    );
    return wrapMarkdownForExport(md, opts.fallbackTitle || opts.filePath);
  }
  const baseUrl = designApiPrefix() + '/api/design';
  const params = new URLSearchParams({
    format: 'html',
    workspaceId: opts.client.workspaceId,
    filePath: opts.filePath,
  });
  if (opts.client.workspaceMemberId) params.set('workspaceMemberId', opts.client.workspaceMemberId);
  if (opts.versionId) params.set('versionId', opts.versionId);
  const url = `${baseUrl}/projects/${encodeURIComponent(opts.projectId)}/export?${params.toString()}`;
  const response = await withTimeout(
    fetch(url, { credentials: 'include', signal: opts.signal }),
    FETCH_EXPORT_HTML_TIMEOUT_MS,
    'Export HTML fetch timed out',
    opts.signal,
  );
  if (!response.ok) {
    throw new DesignCloudApiError(response.status, 'EXPORT_FAILED', `Export HTML fetch failed (${response.status})`, false, false);
  }
  return withTimeout(
    response.text(),
    FETCH_EXPORT_HTML_TIMEOUT_MS,
    'Export HTML read timed out',
    opts.signal,
  );
}

/**
 * Wait for one animation frame with a bounded timer fallback so off-screen iframes or
 * throttled background tabs never stall indefinitely waiting on `requestAnimationFrame`.
 */
export function nextFrameWithFallback(
  win: Pick<Window, 'requestAnimationFrame' | 'cancelAnimationFrame'>,
  signal?: AbortSignal,
  fallbackMs = NEXT_FRAME_FALLBACK_MS,
): Promise<void> {
  if (signal?.aborted) return Promise.reject(createExportAbortError());
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    let rafId: number | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const cleanup = () => {
      if (timer !== undefined) clearTimeout(timer);
      if (rafId !== undefined && typeof win.cancelAnimationFrame === 'function') {
        try {
          win.cancelAnimationFrame(rafId);
        } catch {
          // Ignore cross-frame cancel failures.
        }
      }
      signal?.removeEventListener('abort', onAbort);
    };
    const done = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };
    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(createExportAbortError());
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    const hidden = typeof document !== 'undefined' && document.visibilityState === 'hidden';
    if (!hidden && typeof win.requestAnimationFrame === 'function') {
      timer = setTimeout(done, fallbackMs);
      try {
        rafId = win.requestAnimationFrame(done);
      } catch {
        done();
      }
      return;
    }
    timer = setTimeout(done, 16);
  });
}

async function waitForDocumentReady(doc: Document, signal?: AbortSignal): Promise<void> {
  throwIfAborted(signal);
  const win = doc.defaultView ?? window;
  const imgs = Array.from(doc.images ?? []);
  for (const img of imgs) {
    if (img.loading === 'lazy') img.loading = 'eager';
  }
  const fontsReady = doc.fonts?.ready
    ? Promise.race([
        doc.fonts.ready.catch(() => undefined),
        new Promise<void>(resolve => setTimeout(resolve, FONTS_READY_TIMEOUT_MS)),
      ])
    : Promise.resolve();
  await Promise.all([
    fontsReady,
    ...imgs.map(img => (
      img.complete
        ? Promise.resolve()
        : new Promise<void>(resolve => {
            const done = () => {
              clearTimeout(timer);
              signal?.removeEventListener('abort', done);
              resolve();
            };
            const timer = setTimeout(done, 4000);
            signal?.addEventListener('abort', done, { once: true });
            img.addEventListener('load', done, { once: true });
            img.addEventListener('error', done, { once: true });
          })
    )),
  ]);
  throwIfAborted(signal);
  await nextFrameWithFallback(win, signal);
  await nextFrameWithFallback(win, signal);
}

function isTransparentColor(value: string | null | undefined): boolean {
  if (!value) return true;
  const v = value.trim().toLowerCase();
  return v === 'transparent' || v === 'rgba(0, 0, 0, 0)' || v === 'rgba(0,0,0,0)';
}

function resolveOpaqueBackground(el: Element, doc: Document): string {
  const win = doc.defaultView;
  if (!win || typeof win.getComputedStyle !== 'function') return '#ffffff';
  let cur: Element | null = el;
  while (cur) {
    const bg = win.getComputedStyle(cur).backgroundColor;
    if (!isTransparentColor(bg)) return bg;
    cur = cur.parentElement;
  }
  const htmlBg = doc.documentElement ? win.getComputedStyle(doc.documentElement).backgroundColor : '';
  return !isTransparentColor(htmlBg) ? htmlBg : '#ffffff';
}

function mountStaticExportIframe(
  html: string,
  width: number,
  height: number,
  signal?: AbortSignal,
): Promise<{ iframe: HTMLIFrameElement; doc: Document; sanitizedHtml: string }> {
  if (signal?.aborted) return Promise.reject(createExportAbortError());
  return new Promise((resolve, reject) => {
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-same-origin');
    iframe.setAttribute('referrerpolicy', 'no-referrer');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.setAttribute('tabindex', '-1');
    // Keep `opacity:0` (never `visibility:hidden`) and moderate off-screen offset so
    // Chromium still paints the iframe and does not suspend layout/animation frames.
    iframe.style.cssText =
      `position:fixed;left:-10000px;top:0;width:${width}px;height:${height}px;border:0;opacity:0;pointer-events:none;z-index:-1;`;

    const sanitizedHtml = stripExternalStylesheetLinks(html);

    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      if (err) {
        iframe.remove();
        reject(err);
        return;
      }
      const doc = iframe.contentDocument;
      if (!doc || doc.URL !== 'about:srcdoc') {
        iframe.remove();
        reject(new Error('Export iframe document unavailable'));
        return;
      }
      resolve({ iframe, doc, sanitizedHtml });
    };
    const onAbort = () => finish(createExportAbortError());

    const timer = setTimeout(() => finish(new Error('Export iframe load timed out')), 15_000);
    signal?.addEventListener('abort', onAbort, { once: true });
    iframe.addEventListener('load', () => finish(), { once: true });
    const baseSrcDoc = buildStaticPreviewSrcDoc(sanitizedHtml, EXPORT_PREVIEW_CSP);
    const settleStyle = `<style data-od-export-settle="1">${EXPORT_SETTLE_ANIMATIONS_CSS}</style>`;
    const bodyClose = findRealTagOffset(baseSrcDoc, HTML_TAG_PATTERNS.bodyClose);
    iframe.srcdoc = bodyClose >= 0
      ? `${baseSrcDoc.slice(0, bodyClose)}${settleStyle}${baseSrcDoc.slice(bodyClose)}`
      : `${baseSrcDoc}${settleStyle}`;
    document.body.appendChild(iframe);
  });
}

type CaptureImageFormat = 'png' | 'jpeg';

function flattenCanvasToImage(
  source: HTMLCanvasElement,
  backgroundColor: string,
  format: CaptureImageFormat = 'jpeg',
  crop?: { sx: number; sy: number; sw: number; sh: number; outW?: number; outH?: number },
): { dataUrl: string; widthPx: number; heightPx: number } {
  const sx = crop?.sx ?? 0, sy = crop?.sy ?? 0;
  const sw = Math.max(1, Math.round(crop?.sw ?? source.width)), sh = Math.max(1, Math.round(crop?.sh ?? source.height));
  const outW = Math.max(1, Math.round(crop?.outW ?? sw)), outH = Math.max(1, Math.round(crop?.outH ?? sh));
  const out = document.createElement('canvas');
  out.width = outW;
  out.height = outH;
  const ctx = out.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context unavailable');
  ctx.fillStyle = backgroundColor || '#ffffff';
  ctx.fillRect(0, 0, outW, outH);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
  return { dataUrl: format === 'png' ? out.toDataURL('image/png') : out.toDataURL('image/jpeg', JPEG_QUALITY), widthPx: outW, heightPx: outH };
}

type SnapdomModule = typeof import('@zumer/snapdom');
let snapdomPromise: Promise<SnapdomModule['snapdom']> | null = null;

async function loadSnapdom(): Promise<SnapdomModule['snapdom']> {
  if (!snapdomPromise) {
    snapdomPromise = import('@zumer/snapdom').then(mod => mod.snapdom);
  }
  return snapdomPromise;
}

async function runSingleSnapdomCapture(
  element: HTMLElement,
  opts: {
    scale: number;
    backgroundColor: string;
    embedFonts: boolean;
    width?: number;
    height?: number;
    timeoutMs: number;
    signal?: AbortSignal;
    label: string;
  },
): Promise<HTMLCanvasElement> {
  const snapdom = await withTimeout(
    loadSnapdom(),
    opts.timeoutMs,
    `${opts.label}: failed to load capture engine in time`,
    opts.signal,
  );
  const captureTask = (async () => {
    const snap = await snapdom(element, {
      scale: opts.scale,
      backgroundColor: opts.backgroundColor,
      embedFonts: opts.embedFonts,
      fast: true,
      exclude: 'video',
      ...(opts.width ? { width: opts.width } : {}),
      ...(opts.height ? { height: opts.height } : {}),
    });
    const canvas = await snap.toCanvas();
    if (!canvas || canvas.width <= 0 || canvas.height <= 0) {
      throw new Error('Captured canvas is empty');
    }
    return canvas;
  })();
  return withTimeout(
    captureTask,
    opts.timeoutMs,
    `${opts.label} timed out after ${Math.round(opts.timeoutMs / 1000)}s`,
    opts.signal,
  );
}

async function captureElementCanvas(
  element: HTMLElement,
  _doc: Document,
  opts: {
    scale: number;
    backgroundColor: string;
    embedFonts: boolean;
    width?: number;
    height?: number;
    timeoutMs?: number;
    signal?: AbortSignal;
    label?: string;
  },
): Promise<HTMLCanvasElement> {
  const label = opts.label || 'Export capture';
  const primaryTimeout = opts.timeoutMs ?? SLIDE_CAPTURE_TIMEOUT_MS;
  try {
    return await runSingleSnapdomCapture(element, {
      scale: opts.scale,
      backgroundColor: opts.backgroundColor,
      embedFonts: opts.embedFonts,
      width: opts.width,
      height: opts.height,
      timeoutMs: primaryTimeout,
      signal: opts.signal,
      label,
    });
  } catch (firstErr) {
    if (isExportAbortError(firstErr) || opts.signal?.aborted) {
      throw createExportAbortError();
    }
    // Retry once in safe reduced-memory mode (scale=1, embedFonts=false) so a single
    // slow font/high-res slide never stalls the entire deck export.
    const fallbackTimeout = Math.min(primaryTimeout, SLIDE_CAPTURE_FALLBACK_TIMEOUT_MS);
    try {
      return await runSingleSnapdomCapture(element, {
        scale: 1,
        backgroundColor: opts.backgroundColor,
        embedFonts: false,
        width: opts.width,
        height: opts.height,
        timeoutMs: fallbackTimeout,
        signal: opts.signal,
        label: `${label} (fallback)`,
      });
    } catch (secondErr) {
      if (isExportAbortError(secondErr) || opts.signal?.aborted) {
        throw createExportAbortError();
      }
      const detail = secondErr instanceof Error ? secondErr.message : String(secondErr);
      throw new Error(`${label} failed: ${detail}`);
    }
  }
}

function detectDeckStageSize(html: string): { width: number; height: number } {
  // Fixed-canvas 1920x1080 decks (e.g. deck-open-slide-canvas, fs-*) lay out at 1920px.
  if (/(?:width\s*:\s*1920px|1920\s*[x×]\s*1080)/i.test(html)) {
    return { width: 1920, height: 1080 };
  }
  // Responsive max-width:1280px decks with 24px outer padding fit cleanly at 1328x768.
  return { width: 1328, height: 768 };
}

/**
 * Capture every slide of a Deck HTML document, or capture/paginate a regular HTML
 * document into high-resolution PNG or JPEG frames.
 */
export async function captureHtmlForExport(
  html: string,
  options: {
    deck: boolean;
    imageFormat?: CaptureImageFormat;
    paginate?: boolean;
    signal?: AbortSignal;
    slideTimeoutMs?: number;
    onProgress?: (progress: CloudBrowserExportProgress) => void;
  },
): Promise<{ frames: CapturedExportFrame[]; isDeck: boolean }> {
  throwIfAborted(options.signal);
  const isDeck = options.deck;
  const imageFormat: CaptureImageFormat = options.imageFormat ?? 'jpeg';
  const shouldPaginate = options.paginate ?? true;
  const stage = isDeck ? detectDeckStageSize(html) : { width: 1280, height: 900 };
  const { iframe, doc, sanitizedHtml } = await mountStaticExportIframe(
    html,
    stage.width,
    stage.height,
    options.signal,
  );
  const embedFonts = hasEmbeddedFontData(sanitizedHtml);

  try {
    await waitForDocumentReady(doc, options.signal);
    const win = doc.defaultView ?? window;

    if (isDeck) {
      const slides = collectPreviewSlideElements(doc);
      if (slides.length > 0) {
        const notes = extractSpeakerNotesFromHtml(html, slides.length);
        const total = slides.length;
        const frames: CapturedExportFrame[] = [];
        // Keep memory bounded for large decks (>12 slides).
        const preferredScale = total > 15 ? 1 : 1.5;

        for (let i = 0; i < total; i += 1) {
          throwIfAborted(options.signal);
          options.onProgress?.({ done: i, total, phase: 'capturing' });
          focusPreviewSlide(doc, i);
          await nextFrameWithFallback(win, options.signal);
          const slideEl = slides[i]!;
          const rect = slideEl.getBoundingClientRect();
          const slideW = Math.max(1, Math.round(rect.width || stage.width));
          const slideH = Math.max(1, Math.round(rect.height || stage.height));
          const scale = Math.min(preferredScale, 1920 / slideW, 1080 / slideH);
          const bg = resolveOpaqueBackground(slideEl, doc);
          const rawCanvas = await captureElementCanvas(slideEl, doc, {
            scale: Math.max(1, scale),
            backgroundColor: bg,
            embedFonts,
            timeoutMs: options.slideTimeoutMs,
            signal: options.signal,
            label: `Slide ${i + 1}/${total}`,
          });
          const frame = flattenCanvasToImage(rawCanvas, bg, imageFormat);
          frames.push({
            ...frame,
            ...(notes[i]?.trim() ? { note: notes[i]!.trim() } : {}),
          });
          options.onProgress?.({ done: i + 1, total, phase: 'capturing' });
        }
        return { frames, isDeck: true };
      }
    }

    // Non-deck (or single-screen HTML without explicit `.slide` elements):
    // capture full document body at desktop width and paginate cleanly if tall (when enabled).
    throwIfAborted(options.signal);
    options.onProgress?.({ done: 0, total: 1, phase: 'capturing' });
    const bodyEl = doc.body ?? doc.documentElement;
    const docW = Math.max(
      stage.width,
      Math.min(2560, doc.documentElement?.scrollWidth ?? 0, bodyEl.scrollWidth ?? 0),
    );
    const bodyHeight = Math.round(Math.max(bodyEl.scrollHeight ?? 0, bodyEl.getBoundingClientRect?.().height ?? 0));
    const docH = !shouldPaginate && bodyHeight > 0
      ? Math.min(MAX_FULL_PAGE_HEIGHT_PX, bodyHeight)
      : Math.max(
          stage.height,
          Math.min(MAX_FULL_PAGE_HEIGHT_PX, doc.documentElement?.scrollHeight ?? 0, bodyEl.scrollHeight ?? 0),
        );
    const maxScale = Math.min(1.5, MAX_CANVAS_HEIGHT_PX / docH, MAX_CANVAS_WIDTH_PX / docW);
    const scale = Math.max(0.75, maxScale);
    const pageBg = resolveOpaqueBackground(bodyEl, doc);

    const rawCanvas = await captureElementCanvas(bodyEl, doc, {
      scale,
      backgroundColor: pageBg,
      embedFonts,
      ...(shouldPaginate ? { width: docW, height: docH } : {}),
      timeoutMs: options.slideTimeoutMs,
      signal: options.signal,
      label: 'Page export',
    });

    const frames: CapturedExportFrame[] = [];
    const aspectRatio = rawCanvas.height / Math.max(1, rawCanvas.width);
    if (!shouldPaginate || aspectRatio <= 1.55) {
      // Poster, card, single-screen page, or direct image export: keep as one crisp full image.
      frames.push(flattenCanvasToImage(rawCanvas, pageBg, imageFormat));
    } else {
      // Tall page: slice cleanly into uniform A4 portrait-proportioned pages
      // so the final page keeps the same physical width instead of zooming in.
      const sliceH = Math.max(1, Math.round(rawCanvas.width * Math.SQRT2));
      const pageCount = Math.min(MAX_PAGINATED_PDF_PAGES, Math.max(1, Math.ceil(rawCanvas.height / sliceH)));
      for (let p = 0; p < pageCount; p += 1) {
        const sy = p * sliceH;
        const sh = Math.min(sliceH, rawCanvas.height - sy);
        if (sh <= 0) break;
        frames.push(flattenCanvasToImage(rawCanvas, pageBg, imageFormat, { sx: 0, sy, sw: rawCanvas.width, sh, outW: rawCanvas.width, outH: sliceH }));
      }
    }
    options.onProgress?.({ done: 1, total: 1, phase: 'capturing' });
    return { frames, isDeck: false };
  } finally {
    iframe.remove();
  }
}

export type PptxConstructor = {
  new (): {
    layout: string;
    author: string;
    title: string;
    subject: string;
    defineLayout(layout: { name: string; width: number; height: number }): void;
    addSlide(): {
      addImage(opts: { data: string; x: number; y: number; w: string | number; h: string | number }): void;
      addNotes(notes: string): void;
    };
    write(opts: { outputType: 'blob' }): Promise<Blob>;
  };
};

export function resolvePptxConstructor(mod: unknown): PptxConstructor {
  if (typeof mod === 'function') return mod as PptxConstructor;
  const first = (mod as { default?: unknown } | null | undefined)?.default;
  if (typeof first === 'function') return first as PptxConstructor;
  const nested = (first as { default?: unknown } | null | undefined)?.default;
  if (typeof nested === 'function') return nested as PptxConstructor;
  throw new Error('Unable to resolve PptxGenJS constructor');
}

export async function buildPptxBlobFromFrames(
  frames: readonly CapturedExportFrame[],
  options: { title?: string; signal?: AbortSignal } = {},
): Promise<Blob> {
  throwIfAborted(options.signal);
  if (frames.length === 0) {
    throw new Error('No slides available to build PPTX');
  }
  const mod = await import('pptxgenjs');
  const PptxGenJS = resolvePptxConstructor(mod);
  const pptx = new PptxGenJS();

  const first = frames[0]!;
  const aspect = first.widthPx > 0 && first.heightPx > 0 ? first.widthPx / first.heightPx : 16 / 9;
  if (Math.abs(aspect - 16 / 9) < 0.02) {
    pptx.layout = 'LAYOUT_16x9';
  } else {
    const heightIn = Number((PPTX_SLIDE_WIDTH_IN / aspect).toFixed(3));
    pptx.defineLayout({ name: 'OD_DECK', width: PPTX_SLIDE_WIDTH_IN, height: Math.max(1, heightIn) });
    pptx.layout = 'OD_DECK';
  }
  pptx.author = 'OpenDesign';
  pptx.title = options.title?.trim() || 'OpenDesign Presentation';
  pptx.subject = 'Exported from OpenDesign Cloud';

  for (const frame of frames) {
    const slide = pptx.addSlide();
    slide.addImage({
      data: frame.dataUrl,
      x: 0,
      y: 0,
      w: '100%',
      h: '100%',
    });
    if (frame.note?.trim()) {
      slide.addNotes(frame.note.trim());
    }
  }

  return withTimeout(
    pptx.write({ outputType: 'blob' }),
    PPTX_PACKAGING_TIMEOUT_MS,
    'PPTX packaging timed out',
    options.signal,
  );
}

/** One-click programmatic PDF download (multi-page slides for decks, paginated A4 for pages). */
export async function exportProjectAsBrowserPdf(opts: CloudBrowserExportOptions): Promise<string> {
  throwIfAborted(opts.signal);
  opts.onProgress?.({ done: 0, total: 1, phase: 'loading' });
  const html = await fetchSelfContainedExportHtml(opts);
  const isDeck = !/\.(?:md|markdown)$/i.test(opts.filePath) && sourceLooksLikeExportableDeck(html);
  const { frames, isDeck: capturedAsDeck } = await captureHtmlForExport(html, {
    deck: isDeck,
    signal: opts.signal,
    onProgress: opts.onProgress,
  });
  throwIfAborted(opts.signal);
  opts.onProgress?.({ done: frames.length, total: frames.length, phase: 'packaging' });

  const pages: PdfImagePage[] = frames.map(frame => ({
    jpegBytes: dataUrlToBytes(frame.dataUrl),
    widthPx: frame.widthPx,
    heightPx: frame.heightPx,
  }));
  const blob = buildImagePdfBlob(pages, {
    title: opts.fallbackTitle,
    maxSidePt: capturedAsDeck ? 960 : 841.89,
  });
  const filename = `${sanitizeExportBaseName(opts.fallbackTitle, 'design')}.pdf`;
  triggerBlobDownload(blob, filename);
  return filename;
}

/** One-click programmatic PPTX download for deck HTML projects (with embedded speaker notes). */
export async function exportProjectAsBrowserPptx(opts: CloudBrowserExportOptions): Promise<string> {
  throwIfAborted(opts.signal);
  opts.onProgress?.({ done: 0, total: 1, phase: 'loading' });
  const html = await fetchSelfContainedExportHtml(opts);
  const { frames } = await captureHtmlForExport(html, {
    deck: true,
    signal: opts.signal,
    onProgress: opts.onProgress,
  });
  throwIfAborted(opts.signal);
  opts.onProgress?.({ done: frames.length, total: frames.length, phase: 'packaging' });
  const blob = await buildPptxBlobFromFrames(frames, {
    title: opts.fallbackTitle,
    signal: opts.signal,
  });
  const filename = `${sanitizeExportBaseName(opts.fallbackTitle, 'presentation')}.pptx`;
  triggerBlobDownload(blob, filename);
  return filename;
}

const PRINT_REVEAL_CSS = `
@media print {
  html:root body .reveal,
  html:root body [data-reveal],
  html:root body [data-aos],
  html:root body [data-anim] {
    opacity: 1 !important;
    transform: none !important;
    translate: 0 0 !important;
    filter: none !important;
    transition: none !important;
    animation: none !important;
  }
}
`;

const DECK_PRINT_CSS = `
@media print {
  @page { size: 1280px 720px; margin: 0; }
  html, body {
    width: 1280px !important;
    height: auto !important;
    overflow: visible !important;
    margin: 0 !important;
    padding: 0 !important;
  }
  .deck, deck-stage {
    display: block !important;
    gap: 0 !important;
    padding: 0 !important;
  }
  .slide, deck-stage > section, .deck-slide, .ppt-slide, [data-screen-label] {
    width: 1280px !important;
    height: 720px !important;
    min-height: 720px !important;
    max-height: 720px !important;
    position: relative !important;
    inset: auto !important;
    page-break-after: always !important;
    break-after: page !important;
    opacity: 1 !important;
    visibility: visible !important;
    transform: none !important;
    animation: none !important;
    transition: none !important;
    overflow: hidden !important;
  }
  .slide:last-child, deck-stage > section:last-child, .deck-slide:last-child, .ppt-slide:last-child {
    page-break-after: auto !important;
    break-after: auto !important;
  }
  .deck-counter, .deck-hint, .deck-nav, .slide-nav, .slide-counter {
    display: none !important;
  }
}
`;

const PRINT_INNER_CSP =
  "script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";

function escapeHtmlAttr(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

/**
 * Build a hardened wrapper page for native browser vector print (`window.print()`).
 * Untrusted artifact HTML is rendered inside `<iframe sandbox="allow-same-origin">`
 * (strictly no `allow-scripts`) with `script-src 'none'` CSP so author scripts can
 * never execute on the host's Blob origin, while external CSS/fonts/images still
 * render natively for crisp selectable-text PDF output.
 */
export function buildPrintableHtmlDocument(html: string, title: string, isDeck: boolean): string {
  const safeTitleText = (title || 'OpenDesign').replace(/[<>&]/g, '');
  const styleTag = `<style data-od-print-export="1">${PRINT_REVEAL_CSS}${isDeck ? DECK_PRINT_CSS : ''}</style>`;
  const headClose = findRealTagOffset(html, HTML_TAG_PATTERNS.headClose);
  const withCss = headClose >= 0
    ? `${html.slice(0, headClose)}${styleTag}${html.slice(headClose)}`
    : `${styleTag}${html}`;
  const innerSrcDoc = `<!doctype html><meta http-equiv="Content-Security-Policy" content="${PRINT_INNER_CSP}">${withCss}`;
  return [
    '<!doctype html><html><head><meta charset="utf-8">',
    `<title>${escapeHtmlAttr(safeTitleText)}</title>`,
    '<style>html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#fff}iframe{position:fixed;inset:0;width:100%;height:100%;border:0}</style>',
    '</head><body>',
    `<iframe id="od-print-frame" sandbox="allow-same-origin" referrerpolicy="no-referrer" srcdoc="${escapeHtmlAttr(innerSrcDoc)}"></iframe>`,
    '<script>(function(){var f=document.getElementById("od-print-frame");if(!f)return;f.addEventListener("load",function(){var w=f.contentWindow;var d=f.contentDocument;if(!w)return;var ready=(d&&d.fonts&&d.fonts.ready)?d.fonts.ready.catch(function(){}):Promise.resolve();ready.then(function(){requestAnimationFrame(function(){requestAnimationFrame(function(){try{w.focus();w.print();}catch(_){}});});});});})();</script>',
    '</body></html>',
  ].join('');
}

/**
 * Vector browser print fallback (`window.print()` -> Save as PDF).
 * Preserves selectable vector text, external fonts, and complex CSS filters.
 */
export async function exportProjectAsPrintPdf(
  opts: Pick<CloudBrowserExportOptions, 'client' | 'projectId' | 'filePath' | 'fallbackTitle' | 'versionId'> & {
    /** Optional blank window opened synchronously during the user's click gesture. */
    targetWindow?: Window | null;
  },
): Promise<{ ok: true } | { ok: false; reason: 'popup-blocked' }> {
  // Open the target window synchronously before the async fetch so popup blockers allow it.
  const win = opts.targetWindow !== undefined ? opts.targetWindow : window.open('', '_blank');
  if (!win) {
    return { ok: false, reason: 'popup-blocked' };
  }
  try {
    const html = await fetchSelfContainedExportHtml(opts);
    const isDeck = !/\.(?:md|markdown)$/i.test(opts.filePath) && sourceLooksLikeExportableDeck(html);
    const printable = buildPrintableHtmlDocument(html, opts.fallbackTitle, isDeck);
    const blob = new Blob([printable], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    try {
      win.opener = null;
    } catch {
      // Ignore cross-environment opener guard.
    }
    win.location.href = url;
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
    return { ok: true };
  } catch (err) {
    try {
      win.close();
    } catch {
      // Ignore close failure.
    }
    throw err;
  }
}

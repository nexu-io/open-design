/**
 * Pure cloud-comment protocol helpers for WP3 (OPEND-7578):
 * - Domain 1 <-> Domain 5 `DesignCommentBatchHandoff` payload builder
 * - Strict MFE-aware preview URL resolution (respecting `workbenchHost()?.apiPrefix`)
 * - Stale-revision & missing-DOM-anchor detection
 * - Hardened best-effort PNG viewport preview capture (<= 512 KB, graceful undefined fallback)
 */

import { VISUAL_OUTLINE_ATTR } from '../edit-mode/cloud-visual-engine';
import { preserveViewport } from '../runtime/preview-viewport';
import { designApiPrefix } from '../platform/hosted-runtime';
import type {
  DesignCloudClient,
  DesignCommentRecord,
  DesignCommentStatus,
} from '../providers/design-cloud-client';

/** Matches WP1 `apps/cloud-api/src/collab/comment-preview.ts` limits. */
export const MAX_CLOUD_COMMENT_PREVIEW_BYTES = 512 * 1024;
export const MAX_CLOUD_COMMENT_BATCH_IDS = 50;
export const MAX_CLOUD_COMMENT_MARKS = 128;
export const MAX_CLOUD_COMMENT_POINTS_PER_MARK = 512;
/** Total stroke-point cap keeping serialized `anchor` well below WP1's 64 KB budget. */
export const MAX_CLOUD_COMMENT_TOTAL_POINTS = 1500;

const MAX_CAPTURE_VIEWPORT_DIM = 2560;
const MAX_CAPTURE_SERIALIZED_CHARS = 1_500_000;
const MAX_CAPTURE_INLINE_IMAGE_CHARS = 250_000;
const RASTER_DATA_URL_RE = /^data:image\/(png|jpe?g|webp|gif|avif);base64,[a-z0-9+/=]+$/i;
const COMMENT_PREVIEW_API_PATH_RE = /^\/api\/design\/projects\/[^/?#\\]+\/comments\/[^/?#\\]+\/preview(?:\?[^#\s]*)?$/;
const UNSAFE_URL_CHARS_RE = /[\u0000-\u0020\u007f\\]/;
const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';

export interface CloudCommentBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface CloudCommentPenMark {
  kind: 'pen';
  points: Array<{ x: number; y: number }>;
}

export interface DesignCommentBatchHandoffItem {
  commentId: string;
  filePath: string;
  authorDisplayName: string;
  body: string;
  status: DesignCommentStatus;
  sourceRevision: string | null;
  isStale: boolean;
  anchor: Record<string, unknown>;
  selector?: string;
  label?: string;
  position?: CloudCommentBox;
  region?: CloudCommentBox;
  hasPreview: boolean;
  previewUrl?: string;
}

export interface DesignCommentBatchHandoff {
  kind: 'design_comment_batch_handoff';
  workspaceId: string;
  projectId: string;
  projectRevision: string;
  commentIds: string[];
  items: DesignCommentBatchHandoffItem[];
  prompt: string;
}

export interface CloudCommentBatchSendResult {
  handled: boolean;
}

export type CloudCommentBatchSendHandler = (
  handoff: DesignCommentBatchHandoff,
  sendImmediately?: boolean,
) => Promise<CloudCommentBatchSendResult | void> | CloudCommentBatchSendResult | void;

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asBox(value: unknown): CloudCommentBox | undefined {
  const obj = asRecord(value);
  if (!obj) return undefined;
  const { x, y, width, height } = obj;
  if (
    typeof x === 'number' && Number.isFinite(x)
    && typeof y === 'number' && Number.isFinite(y)
    && typeof width === 'number' && Number.isFinite(width) && width >= 0
    && typeof height === 'number' && Number.isFinite(height) && height >= 0
  ) {
    return { x, y, width, height };
  }
  return undefined;
}

function asPoint(value: unknown): { x: number; y: number } | undefined {
  const obj = asRecord(value);
  if (!obj) return undefined;
  const { x, y } = obj;
  if (typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y)) {
    return { x, y };
  }
  return undefined;
}

function asViewport(value: unknown): { width: number; height: number } | undefined {
  const obj = asRecord(value);
  if (!obj) return undefined;
  const { width, height } = obj;
  if (
    typeof width === 'number' && Number.isFinite(width) && width > 0
    && typeof height === 'number' && Number.isFinite(height) && height > 0
  ) {
    return { width, height };
  }
  return undefined;
}

function hasPathTraversal(pathOnly: string): boolean {
  return pathOnly.split('/').some(seg => seg === '..' || seg === '.');
}

function isValidPreviewApiPath(raw: string, normalizedPrefix: string): boolean {
  if (!raw || UNSAFE_URL_CHARS_RE.test(raw) || raw.startsWith('//')) return false;
  const pathWithoutQuery = raw.split('?')[0] ?? '';
  if (hasPathTraversal(pathWithoutQuery)) return false;
  if (COMMENT_PREVIEW_API_PATH_RE.test(raw)) return true;
  if (normalizedPrefix && raw.startsWith(normalizedPrefix + '/')) {
    const stripped = raw.slice(normalizedPrefix.length);
    return COMMENT_PREVIEW_API_PATH_RE.test(stripped);
  }
  return false;
}

/**
 * Determine whether a cloud comment was created against an older project revision
 * than `currentHeadRevision`.
 */
export function isCloudCommentStale(
  row: Pick<DesignCommentRecord, 'isStale' | 'sourceRevision' | 'shelfRevision'>,
  currentHeadRevision?: string | null,
): boolean {
  if (row.isStale === true) return true;
  const sourceRev = row.sourceRevision ?? row.shelfRevision;
  if (!sourceRev || !currentHeadRevision) return false;
  if (!/^\d+$/.test(sourceRev) || !/^\d+$/.test(currentHeadRevision)) return false;
  return BigInt(sourceRev) < BigInt(currentHeadRevision);
}

/**
 * Extract human-readable anchor metadata (selector, label, box/region, scroll, viewport)
 * from a cloud comment record without throwing on malformed/legacy JSONB payloads.
 */
export function readCloudCommentAnchorMeta(row: Pick<DesignCommentRecord, 'anchor' | 'filePath'>): {
  selector?: string;
  elementId?: string;
  label?: string;
  position?: CloudCommentBox;
  region?: CloudCommentBox;
  viewport?: { width: number; height: number };
  scroll?: { x: number; y: number };
  slideIndex?: number;
  hasMarks: boolean;
  marksCount: number;
} {
  const anchor = asRecord(row.anchor);
  if (!anchor) return { hasMarks: false, marksCount: 0 };
  const elementObj = asRecord(anchor.element);
  const selector = typeof anchor.selector === 'string' && anchor.selector.trim()
    ? anchor.selector.trim()
    : typeof elementObj?.selector === 'string' && elementObj.selector.trim()
      ? elementObj.selector.trim()
      : undefined;
  const elementId = typeof anchor.elementId === 'string' && anchor.elementId.trim()
    ? anchor.elementId.trim()
    : undefined;
  const label = typeof anchor.label === 'string' && anchor.label.trim()
    ? anchor.label.trim()
    : typeof elementObj?.label === 'string' && elementObj.label.trim()
      ? elementObj.label.trim()
      : undefined;
  const position = asBox(anchor.position) ?? asBox(elementObj?.box);
  const region = asBox(anchor.region);
  const viewport = asViewport(anchor.viewport);
  const scroll = asPoint(anchor.scroll);
  const slideIndex = typeof anchor.slideIndex === 'number' && Number.isInteger(anchor.slideIndex) && anchor.slideIndex >= 0
    ? anchor.slideIndex
    : undefined;
  const annotation = asRecord(anchor.annotation);
  const marksCount = Array.isArray(annotation?.marks) ? annotation.marks.length : 0;
  return {
    selector,
    elementId,
    label,
    position,
    region,
    viewport,
    scroll,
    slideIndex,
    hasMarks: marksCount > 0,
    marksCount,
  };
}

/**
 * Resolve a strictly validated, MFE-host-prefixed relative preview image URL for a cloud comment.
 * Rejects backslashes (`/\`), protocol-relative (`//`), external URLs, path traversal (`..`),
 * and any path outside `/api/design/projects/:id/comments/:commentId/preview`.
 */
export function resolveCloudCommentPreviewUrl(
  row: Pick<DesignCommentRecord, 'projectId' | 'commentId' | 'previewUrl'>,
  client?: Pick<DesignCloudClient, 'buildCommentPreviewUrl'>,
): string | undefined {
  const rawPrefix = designApiPrefix().trim().replace(/\/+$/, '');
  const prefix = rawPrefix && !UNSAFE_URL_CHARS_RE.test(rawPrefix) && rawPrefix.startsWith('/') && !rawPrefix.startsWith('//')
    ? rawPrefix
    : '';

  if (typeof row.previewUrl === 'string' && row.previewUrl.trim()) {
    const raw = row.previewUrl.trim();
    if (!isValidPreviewApiPath(raw, prefix)) return undefined;
    if (prefix && raw.startsWith('/api/') && !raw.startsWith(prefix + '/')) {
      return `${prefix}${raw}`;
    }
    return raw;
  }
  if (client && typeof client.buildCommentPreviewUrl === 'function') {
    const built = client.buildCommentPreviewUrl(row.projectId, row.commentId).trim();
    return isValidPreviewApiPath(built, prefix) ? built : undefined;
  }
  return undefined;
}

/**
 * Build the Domain 1 <-> Domain 5 `DesignCommentBatchHandoff` payload from selected
 * unresolved comments (capped at 50 comments to match WP1 `batch-status` limits).
 */
export function buildDesignCommentBatchHandoff(input: {
  workspaceId: string;
  projectId: string;
  projectRevision: string;
  comments: DesignCommentRecord[];
  selectedIds: Iterable<string>;
  client?: Pick<DesignCloudClient, 'buildCommentPreviewUrl'>;
}): DesignCommentBatchHandoff | null {
  const wanted = new Set(input.selectedIds);
  const picked = input.comments
    .filter(row => wanted.has(row.commentId) && row.status !== 'resolved')
    .slice(0, MAX_CLOUD_COMMENT_BATCH_IDS);
  if (picked.length === 0) return null;

  const items: DesignCommentBatchHandoffItem[] = picked.map(row => {
    const meta = readCloudCommentAnchorMeta(row);
    const stale = isCloudCommentStale(row, input.projectRevision);
    const hasVisualAnchor = Boolean(row.hasPreview || meta.position || meta.region || meta.hasMarks);
    const previewUrl = hasVisualAnchor ? resolveCloudCommentPreviewUrl(row, input.client) : undefined;
    const anchor = asRecord(row.anchor) ?? {};
    return {
      commentId: row.commentId,
      filePath: row.filePath,
      authorDisplayName: row.authorDisplayName,
      body: row.body,
      status: row.status,
      sourceRevision: row.sourceRevision ?? row.shelfRevision ?? null,
      isStale: stale,
      anchor,
      ...(meta.selector && { selector: meta.selector }),
      ...(meta.label && { label: meta.label }),
      ...(meta.position && { position: meta.position }),
      ...(meta.region && { region: meta.region }),
      hasPreview: Boolean(row.hasPreview),
      ...(previewUrl && { previewUrl }),
    };
  });

  const lines = [
    `Please apply the following ${items.length} design review comment(s) to project ${input.projectId} (revision ${input.projectRevision}):`,
    '',
    ...items.map((item, idx) => {
      const meta = readCloudCommentAnchorMeta({ anchor: item.anchor, filePath: item.filePath });
      const targetBits = [
        item.filePath || 'project',
        item.label ? `"${item.label}"` : undefined,
        item.selector && item.selector !== 'body' ? `(${item.selector})` : undefined,
        item.region
          ? `[region ${Math.round(item.region.x)},${Math.round(item.region.y)} ${Math.round(item.region.width)}x${Math.round(item.region.height)}]`
          : undefined,
        meta.hasMarks ? `[${meta.marksCount} drawing mark(s)]` : undefined,
        item.isStale ? '[based on earlier revision]' : undefined,
      ].filter(Boolean).join(' ');
      const previewNote = item.previewUrl ? ` | preview: ${item.previewUrl}` : '';
      return `${idx + 1}. [${item.commentId}] ${targetBits} — ${item.authorDisplayName}: ${item.body}${previewNote}`;
    }),
  ];

  return {
    kind: 'design_comment_batch_handoff',
    workspaceId: input.workspaceId,
    projectId: input.projectId,
    projectRevision: input.projectRevision,
    commentIds: items.map(item => item.commentId),
    items,
    prompt: lines.join('\n'),
  };
}

/** Measure decoded byte size of a base64 PNG data URL (returns Infinity if invalid). */
export function estimatePngDataUrlBytes(dataUrl: string): number {
  if (!dataUrl.startsWith(PNG_DATA_URL_PREFIX)) return Number.POSITIVE_INFINITY;
  const base64 = dataUrl.slice(PNG_DATA_URL_PREFIX.length).replace(/\s+/g, '');
  if (!base64) return Number.POSITIVE_INFINITY;
  const pad = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  return Math.floor((base64.length * 3) / 4) - pad;
}

/**
 * Clamp and simplify freehand pen strokes strictly within WP1's per-stroke (512 pts),
 * per-comment (128 marks), and total-point (1500 pts / < 64 KB JSON) budgets.
 */
export function sanitizePenMarks(marks: CloudCommentPenMark[]): CloudCommentPenMark[] {
  const out: CloudCommentPenMark[] = [];
  let totalPoints = 0;

  for (const mark of marks.slice(0, MAX_CLOUD_COMMENT_MARKS)) {
    if (mark.kind !== 'pen' || !Array.isArray(mark.points) || mark.points.length < 2) continue;
    const remainingBudget = MAX_CLOUD_COMMENT_TOTAL_POINTS - totalPoints;
    if (remainingBudget < 2) break;
    const maxForStroke = Math.min(MAX_CLOUD_COMMENT_POINTS_PER_MARK, remainingBudget);

    const validPts: Array<{ x: number; y: number }> = [];
    for (const pt of mark.points) {
      if (!pt || typeof pt.x !== 'number' || typeof pt.y !== 'number') continue;
      if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
      validPts.push({
        x: Math.max(0, Math.min(1, Number(pt.x.toFixed(4)))),
        y: Math.max(0, Math.min(1, Number(pt.y.toFixed(4)))),
      });
    }
    if (validPts.length < 2) continue;

    let sampled: Array<{ x: number; y: number }>;
    if (validPts.length <= maxForStroke) {
      sampled = validPts;
    } else {
      sampled = [];
      const lastIndex = validPts.length - 1;
      for (let i = 0; i < maxForStroke; i++) {
        const srcIdx = Math.round((i * lastIndex) / (maxForStroke - 1));
        sampled.push(validPts[srcIdx]!);
      }
    }

    if (sampled.length >= 2) {
      out.push({ kind: 'pen', points: sampled });
      totalPoints += sampled.length;
    }
  }
  return out;
}

// Work from parsed CSSOM, never fetching links or copying raw stylesheet text.
// Disallow escapes/comments as well as URL and string-based image functions.
const RESOURCE_CSS = /\\|\/\*|@import|(?:url|src|(?:-webkit-)?image-set|image|paint|element)\s*\(/i;

function captureDeclarations(style: CSSStyleDeclaration): string {
  if (!RESOURCE_CSS.test(style.cssText)) return style.cssText;
  const clean = document.createElement('div').style;
  for (const name of Array.from(style)) {
    const value = style.getPropertyValue(name);
    if (!RESOURCE_CSS.test(value)) clean.setProperty(name, value, style.getPropertyPriority(name));
  }
  return clean.cssText;
}

function captureRule(rule: CSSRule): string {
  let css = rule.cssText;
  if (rule.type === CSSRule.STYLE_RULE) {
    if (RESOURCE_CSS.test(css)) {
      const { selectorText, style } = rule as CSSStyleRule;
      css = selectorText + '{' + captureDeclarations(style) + '}';
    }
  } else if (/^@(media|supports|layer|container)\b/i.test(css) && 'cssRules' in rule) {
    // A background URL in one child must not discard its siblings' layout.
    const header = css.slice(0, css.indexOf('{'));
    css = header + '{' + Array.from((rule as CSSGroupingRule).cssRules, captureRule).join('\n') + '}';
  } else {
    return '';
  }
  return RESOURCE_CSS.test(css) ? '' : css;
}

function inlineCaptureStyles(doc: Document, clone: HTMLElement) {
  const sources = doc.querySelectorAll<HTMLStyleElement | HTMLLinkElement>('style, link');
  let remaining = MAX_CAPTURE_SERIALIZED_CHARS;
  clone.querySelectorAll('style, link').forEach((node, index) => {
    const source = sources[index]!;
    const sheet = source.sheet;
    if (!sheet || sheet.disabled || (sheet.href && new URL(sheet.href).origin !== location.origin)) {
      node.remove();
      return;
    }
    const rules: string[] = [];
    // Accessing cssRules on an opaque sheet throws. Let capture fall back in that case.
    for (const rule of sheet.cssRules) {
      remaining -= rule.cssText.length;
      if (remaining < 0) throw new Error('Preview CSS exceeds capture budget');
      rules.push(captureRule(rule));
    }
    const style = clone.ownerDocument.createElement('style');
    if (source.media) style.media = source.media;
    style.textContent = rules.join('\n');
    node.replaceWith(style);
  });
}

/** Drafts are stage fractions, anchors are iframe CSS pixels, and pins render back on the stage. */
export function cloudAnnotationMapper(stage: HTMLElement | null, iframe: HTMLIFrameElement | null) {
  const overlay = stage?.getBoundingClientRect();
  const frame = iframe?.getBoundingClientRect();
  type Point = { x: number; y: number };
  const identity = (point: Point) => point;
  if (!stage || !iframe || !overlay?.width || !overlay.height || !frame?.width || !frame.height) {
    return { toFrame: identity, toStage: identity };
  }

  const clamp = (n: number) => Math.max(0, Math.min(1, n));
  const left = frame.left - overlay.left;
  const top = frame.top - overlay.top;
  const frameScaleX = frame.width / (iframe.clientWidth || frame.width);
  const frameScaleY = frame.height / (iframe.clientHeight || frame.height);
  const stageScaleX = overlay.width / (stage.clientWidth || overlay.width);
  const stageScaleY = overlay.height / (stage.clientHeight || overlay.height);
  return {
    toFrame: ({ x, y }: Point) => ({
      x: clamp((x * overlay.width - left) / frame.width),
      y: clamp((y * overlay.height - top) / frame.height),
    }),
    toStage: ({ x, y }: Point) => ({
      x: (left + x * frameScaleX) / stageScaleX,
      y: (top + y * frameScaleY) / stageScaleY,
    }),
  };
}

function drawAnnotationOverlay(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  scaleX: number,
  scaleY: number,
  highlight?: {
    box?: CloudCommentBox;
    marks?: CloudCommentPenMark[];
  },
): void {
  if (!highlight) return;
  if (highlight.box && highlight.box.width > 0 && highlight.box.height > 0) {
    const x = highlight.box.x * scaleX;
    const y = highlight.box.y * scaleY;
    const w = Math.max(4, highlight.box.width * scaleX);
    const h = Math.max(4, highlight.box.height * scaleY);
    ctx.save();
    ctx.fillStyle = 'rgba(34, 197, 94, 0.14)';
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = Math.max(2, Math.round(2.5 * Math.min(scaleX, scaleY)));
    ctx.fillRect(x, y, w, h);
    ctx.strokeRect(x, y, w, h);
    ctx.restore();
  }
  if (highlight.marks?.length) {
    ctx.save();
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = Math.max(2, Math.round(3 * Math.min(scaleX, scaleY)));
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const mark of highlight.marks) {
      if (mark.kind !== 'pen' || mark.points.length < 2) continue;
      ctx.beginPath();
      mark.points.forEach((pt, idx) => {
        const px = pt.x * width;
        const py = pt.y * height;
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }
    ctx.restore();
  }
}

/**
 * Best-effort client-side PNG viewport capture from the scriptless `about:srcdoc`
 * preview iframe using sanitized SVG `<foreignObject>` rasterization + annotation overlay.
 *
 * Strictly enforces:
 * - `doc.URL === 'about:srcdoc'` guard
 * - Stripping scripts, network resources, `on*` handlers, large images, and outline overlays
 * - Bounded viewport (`<= 2560`), serialized size (`<= 1.5 MB`), and decoded PNG (`<= 512 KB`)
 * - Graceful `undefined` return on any error/timeout so comment submission NEVER fails
 *   and WP1 serves its automatic fallback SVG anchor preview.
 */
export async function captureCloudPreviewPng(
  iframe: HTMLIFrameElement | null,
  highlight?: { clip?: CloudCommentBox; box?: CloudCommentBox; marks?: CloudCommentPenMark[]; scroll?: { x: number; y: number } },
  timeoutMs = 2500,
): Promise<string | undefined> {
  if (typeof document === 'undefined' || typeof XMLSerializer === 'undefined') return undefined;
  const doc = iframe?.contentDocument;
  if (!iframe || !doc || doc.URL !== 'about:srcdoc' || !doc.documentElement) return undefined;

  const vw = Math.max(1, Math.min(MAX_CAPTURE_VIEWPORT_DIM, Math.round(iframe.clientWidth || iframe.contentWindow?.innerWidth || 1024)));
  const vh = Math.max(1, Math.min(MAX_CAPTURE_VIEWPORT_DIM, Math.round(iframe.clientHeight || iframe.contentWindow?.innerHeight || 640)));
  const scrollX = highlight?.scroll?.x ?? iframe.contentWindow?.scrollX ?? 0;
  const scrollY = highlight?.scroll?.y ?? iframe.contentWindow?.scrollY ?? 0;

  try {
    // Import into an inert document so cloning cannot initiate subresource loads.
    const clone = document.implementation.createHTMLDocument().importNode(doc.documentElement, true);
    if (highlight?.clip) preserveViewport(doc, clone);
    inlineCaptureStyles(doc, clone);
    clone.querySelectorAll(
      `script, template, iframe, object, embed, link, base, meta[http-equiv], video, audio, source, image, animate, set, animateTransform, animateMotion, ` +
      `[${VISUAL_OUTLINE_ATTR}], [data-om-hover], [data-om-visual-outline]`,
    ).forEach(node => node.remove());

    // Strip inline event handlers and non-raster/oversized image sources to prevent canvas taint or OOM.
    [clone, ...Array.from(clone.querySelectorAll('*'))].forEach(el => {
      if (el.hasAttribute('style') && 'style' in el) {
        el.setAttribute('style', captureDeclarations((el as HTMLElement).style));
      }
      for (const attr of Array.from(el.attributes)) {
        const lower = attr.name.toLowerCase();
        if (lower.startsWith('on') || ['srcset', 'href', 'xlink:href', 'background', 'poster'].includes(lower)
          || (lower === 'src' && el.localName !== 'img') || RESOURCE_CSS.test(attr.value)) {
          el.removeAttribute(attr.name);
        }
      }
      if (el.tagName.toLowerCase() === 'img') {
        const src = (el.getAttribute('src') ?? '').trim();
        if (!src || src.length > MAX_CAPTURE_INLINE_IMAGE_CHARS || !RASTER_DATA_URL_RE.test(src)) {
          el.removeAttribute('src');
        }
      }
    });

    const serialized = new XMLSerializer().serializeToString(clone);
    if (serialized.length > MAX_CAPTURE_SERIALIZED_CHARS) return undefined;

    const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${vw}" height="${vh}">` +
      `<foreignObject x="${-scrollX}" y="${-scrollY}" overflow="visible" width="${vw}" height="${vh}">${serialized}</foreignObject></svg>`;
    const svgUrl = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

    const img = await new Promise<HTMLImageElement | null>(resolve => {
      const el = new Image();
      const finish = (value: HTMLImageElement | null) => {
        clearTimeout(timer);
        el.onload = null;
        el.onerror = null;
        if (!value) el.src = '';
        resolve(value);
      };
      const timer = setTimeout(() => finish(null), timeoutMs);
      el.onload = () => finish(el);
      el.onerror = () => finish(null);
      el.src = svgUrl;
    });
    if (!img) return undefined;

    const clip = highlight?.clip ?? { x: 0, y: 0, width: vw, height: vh };
    for (const [maxW, maxH] of [[880, 640], [560, 420]] as const) {
      const scale = Math.min(1, maxW / clip.width, maxH / clip.height);
      const outW = Math.max(1, Math.round(clip.width * scale));
      const outH = Math.max(1, Math.round(clip.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return undefined;
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, outW, outH);
      ctx.drawImage(img, clip.x, clip.y, clip.width, clip.height, 0, 0, outW, outH);
      drawAnnotationOverlay(ctx, outW, outH, outW / vw, outH / vh, highlight);
      const dataUrl = canvas.toDataURL('image/png');
      if (estimatePngDataUrlBytes(dataUrl) <= MAX_CLOUD_COMMENT_PREVIEW_BYTES) {
        return dataUrl;
      }
    }
    return undefined;
  } catch {
    return undefined;
  }
}

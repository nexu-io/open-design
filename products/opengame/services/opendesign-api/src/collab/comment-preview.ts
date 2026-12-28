import { CloudError } from '../contracts/errors.js';
import type { DesignCommentStatus } from '../db/types.js';

export const MAX_COMMENT_PREVIEW_PNG_BYTES = 512 * 1024;
export const MAX_COMMENT_ANCHOR_BYTES = 64 * 1024;
export const DESIGN_COMMENT_STATUSES = ['open', 'pending_review', 'resolved'] as const;

const PNG_DATA_URL_PREFIX = 'data:image/png;base64,';
const MAX_COMMENT_PREVIEW_RAW_PAYLOAD_CHARS = 1_024_000;
const MAX_FALLBACK_SVG_MARKS = 128;
const MAX_FALLBACK_SVG_POINTS_PER_MARK = 512;
const MAX_FALLBACK_SVG_FILEPATH_CHARS = 160;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export function isDesignCommentStatus(value: unknown): value is DesignCommentStatus {
  return value === 'open' || value === 'pending_review' || value === 'resolved';
}

export function decodeCommentPreviewDataUrl(dataUrl: unknown): Buffer | null {
  if (dataUrl === undefined || dataUrl === null) return null;
  if (typeof dataUrl !== 'string') {
    throw new CloudError('INVALID_ARGUMENT', 'previewDataUrl must be a base64 PNG data URL');
  }
  const trimmed = dataUrl.trim();
  if (!trimmed) return null;
  if (!trimmed.startsWith(PNG_DATA_URL_PREFIX)) {
    throw new CloudError('INVALID_ARGUMENT', 'previewDataUrl must be a base64 PNG data URL');
  }
  const payload = trimmed.slice(PNG_DATA_URL_PREFIX.length);
  if (payload.length > MAX_COMMENT_PREVIEW_RAW_PAYLOAD_CHARS) {
    throw new CloudError(
      'PAYLOAD_TOO_LARGE',
      `Comment preview snapshot exceeds ${MAX_COMMENT_PREVIEW_PNG_BYTES} bytes`,
    );
  }
  const base64 = payload.replace(/\s+/g, '');
  if (
    !base64
    || base64.length % 4 === 1
    || !/^[A-Za-z0-9+/]+={0,2}$/.test(base64)
    || (base64.includes('=') && base64.length % 4 !== 0)
  ) {
    throw new CloudError('INVALID_ARGUMENT', 'previewDataUrl contains malformed base64 data');
  }
  const pad = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0;
  const decodedLength = Math.floor((base64.length * 3) / 4) - pad;
  if (decodedLength > MAX_COMMENT_PREVIEW_PNG_BYTES) {
    throw new CloudError(
      'PAYLOAD_TOO_LARGE',
      `Comment preview snapshot exceeds ${MAX_COMMENT_PREVIEW_PNG_BYTES} bytes`,
    );
  }
  const raw = Buffer.from(base64, 'base64');
  if (raw.length < PNG_MAGIC.length || !raw.subarray(0, PNG_MAGIC.length).equals(PNG_MAGIC)) {
    throw new CloudError('INVALID_ARGUMENT', 'previewDataUrl does not contain a valid PNG image');
  }
  if (raw.length > MAX_COMMENT_PREVIEW_PNG_BYTES) {
    throw new CloudError(
      'PAYLOAD_TOO_LARGE',
      `Comment preview snapshot exceeds ${MAX_COMMENT_PREVIEW_PNG_BYTES} bytes`,
    );
  }
  return raw;
}

export function isCommentStale(
  sourceRevision: string | null | undefined,
  headRevision: string | null | undefined,
): boolean {
  if (!sourceRevision || !headRevision) return false;
  if (!/^\d+$/.test(sourceRevision) || !/^\d+$/.test(headRevision)) return false;
  return BigInt(sourceRevision) < BigInt(headRevision);
}

export function commentPreviewPath(projectId: string, commentId: string, workspaceId: string): string {
  const query = new URLSearchParams({ workspaceId });
  return `/api/design/projects/${encodeURIComponent(projectId)}/comments/${encodeURIComponent(commentId)}/preview?${query}`;
}

export function extractAnchorSlideIndex(anchor: Record<string, unknown>): number | undefined {
  const value = anchor.slideIndex;
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

interface AnchorBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

function asObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function asFiniteBox(value: unknown): AnchorBox | null {
  const obj = asObject(value);
  if (!obj) return null;
  const { x, y, width, height } = obj;
  if (
    typeof x === 'number' && Number.isFinite(x)
    && typeof y === 'number' && Number.isFinite(y)
    && typeof width === 'number' && Number.isFinite(width) && width > 0
    && typeof height === 'number' && Number.isFinite(height) && height > 0
  ) {
    return { x, y, width, height };
  }
  return null;
}

function escapeXml(value: string): string {
  return value
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function renderCloudCommentFallbackSvg(input: {
  filePath: string;
  sourceRevision: string | null;
  anchor: Record<string, unknown>;
}): Buffer {
  const anchor = input.anchor;
  const viewportObj = asObject(anchor.viewport);
  const vw = typeof viewportObj?.width === 'number' && Number.isFinite(viewportObj.width) && viewportObj.width > 0
    ? Math.max(1, Math.min(2560, Math.round(viewportObj.width)))
    : 1280;
  const vh = typeof viewportObj?.height === 'number' && Number.isFinite(viewportObj.height) && viewportObj.height > 0
    ? Math.max(1, Math.min(2560, Math.round(viewportObj.height)))
    : 800;

  const elementObj = asObject(anchor.element);
  const box = asFiniteBox(anchor.region)
    ?? asFiniteBox(elementObj?.box)
    ?? asFiniteBox(anchor.position);

  const slideIndex = extractAnchorSlideIndex(anchor);
  const safeFilePath = input.filePath.slice(0, MAX_FALLBACK_SVG_FILEPATH_CHARS);
  const rawLabel = (typeof elementObj?.label === 'string' && elementObj.label.trim())
    || (typeof anchor.label === 'string' && anchor.label.trim())
    || (slideIndex !== undefined ? `Slide ${slideIndex + 1}` : safeFilePath);

  const rectSvg = box
    ? `<rect x="${Math.max(0, Math.min(vw, Math.round(box.x)))}" y="${Math.max(0, Math.min(vh, Math.round(box.y)))}" width="${Math.max(4, Math.min(vw, Math.round(box.width)))}" height="${Math.max(4, Math.min(vh, Math.round(box.height)))}" rx="6" fill="rgba(99, 254, 19, 0.14)" stroke="#63fe13" stroke-width="3" />`
    : '';

  const annotationObj = asObject(anchor.annotation);
  const marks = Array.isArray(annotationObj?.marks)
    ? annotationObj.marks.slice(0, MAX_FALLBACK_SVG_MARKS)
    : [];
  const strokesSvg = marks
    .map((entry) => {
      const mark = asObject(entry);
      if (!mark || mark.kind !== 'pen' || !Array.isArray(mark.points) || !mark.points.length) return '';
      const pts = mark.points
        .slice(0, MAX_FALLBACK_SVG_POINTS_PER_MARK)
        .map((point) => {
          const pt = asObject(point);
          if (!pt || typeof pt.x !== 'number' || typeof pt.y !== 'number') return null;
          if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return null;
          const px = pt.x * vw;
          const py = pt.y * vh;
          if (!Number.isFinite(px) || !Number.isFinite(py)) return null;
          const cx = Math.max(-vw, Math.min(vw * 2, px));
          const cy = Math.max(-vh, Math.min(vh * 2, py));
          return `${cx.toFixed(1)},${cy.toFixed(1)}`;
        })
        .filter((pair): pair is string => pair !== null)
        .join(' ');
      return pts
        ? `<polyline points="${pts}" fill="none" stroke="#63fe13" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" />`
        : '';
    })
    .join('');

  const slideTag = slideIndex !== undefined ? ` · Slide ${slideIndex + 1}` : '';
  const revTag = input.sourceRevision ? ` · rev ${input.sourceRevision}` : '';
  const svg = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}" width="${Math.min(vw, 960)}" height="${Math.min(vh, 600)}">`,
    `<rect width="${vw}" height="${vh}" fill="#14161a" />`,
    `<rect x="16" y="16" width="${Math.max(1, vw - 32)}" height="${Math.max(1, vh - 32)}" rx="10" fill="#1c2026" stroke="#2d333d" stroke-width="2" />`,
    `<text x="36" y="54" fill="#9ca3af" font-family="system-ui, sans-serif" font-size="18">${escapeXml(`${safeFilePath}${slideTag}${revTag}`)}</text>`,
    `<text x="36" y="84" fill="#e5e7eb" font-family="system-ui, sans-serif" font-size="22" font-weight="600">${escapeXml(rawLabel.slice(0, 64))}</text>`,
    rectSvg,
    strokesSvg,
    `</svg>`,
  ].join('');
  return Buffer.from(svg, 'utf8');
}

/** Shared Domain 1 <-> Domain 5 handoff contract for batch comment revision by AI. */
export interface DesignCommentBatchHandoffItem {
  commentId: string;
  body: string;
  status: DesignCommentStatus;
  filePath: string;
  sourceRevision: string | null;
  anchor: Record<string, unknown>;
  previewUrl?: string;
}

export interface DesignCommentBatchHandoff {
  workspaceId: string;
  projectId: string;
  projectRevision: string;
  commentIds: string[];
  items: DesignCommentBatchHandoffItem[];
}

export function buildDesignCommentBatchHandoff(
  project: { workspaceId: string; projectId: string; headRevision: string },
  comments: readonly {
    commentId: string;
    body: string;
    status: DesignCommentStatus;
    filePath: string;
    sourceRevision: string | null;
    anchor: Record<string, unknown>;
    hasPreview: boolean;
    previewUrl: string;
  }[],
): DesignCommentBatchHandoff {
  const actionable = comments.filter(c => c.status !== 'resolved');
  const selected = actionable.length > 0 ? actionable : comments;
  return {
    workspaceId: project.workspaceId,
    projectId: project.projectId,
    projectRevision: project.headRevision,
    commentIds: selected.map(c => c.commentId),
    items: selected.map(c => ({
      commentId: c.commentId,
      body: c.body,
      status: c.status,
      filePath: c.filePath,
      sourceRevision: c.sourceRevision,
      anchor: c.anchor,
      ...(c.hasPreview ? { previewUrl: c.previewUrl } : {}),
    })),
  };
}

/**
 * Compact L4 per-turn TV Studio canvas summary formatter (`<opendesign_tv_canvas>`).
 *
 * Kept dependency-free and strict-TypeScript clean so cloud tests and gateways can format
 * fail-open <= 250 UTF-8 byte TV canvas state without importing Pilot session machinery.
 */

export const TV_CANVAS_CONTEXT_TAG = 'opendesign_tv_canvas';
/** Hard UTF-8 byte ceiling for L4 per-turn compact TV canvas state injection. */
export const TV_CANVAS_SUMMARY_MAX_BYTES = 250;

export type TvCanvasSummaryInput = {
  projectId: string;
  canvasId?: string;
  revision?: string | number;
  aspectRatio?: string;
  stage?: string;
  nodeCount?: number;
  edgeCount?: number;
  readyCount?: number;
  pendingQuoteId?: string;
  activeJobs?: number;
};

function stripNul(text: string): string {
  return text.includes('\0') ? text.replaceAll('\0', '') : text;
}

function clipUtf8Bytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return '';
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return text;
  let out = '';
  let used = 0;
  for (const char of text) {
    const next = Buffer.byteLength(char, 'utf8');
    if (used + next > maxBytes) break;
    used += next;
    out += char;
  }
  return out;
}

function sanitizeSummaryField(value: unknown, maxChars = 48): string {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  const cleaned = stripNul(String(value)).replace(/\s+/g, ' ').trim();
  if (!cleaned) return '';
  return cleaned.length > maxChars ? cleaned.slice(0, maxChars) : cleaned;
}

function escapeXmlText(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

/**
 * Escapes XML special characters incrementally on Unicode code-point boundaries so the
 * escaped UTF-8 payload never exceeds `maxBytes`, never splits multi-byte code points or
 * XML entities, and never collapses heavily escaped inputs to an empty string.
 */
function clipEscapedXmlUtf8(raw: string, maxBytes: number): string {
  if (maxBytes <= 0 || !raw) return '';
  let out = '';
  let used = 0;
  for (const char of raw) {
    const escapedChar = escapeXmlText(char);
    const nextBytes = Buffer.byteLength(escapedChar, 'utf8');
    if (used + nextBytes > maxBytes) break;
    used += nextBytes;
    out += escapedChar;
  }
  return out;
}

function nonNegativeInt(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 ? value : undefined;
}

/**
 * Formats a compact, single-line TV canvas summary strictly within `maxBytes` UTF-8 bytes
 * (default `TV_CANVAS_SUMMARY_MAX_BYTES = 250`). Fail-open: returns `undefined` when no TV canvas is attached.
 */
export function formatTvCanvasSummary(
  canvas: TvCanvasSummaryInput | string | null | undefined,
  maxBytes: number = TV_CANVAS_SUMMARY_MAX_BYTES,
): string | undefined {
  if (!canvas || maxBytes <= 0) return undefined;
  if (typeof canvas === 'string') {
    const cleaned = stripNul(canvas).replace(/\s+/g, ' ').trim();
    return cleaned ? clipUtf8Bytes(cleaned, maxBytes) : undefined;
  }
  if (typeof canvas !== 'object') return undefined;
  const projectId = sanitizeSummaryField(canvas.projectId, 64);
  if (!projectId) return undefined;
  const parts: string[] = [`TV project=${projectId}`];
  const canvasId = sanitizeSummaryField(canvas.canvasId, 48);
  if (canvasId) parts.push(`canvas=${canvasId}`);
  const revision = sanitizeSummaryField(canvas.revision, 24);
  if (revision) parts.push(`rev=${revision}`);
  const aspectRatio = sanitizeSummaryField(canvas.aspectRatio, 16);
  if (aspectRatio) parts.push(aspectRatio);
  const stage = sanitizeSummaryField(canvas.stage, 24);
  if (stage) parts.push(`stage=${stage}`);
  const nodeCount = nonNegativeInt(canvas.nodeCount);
  const readyCount = nonNegativeInt(canvas.readyCount);
  if (nodeCount !== undefined) {
    parts.push(readyCount !== undefined ? `nodes=${nodeCount}(ready=${readyCount})` : `nodes=${nodeCount}`);
  }
  const edgeCount = nonNegativeInt(canvas.edgeCount);
  if (edgeCount !== undefined) parts.push(`edges=${edgeCount}`);
  const pendingQuoteId = sanitizeSummaryField(canvas.pendingQuoteId, 32);
  if (pendingQuoteId) parts.push(`quote=${pendingQuoteId}`);
  const activeJobs = nonNegativeInt(canvas.activeJobs);
  if (activeJobs !== undefined && activeJobs > 0) parts.push(`jobs=${activeJobs}`);
  return clipUtf8Bytes(parts.join(' '), maxBytes);
}

/**
 * Renders the fail-open L4 `<opendesign_tv_canvas>` block guaranteed strictly `<= TV_CANVAS_SUMMARY_MAX_BYTES`
 * (250 UTF-8 bytes including XML wrapper tags). Returns `undefined` when no TV canvas is attached.
 */
export function formatTvCanvasTurnContext(
  canvas: TvCanvasSummaryInput | string | null | undefined,
): string | undefined {
  try {
    const open = `<${TV_CANVAS_CONTEXT_TAG}>`;
    const close = `</${TV_CANVAS_CONTEXT_TAG}>`;
    const budget = TV_CANVAS_SUMMARY_MAX_BYTES - Buffer.byteLength(open + close, 'utf8');
    if (budget <= 0) return undefined;
    const rawSummary = formatTvCanvasSummary(canvas, budget);
    if (!rawSummary) return undefined;
    // Escape XML special characters incrementally on code-point boundaries so the wrapped block
    // stays strictly <= 250 UTF-8 bytes without collapsing heavily escaped inputs to undefined.
    const escaped = clipEscapedXmlUtf8(rawSummary, budget);
    return escaped ? `${open}${escaped}${close}` : undefined;
  } catch {
    // fail-open: omit the optional TV canvas turn block if malformed input fails formatting.
    return undefined;
  }
}

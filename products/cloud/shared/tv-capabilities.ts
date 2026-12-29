/**
 * Pure, browser-safe TV Studio capability flags, compact summary formatting,
 * reference URL screening, and canvas output-slot write guards.
 *
 * Shared across StudioRegistry, Kernel v2 schemas, cloud MCP bridge, and tests.
 * Zero Node built-in imports.
 */

import { RuntimeEnv, type EnvSource } from './runtime-env.ts';

export const TV_ADVANCED_ACTIONS_ENV = RuntimeEnv.nameOf('tvAdvancedActions');

export const TV_CORE_ACTION_IDS = Object.freeze([
  'canvas_author',
  'bind_node_asset',
  'stage_produce',
] as const);

export const TV_ADVANCED_ACTION_IDS = Object.freeze([
  'adapt_drama',
  'sculta_3d',
  'interactive_story',
] as const);

export const TV_ACTION_IDS = Object.freeze([
  ...TV_CORE_ACTION_IDS,
  ...TV_ADVANCED_ACTION_IDS,
] as const);

export const TV_VERIFIER_IDS = Object.freeze([
  'canvas_audit',
  'interactive_audit',
] as const);

export type TvCoreActionId = (typeof TV_CORE_ACTION_IDS)[number];
export type TvAdvancedActionId = (typeof TV_ADVANCED_ACTION_IDS)[number];
export type TvActionId = (typeof TV_ACTION_IDS)[number];
export type TvVerifierId = (typeof TV_VERIFIER_IDS)[number];

/** Hard UTF-8 byte cap for compact per-turn TV canvas summaries. */
export const TV_CANVAS_SUMMARY_MAX_BYTES = 250;

/** Retake cap divisor matching OpenTV's `baseline_cost / 5` (<= 20% retake cap). */
export const TV_RETAKE_CAP_DIVISOR = 5;

export interface TvAdvancedCapabilities {
  readonly envVar: string;
  readonly rawValue: string | undefined;
  readonly allEnabled: boolean;
  readonly enabled: readonly TvAdvancedActionId[];
  readonly disabled: readonly TvAdvancedActionId[];
  readonly flags: Readonly<Record<TvAdvancedActionId, boolean>>;
}

const ENABLE_ALL_VALUES = new Set(['1', 'true', 'yes', 'on', 'all']);
const DISABLE_ALL_VALUES = new Set(['0', 'false', 'no', 'off', 'none']);
const ADVANCED_ACTION_SET = new Set<string>(TV_ADVANCED_ACTION_IDS);

/**
 * Resolves TV advanced-action readiness from the registered `tvAdvancedActions` runtime variable.
 *
 * Semantics:
 * - Unset / empty -> aligned with cloudFeatures (`adapt_drama: true`, `interactive_story: true`, `sculta_3d: false`).
 * - `1` / `true` / `yes` / `on` / `all` -> all 3 advanced actions enabled.
 * - `0` / `false` / `no` / `off` / `none` -> all 3 advanced actions disabled.
 * - Comma/semicolon/whitespace-separated subset (e.g. `adapt_drama,sculta_3d`) -> only listed valid actions enabled.
 */
export function resolveTvAdvancedCapabilities(
  env?: EnvSource,
): TvAdvancedCapabilities {
  const vars = new RuntimeEnv(env);
  const raw = vars.raw('tvAdvancedActions');
  const normalized = (vars.get('tvAdvancedActions') ?? '').toLowerCase();

  const flagMap: Record<TvAdvancedActionId, boolean> = {
    adapt_drama: true,
    sculta_3d: false,
    interactive_story: true,
  };

  if (normalized === '') {
    // Default readiness matches OpenTV cloudFeatures (Sculta3D is offline in cloud by default).
  } else if (ENABLE_ALL_VALUES.has(normalized)) {
    flagMap.adapt_drama = true;
    flagMap.sculta_3d = true;
    flagMap.interactive_story = true;
  } else if (DISABLE_ALL_VALUES.has(normalized)) {
    flagMap.adapt_drama = false;
    flagMap.sculta_3d = false;
    flagMap.interactive_story = false;
  } else {
    const tokens = new Set(
      normalized
        .split(/[,;\s]+/)
        .map(part => part.trim())
        .filter(part => ADVANCED_ACTION_SET.has(part)),
    );
    flagMap.adapt_drama = tokens.has('adapt_drama');
    flagMap.sculta_3d = tokens.has('sculta_3d');
    flagMap.interactive_story = tokens.has('interactive_story');
  }

  const enabled = TV_ADVANCED_ACTION_IDS.filter(id => flagMap[id]);
  const disabled = TV_ADVANCED_ACTION_IDS.filter(id => !flagMap[id]);

  return {
    envVar: TV_ADVANCED_ACTIONS_ENV,
    rawValue: raw,
    allEnabled: disabled.length === 0,
    enabled,
    disabled,
    flags: Object.freeze(flagMap),
  };
}

export function isTvAdvancedActionId(value: unknown): value is TvAdvancedActionId {
  return typeof value === 'string' && ADVANCED_ACTION_SET.has(value);
}

export function isTvAdvancedActionEnabled(
  actionId: TvAdvancedActionId,
  env?: EnvSource,
): boolean {
  return resolveTvAdvancedCapabilities(env).flags[actionId];
}

// ---------------------------------------------------------------------------
// Compact Turn Canvas Summary (<= 250 UTF-8 bytes hard cap)
// ---------------------------------------------------------------------------

export type TvCanvasStage = 'script' | 'cast' | 'keyframes' | 'production' | 'stitched';

export interface TvCanvasSummaryFields {
  projectId: string;
  canvasId: string;
  revision: string;
  aspectRatio: string;
  stage: TvCanvasStage;
  nodeCount: number;
  edgeCount: number;
  readyCount: number;
  pendingQuoteId?: string;
  activeJobs?: number;
}

export interface CompactTvCanvasSummaryResult {
  summaryText: string;
  byteLength: number;
  fields: TvCanvasSummaryFields;
}

const utf8Encoder = new TextEncoder();

export function utf8ByteLength(text: string): number {
  return utf8Encoder.encode(text).byteLength;
}

/**
 * Truncates a string cleanly on UTF-8 code-point boundaries so its encoded byte
 * length never exceeds `maxBytes`.
 */
export function clampUtf8Bytes(text: string, maxBytes: number): string {
  if (maxBytes <= 0) return '';
  if (utf8ByteLength(text) <= maxBytes) return text;
  const suffix = maxBytes >= 3 ? '...' : '';
  const budget = maxBytes - utf8ByteLength(suffix);
  let out = '';
  let used = 0;
  for (const ch of text) {
    const chBytes = utf8ByteLength(ch);
    if (used + chBytes > budget) break;
    out += ch;
    used += chBytes;
  }
  return out + suffix;
}

function sanitizeCompactToken(raw: string | undefined, fallback: string, maxChars = 40): string {
  const cleaned = (raw ?? '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.length > maxChars ? cleaned.slice(0, maxChars) : cleaned;
}

/**
 * Builds a single-line compact TV canvas summary strictly capped at 250 UTF-8 bytes.
 * Shared shape across `opendesign_project_read(studio="tv")` and L4 turn-context hooks.
 */
export function buildCompactTvCanvasSummary(
  input: TvCanvasSummaryFields,
  maxBytes: number = TV_CANVAS_SUMMARY_MAX_BYTES,
): CompactTvCanvasSummaryResult {
  const cap = Math.min(TV_CANVAS_SUMMARY_MAX_BYTES, Math.max(1, Math.floor(maxBytes)));
  const projectId = sanitizeCompactToken(input.projectId, 'unknown', 48);
  const canvasId = sanitizeCompactToken(input.canvasId, 'default', 48);
  const revision = sanitizeCompactToken(input.revision, '0', 24);
  const aspectRatio = sanitizeCompactToken(input.aspectRatio, '9:16', 12);
  const stage = input.stage;
  const nodeCount = Math.max(0, Math.floor(Number.isFinite(input.nodeCount) ? input.nodeCount : 0));
  const edgeCount = Math.max(0, Math.floor(Number.isFinite(input.edgeCount) ? input.edgeCount : 0));
  const readyCount = Math.max(0, Math.min(nodeCount, Math.floor(Number.isFinite(input.readyCount) ? input.readyCount : 0)));
  const pendingQuoteId = input.pendingQuoteId?.trim()
    ? sanitizeCompactToken(input.pendingQuoteId, '', 24)
    : undefined;
  const activeJobs =
    typeof input.activeJobs === 'number' && Number.isFinite(input.activeJobs) && input.activeJobs > 0
      ? Math.floor(input.activeJobs)
      : undefined;

  const parts = [
    `TV project=${projectId}`,
    `canvas=${canvasId}`,
    `rev=${revision}`,
    aspectRatio,
    `stage=${stage}`,
    `nodes=${nodeCount}(ready=${readyCount})`,
    `edges=${edgeCount}`,
  ];
  if (pendingQuoteId) parts.push(`quote=${pendingQuoteId}`);
  if (activeJobs !== undefined) parts.push(`jobs=${activeJobs}`);

  const summaryText = clampUtf8Bytes(parts.join(' '), cap);
  return {
    summaryText,
    byteLength: utf8ByteLength(summaryText),
    fields: {
      projectId: input.projectId,
      canvasId: input.canvasId,
      revision: input.revision,
      aspectRatio,
      stage,
      nodeCount,
      edgeCount,
      readyCount,
      ...(input.pendingQuoteId?.trim() ? { pendingQuoteId: input.pendingQuoteId.trim() } : {}),
      ...(activeJobs !== undefined ? { activeJobs } : {}),
    },
  };
}

// ---------------------------------------------------------------------------
// Deterministic 0ms Anti-Bot Social URL vs Direct Media URL Classifier
// ---------------------------------------------------------------------------

export type BlockedSocialPlatform = 'douyin' | 'xiaohongshu' | 'bilibili' | 'youtube' | 'tiktok';

export type TvReferenceUrlCheckResult =
  | {
      allowed: true;
      normalizedUrl: string;
      kind: 'direct_media_url';
      extension: string;
    }
  | {
      allowed: false;
      code: 'SOCIAL_VIDEO_URL_UNSUPPORTED' | 'INVALID_MEDIA_URL' | 'UNSAFE_MEDIA_URL';
      platform?: BlockedSocialPlatform;
      actionRequired: 'upload_local_mp4' | 'provide_direct_media_url';
      message: string;
      supportedInputs: readonly string[];
    };

// Platform pages eligible for a verified Adapt import are a strict subset
// of the domains blocked in generic prompts, project writes and media URLs.
const BLOCKED_SOCIAL_HOSTS: ReadonlyArray<{
  platform: BlockedSocialPlatform;
  pages: readonly string[];
  blockedOnly: readonly string[];
}> = [
  { platform: 'douyin', pages: ['douyin.com'], blockedOnly: ['iesdouyin.com', 'douyinvod.com'] },
  { platform: 'xiaohongshu', pages: ['xiaohongshu.com', 'xhslink.com'], blockedOnly: ['xhscdn.com'] },
  { platform: 'bilibili', pages: ['bilibili.com', 'b23.tv'], blockedOnly: ['bilivideo.com'] },
  { platform: 'youtube', pages: ['youtube.com', 'youtu.be'], blockedOnly: ['youtube-nocookie.com'] },
  { platform: 'tiktok', pages: ['tiktok.com'], blockedOnly: ['tiktokv.com'] },
];

function matchesHost(host: string, suffixes: readonly string[]): boolean {
  return suffixes.some(suffix => host === suffix || host.endsWith(`.${suffix}`));
}

/** Narrow the social-link guard only. The TV service still validates the full source URL and workspace. */
export function isTvAdaptPlatformHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  return BLOCKED_SOCIAL_HOSTS.some(entry => matchesHost(host, entry.pages));
}

// X and Twitter only support status pages. Do not allow an entire host
// through the social URL guard just because a single post can be imported.
export function isTvAdaptPlatformPage(url: URL): boolean {
  return isTvAdaptPlatformHost(url.hostname)
    || (/(^|\.)(x|twitter)\.com$/i.test(url.hostname)
      && /^\/(?:[a-z0-9_]+|i\/web)\/status(?:es)?\/\d+(?:\/|$)/i.test(url.pathname));
}

const DIRECT_MEDIA_EXTENSIONS = new Set([
  '.mp4',
  '.mov',
  '.webm',
  '.m4v',
  '.mp3',
  '.wav',
  '.m4a',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
]);

const DIRECT_VIDEO_EXTENSIONS = new Set(['.mp4', '.mov', '.webm', '.m4v']);

const PRIVATE_OR_LOOPBACK_HOST_RE = /^(?:localhost|127\.|10\.|192\.168\.|169\.254\.|0\.0\.0\.0|\[::1\]|::1|172\.(?:1[6-9]|2\d|3[01])\.)/i;

function matchBlockedSocialPlatform(hostname: string): BlockedSocialPlatform | undefined {
  const lower = hostname.toLowerCase().replace(/\.$/, '');
  for (const entry of BLOCKED_SOCIAL_HOSTS) {
    if (matchesHost(lower, entry.pages) || matchesHost(lower, entry.blockedOnly)) {
      return entry.platform;
    }
  }
  return undefined;
}

function extractUrlExtension(pathname: string): string {
  const clean = pathname.trim().toLowerCase();
  const lastSlash = clean.lastIndexOf('/');
  const segment = lastSlash >= 0 ? clean.slice(lastSlash + 1) : clean;
  const dot = segment.lastIndexOf('.');
  return dot >= 0 ? segment.slice(dot) : '';
}

/**
 * Synchronously validates a TV reference/source URL in 0ms (zero network I/O).
 * Deterministically intercepts anti-bot social short/watch URLs (Douyin, Xiaohongshu,
 * Bilibili, YouTube, TikTok) and instructs the user to upload a local MP4 file,
 * while permitting direct public media URLs.
 */
export function inspectTvReferenceUrl(
  rawUrl: string,
  options: { videoOnly?: boolean } = {},
): TvReferenceUrlCheckResult {
  const trimmed = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  const supportedInputs = options.videoOnly
    ? (['local_upload_mp4', 'direct_public_mp4_url', 'story_text'] as const)
    : (['local_upload_mp4', 'direct_public_media_url', 'story_text'] as const);

  if (!trimmed) {
    return {
      allowed: false,
      code: 'INVALID_MEDIA_URL',
      actionRequired: 'provide_direct_media_url',
      message: 'Reference URL must be a non-empty public HTTPS media URL or uploaded local MP4 file.',
      supportedInputs,
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      allowed: false,
      code: 'INVALID_MEDIA_URL',
      actionRequired: 'provide_direct_media_url',
      message: 'Invalid URL format. Upload a local MP4 file or provide a direct public .mp4/.mov/.webm URL.',
      supportedInputs,
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return {
      allowed: false,
      code: 'UNSAFE_MEDIA_URL',
      actionRequired: 'provide_direct_media_url',
      message: `Unsupported URL protocol "${parsed.protocol}". Use a public HTTPS direct media URL or upload a local MP4 file.`,
      supportedInputs,
    };
  }

  const platform = matchBlockedSocialPlatform(parsed.hostname);
  if (platform) {
    return {
      allowed: false,
      code: 'SOCIAL_VIDEO_URL_UNSUPPORTED',
      platform,
      actionRequired: 'upload_local_mp4',
      message: `Social video links from ${platform} cannot be scraped in cloud due to anti-bot restrictions. Please download the video and upload the local MP4 file directly, or supply a direct public .mp4 URL.`,
      supportedInputs,
    };
  }

  if (PRIVATE_OR_LOOPBACK_HOST_RE.test(parsed.hostname) || parsed.hostname.endsWith('.local') || parsed.hostname.endsWith('.internal')) {
    return {
      allowed: false,
      code: 'UNSAFE_MEDIA_URL',
      actionRequired: 'provide_direct_media_url',
      message: 'Private, loopback, or internal network URLs are not allowed. Upload a local MP4 file or provide a public direct media URL.',
      supportedInputs,
    };
  }

  const ext = extractUrlExtension(parsed.pathname);
  const allowedExts = options.videoOnly ? DIRECT_VIDEO_EXTENSIONS : DIRECT_MEDIA_EXTENSIONS;
  if (!allowedExts.has(ext)) {
    return {
      allowed: false,
      code: 'INVALID_MEDIA_URL',
      actionRequired: 'upload_local_mp4',
      message: options.videoOnly
        ? 'URL must point directly to a public video file (.mp4, .mov, .webm, .m4v). For social web pages, upload a local MP4 file instead.'
        : 'URL must point directly to a public media file (.mp4, .mov, .webm, .png, .jpg, .webp, .mp3, .wav, .m4a), or upload the local file.',
      supportedInputs,
    };
  }

  parsed.hash = '';
  return {
    allowed: true,
    normalizedUrl: parsed.href,
    kind: 'direct_media_url',
    extension: ext,
  };
}

const BLOCKED_SOCIAL_DOMAIN_PATTERN = BLOCKED_SOCIAL_HOSTS
  .flatMap(entry => [...entry.pages, ...entry.blockedOnly])
  .map(suffix => suffix.replace(/\./g, '\\.'))
  .join('|');

const EMBEDDED_URL_OR_SOCIAL_RE = new RegExp(
  `(?:(?:https?:)?\\/\\/[^\\s<>"'\\]\\)}）】》」』，。！？、；：]+|(?:^|[\\s(\\[{"':=（【《「『,，。！？、；：])((?:[a-z0-9-]+\\.)*(?:${BLOCKED_SOCIAL_DOMAIN_PATTERN})(?::\\d+)?(?:[/?#][^\\s<>"'\\]\\)}）】》」』，。！？、；：]*)?(?=$|[\\s<>"'\\]\\)}）】》」』,!?;:，。！？、；：]|\\.(?![a-z0-9-]))))`,
  'gi',
);

/**
 * Synchronously scans free text (such as `create.prompt`, `storyText`, or node prompts)
 * for embedded anti-bot social video links in 0ms without false-matching plain brand words
 * or lookalike domains such as `youtube.community`.
 */
export function findBlockedSocialUrlInText(
  text: string,
  options: { videoOnly?: boolean } = {},
): Extract<TvReferenceUrlCheckResult, { allowed: false }> | null {
  if (typeof text !== 'string' || !text.trim()) return null;
  EMBEDDED_URL_OR_SOCIAL_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = EMBEDDED_URL_OR_SOCIAL_RE.exec(text)) !== null) {
    const rawCandidate = (match[1] ?? match[0]).trim().replace(/[.,;:!?)'"\]}）】》」』]+$/, '');
    if (!rawCandidate) continue;
    const normalized = /^https?:\/\//i.test(rawCandidate)
      ? rawCandidate
      : rawCandidate.startsWith('//')
        ? `https:${rawCandidate}`
        : `https://${rawCandidate}`;
    const check = inspectTvReferenceUrl(normalized, options);
    if ('code' in check && check.code === 'SOCIAL_VIDEO_URL_UNSUPPORTED') {
      return check;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Hard Guard: Reject AI-Generated Media Output Slot Writes in canvas_author
// ---------------------------------------------------------------------------

/**
 * Node data keys reserved strictly for server-owned AI media generation outputs.
 * Agents authoring canvas graphs may write structure, prompts, edges, parameters,
 * and user-uploaded reference assets (`referenceAssets`, `uploadedAssetIds`,
 * `sourceAssetId`, `consistencyLock`), but MUST NEVER forge generated output slots.
 */
export const FORBIDDEN_TV_OUTPUT_SLOT_KEYS: ReadonlySet<string> = new Set([
  'outputAssets',
  'outputAsset',
  'outputAssetId',
  'outputUrl',
  'outputMedia',
  'outputs',
  'outputText',
  'takeHistory',
  'takes',
  'activeTakeIndex',
  'activeTakeId',
  'lastJobId',
  'lastCostUsd',
  'generatedUrl',
  'generatedMediaUrl',
  'generatedAssets',
  'generatedAssetId',
  'generatedAt',
  'generationRunId',
  'resultUrl',
  'resultMedia',
  'resultAssets',
  'renderedUrl',
  'renderUrl',
  'artifactUrl',
  'mediaUrl',
  'videoUrl',
  'imageUrl',
  'audioUrl',
  'finalVideoUrl',
  'previewOutputUrl',
  'stitchedVideoUrl',
]);

const FORBIDDEN_COMPLETED_STATUSES = new Set(['completed', 'succeeded', 'done', 'generated']);
const ALLOWED_USER_REFERENCE_SUBTREE_KEYS = new Set(['referenceAssets', 'uploadedAssets', 'consistencyLock']);
const MAX_OUTPUT_SCAN_DEPTH = 8;

export interface ForbiddenOutputSlotViolation {
  readonly path: string;
  readonly key: string;
  readonly reason: string;
}

function scanValueForForbiddenOutputs(
  value: unknown,
  basePath: string,
  violations: ForbiddenOutputSlotViolation[],
  depth: number,
): void {
  if (depth > MAX_OUTPUT_SCAN_DEPTH || value === null || value === undefined || typeof value !== 'object') {
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, idx) => {
      scanValueForForbiddenOutputs(item, `${basePath}[${idx}]`, violations, depth + 1);
    });
    return;
  }
  const obj = value as Record<string, unknown>;
  for (const [key, entry] of Object.entries(obj)) {
    if (entry === undefined) continue;
    if (FORBIDDEN_TV_OUTPUT_SLOT_KEYS.has(key)) {
      violations.push({
        path: `${basePath}.${key}`,
        key,
        reason: `Field "${key}" is a server-owned AI media output slot and cannot be written by canvas_author.`,
      });
      continue;
    }
    if (
      depth === 0
      && key === 'status'
      && typeof entry === 'string'
      && FORBIDDEN_COMPLETED_STATUSES.has(entry.trim().toLowerCase())
    ) {
      violations.push({
        path: `${basePath}.status`,
        key: 'status',
        reason: `Status "${entry}" cannot be forged by canvas_author; only confirmed stage_produce runs may mark media outputs completed.`,
      });
      continue;
    }
    // Recursively inspect nested objects and arrays without blocking user-uploaded reference subtrees.
    if (entry && typeof entry === 'object' && !ALLOWED_USER_REFERENCE_SUBTREE_KEYS.has(key)) {
      scanValueForForbiddenOutputs(entry, `${basePath}.${key}`, violations, depth + 1);
    }
  }
}

function scanNodeDataForForbiddenOutputs(
  data: Record<string, unknown>,
  basePath: string,
  violations: ForbiddenOutputSlotViolation[],
): void {
  scanValueForForbiddenOutputs(data, basePath, violations, 0);
}

/**
 * Inspects a `canvas_author` payload (batch graph, node additions, or node updates)
 * and returns any forbidden attempts to write AI-generated media output slots.
 */
export function findForbiddenTvOutputSlotWrites(payload: unknown): ForbiddenOutputSlotViolation[] {
  const violations: ForbiddenOutputSlotViolation[] = [];
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return violations;
  const record = payload as Record<string, unknown>;

  const inspectNode = (node: unknown, path: string) => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    const nodeObj = node as Record<string, unknown>;
    for (const key of Object.keys(nodeObj)) {
      if (FORBIDDEN_TV_OUTPUT_SLOT_KEYS.has(key) && nodeObj[key] !== undefined) {
        violations.push({
          path: `${path}.${key}`,
          key,
          reason: `Field "${key}" is a server-owned AI media output slot and cannot be written by canvas_author.`,
        });
      }
    }
    if (nodeObj.data && typeof nodeObj.data === 'object' && !Array.isArray(nodeObj.data)) {
      scanNodeDataForForbiddenOutputs(nodeObj.data as Record<string, unknown>, `${path}.data`, violations);
    }
    if (nodeObj.patch && typeof nodeObj.patch === 'object' && !Array.isArray(nodeObj.patch)) {
      scanNodeDataForForbiddenOutputs(nodeObj.patch as Record<string, unknown>, `${path}.patch`, violations);
    }
  };

  if (record.graph && typeof record.graph === 'object' && !Array.isArray(record.graph)) {
    const graphObj = record.graph as Record<string, unknown>;
    if (Array.isArray(graphObj.nodes)) {
      graphObj.nodes.forEach((node, idx) => inspectNode(node, `graph.nodes[${idx}]`));
    }
  }
  if (Array.isArray(record.nodes)) {
    record.nodes.forEach((node, idx) => inspectNode(node, `nodes[${idx}]`));
  }
  if (Array.isArray(record.upserts)) {
    record.upserts.forEach((node, idx) => inspectNode(node, `upserts[${idx}]`));
  }
  if (Array.isArray(record.updates)) {
    record.updates.forEach((update, idx) => inspectNode(update, `updates[${idx}]`));
  }
  if (Array.isArray(record.operations)) {
    record.operations.forEach((op, idx) => {
      if (!op || typeof op !== 'object' || Array.isArray(op)) return;
      const opObj = op as Record<string, unknown>;
      inspectNode(opObj, `operations[${idx}]`);
      if (opObj.node && typeof opObj.node === 'object') {
        inspectNode(opObj.node, `operations[${idx}].node`);
      }
      if (opObj.graph && typeof opObj.graph === 'object' && !Array.isArray(opObj.graph)) {
        const g = opObj.graph as Record<string, unknown>;
        if (Array.isArray(g.nodes)) {
          g.nodes.forEach((node, nIdx) => inspectNode(node, `operations[${idx}].graph.nodes[${nIdx}]`));
        }
      }
    });
  }
  if (record.node && typeof record.node === 'object') {
    inspectNode(record.node, 'node');
  }
  if (record.data && typeof record.data === 'object' && !Array.isArray(record.data)) {
    scanNodeDataForForbiddenOutputs(record.data as Record<string, unknown>, 'data', violations);
  }
  if (record.patch && typeof record.patch === 'object' && !Array.isArray(record.patch)) {
    scanNodeDataForForbiddenOutputs(record.patch as Record<string, unknown>, 'patch', violations);
  }

  return violations;
}

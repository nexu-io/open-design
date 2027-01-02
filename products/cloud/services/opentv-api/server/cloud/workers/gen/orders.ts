import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { SETTLED_MEDIA_PERSIST_FAILED } from '../../../../../../packages/opentv-shared/generation-outcome.ts';
import { sanitizeSafeText } from '../../../../../../packages/opentv-contracts/text-sanitize.ts';
import { mediaSubmissionFailure } from '../../../../../../tracking/v2/media-failure.ts';
import { parseUpstreamErrorBody } from '../../pilot/media.ts';
import {
  adaptImageBodyFromAmrProfileError,
  adaptVideoBodyFromAmrError,
  reconcileCloudVideoMediaInputs,
  type CloudVideoImageRole,
} from '../../pilot/model-capabilities.ts';
import { chatTimeoutMs, detectMediaMimeType, digest, isImageEdit, TransientAmrError, type Amr, type AmrMediaModality, type Attribution } from '../../auth/amr.ts';
import {
  isConcurrencyLimitCode,
  isContentPolicyCode,
  mapStatusToFailureCode,
  normalizeFailureCode,
  type CloudMonitor,
  type OpenTvTraceCarrier,
} from '../../metrics.ts';
import { buildResolvedStitchPlan } from '../../routes/projects/stitch-plan.ts';
import { MediaTargetMissing, resolveNodeOutputAssetId, writeNodeFailure, writeTake, writeTextTake, type BlobInfo, type Media } from './media.ts';
import { orderKey, sanitizeSpokenTtsText, transaction, type Step, type StepModality } from './plan.ts';
import { confirmedSpecFailure } from './confirmed-spec.ts';
import { advance, channel, publishJobSnapshots, type StoredPlan, type Ticket, type Transport } from './queue.ts';

interface Order extends Attribution {
  quote_id: string | null;
  execution_id: string | null;
  job_id: string;
  run_id: string;
  project_id?: string;
  canvas_id?: string;
  node_id?: string;
  order_seq: string;
  idempotency_key: string;
  request_body_sha256: string;
  task_id: string | null;
  status: string;
  modality?: StepModality | null;
  uncertain_since?: string | Date | null;
  uncertain_ms?: number | null;
  run_age_ms?: number | null;
  prior_error_code?: string | null;
  receiptSubmittedAt?: number;
  pendingReconciliation?: boolean;
  slotModality?: StepModality;
}

const DEFAULT_MAX_ASYNC_TASK_RUNTIME_MS = 20 * 60_000;

function resolveMaxAsyncTaskRuntimeMs(): number {
  const raw = Number(process.env.OPENTV_MAX_ASYNC_TASK_RUNTIME_MS);
  if (Number.isFinite(raw) && raw >= 60_000) return Math.floor(raw);
  return DEFAULT_MAX_ASYNC_TASK_RUNTIME_MS;
}

export interface Services {
  bus: Transport;
  media: Media;
  withTrace?: <T>(carrier: OpenTvTraceCarrier | undefined, fn: () => Promise<T>, spanName: string) => Promise<T>;
  onError?: (error: unknown, feature: string) => void;
  recordMultimodalAsyncContentPolicy?: CloudMonitor['recordMultimodalAsyncContentPolicy'];
  logMultimodalFailure?: CloudMonitor['logMultimodalFailure'];
}

// Polls refresh the lease between requests. Cover slow I/O inside a single
// dispatch or inspection too, without keeping timers across worker handoffs.
async function withSlotHeartbeat<T>(
  services: Services, order: Order, modality: StepModality, work: () => Promise<T>,
): Promise<T> {
  order.slotModality = modality;
  const { renewSlot } = services.bus;
  let pending = false;
  const timer = renewSlot && setInterval(async () => {
    if (pending || !order.slotModality) return;
    pending = true;
    try {
      if (!await renewSlot(order.workspaceId, order.job_id, modality, order.idempotency_key)) {
        clearInterval(timer);
      }
    } catch (error) {
      services.onError?.(error, 'renew-slot');
    } finally {
      pending = false;
    }
  }, 20_000);
  timer?.unref();
  try {
    return await work();
  } catch (error) {
    // An unconfirmed paid request still owns its slot until reconciliation.
    if (!order.pendingReconciliation) await releaseSlot(services, order);
    throw error;
  } finally {
    clearInterval(timer);
  }
}

async function releaseSlot(services: Services, order: Order, clearCooldown = false, cooldownMs?: number) {
  const { workspaceId: ws, job_id: job, idempotency_key: owner, slotModality: modality } = order;
  if (!modality) return;
  order.slotModality = undefined;
  if (cooldownMs && services.bus.paceConcurrencyLimit) {
    try {
      await services.bus.paceConcurrencyLimit(ws, modality, job, cooldownMs, owner);
      return;
    } catch (error) {
      services.onError?.(error, 'pace-slot');
    }
  }
  try {
    await services.bus.release(ws, job, { modality, clearCooldown, owner });
  } catch (error) {
    // The bounded lease expires even if Redis is down during cleanup.
    services.onError?.(error, 'release-slot');
  }
}

export interface JobFailure {
  code: string;
  message?: string;
}

const columns = `o.*, o.workspace_id AS "workspaceId", j.run_id, j.node_id,
  j.amr_workspace_member_id AS "memberId", j.amr_workspace_role AS role`;

interface FinishArtifact {
  modality?: StepModality;
  url?: string;
  bytes?: Uint8Array;
  contentType?: string;
  outputText?: string;
  settled?: boolean;
}

const SETTLED_BILLING_STATUSES = new Set(['settled', 'charged', 'paid', 'captured']);

function isUpstreamSettledPayload(payload: Record<string, unknown>): boolean {
  if (payload.settled === true || payload.charged === true) return true;
  for (const key of ['billing_status', 'billingStatus', 'settlement_status', 'settlementStatus'] as const) {
    const raw = payload[key];
    if (typeof raw === 'string' && SETTLED_BILLING_STATUSES.has(raw.trim().toLowerCase())) return true;
  }
  for (const key of ['actual_cost_usd', 'actualCostUsd', 'credits_charged', 'creditsCharged', 'settled_credits', 'settledCredits'] as const) {
    const raw = payload[key];
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) return true;
  }
  return false;
}

class MediaTransferPersistError extends Error {
  readonly code: string;
  constructor(code: string, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.name = 'MediaTransferPersistError';
    this.code = code;
    this.cause = cause;
  }
}

const PRE_BILLING_429_CODES = new Set([
  'video_concurrency_limit_exceeded',
  'image_concurrency_limit_exceeded',
  'audio_concurrency_limit_exceeded',
  'concurrency_limit_exceeded',
  'rate_limit_exceeded',
  'too_many_requests',
  'quota_concurrency_limit',
]);

// Non-transient 429 codes that should fail immediately with a clear user-facing error
// instead of spinning in the retry queue.
const PERMANENT_429_CODES = new Set([
  'quota_exceeded',
  'insufficient_quota',
  'insufficient_credits',
  'insufficient_balance',
  'daily_limit_exceeded',
  'monthly_limit_exceeded',
  'spending_limit_exceeded',
  'model_disabled',
]);

const MAX_PRE_BILLING_429_ATTEMPTS = 6;
const MAX_PRE_BILLING_429_WINDOW_MS = 300_000;
// Keep real 429 attempts across long video slot waits, up to the plan lifetime.
const PRE_BILLING_429_COUNTER_TTL_SEC = 900;
const VIDEO_429_COUNTER_TTL_SEC = 7 * 86400;
const preBilling429Key = (ws: string, key: string) => `tv:gen:429:${ws}:${key}`;
const fallback429Counts = new Map<string, { count: number; expiresAt: number }>();

async function recordPreBilling429Attempt(services: Services, order: Order): Promise<number> {
  const key = preBilling429Key(order.workspaceId, order.idempotency_key);
  const ttl = order.slotModality === 'video' ? VIDEO_429_COUNTER_TTL_SEC : PRE_BILLING_429_COUNTER_TTL_SEC;
  const redisClient = services.bus.client as {
    incr?: (k: string) => Promise<number>;
    expire?: (k: string, ttl: number) => Promise<unknown>;
  } | undefined;
  if (typeof redisClient?.incr === 'function') {
    try {
      const count = await redisClient.incr(key);
      if (count === 1 && typeof redisClient.expire === 'function') {
        await redisClient.expire(key, ttl).catch(() => {});
      }
      if (Number.isFinite(count) && count > 0) return count;
    } catch {
      // Fall back to bounded in-process counter if Redis incr fails.
    }
  }
  const now = Date.now();
  if (fallback429Counts.size > 2000) {
    for (const [entryKey, entry] of fallback429Counts) {
      if (entry.expiresAt <= now) fallback429Counts.delete(entryKey);
    }
  }
  const existing = fallback429Counts.get(key);
  const nextCount = existing && existing.expiresAt > now ? existing.count + 1 : 1;
  fallback429Counts.set(key, { count: nextCount, expiresAt: now + ttl * 1000 });
  return nextCount;
}

async function clearPreBilling429Counter(services: Services, order: Order): Promise<void> {
  const key = preBilling429Key(order.workspaceId, order.idempotency_key);
  fallback429Counts.delete(key);
  const redisClient = services.bus.client as { del?: (k: string) => Promise<unknown> } | undefined;
  if (typeof redisClient?.del === 'function') {
    await redisClient.del(key).catch(() => {});
  }
}

// Transient provider capacity/overload failures that are safe to retry with a fresh order_seq
// and idempotency_key because AMR never bills failed async media tasks (OPEND-8353).
const TRANSIENT_PROVIDER_FAILURE_CODES = new Set([
  ...PRE_BILLING_429_CODES,
  'server_busy',
  'service_unavailable',
  'upstream_busy',
  'overloaded',
  'provider_busy',
  'temporarily_unavailable',
  'rate_limited',
]);

const MAX_TRANSIENT_ORDER_ATTEMPTS = 6;

export function isTransientProviderFailure(failure?: JobFailure): boolean {
  if (!failure?.code) return false;
  return TRANSIENT_PROVIDER_FAILURE_CODES.has(failure.code.trim().toLowerCase());
}

const CONCURRENCY_RETRY_BASE_MS = [8_000, 16_000, 30_000, 45_000, 60_000] as const;

function computeTransientRetryDelayMs(attempt: number): number {
  // Exponential backoff (~4s, 8s, 16s, 32s, 36s -> ~96s window) with wide stagger jitter
  // so concurrent batch nodes hitting upstream server_busy do not stampede in lockstep.
  const baseMs = Math.min(36_000, 4_000 * Math.pow(2, Math.max(0, attempt - 1)));
  const jitterMs = Math.floor(Math.random() * 4_000);
  return baseMs + jitterMs;
}

export function computeConcurrencyRetryDelayMs(attempt: number, random = Math.random): number {
  const idx = Math.min(CONCURRENCY_RETRY_BASE_MS.length - 1, Math.max(0, attempt - 1));
  const baseMs = CONCURRENCY_RETRY_BASE_MS[idx];
  const jitterWindowMs = idx >= 2 ? 5_000 : 4_000;
  const jitterMs = Math.floor(Math.max(0, Math.min(0.999999, random())) * jitterWindowMs);
  return Math.min(MAX_PRE_BILLING_429_WINDOW_MS, baseMs + jitterMs);
}

function normalizeFailure(failure?: JobFailure) {
  return {
    code: sanitizeSafeText(failure?.code ?? '', 80) || 'GENERATION_FAILED',
    message: sanitizeSafeText(failure?.message ?? '') || 'Generation failed.',
  };
}

const RECEIPT_REF_TTL_SEC = 86_400;
const UNCERTAIN_OUTCOME_TIMEOUT_MS = 15 * 60_000;
const VIDEO_RECEIPT_GRACE_MS = 90_000;
const VIDEO_RECEIPT_MISS = 'VIDEO_RECEIPT_MISS';
const receiptRefKey = (ws: string, idempotencyKey: string) => `tv:gen:receipt:${ws}:${idempotencyKey}`;

async function saveReceiptRef(
  services: Services | undefined,
  order: Order,
  key: string,
  body: string,
  submittedAt?: number,
): Promise<void> {
  const sha = digest(body);
  if (submittedAt === undefined && key === order.idempotency_key && sha === order.request_body_sha256) return;
  const redisClient = services?.bus?.client as { set?: (...args: unknown[]) => Promise<unknown> } | undefined;
  if (typeof redisClient?.set !== 'function') return;
  try {
    await redisClient.set(receiptRefKey(order.workspaceId, order.idempotency_key), JSON.stringify({ key, sha, submittedAt }), 'EX', RECEIPT_REF_TTL_SEC);
  } catch {
    // Best-effort cache; falls back to stored order.request_body_sha256 if Redis is unavailable.
  }
}

async function loadReceiptRef(
  services: Services | undefined,
  order: Order,
): Promise<{ key: string; sha: string }> {
  const fallback = { key: order.idempotency_key, sha: order.request_body_sha256 };
  const redisClient = services?.bus?.client as { get?: (k: string) => Promise<string | null> } | undefined;
  if (typeof redisClient?.get !== 'function') return fallback;
  try {
    const raw = await redisClient.get(receiptRefKey(order.workspaceId, order.idempotency_key));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as { key?: unknown; sha?: unknown; submittedAt?: unknown };
    if (
      typeof parsed?.key === 'string' && parsed.key.trim()
      && typeof parsed?.sha === 'string' && /^[a-f0-9]{64}$/.test(parsed.sha)
    ) {
      if ((parsed.key === order.idempotency_key || parsed.key === `${order.idempotency_key}:video-adapt`)
        && typeof parsed.submittedAt === 'number' && Number.isFinite(parsed.submittedAt) && parsed.submittedAt > 0) {
        order.receiptSubmittedAt = parsed.submittedAt;
      }
      return { key: parsed.key, sha: parsed.sha };
    }
  } catch {
    // Fall back to default order key + sha
  }
  return fallback;
}

function responseTaskId(parsed: Record<string, unknown> | null): string | null {
  const nestedData = parsed?.data && typeof parsed.data === 'object' ? (parsed.data as Record<string, unknown>) : undefined;
  const nestedErr = parsed?.error && typeof parsed.error === 'object' ? (parsed.error as Record<string, unknown>) : undefined;
  const rawTaskId =
    parsed?.original_task_id
    ?? parsed?.task_id
    ?? parsed?.taskId
    ?? nestedData?.task_id
    ?? nestedData?.taskId
    ?? nestedErr?.original_task_id
    ?? nestedErr?.task_id
    ?? nestedErr?.taskId;
  if (typeof rawTaskId !== 'string') return null;
  const trimmed = rawTaskId.trim();
  return trimmed && trimmed !== '.' && trimmed !== '..' ? trimmed : null;
}

function hasConflictingReceiptEvidence(payload: Record<string, unknown>): boolean {
  const nested = payload.error && typeof payload.error === 'object' ? payload.error as Record<string, unknown> : null;
  return [payload, nested].some(value => value && (
    isUpstreamSettledPayload(value)
    || (typeof value.phase === 'string' && value.phase.trim().toLowerCase() === 'needs_reconciliation')
  ));
}

async function extractAmrError(response: Response): Promise<JobFailure> {
  const { rawCode, rawMessage } = await parseUpstreamErrorBody(response);
  return upstreamFailure(response.status, rawCode, rawMessage);
}

function upstreamFailure(status: number, rawCode: unknown, rawMessage: string): JobFailure {
  if (status === 401) {
    return { code: 'UPSTREAM_HTTP_401', message: 'The generation service could not authenticate upstream.' };
  }
  return {
    code: typeof rawCode === 'string' && rawCode.trim() ? rawCode : `UPSTREAM_HTTP_${status}`,
    message: rawMessage.trim() || `Upstream generation request failed (HTTP ${status}).`,
  };
}

function extractPayloadFailure(payload: Record<string, unknown>, state: string): JobFailure {
  const errObj = payload.error && typeof payload.error === 'object'
    ? (payload.error as Record<string, unknown>)
    : undefined;
  const rawCode =
    (typeof errObj?.code === 'string' && errObj.code)
    || (typeof payload.error_code === 'string' && payload.error_code)
    || (typeof payload.code === 'string' && payload.code)
    || (state === 'expired' ? 'UPSTREAM_TASK_EXPIRED' : 'UPSTREAM_TASK_FAILED');
  const rawMsg =
    (typeof errObj?.message === 'string' && errObj.message)
    || (typeof payload.error === 'string' && payload.error)
    || (typeof payload.error_message === 'string' && payload.error_message)
    || (typeof payload.message === 'string' && payload.message)
    || (typeof payload.reason === 'string' && payload.reason)
    || `Upstream generation ${state}`;
  return {
    code: sanitizeSafeText(rawCode).slice(0, 80) || 'UPSTREAM_TASK_FAILED',
    message: sanitizeSafeText(rawMsg).slice(0, 500) || `Upstream generation ${state}`,
  };
}

async function loadOrderPlanSoft(order: Order, services?: Services): Promise<StoredPlan | null> {
  if (!services) return null;
  try {
    return await services.bus.load(order.workspaceId, order.run_id);
  } catch {
    return null;
  }
}

async function resolveOrderContext(
  order: Order,
  services?: Services,
): Promise<{ modality: StepModality; plan: StoredPlan | null }> {
  if (order.modality) {
    return { modality: order.modality, plan: await loadOrderPlanSoft(order, services) };
  }
  // Legacy orders predate the durable modality. A Redis read error must not turn chat into video.
  if (!services || !order.node_id) return { modality: 'video', plan: null };
  const plan = await services.bus.load(order.workspaceId, order.run_id);
  const step = plan?.steps.find(s => s.nodeId === order.node_id);
  return { modality: step?.modality ?? 'video', plan };
}

interface LoadedCanvasNodeMeta {
  id: string;
  type?: string;
  position?: { x?: number; y?: number };
  data: Record<string, unknown>;
}

async function loadCanvasGraph(
  db: Pool,
  ws: string,
  order: Order,
): Promise<{
  projectId: string;
  canvasId: string;
  nodes: Map<string, Record<string, unknown>>;
  nodeMeta: Map<string, LoadedCanvasNodeMeta>;
  nodePositions?: Record<string, { x?: number; y?: number }>;
} | null> {
  let projectId = order.project_id;
  let canvasId = order.canvas_id;
  if (!projectId || !canvasId) {
    const { rows } = await db.query<{ project_id: string; canvas_id: string }>(
      'SELECT project_id, canvas_id FROM tv_dag_runs WHERE workspace_id=$1 AND run_id=$2 LIMIT 1',
      [ws, order.run_id],
    );
    projectId = projectId ?? rows[0]?.project_id;
    canvasId = canvasId ?? rows[0]?.canvas_id;
  }
  if (!projectId || !canvasId) return null;
  const { rows } = await db.query<{
    graph: {
      nodes?: Array<{
        id?: string;
        type?: string;
        position?: { x?: number; y?: number };
        data?: Record<string, unknown>;
      }>;
    };
    node_positions?: Record<string, { x?: number; y?: number }> | null;
  }>(
    'SELECT graph, node_positions FROM tv_canvases WHERE workspace_id=$1 AND project_id=$2 AND canvas_id=$3 LIMIT 1',
    [ws, projectId, canvasId],
  );
  const rawNodes = rows[0]?.graph?.nodes;
  if (!Array.isArray(rawNodes)) return null;
  const nodes = new Map<string, Record<string, unknown>>();
  const nodeMeta = new Map<string, LoadedCanvasNodeMeta>();
  for (const n of rawNodes) {
    if (typeof n?.id === 'string' && n.data && typeof n.data === 'object') {
      nodes.set(n.id, n.data);
      const resolvedType = typeof n.type === 'string' && n.type.trim()
        ? n.type.trim()
        : typeof n.data.nodeType === 'string' && n.data.nodeType.trim()
          ? n.data.nodeType.trim()
          : undefined;
      const pos = n.position && typeof n.position === 'object'
        ? {
            ...(typeof n.position.x === 'number' && Number.isFinite(n.position.x) ? { x: n.position.x } : {}),
            ...(typeof n.position.y === 'number' && Number.isFinite(n.position.y) ? { y: n.position.y } : {}),
          }
        : undefined;
      nodeMeta.set(n.id, {
        id: n.id,
        ...(resolvedType ? { type: resolvedType } : {}),
        ...(pos && (pos.x !== undefined || pos.y !== undefined) ? { position: pos } : {}),
        data: n.data,
      });
    }
  }
  const rawPositions = rows[0]?.node_positions;
  const nodePositions = rawPositions && typeof rawPositions === 'object' ? rawPositions : undefined;
  return { projectId, canvasId, nodes, nodeMeta, ...(nodePositions ? { nodePositions } : {}) };
}

const MAX_TEXT_MULTIMODAL_ATTACHMENTS = 4;
const MAX_TEXT_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_TEXT_VIDEO_BYTES = 6 * 1024 * 1024;

function sniffAttachmentMimeType(bytes: Uint8Array, fallback: string): string {
  if (bytes.byteLength >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) {
    return 'image/png';
  }
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.byteLength >= 12
    && bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46
    && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (bytes.byteLength >= 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) {
    return 'video/mp4';
  }
  return fallback || 'image/png';
}

function stripChatMultimodalParts(bodyStr: string): string | null {
  try {
    const parsed = JSON.parse(bodyStr) as { messages?: Array<{ role?: string; content?: unknown }> };
    if (!Array.isArray(parsed?.messages)) return null;
    let stripped = false;
    const nextMessages = parsed.messages.map(msg => {
      if (!Array.isArray(msg?.content)) return msg;
      const parts = msg.content as Array<{ type?: string; text?: string }>;
      const hasNonText = parts.some(p => p && typeof p === 'object' && p.type !== 'text');
      if (!hasNonText) return msg;
      stripped = true;
      const textOnly = parts
        .filter(p => p && typeof p === 'object' && p.type === 'text' && typeof p.text === 'string')
        .map(p => p.text!)
        .join('\n');
      return { ...msg, content: textOnly };
    });
    if (!stripped) return null;
    return JSON.stringify({ ...parsed, messages: nextMessages });
  } catch {
    return null;
  }
}

const hasQuotedPortraits = (step: Step) => step.staticAssets?.some(asset => asset.expectedSha256) ?? false;
const hasBoundMediaInputs = (step: Step) =>
  step.mediaInputs?.some(input => Boolean(input.expectedAssetId || input.expectedSha256)) ?? false;

async function buildRuntimeMediaBody(
  db: Pool,
  api: Amr,
  services: Services,
  order: Order,
  step: Step,
): Promise<{ body: string } | { failure: JobFailure }> {
  const isMediaModality = step.modality === 'image' || step.modality === 'video';
  const isTextMultimodal = step.modality === 'text';
  const hasDynamicMedia = Boolean(step.mediaInputs?.length) && (isMediaModality || isTextMultimodal);
  const hasStaticMedia = Boolean(step.staticAssets?.length) && (isMediaModality || isTextMultimodal);
  const hasDynamicPrompt = Boolean(
    step.promptSources?.sources.length
    && step.promptSources.sources.some(src => step.parents.includes(src.sourceNodeId)),
  );
  if (!hasDynamicMedia && !hasStaticMedia && !hasDynamicPrompt) {
    return { body: step.body };
  }

  const canReadAsset = Boolean(services.media.readAsset);
  const canUploadMedia = Boolean(canReadAsset && typeof api.uploadMedia === 'function');
  const mediaAccessReady = isTextMultimodal ? canReadAsset : canUploadMedia;
  const needsMedia = (hasDynamicMedia || hasStaticMedia) && mediaAccessReady;
  const hasBoundRefs = hasQuotedPortraits(step) || hasBoundMediaInputs(step);
  if (hasBoundRefs && !mediaAccessReady) {
    return {
      failure: {
        code: 'UPSTREAM_MEDIA_UPLOAD_FAILED',
        message: hasQuotedPortraits(step)
          ? 'Cannot upload the quoted cast portraits.'
          : 'Cannot verify or upload the quoted reference media.',
      },
    };
  }
  if (!needsMedia && !hasDynamicPrompt) {
    return { body: step.body };
  }

  const canvas = await loadCanvasGraph(db, order.workspaceId, order);
  if (!canvas) {
    if (hasBoundRefs || (hasDynamicMedia && mediaAccessReady)) {
      return {
        failure: {
          code: 'MISSING_UPSTREAM_CANVAS',
          message: 'Unable to resolve upstream canvas assets before generation dispatch.',
        },
      };
    }
    return { body: step.body };
  }

  const parsed = JSON.parse(step.body) as Record<string, unknown>;
  let bodyMutated = false;

  // Hydrate freshly generated upstream text/script LLM outputText after parent text steps finish.
  if (hasDynamicPrompt && step.promptSources) {
    const resolvedParts: string[] = [];
    for (const src of step.promptSources.sources) {
      const srcData = canvas.nodes.get(src.sourceNodeId);
      const liveOutput = typeof srcData?.outputText === 'string' && srcData.outputText.trim()
        ? srcData.outputText.trim()
        : undefined;
      const piece = liveOutput ?? src.fallbackText;
      if (piece) resolvedParts.push(piece);
    }
    if (step.promptSources.ownPrompt) resolvedParts.push(step.promptSources.ownPrompt);
    const hydratedPrompt = resolvedParts.filter(Boolean).join('\n');
    if (hydratedPrompt) {
      if (step.promptSources.targetField === 'prompt') {
        parsed.prompt = hydratedPrompt;
        bodyMutated = true;
      } else if (step.promptSources.targetField === 'audio_text') {
        const params = parsed.parameters && typeof parsed.parameters === 'object'
          ? { ...(parsed.parameters as Record<string, unknown>) }
          : {};
        params.text = typeof parsed.voice === 'string' ? sanitizeSpokenTtsText(hydratedPrompt) : hydratedPrompt;
        parsed.parameters = params;
        bodyMutated = true;
      } else if (step.promptSources.targetField === 'audio_prompt') {
        const params = parsed.parameters && typeof parsed.parameters === 'object'
          ? { ...(parsed.parameters as Record<string, unknown>) }
          : {};
        params.prompt = hydratedPrompt;
        parsed.parameters = params;
        bodyMutated = true;
      } else if (step.promptSources.targetField === 'chat_user' && Array.isArray(parsed.messages) && parsed.messages.length > 0) {
        const first = parsed.messages[0];
        if (first && typeof first === 'object') {
          parsed.messages = [{ ...(first as Record<string, unknown>), content: hydratedPrompt }, ...parsed.messages.slice(1)];
          bodyMutated = true;
        }
      }
    }
  }

  if (!needsMedia) {
    return { body: bodyMutated ? JSON.stringify(parsed) : step.body };
  }

  const pendingAssets: Array<{
    assetId: string;
    role: 'first_frame' | 'last_frame' | 'reference' | 'video_ref';
    slot: string;
    expectedSha256?: string;
    isCastPortrait?: boolean;
  }> = [];
  const seenKey = new Set<string>();
  const addRef = (
    assetId: string,
    role: 'first_frame' | 'last_frame' | 'reference' | 'video_ref',
    slot: string,
    expectedSha256?: string,
    isCastPortrait = false,
  ) => {
    const key = `${role}:${assetId}`;
    if (seenKey.has(key)) return;
    seenKey.add(key);
    pendingAssets.push({
      assetId,
      role,
      slot,
      ...(expectedSha256 ? { expectedSha256 } : {}),
      ...(isCastPortrait ? { isCastPortrait: true } : {}),
    });
  };

  for (const [idx, input] of (step.mediaInputs ?? []).entries()) {
    const srcData = canvas.nodes.get(input.sourceNodeId);
    const resolved = resolveNodeOutputAssetId(srcData);
    if (!resolved) {
      return {
        failure: {
          code: 'MISSING_UPSTREAM_ASSET',
          message: `Upstream node "${input.sourceNodeId}" has no generated media asset for "${input.role}".`,
        },
      };
    }
    if (input.expectedAssetId && resolved.assetId !== input.expectedAssetId) {
      return {
        failure: {
          code: 'UPSTREAM_ASSET_CHANGED',
          message: `Upstream node "${input.sourceNodeId}" reference asset changed after quote confirmation. Request a new quote.`,
        },
      };
    }
    addRef(resolved.assetId, input.role, `edge-${idx}-${input.role}`, input.expectedSha256, false);
  }
  for (const [idx, item] of (step.staticAssets ?? []).entries()) {
    addRef(
      item.assetId,
      item.role,
      `static-${idx}-${item.role}`,
      item.expectedSha256,
      item.assetId.startsWith('cast-'),
    );
  }

  if (pendingAssets.length === 0) return { body: bodyMutated ? JSON.stringify(parsed) : step.body };

  const verifyRefDigest = (
    ref: (typeof pendingAssets)[number],
    bytes: Uint8Array,
  ): { code: string; message: string } | null => {
    if (!ref.expectedSha256) return null;
    const actualSha = createHash('sha256').update(bytes).digest('hex');
    const mimeMismatch = Boolean(ref.isCastPortrait) && !detectMediaMimeType(bytes).startsWith('image/');
    if (mimeMismatch || actualSha !== ref.expectedSha256) {
      return {
        code: 'UPSTREAM_ASSET_CHANGED',
        message: ref.isCastPortrait
          ? 'The quoted cast portrait is no longer available.'
          : 'Referenced media changed after quote confirmation. Request a new quote.',
      };
    }
    return null;
  };

  // Multimodal text/script nodes (e.g. image -> text "Image to Prompt" or video -> text)
  // embed bounded upstream media as inline base64 OpenAI `image_url` data URLs.
  if (step.modality === 'text') {
    const mediaParts: Array<{ type: 'image_url'; image_url: { url: string } }> = [];
    for (const ref of pendingAssets.slice(0, MAX_TEXT_MULTIMODAL_ATTACHMENTS)) {
      const assetData = await services.media.readAsset!(db, order.workspaceId, canvas.projectId, ref.assetId);
      if (!assetData) {
        return {
          failure: {
            code: 'UPSTREAM_ASSET_NOT_FOUND',
            message: `Referenced asset "${ref.assetId}" was not found in project storage.`,
          },
        };
      }
      const digestFailure = verifyRefDigest(ref, assetData.bytes);
      if (digestFailure) return { failure: digestFailure };
      const maxBytes = ref.role === 'video_ref' ? MAX_TEXT_VIDEO_BYTES : MAX_TEXT_IMAGE_BYTES;
      if (assetData.bytes.byteLength > maxBytes) continue;
      const mime = sniffAttachmentMimeType(
        assetData.bytes,
        ref.role === 'video_ref' ? 'video/mp4' : assetData.contentType,
      );
      const dataUrl = `data:${mime};base64,${Buffer.from(assetData.bytes).toString('base64')}`;
      mediaParts.push({ type: 'image_url', image_url: { url: dataUrl } });
    }
    if (mediaParts.length > 0 && Array.isArray(parsed.messages) && parsed.messages.length > 0) {
      const first = parsed.messages[0] as { role?: unknown; content?: unknown } | undefined;
      if (first && typeof first === 'object') {
        const textPart = typeof first.content === 'string' ? first.content : '';
        parsed.messages = [
          {
            ...first,
            content: [
              ...(textPart ? [{ type: 'text', text: textPart }] : []),
              ...mediaParts,
            ],
          },
          ...parsed.messages.slice(1),
        ];
        bodyMutated = true;
      }
    }
    return { body: bodyMutated ? JSON.stringify(parsed) : step.body };
  }

  const uploadedImageIds: string[] = [];
  const uploadedVideoImages: Array<{ asset_id: string; role: CloudVideoImageRole; key: string }> = [];
  const uploadedVideos: Array<{ asset_id: string; role: string }> = [];

  // Respect dynamic catalog image edit limits before uploading unnecessary assets.
  const effectivePending =
    step.modality === 'image' && step.maxInputImages !== undefined
      ? (step.maxInputImages <= 0 ? [] : pendingAssets.slice(0, step.maxInputImages))
      : pendingAssets;

  // Verify every referenced asset exists and matches its confirmed digest BEFORE uploading any media.
  const verifiedAssets: Array<{
    ref: (typeof effectivePending)[number];
    assetData: { bytes: Uint8Array; contentType: string };
  }> = [];
  for (const ref of effectivePending) {
    const assetData = await services.media.readAsset!(db, order.workspaceId, canvas.projectId, ref.assetId);
    if (!assetData) {
      return {
        failure: {
          code: 'UPSTREAM_ASSET_NOT_FOUND',
          message: `Referenced asset "${ref.assetId}" was not found in project storage.`,
        },
      };
    }
    const digestFailure = verifyRefDigest(ref, assetData.bytes);
    if (digestFailure) return { failure: digestFailure };
    verifiedAssets.push({ ref, assetData });
  }

  for (const { ref, assetData } of verifiedAssets) {
    const amrAssetId = await api.uploadMedia(
      order,
      assetData.bytes,
      assetData.contentType,
      `${order.idempotency_key}:${ref.slot}:${ref.assetId}`,
    );
    if (step.modality === 'image') {
      if (ref.role !== 'video_ref') uploadedImageIds.push(amrAssetId);
    } else if (ref.role === 'video_ref') {
      uploadedVideos.push({ asset_id: amrAssetId, role: 'reference' });
    } else {
      uploadedVideoImages.push({ asset_id: amrAssetId, role: ref.role, key: ref.assetId });
    }
  }

  if (step.modality === 'image' && uploadedImageIds.length > 0) {
    parsed.images = step.maxInputImages !== undefined && step.maxInputImages > 0
      ? uploadedImageIds.slice(0, step.maxInputImages)
      : uploadedImageIds;
    bodyMutated = true;
  } else if (step.modality === 'video') {
    const reconciled = reconcileCloudVideoMediaInputs(uploadedVideoImages, uploadedVideos, {
      mode: step.mode,
      maxInputImages: step.maxInputImages,
    });
    if (reconciled.images.length > 0) {
      parsed.images = reconciled.images.map(({ asset_id, role }) => ({ asset_id, role }));
      if (reconciled.hasFrameInput) {
        delete parsed.ratio;
      }
      bodyMutated = true;
    }
    if (reconciled.videos.length > 0) {
      parsed.videos = reconciled.videos;
      bodyMutated = true;
    }
  }
  return { body: bodyMutated ? JSON.stringify(parsed) : step.body };
}

async function requeueTransientOrder(
  db: Pool,
  order: Order,
  failedTaskId: string | null,
  services: Services,
  options: { concurrencyLimit?: boolean } = {},
): Promise<{ requeued: boolean; attempts?: number; delayMs?: number }> {
  const { workspaceId: ws, job_id: job } = order;
  const outcome = await transaction(db, async (cx) => {
    const { rows: [current] } = await cx.query<{ status: string }>(
      'SELECT status FROM tv_jobs WHERE workspace_id=$1 AND job_id=$2 FOR UPDATE',
      [ws, job],
    );
    if (!current || !['queued', 'submitting', 'running'].includes(current.status)) {
      return { requeued: false as const };
    }
    const { rows: [countRow] } = await cx.query<{ attempts: number | string }>(
      'SELECT count(*)::int AS attempts FROM tv_video_orders WHERE workspace_id=$1 AND job_id=$2',
      [ws, job],
    );
    const attempts = Number(countRow?.attempts ?? 1);
    const validAttempts = Number.isFinite(attempts) && attempts > 0 ? attempts : undefined;
    if (!validAttempts || validAttempts >= MAX_TRANSIENT_ORDER_ATTEMPTS) {
      return { requeued: false as const, attempts: validAttempts };
    }
    const failed = await cx.query<{
      project_id: string;
      canvas_id: string;
      node_id: string;
      request_body_sha256: string;
      quote_id: string | null;
      execution_id: string | null;
      batch_id: string | null;
      modality: string | null;
    }>(
      `UPDATE tv_video_orders
       SET status='failed', task_id=COALESCE($2, task_id), uncertain_since=NULL
       WHERE idempotency_key=$1 AND status IN ('submitting','running','queued')
       RETURNING project_id, canvas_id, node_id, request_body_sha256, quote_id, execution_id, batch_id, modality`,
      [order.idempotency_key, failedTaskId],
    );
    const prev = failed.rows[0];
    if (!prev) return { requeued: false as const, attempts: validAttempts };
    const latest = await cx.query<{ seq: string }>(
      `SELECT COALESCE(max(order_seq), 0)::text AS seq FROM tv_video_orders
       WHERE workspace_id=$1 AND project_id=$2 AND canvas_id=$3`,
      [ws, prev.project_id, prev.canvas_id],
    );
    const nextSeq = String(BigInt(latest.rows[0]?.seq ?? order.order_seq) + 1n);
    const delayMs = options.concurrencyLimit
      ? computeConcurrencyRetryDelayMs(validAttempts)
      : computeTransientRetryDelayMs(validAttempts);
    await cx.query(
      `INSERT INTO tv_video_orders(
         workspace_id, project_id, canvas_id, node_id, job_id, order_seq,
         idempotency_key, request_body_sha256, quote_id, execution_id, batch_id, modality, status, inspect_at
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'queued',now()+$13*interval '1 ms')`,
      [
        ws,
        prev.project_id,
        prev.canvas_id,
        prev.node_id,
        job,
        nextSeq,
        orderKey(ws, job, nextSeq),
        prev.request_body_sha256,
        prev.quote_id,
        prev.execution_id,
        prev.batch_id,
        prev.modality,
        delayMs,
      ],
    );
    await cx.query(
      `UPDATE tv_jobs SET status='queued', error_code=NULL, error_message=NULL
       WHERE workspace_id=$1 AND job_id=$2`,
      [ws, job],
    );
    return { requeued: true as const, attempts: validAttempts, delayMs };
  });
  if (!outcome.requeued) return outcome;
  await releaseSlot(services, order, Boolean(failedTaskId || order.task_id),
    options.concurrencyLimit ? outcome.delayMs : undefined);
  const plan = await services.bus.load(ws, order.run_id).catch(() => null);
  await services.bus.enqueue(ws, job, outcome.delayMs, plan?._trace);
  return outcome;
}

async function finish(
  db: Pool,
  order: Order,
  state: string,
  task: string | null,
  services?: Services,
  artifact?: FinishArtifact,
  failure?: JobFailure,
  phase?: 'submit' | 'poll',
) {
  const { workspaceId: ws, job_id: job, order_seq: seq } = order;
  const modality = artifact?.modality ?? 'video';
  // Persist the provider ID before potentially slow object storage I/O. An interrupted
  // download resumes by task ID, even if the fingerprint receipt has since expired.
  if (task && state === 'succeeded' && modality !== 'text') {
    const claimed = await db.query(`UPDATE tv_video_orders SET task_id=$2,inspect_at=now()+interval '150 seconds'
      WHERE idempotency_key=$1 AND status IN ('submitting','running','queued','cancelling')
      AND (task_id IS NULL OR task_id=$2) AND inspect_at<now()+interval '120 seconds'`,
    [order.idempotency_key, task]);
    if (!claimed.rowCount) return;
    order.task_id = task;
  }
  let blob: BlobInfo | undefined;
  if (state === 'succeeded' && services && modality !== 'text' && modality !== 'editor') {
    const defaultContentType = modality === 'video'
      ? 'video/mp4'
      : modality === 'audio'
        ? 'audio/mpeg'
        : 'image/png';
    try {
      if (artifact?.bytes && services.media.saveBytes) {
        blob = await services.media.saveBytes(order, artifact.bytes, artifact.contentType ?? defaultContentType);
      } else if (artifact?.url && services.media.saveUrl) {
        blob = await services.media.saveUrl(order, artifact.url, artifact.contentType ?? defaultContentType);
      } else if (task && modality === 'video') {
        blob = await services.media.save(order, task);
      }
    } catch (transferError) {
      const isSettledTransfer = Boolean(artifact?.settled || (modality === 'video' && task && !task.startsWith('sync-')));
      const code = isSettledTransfer ? SETTLED_MEDIA_PERSIST_FAILED : 'GENERATION_PERSIST_FAILED';
      const message = isSettledTransfer
        ? 'Video generated and settled upstream, but saving to workspace failed. Retry recovery to fetch the original video without re-billing.'
        : 'Could not read or save the generation result.';
      order.pendingReconciliation = true;
      await transaction(db, async cx => {
        await cx.query(
          `UPDATE tv_jobs SET error_code=$3, error_message=$4
           WHERE workspace_id=$1 AND job_id=$2 AND status IN ('submitting','running','cancelling')`,
          [ws, job, code, message],
        );
        await cx.query(
          `UPDATE tv_video_orders
           SET task_id=COALESCE(task_id,$2), uncertain_since=COALESCE(uncertain_since,now()), inspect_at=now()+interval '30 seconds'
           WHERE idempotency_key=$1 AND status IN ('submitting','queued','running','cancelling')`,
          [order.idempotency_key, task],
        );
      });
      await releaseSlot(services, order);
      if (services.bus?.client && typeof services.bus.client.publish === 'function') {
        await publishJobSnapshots(db, services.bus.client, ws, [job]).catch(() => {});
      }
      throw new MediaTransferPersistError(code, transferError);
    }
  }
  let { code: errCode, message: errMsg } = state === 'failed'
    ? normalizeFailure(failure)
    : { code: null, message: null };
  let updatedCanvas: { projectId: string; canvasId: string } | undefined;
  const changed = await transaction(db, async cx => {
    const { rows: [current] } = await cx.query('SELECT status FROM tv_jobs WHERE workspace_id=$1 AND job_id=$2 FOR UPDATE', [ws, job]);
    if (!current || ['succeeded', 'failed', 'cancelled', 'skipped_upstream_failed'].includes(current.status)) {
      return 'already_terminal' as const;
    }
    if (order.status === 'queued' && !order.task_id && current.status !== 'queued') return false;
    const result = await cx.query(`UPDATE tv_video_orders SET status=$2, task_id=$3
      WHERE idempotency_key=$1 AND status IN ('submitting','running','queued','cancelling')
      AND (task_id IS NULL OR task_id=$3) RETURNING status`, [order.idempotency_key, state, task]);
    if (!result.rowCount) return false;
    if (state === 'succeeded') {
      if (modality === 'text' && typeof artifact?.outputText === 'string') {
        updatedCanvas = await writeTextTake(cx, ws, job, seq, artifact.outputText);
      } else {
        const takeKind = modality === 'image' ? 'image' : modality === 'audio' ? 'audio' : 'video';
        try {
          updatedCanvas = await writeTake(cx, ws, job, seq, blob, takeKind);
        } catch (error) {
          // Both inline and polled results already have a project asset at this
          // point. Replaying a paid result cannot restore a deleted node.
          if (!(error instanceof MediaTargetMissing) || !blob) throw error;
          const failed = await cx.query(
            "UPDATE tv_video_orders SET status='failed' WHERE idempotency_key=$1 AND status='succeeded'",
            [order.idempotency_key],
          );
          if (failed.rowCount !== 1) throw error;
          state = 'failed';
          errCode = 'GENERATION_PERSIST_FAILED';
          errMsg = 'Canvas node missing. Add the generated result from project assets.';
        }
      }
    } else if (state === 'failed') {
      updatedCanvas = await writeNodeFailure(cx, ws, job, errCode, errMsg, seq);
    }
    const completed = await cx.query(
      'UPDATE tv_jobs SET status=$3, error_code=$4, error_message=$5 WHERE workspace_id=$1 AND job_id=$2',
      [ws, job, state, errCode, errMsg],
    );
    if (completed.rowCount !== 1) throw new Error('Job completion target no longer exists');
    return true;
  });
  if (changed === 'already_terminal') {
    if (services) await releaseSlot(services, order);
    return;
  }
  if (changed) {
    order.status = state;
    if (
      phase === 'poll'
      && state === 'failed'
      && modality !== 'editor'
      && isContentPolicyCode(errCode)
    ) {
      services?.recordMultimodalAsyncContentPolicy?.({ modality });
    }
  }
  if (changed && services) {
    if (updatedCanvas) {
      await services.bus.client.publish(
        channel(ws) + 'proj:' + updatedCanvas.projectId,
        JSON.stringify({
          type: 'canvas:updated',
          projectId: updatedCanvas.projectId,
          canvasId: updatedCanvas.canvasId,
          timestamp: new Date().toISOString(),
        }),
      ).catch(() => {});
    }
    await releaseSlot(services, order, Boolean(order.task_id || task) || state === 'succeeded');
    await clearPreBilling429Counter(services, order);
    await advance(db, services.bus, ws, order.run_id);
  }
}

// A paid POST can have been accepted even if the connection failed. Keep its receipt
// recoverable without resubmitting. A valid task response resets the uncertainty window.
async function recordUncertainOutcome(
  db: Pool,
  order: Order,
  services: Services | undefined,
  modality: AmrMediaModality,
  failure: JobFailure,
  phase: 'submit' | 'poll' = 'poll',
  terminalFailure = failure,
) {
  // Only abandon an unacknowledged submission. A known paid task can still be recovered after an outage.
  // The order clock may include pre-submit delays. A recent POST still needs its entire grace period.
  const inPostGrace = modality === 'video' && order.receiptSubmittedAt !== undefined
    && Date.now() - order.receiptSubmittedAt < VIDEO_RECEIPT_GRACE_MS;
  const expired = !order.task_id && !inPostGrace && (order.uncertain_ms ?? 0) >= UNCERTAIN_OUTCOME_TIMEOUT_MS;
  if (modality === 'text' || order.task_id === `sync-${order.job_id}` || expired) {
    await finish(db, order, 'failed', order.task_id, services, { modality }, terminalFailure);
    return;
  }
  order.pendingReconciliation = true;
  const { code, message } = normalizeFailure(failure);
  await transaction(db, async cx => {
    await cx.query(`UPDATE tv_jobs SET error_code=$3, error_message=$4
      WHERE workspace_id=$1 AND job_id=$2 AND status IN ('submitting','running','cancelling')`,
      [order.workspaceId, order.job_id, code, message]);
    if (phase === 'submit') {
      // Leave at least one grace period on the durable clock even if the Redis receipt is lost.
      const maxPriorMs = modality === 'video' ? UNCERTAIN_OUTCOME_TIMEOUT_MS - VIDEO_RECEIPT_GRACE_MS : null;
      await cx.query(`UPDATE tv_video_orders
        SET uncertain_since=GREATEST(COALESCE(uncertain_since,now()), now()-$2*interval '1 ms'),
            inspect_at=now()+interval '10 seconds'
        WHERE idempotency_key=$1 AND status IN ('submitting','queued','running','cancelling')`,
        [order.idempotency_key, maxPriorMs]);
    } else {
      await cx.query(`UPDATE tv_video_orders SET uncertain_since=COALESCE(uncertain_since,now())
        WHERE idempotency_key=$1 AND status IN ('submitting','queued','running','cancelling')`,
        [order.idempotency_key]);
    }
  });
}

function requestFailure(error: unknown): JobFailure {
  const timeout = error instanceof Error && ['AbortError', 'TimeoutError'].includes(error.name);
  return timeout
    ? { code: 'UPSTREAM_TIMEOUT', message: 'The upstream generation request timed out.' }
    : { code: 'UPSTREAM_REQUEST_FAILED', message: 'Could not reach the upstream generation service.' };
}

function completionText(payload: Record<string, unknown>): string {
  const content = Array.isArray(payload.choices) ? payload.choices[0]?.message?.content : undefined;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content.map(part => part?.type === 'text' && typeof part.text === 'string' ? part.text : '').join('');
}

const reusedKeyFailure = {
  code: 'UPSTREAM_IDEMPOTENCY_KEY_REUSED',
  message: 'A different request already used this key. No new request was submitted. Check the original task before retrying.',
};

async function finishUnknownRequest(
  db: Pool, order: Order, services: Services | undefined, modality: AmrMediaModality, task: string | null,
) {
  // ADR 0005: an unknown submission may have been billed, even when AMR returns a task ID.
  await finish(db, order, 'failed', task, services, { modality }, {
    code: 'UPSTREAM_REQUEST_STATE_UNKNOWN',
    message: 'OpenDesign could not confirm whether this request ran, so it was not resubmitted. Inspect the original task before retrying.',
  });
}

async function persist(
  db: Pool,
  order: Order,
  response: Response,
  services: Services | undefined,
  modality: AmrMediaModality,
  phase: 'submit' | 'poll',
) {
  if (!response.ok) {
    const { rawCode, rawMessage, payload } = await parseUpstreamErrorBody(response);
    const failure = upstreamFailure(response.status, rawCode, rawMessage);
    if (phase === 'poll') {
      const upstreamErrorCode = mediaSubmissionFailure(rawCode ?? rawMessage)?.failureCode ?? failure.code;
      services?.logMultimodalFailure?.({
        event: 'multimodal_upstream_failure',
        modality,
        failureCode: mapStatusToFailureCode(response.status, upstreamErrorCode),
        upstreamErrorCode,
        httpStatus: response.status,
        jobId: order.job_id,
        workspaceId: order.workspaceId,
        phase: 'poll',
      });
    }
    if (response.status === 409) {
      const code = failure.code.trim().toLowerCase();
      const task = order.task_id ?? responseTaskId(payload);
      if (code === 'request_state_unknown' || payload?.error === 'request_state_unknown') {
        return finishUnknownRequest(db, order, services, modality, task);
      }
      if (code === 'idempotency_key_reused') {
        // A different fingerprint owns the original result. Keep its ID for read-only inspection.
        return finish(db, order, 'failed', task, services, { modality }, reusedKeyFailure);
      }
      if (code === 'request_in_progress' || code === 'output_recovery_pending') {
        if (task && !order.task_id && modality !== 'text') return trackTask(db, order, services, task, 'running');
        return recordUncertainOutcome(db, order, services, modality, failure, phase, {
          code: 'GENERATION_RESULT_UNCONFIRMED', message: 'The original request is still pending. Check it before retrying.',
        });
      }
    }
    // Initial submission 4xx rejections (except 404/408/409/429) are guaranteed non-billed permanent failures.
    // On task polling with a known task_id, keep auth/throttle/timeout (401/403/408/429) recoverable,
    // but fail terminal 4xx responses (e.g. 400/404/410/422) so the job does not spin holding a slot forever.
    const terminalSubmit4xx = phase === 'submit'
      && response.status >= 400 && response.status < 500
      && ![404, 408, 409, 429].includes(response.status);
    const terminalPoll4xx = phase === 'poll'
      && Boolean(order.task_id)
      && response.status >= 400 && response.status < 500
      && ![401, 403, 408, 429].includes(response.status);
    const unconfirmed = { code: 'GENERATION_RESULT_UNCONFIRMED', message: failure.message };
    // A fallback fingerprint can miss a paid request with runtime media. Count only explicit
    // misses for the actual POST. The persisted poll marker survives worker handoffs and is
    // overwritten by any other outcome. Never replay the POST or rotate the key here.
    if (phase === 'poll' && modality === 'video' && !order.task_id && order.receiptSubmittedAt !== undefined
      && response.status === 404 && rawCode === 'video_submission_not_found' && payload
      && !responseTaskId(payload) && !hasConflictingReceiptEvidence(payload)) {
      if (order.prior_error_code === VIDEO_RECEIPT_MISS && (order.uncertain_ms ?? 0) >= VIDEO_RECEIPT_GRACE_MS
        && Date.now() - order.receiptSubmittedAt >= VIDEO_RECEIPT_GRACE_MS) {
        return finish(db, order, 'failed', null, services, { modality }, {
          code: rawCode, message: 'Video submission not found. Check the original request before a manual retry.',
        }, phase);
      }
      return recordUncertainOutcome(db, order, services, modality, {
        code: VIDEO_RECEIPT_MISS, message: 'Waiting for the original video submission receipt.',
      }, phase, unconfirmed);
    }
    if (terminalSubmit4xx || terminalPoll4xx) {
      await finish(db, order, 'failed', order.task_id, services, { modality }, terminalSubmit4xx ? failure : unconfirmed, phase);
      return;
    }
    // Reserve the streak marker for a validated receipt poll, even if upstream echoes it.
    const pending = failure.code.trim() === VIDEO_RECEIPT_MISS ? unconfirmed : failure;
    await recordUncertainOutcome(db, order, services, modality, pending, phase, unconfirmed);
    return;
  }
  const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
  // Sync binary audio response (e.g. /v1/media/audio/speech returning audio/mpeg directly).
  if (modality === 'audio' && (contentType.startsWith('audio/') || contentType.includes('octet-stream'))) {
    const buf = new Uint8Array(await response.arrayBuffer());
    await finish(db, order, 'succeeded', order.task_id ?? `sync-${order.job_id}`, services, {
      modality: 'audio',
      bytes: buf,
      contentType: contentType.split(';')[0] || 'audio/mpeg',
    });
    return;
  }

  let payload: Record<string, unknown>;
  try {
    payload = await response.json();
  } catch (error) {
    await recordUncertainOutcome(db, order, services, modality, error instanceof SyntaxError
      ? { code: 'INVALID_UPSTREAM_RESPONSE', message: 'Generation returned invalid JSON.' }
      : requestFailure(error));
    return;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    await recordUncertainOutcome(db, order, services, modality, {
      code: 'INVALID_UPSTREAM_RESPONSE', message: 'Generation returned an invalid response.',
    });
    return;
  }

  // Sync text/chat completion response.
  if (modality === 'text') {
    const outputText = completionText(payload);
    if (!outputText.trim()) {
      await finish(db, order, 'failed', order.task_id, services, { modality }, {
        code: 'EMPTY_TEXT_COMPLETION', message: 'The chat completion contained no text in its first choice.',
      });
      return;
    }
    await finish(db, order, 'succeeded', typeof payload.id === 'string' ? payload.id : `chat-${order.job_id}`, services, {
      modality: 'text',
      outputText,
    });
    return;
  }

  const returnedId = typeof payload.task_id === 'string' ? payload.task_id.trim() : '';
  const mismatched = order.task_id && returnedId && returnedId !== order.task_id;
  if (typeof payload.phase === 'string' && payload.phase.trim().toLowerCase() === 'needs_reconciliation') {
    // A conflicting ID must never replace the order's binding or keep an ambiguous task polling.
    if (mismatched) {
      return finish(db, order, 'failed', order.task_id, services, { modality }, {
        code: 'UPSTREAM_REQUEST_STATE_UNKNOWN',
        message: 'The task ID did not match the original request. It was not resubmitted. Inspect the original task before retrying.',
      });
    }
    return finishUnknownRequest(db, order, services, modality, order.task_id ?? responseTaskId(payload));
  }
  if (mismatched) {
    return recordUncertainOutcome(db, order, services, modality, {
      code: 'INVALID_UPSTREAM_TASK', message: 'Generation returned a mismatched task ID.',
    });
  }

  const assets = Array.isArray(payload.assets)
    ? (payload.assets as Array<{ url?: string; content_type?: string }>)
    : Array.isArray(payload.data)
      ? (payload.data as Array<{ url?: string; b64_json?: string; content_type?: string }>)
      : [];
  const firstAsset = assets[0] as { url?: string; b64_json?: string; content_type?: string } | undefined;

  // Immediate sync image/audio asset response without async task_id.
  if (!payload.task_id && !order.task_id && firstAsset && (typeof firstAsset.url === 'string' || typeof firstAsset.b64_json === 'string')) {
    const bytes = typeof firstAsset.b64_json === 'string' ? Uint8Array.from(Buffer.from(firstAsset.b64_json, 'base64')) : undefined;
    await finish(db, order, 'succeeded', `sync-${order.job_id}`, services, {
      modality,
      ...(typeof firstAsset.url === 'string' ? { url: firstAsset.url } : {}),
      ...(bytes ? { bytes } : {}),
      ...(typeof firstAsset.content_type === 'string' ? { contentType: firstAsset.content_type } : {}),
    });
    return;
  }

  // String errors are also used as messages. Keep them out of the retry decision.
  const submissionCode = mediaSubmissionFailure(payload.error)?.failureCode;
  const id = returnedId || order.task_id;
  const status = typeof payload.status === 'string' ? payload.status.trim().toLowerCase() : undefined;
  const state = status === 'expired' ? 'failed' : status === 'canceled' ? 'cancelled' : status ?? 'queued';
  if (!id && (state === 'failed' || payload.error)) {
    const failure = extractPayloadFailure(payload, status ?? 'failed');
    const isConcurrencyLimit = isConcurrencyLimitCode(failure.code);
    const requeueOutcome = services && isTransientProviderFailure(failure)
      ? await requeueTransientOrder(db, order, null, services, { concurrencyLimit: isConcurrencyLimit })
      : { requeued: false };
    if (phase === 'poll') {
      services?.logMultimodalFailure?.({
        event: 'multimodal_upstream_failure',
        modality,
        failureCode: submissionCode ?? normalizeFailureCode(failure.code),
        upstreamErrorCode: submissionCode ?? failure.code,
        httpStatus: response.status,
        jobId: order.job_id,
        attempt: requeueOutcome.attempts,
        workspaceId: order.workspaceId,
        phase: 'poll',
        action: requeueOutcome.requeued ? 'requeue' : 'fail',
        retryDelayMs: requeueOutcome.requeued ? requeueOutcome.delayMs : undefined,
      });
    }
    if (requeueOutcome.requeued) {
      return;
    }
    await finish(db, order, 'failed', null, services, { modality }, failure, phase);
    return;
  }
  if (!id || id === '.' || id === '..') {
    await recordUncertainOutcome(db, order, services, modality, {
      code: 'INVALID_UPSTREAM_TASK', message: 'Generation returned a missing or mismatched task ID.',
    }, modality === 'video' ? phase : 'poll');
    return;
  }
  if (['succeeded', 'failed', 'cancelled'].includes(state)) {
    const artifact: FinishArtifact = {
      modality,
      ...(typeof firstAsset?.url === 'string' ? { url: firstAsset.url } : {}),
      ...(typeof firstAsset?.b64_json === 'string' ? { bytes: Uint8Array.from(Buffer.from(firstAsset.b64_json, 'base64')) } : {}),
      ...(typeof firstAsset?.content_type === 'string' ? { contentType: firstAsset.content_type } : {}),
      ...(state === 'succeeded' && (isUpstreamSettledPayload(payload) || (modality === 'video' && !id.startsWith('sync-')))
        ? { settled: true }
        : {}),
    };
    const failure = state === 'failed' ? extractPayloadFailure(payload, status ?? state) : undefined;
    if (state === 'failed') {
      const isConcurrencyLimit = isConcurrencyLimitCode(failure?.code);
      const requeueOutcome = services && isTransientProviderFailure(failure)
        ? await requeueTransientOrder(db, order, id, services, { concurrencyLimit: isConcurrencyLimit })
        : { requeued: false };
      if (phase === 'poll' && failure) {
        services?.logMultimodalFailure?.({
          event: 'multimodal_upstream_failure',
          modality,
          failureCode: submissionCode ?? normalizeFailureCode(failure.code),
          upstreamErrorCode: submissionCode ?? failure.code,
          httpStatus: response.status,
          jobId: order.job_id,
          attempt: requeueOutcome.attempts,
          workspaceId: order.workspaceId,
          phase: 'poll',
          action: requeueOutcome.requeued ? 'requeue' : 'fail',
          retryDelayMs: requeueOutcome.requeued ? requeueOutcome.delayMs : undefined,
        });
      }
      if (requeueOutcome.requeued) {
        return;
      }
    }
    await finish(db, order, state, id, services, artifact, failure, phase);
    return;
  }
  if (!['queued', 'running', 'pending', 'processing', 'submitted'].includes(state)) {
    await recordUncertainOutcome(db, order, services, modality, {
      code: 'INVALID_UPSTREAM_STATUS', message: 'Generation returned an unknown task status.',
    });
    return;
  }
  const normalizedState = state === 'queued' || state === 'pending' || state === 'submitted' ? 'queued' : 'running';

  // Watchdog: prevent an upstream async media task that never reaches a terminal state
  // from pinning a workspace concurrency slot and showing 1% indefinitely (OPEND-8354).
  if (
    phase === 'poll'
    && typeof order.run_age_ms === 'number'
    && Number.isFinite(order.run_age_ms)
    && order.run_age_ms >= resolveMaxAsyncTaskRuntimeMs()
  ) {
    const cancelling = order.status === 'cancelling';
    let cancelled = cancelling && modality !== 'video';
    if (services && modality === 'video' && !(cancelling && order.task_id)) {
      const outcome = await services.media.cancel(order, id);
      cancelled = cancelling && outcome === 'cancelled';
    }
    await finish(
      db,
      order,
      cancelled ? 'cancelled' : 'failed',
      id,
      services,
      { modality },
      {
        code: 'UPSTREAM_TASK_TIMEOUT',
        message: 'The upstream media provider did not finish the task within the allowed time.',
      },
    );
    return;
  }

  await trackTask(db, order, services, id, normalizedState);
}

async function trackTask(db: Pool, order: Order, services: Services | undefined, id: string, normalizedState: 'queued' | 'running') {
  // Keep a late task ID even if cancel raced the POST. Never revive a cancelled job.
  await db.query(`WITH locked AS (
    SELECT j.workspace_id, j.job_id FROM tv_jobs j JOIN tv_video_orders o USING (workspace_id,job_id)
    WHERE o.idempotency_key=$1 FOR UPDATE OF j
  ), changed AS (
    UPDATE tv_video_orders o SET task_id=$2, status=CASE WHEN o.status='cancelling' THEN o.status ELSE $3 END,
      uncertain_since=NULL, inspect_at=now()+interval '2.5 seconds'
    FROM locked l WHERE o.workspace_id=l.workspace_id AND o.job_id=l.job_id AND o.idempotency_key=$1
      AND (o.status=$4 OR o.status='cancelling') AND (o.task_id IS NULL OR o.task_id=$2)
    RETURNING o.workspace_id,o.job_id
  )
  UPDATE tv_jobs j SET status='running', error_code=NULL, error_message=NULL FROM changed c
    WHERE j.workspace_id=c.workspace_id AND j.job_id=c.job_id
      AND (j.status='submitting' OR (j.status='running' AND j.error_code IS NOT NULL))`,
    [order.idempotency_key, id, normalizedState, order.status]);
  if (services && !order.task_id) await advance(db, services.bus, order.workspaceId, order.run_id);
}

async function persistResponse(
  db: Pool,
  order: Order,
  response: Response,
  services: Services | undefined,
  modality: AmrMediaModality,
  phase: 'submit' | 'poll',
) {
  try {
    await persist(db, order, response, services, modality, phase);
  } catch (error) {
    // A post-commit notification error must never change an already committed result.
    if (['succeeded', 'failed', 'cancelled'].includes(order.status)) throw error;
    if (error instanceof MediaTransferPersistError) throw error;
    await recordUncertainOutcome(db, order, services, modality, {
      code: 'GENERATION_PERSIST_FAILED', message: 'Could not read or save the generation result.',
    });
    throw error;
  }
}

function parseRetryAfterSeconds(header: string | null): number {
  if (!header) return 30;
  const parsed = Number(header);
  if (Number.isFinite(parsed) && parsed > 0) return Math.min(300, Math.max(5, Math.ceil(parsed)));
  const dateMs = Date.parse(header);
  if (Number.isFinite(dateMs)) {
    const delta = Math.ceil((dateMs - Date.now()) / 1000);
    if (delta > 0) return Math.min(300, Math.max(5, delta));
  }
  return 30;
}

export interface Submission extends Ticket {
  orderSeq: string;
  body: string;
  batchId?: string;
  quoteId?: string;
  executionId?: string;
  authUserId?: string;
  retryReason?: 'user_confirmed_regenerate';
}

export interface SubmitOutcome {
  jobId: string;
  submitted: boolean;
  deduplicated?: boolean;
  rejected?: 'quote_invalid' | 'membership_revoked' | 'upstream_rejected';
  retryAfterSec?: number;
}

async function send(
  db: Pool,
  api: Amr,
  order: Order,
  body: string,
  services?: Services,
  modality: AmrMediaModality = 'video',
  preserveQuote = false,
  quoteCapabilities?: Step['quoteCapabilities'],
): Promise<number | SubmitOutcome | undefined> {
  await saveReceiptRef(services, order, order.idempotency_key, body);
  // Tag only an ambiguous POST, after any pre-billing adaptation. The order clock may
  // include time spent waiting for capacity or uploading assets before this attempt.
  let submitted = { key: order.idempotency_key, body, at: Date.now() };
  const rememberVideoPost = async () => {
    if (modality === 'video') await saveReceiptRef(services, order, submitted.key, submitted.body, submitted.at);
  };
  let response: Response;
  try {
    response = await api.submit(order, order.idempotency_key, body, modality, {
      jobId: order.job_id,
      attempt: 1,
      defer429Log: Boolean(services),
    });
  } catch (error) {
    await rememberVideoPost();
    await recordUncertainOutcome(db, order, services, modality, requestFailure(error), 'submit');
    if (!services) throw error;
    return;
  }
  // Both queued dispatch and submitVideo load the persisted order. Never change
  // confirmed inputs or rotate the submission key after a pre-billing rejection.
  if (response.status === 400 && (order.quote_id || order.execution_id)) {
    const { rawCode, rawMessage } = await parseUpstreamErrorBody(response);
    const editing = modality === 'image' && isImageEdit(body);
    const failure = confirmedSpecFailure(rawCode, rawMessage, quoteCapabilities, editing)
      ?? upstreamFailure(response.status, rawCode, rawMessage);
    await finish(db, order, 'failed', null, services, { modality }, failure, 'submit');
    return { jobId: order.job_id, submitted: false, rejected: 'upstream_rejected' };
  }
  // Retain one compatibility retry for legacy orders without a quote or protected portraits.
  if (!preserveQuote && (modality === 'image' || modality === 'video' || modality === 'text') && response.status === 400) {
    let rawMessage = '';
    try {
      const parsed = await parseUpstreamErrorBody(response.clone());
      rawMessage = parsed.rawMessage;
    } catch {
      // Ignore clone read issues and let normal persistResponse surface the original error.
    }
    const adaptedBody = modality === 'text'
      ? (/image_url|multimodal|vision|image|video|content/i.test(rawMessage) ? stripChatMultimodalParts(body) : null)
      : rawMessage
        ? modality === 'image'
          ? adaptImageBodyFromAmrProfileError(body, rawMessage)
          : adaptVideoBodyFromAmrError(body, rawMessage)
        : null;
    if (adaptedBody) {
      await response.body?.cancel().catch(() => {});
      const suffix = modality === 'image' ? 'profile-adapt' : modality === 'video' ? 'video-adapt' : 'text-fallback';
      const adaptedKey = `${order.idempotency_key}:${suffix}`;
      await saveReceiptRef(services, order, adaptedKey, adaptedBody);
      submitted = { key: adaptedKey, body: adaptedBody, at: Date.now() };
      try {
        response = await api.submit(order, adaptedKey, adaptedBody, modality, {
          jobId: order.job_id,
          attempt: 2,
          defer429Log: Boolean(services),
        });
      } catch (error) {
        await rememberVideoPost();
        await recordUncertainOutcome(db, order, services, modality, requestFailure(error), 'submit');
        if (!services) throw error;
        return;
      }
    }
  }
  if (response.status === 429) {
    const retry = response.headers.get('retry-after');
    if (services) {
      const failure = await extractAmrError(response);
      const code = failure.code.trim().toLowerCase();
      const isPermanent429 = PERMANENT_429_CODES.has(code);
      const isConcurrencyLimit = isConcurrencyLimitCode(code);
      const failureCode = mapStatusToFailureCode(429, failure.code);
      // Support bounded pre-billing concurrency/rate-limit backoff across all modalities (OPEND-8353),
      // while failing cleanly once retries or the 5-minute window are exhausted so jobs never hang forever.
      const isRetryable429 = !isPermanent429 && (PRE_BILLING_429_CODES.has(code) || !order.task_id);
      if (!isRetryable429) {
        services.logMultimodalFailure?.({
          event: 'multimodal_upstream_failure',
          modality,
          failureCode,
          upstreamErrorCode: failure.code,
          httpStatus: 429,
          jobId: order.job_id,
          attempt: 1,
          workspaceId: order.workspaceId,
          phase: 'submit',
          action: 'fail',
        });
        await clearPreBilling429Counter(services, order);
        await finish(db, order, 'failed', order.task_id, services, { modality }, failure);
        return undefined;
      }
      const attempts = await recordPreBilling429Attempt(services, order);
      const firstAttemptMs = order.uncertain_since ? new Date(order.uncertain_since).getTime() : NaN;
      const elapsedMs = Number.isFinite(firstAttemptMs) ? Math.max(0, Date.now() - firstAttemptMs) : 0;
      if (attempts >= MAX_PRE_BILLING_429_ATTEMPTS || elapsedMs >= MAX_PRE_BILLING_429_WINDOW_MS) {
        services.logMultimodalFailure?.({
          event: 'multimodal_upstream_failure',
          modality,
          failureCode,
          upstreamErrorCode: failure.code,
          httpStatus: 429,
          jobId: order.job_id,
          attempt: attempts,
          workspaceId: order.workspaceId,
          phase: 'submit',
          action: 'fail',
        });
        await clearPreBilling429Counter(services, order);
        await finish(db, order, 'failed', null, services, { modality }, failure);
        return undefined;
      }
      const trimmedRetry = retry?.trim() ?? '';
      const parsedHeaderSeconds = trimmedRetry
        ? (Number(trimmedRetry) || (Date.parse(trimmedRetry) - Date.now()) / 1000)
        : Number.NaN;
      const delay = Number.isFinite(parsedHeaderSeconds) && parsedHeaderSeconds > 0
        ? Math.min(MAX_PRE_BILLING_429_WINDOW_MS, Math.max(1500, Math.ceil(parsedHeaderSeconds * 1000)))
        : isConcurrencyLimit
          ? computeConcurrencyRetryDelayMs(attempts)
          : Math.min(35_000, Math.max(1500, computeTransientRetryDelayMs(attempts)));
      services.logMultimodalFailure?.({
        event: 'multimodal_upstream_failure',
        modality,
        failureCode,
        upstreamErrorCode: failure.code,
        httpStatus: 429,
        jobId: order.job_id,
        attempt: attempts,
        workspaceId: order.workspaceId,
        phase: 'submit',
        action: 'requeue',
        retryDelayMs: delay,
      });
      const { workspaceId: ws, job_id: job } = order;
      const next = await transaction(db, async cx => {
        const { rows: [row] } = await cx.query(`UPDATE tv_jobs SET status=CASE WHEN status='cancelling'
          THEN 'cancelled' ELSE 'queued' END WHERE workspace_id=$1 AND job_id=$2
          AND status IN ('submitting','cancelling') RETURNING status`, [ws, job]);
        if (row) await cx.query(`UPDATE tv_video_orders SET status=$2,inspect_at=now()+$3*interval '1 ms'
          WHERE idempotency_key=$1`, [order.idempotency_key, row.status, delay]);
        return row?.status;
      });
      if (next === 'cancelled') {
        await releaseSlot(services, order);
        await clearPreBilling429Counter(services, order);
        await advance(db, services.bus, ws, order.run_id);
        return undefined;
      }
      await releaseSlot(services, order, false, isConcurrencyLimit ? delay : undefined);
      if (next === 'queued') return delay;
      return undefined;
    }
    const retryAfterSec = parseRetryAfterSeconds(retry);
    await response.body?.cancel();
    await transaction(db, async cx => {
      await cx.query(
        `UPDATE tv_video_orders SET status='failed' WHERE idempotency_key=$1 AND status='submitting'`,
        [order.idempotency_key],
      );
      await cx.query(
        `UPDATE tv_jobs SET status='queued' WHERE workspace_id=$1 AND job_id=$2 AND status='submitting'`,
        [order.workspaceId, order.job_id],
      );
    });
    return { jobId: order.job_id, submitted: false, retryAfterSec };
  }
  await persistResponse(db, order, response, services, modality, 'submit');
  if (order.pendingReconciliation) await rememberVideoPost();
  if (services) return;
  if (order.status === 'failed') return { jobId: order.job_id, submitted: false, rejected: 'upstream_rejected' };
  if (order.pendingReconciliation) throw new Error('Upstream media submission could not be confirmed');
  return { jobId: order.job_id, submitted: true };
}

// Low-level submission for previously persisted jobs. BullMQ tickets always use dispatch below.
export async function submitVideo(db: Pool, api: Amr, input: Submission): Promise<SubmitOutcome> {
  const { workspaceId: ws, jobId, orderSeq, body, batchId, quoteId, executionId, authUserId, retryReason } = input;
  const bodySha = digest(body);

  if (executionId || quoteId) {
    const quoteRes = await db.query<{
      auth_user_id: string | null;
      input_fingerprint: string | null;
      member_id: string;
    }>(
      `SELECT auth_user_id, input_fingerprint, member_id FROM tv_quote_confirmations
       WHERE workspace_id = $1
         AND ($2::text IS NULL OR execution_id = $2)
         AND ($3::text IS NULL OR quote_id = $3)
         AND revoked_at IS NULL AND expires_at > now()`,
      [ws, executionId ?? null, quoteId ?? null],
    );
    const quote = quoteRes.rows[0];
    if (!quote || (quote.input_fingerprint && quote.input_fingerprint !== bodySha)) {
      await db.query(
        `UPDATE tv_jobs SET status = 'failed', error_code = 'QUOTE_INVALID', error_message = 'Quote confirmation invalid or expired'
         WHERE workspace_id = $1 AND job_id = $2 AND status IN ('queued','submitting')`,
        [ws, jobId],
      );
      return { jobId, submitted: false, rejected: 'quote_invalid' };
    }
    const verifyUser = authUserId ?? quote.auth_user_id;
    if (verifyUser) {
      const liveActor = await api.membership(verifyUser, ws);
      if (!liveActor || !liveActor.writable || liveActor.memberId !== quote.member_id) {
        await db.query(
          `UPDATE tv_jobs SET status = 'failed', error_code = 'MEMBERSHIP_REVOKED', error_message = 'Workspace membership revoked or read-only'
           WHERE workspace_id = $1 AND job_id = $2 AND status IN ('queued','submitting')`,
          [ws, jobId],
        );
        return { jobId, submitted: false, rejected: 'membership_revoked' };
      }
    }
  } else if (authUserId) {
    const liveActor = await api.membership(authUserId, ws);
    if (!liveActor || !liveActor.writable) {
      await db.query(
        `UPDATE tv_jobs SET status = 'failed', error_code = 'MEMBERSHIP_REVOKED', error_message = 'Workspace membership revoked or read-only'
         WHERE workspace_id = $1 AND job_id = $2 AND status IN ('queued','submitting')`,
        [ws, jobId],
      );
      return { jobId, submitted: false, rejected: 'membership_revoked' };
    }
  }

  const key = orderKey(ws, jobId, orderSeq);
  const order = await transaction(db, async cx => {
    const result = await cx.query(`SELECT 1 FROM tv_jobs
      WHERE workspace_id=$1 AND job_id=$2 AND status IN ('queued','submitting') FOR UPDATE`, [ws, jobId]);
    if (!result.rowCount) return;
    const { rows } = await cx.query<Order>(`WITH inserted AS (
      INSERT INTO tv_video_orders(
        workspace_id, job_id, project_id, canvas_id, node_id, order_seq,
        idempotency_key, request_body_sha256, batch_id, quote_id, execution_id, retry_reason
      )
      SELECT j.workspace_id, j.job_id, r.project_id, r.canvas_id, j.node_id, $3,
             $4, $5, $6, $7, $8, $9
      FROM tv_jobs j
      JOIN tv_dag_runs r ON r.workspace_id = j.workspace_id AND r.run_id = j.run_id
      WHERE j.workspace_id=$1 AND j.job_id=$2
      ON CONFLICT DO NOTHING RETURNING *
    ) SELECT ${columns} FROM inserted o JOIN tv_jobs j USING (workspace_id,job_id)`,
    [ws, jobId, orderSeq, key, bodySha, batchId ?? null, quoteId ?? null, executionId ?? null, retryReason ?? null]);
    if (rows.length) await cx.query("UPDATE tv_jobs SET status='submitting' WHERE workspace_id=$1 AND job_id=$2", [ws, jobId]);
    return rows[0];
  });
  if (!order) return { jobId, submitted: false, deduplicated: true };
  const outcome = await send(db, api, order, body);
  return (outcome && typeof outcome === 'object') ? outcome : { jobId, submitted: true };
}

async function dispatchEditorStitch(
  db: Pool,
  services: Services,
  order: Order,
  step: Step,
  actor?: { appUserId?: string; workspaceType?: 'personal' | 'team' },
): Promise<void> {
  const { workspaceId: ws, job_id: jobId } = order;
  const canvas = await loadCanvasGraph(db, ws, order);
  if (!canvas) {
    await finish(db, order, 'failed', null, services, { modality: 'editor' }, {
      code: 'EDITOR_CANVAS_NOT_FOUND',
      message: 'Canvas not found when preparing final editor stitch.',
    });
    return;
  }
  const editorInputs = step.editorInputs ?? { videoNodeIds: [], audioNodeIds: [] };
  const editorNodeId = order.node_id ?? step.nodeId;
  const editorNodeData = editorNodeId ? canvas.nodes.get(editorNodeId) : undefined;
  const editorTimeline =
    editorNodeData?.editorTimeline && typeof editorNodeData.editorTimeline === 'object'
      ? (editorNodeData.editorTimeline as Record<string, unknown>)
      : undefined;
  const hasExplicitTimelineClips = Array.isArray(editorTimeline?.clips) && editorTimeline.clips.length > 0;
  const allCanvasNodes = [...canvas.nodeMeta.values()];
  const resolvedPlan = buildResolvedStitchPlan({
    nodes: allCanvasNodes,
    edges: [
      ...editorInputs.videoNodeIds.map(source => ({ source, target: editorNodeId })),
      ...editorInputs.audioNodeIds.map(source => ({ source, target: editorNodeId })),
    ],
    ...(canvas.nodePositions ? { nodePositions: canvas.nodePositions } : {}),
    nodeId: editorNodeId,
    ...(hasExplicitTimelineClips ? { timeline: editorTimeline } : {}),
    ...(editorInputs.subtitles?.length ? { subtitles: editorInputs.subtitles } : {}),
  });

  const fallbackClips: string[] = [];
  const missingVideoIds: string[] = [];
  if (!hasExplicitTimelineClips) {
    for (const vidNodeId of editorInputs.videoNodeIds) {
      const resolved = resolveNodeOutputAssetId(canvas.nodes.get(vidNodeId));
      if (resolved) fallbackClips.push(resolved.assetId);
      else missingVideoIds.push(vidNodeId);
    }
  }
  const fallbackAudio: string[] = [];
  const missingAudioIds: string[] = [];
  if (!hasExplicitTimelineClips) {
    for (const audNodeId of editorInputs.audioNodeIds) {
      const resolved = resolveNodeOutputAssetId(canvas.nodes.get(audNodeId));
      if (resolved) fallbackAudio.push(resolved.assetId);
      else missingAudioIds.push(audNodeId);
    }
  }
  const clips: string[] = hasExplicitTimelineClips
    ? [...resolvedPlan.clips]
    : (resolvedPlan.clips.length > 0 ? [...resolvedPlan.clips] : fallbackClips);
  const audio: string[] = hasExplicitTimelineClips
    ? [...resolvedPlan.audio]
    : (resolvedPlan.audio.length > 0 ? [...resolvedPlan.audio] : fallbackAudio);
  if (missingVideoIds.length > 0 || missingAudioIds.length > 0) {
    const missing = [...missingVideoIds, ...missingAudioIds];
    await finish(db, order, 'failed', null, services, { modality: 'editor' }, {
      code: 'EDITOR_MISSING_UPSTREAM_MEDIA',
      message: `Wired upstream media asset(s) missing for final stitch: ${missing.join(', ')}`,
    });
    return;
  }
  if (clips.length === 0) {
    await finish(db, order, 'failed', null, services, { modality: 'editor' }, {
      code: 'EDITOR_NO_VIDEO_CLIPS',
      message: 'No upstream video clips are available for final stitch.',
    });
    return;
  }
  if (typeof services.bus.enqueueMedia !== 'function') {
    await finish(db, order, 'failed', null, services, { modality: 'editor' }, {
      code: 'MEDIA_WORKER_UNAVAILABLE',
      message: 'Cloud media stitch queue is not configured.',
    });
    return;
  }
  const mediaTaskId = `media:${jobId}`;
  await transaction(db, async cx => {
    await cx.query(
      `UPDATE tv_video_orders SET status='running', task_id=$2, inspect_at=now()+interval '3 minutes'
       WHERE idempotency_key=$1`,
      [order.idempotency_key, mediaTaskId],
    );
    // Keep tv_jobs in 'queued' so tv-worker-media's claim() transitions it cleanly to 'running'.
    await cx.query(
      `UPDATE tv_jobs SET status='queued' WHERE workspace_id=$1 AND job_id=$2 AND status='submitting'`,
      [ws, jobId],
    );
  });
  await releaseSlot(services, order);
  try {
    await services.bus.enqueueMedia({
      kind: 'stitch',
      workspaceId: ws,
      projectId: canvas.projectId,
      jobId,
      canvasId: canvas.canvasId,
      ...(actor?.appUserId ? { actorAppUserId: actor.appUserId } : {}),
      ...(actor?.workspaceType ? { actorWorkspaceType: actor.workspaceType } : {}),
      nodeId: order.node_id,
      runId: order.run_id,
      orderSeq: order.order_seq,
      writeToCanvas: true,
      clips,
      ...(resolvedPlan.clipConfigs.length > 0 ? { clipConfigs: resolvedPlan.clipConfigs } : {}),
      audio,
      ...(resolvedPlan.audioTracks.length > 0 ? { audioTracks: resolvedPlan.audioTracks } : {}),
      subtitles: resolvedPlan.subtitles.length > 0 ? resolvedPlan.subtitles : (editorInputs.subtitles ?? []),
      ...(Object.keys(resolvedPlan.packaging).length > 0 ? { packaging: resolvedPlan.packaging } : {}),
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed to enqueue media stitch job';
    await finish(db, order, 'failed', mediaTaskId, services, { modality: 'editor' }, {
      code: 'MEDIA_STITCH_ENQUEUE_FAILED',
      message: msg,
    });
  }
}

export async function dispatch(db: Pool, api: Amr, services: Services, ticket: Ticket) {
  const { bus } = services;
  const { workspaceId: ws, jobId } = ticket;
  const { rows: [order] } = await db.query<Order & { node_id: string; wait: number }>(`
    SELECT ${columns}, j.node_id, extract(epoch from (o.inspect_at-now()))*1000 AS wait
    FROM tv_video_orders o JOIN tv_jobs j USING (workspace_id,job_id)
    WHERE o.workspace_id=$1 AND o.job_id=$2 AND j.status='queued' AND o.status='queued' AND o.task_id IS NULL`,
    [ws, jobId]);
  if (!order) return;
  if (order.wait > 0) return Math.ceil(order.wait);
  const plan = await bus.load(ws, order.run_id);
  const step = plan?.steps.find(s => s.nodeId === order.node_id);
  if (!plan || !step || digest(step.body) !== order.request_body_sha256) {
    await finish(db, order, 'failed', null, services, undefined, {
      code: 'INVALID_GENERATION_PLAN', message: 'The generation plan is missing or does not match the staged order.',
    });
    return;
  }
  if (step.parents.length > 0) {
    const parents = await db.query(`SELECT 1 FROM tv_jobs WHERE workspace_id=$1 AND run_id=$2
      AND node_id=ANY($3) GROUP BY node_id
      HAVING bool_or(status='succeeded')
        AND NOT bool_or(status IN ('queued','submitting','running','cancelling'))`,
      [ws, order.run_id, step.parents]);
    if (parents.rowCount !== step.parents.length) return;
  }

  // Reserve a workspace concurrency slot BEFORE calling AMR identity/upload/submit (OPEND-8353).
  // Jobs beyond the slot limit or active per-workspace concurrency cooldown cleanly yield back
  // to BullMQ delayed queue without stampeding AMR.
  const stepModality = step.modality ?? 'video';
  if (typeof bus.acquireSlot === 'function') {
    const acquired = await bus.acquireSlot(ws, jobId, stepModality, order.idempotency_key);
    if (!acquired.acquired) return acquired.retryAfterMs;
  } else if (!await bus.reserve(ws, jobId, stepModality, order.idempotency_key)) {
    return 2500;
  }

  return withSlotHeartbeat(services, order, stepModality,
    () => dispatchReserved(db, api, services, order, plan, step));
}

async function dispatchReserved(
  db: Pool, api: Amr, services: Services, order: Order & { wait: number }, plan: StoredPlan, step: Step,
) {
  const { workspaceId: ws, job_id: jobId } = order;
  let actor: Awaited<ReturnType<Amr['membership']>> | null = null;
  let session: { auth_user_id: string; app_user_id: string } | undefined;
  try {
    const res = await db.query<{ auth_user_id: string; app_user_id: string }>(
      `SELECT auth_user_id,app_user_id FROM tv_auth_sessions
       WHERE session_sha256=$1 AND workspace_id=$2 AND revoked_at IS NULL AND expires_at>now()`,
      [plan.sessionHash, ws],
    );
    session = res.rows[0];
    actor = session ? await api.membership(session.auth_user_id, ws) : null;
  } catch (err) {
    // Transient AMR identity 429/5xx or network timeout must back off and retry, never kill the DAG.
    await releaseSlot(services, order);
    if (err instanceof TransientAmrError || (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError' || err.name === 'TypeError'))) {
      return 2500;
    }
    throw err;
  }

  if (!session || !actor?.writable || actor.memberId !== order.memberId || actor.appUserId !== session.app_user_id ||
      actor.role !== order.role || actor.workspaceId !== ws) {
    await finish(db, order, 'failed', null, services, { modality: step.modality }, {
      code: !session ? 'SESSION_EXPIRED' : 'MEMBERSHIP_REVOKED',
      message: !session
        ? 'Session expired or revoked before job dispatch.'
        : 'Workspace membership revoked or read-only.',
    });
    return;
  }

  const modality = step.modality ?? 'video';
  const claimed = await transaction(db, async cx => {
    // A queued video can outlive the run-level watchdog before its first POST.
    // Record the claim once, never on subsequent polls of the same task.
    const result = await cx.query(`UPDATE tv_jobs SET status='submitting',
      heartbeat_at=CASE WHEN $4='video' THEN now() ELSE heartbeat_at END
      WHERE workspace_id=$1 AND job_id=$2 AND status='queued' AND EXISTS (
        SELECT 1 FROM tv_auth_sessions WHERE workspace_id=$1 AND session_sha256=$3
          AND revoked_at IS NULL AND expires_at>now())
      RETURNING job_id`, [ws, jobId, plan.sessionHash, modality]);
    if (!result.rowCount) return false;
    const claimLease = modality === 'video' ? '105 seconds' : '135 seconds';
    // inspect_at includes the provider backoff. Only exclude time spent
    // waiting locally after the video was eligible to retry.
    const slotWaitMs = modality === 'video' && order.wait < 0 ? -order.wait : 0;
    const updated = await cx.query<{ uncertain_since: Date }>(`UPDATE tv_video_orders SET status='submitting',inspect_at=now()+interval '${claimLease}',
      modality=$2, uncertain_since=COALESCE(uncertain_since + $3 * interval '1 ms',now())
      WHERE idempotency_key=$1 AND status='queued' AND task_id IS NULL AND inspect_at<=now()
      RETURNING uncertain_since`,
      [order.idempotency_key, modality, slotWaitMs]);
    if (!updated.rowCount) throw new Error('Order not claimable');
    if (updated.rows[0]) order.uncertain_since = updated.rows[0].uncertain_since;
    return true;
  });
  if (!claimed) {
    // A duplicate delivery must not free a slot owned by an in-flight submission.
    const current = await db.query('SELECT status FROM tv_jobs WHERE workspace_id=$1 AND job_id=$2', [ws, jobId]);
    if (current.rows[0]?.status === 'queued') {
      await finish(db, order, 'failed', null, services, { modality: step.modality }, {
        code: 'SESSION_EXPIRED',
        message: 'Session expired while claiming generation job.',
      });
    } else if (!['submitting', 'running', 'cancelling'].includes(current.rows[0]?.status)) {
      await releaseSlot(services, order);
    }
    return;
  }
  order.status = 'submitting';

  if (step.modality === 'editor') {
    await dispatchEditorStitch(db, services, order, step, actor);
    return;
  }

  let outgoingBody = step.body;
  try {
    const resolved = await buildRuntimeMediaBody(db, api, services, order, step);
    if ('failure' in resolved) {
      await finish(db, order, 'failed', null, services, { modality: step.modality }, resolved.failure);
      return;
    }
    outgoingBody = resolved.body;
  } catch (err) {
    if (
      err instanceof TransientAmrError
      || (err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError' || err.name === 'TypeError'))
    ) {
      // Pre-submission media upload hiccup: safely requeue without billing.
      await transaction(db, async cx => {
        await cx.query(`UPDATE tv_jobs SET status='queued' WHERE workspace_id=$1 AND job_id=$2 AND status='submitting'`, [ws, jobId]);
        await cx.query(`UPDATE tv_video_orders SET status='queued', inspect_at=now()+interval '3 seconds' WHERE idempotency_key=$1 AND status='submitting' AND task_id IS NULL`, [order.idempotency_key]);
      });
      await releaseSlot(services, order);
      return 3000;
    }
    const msg = err instanceof Error ? err.message : 'Failed to upload upstream reference media';
    await finish(db, order, 'failed', null, services, { modality: step.modality }, {
      code: 'UPSTREAM_MEDIA_UPLOAD_FAILED',
      message: msg,
    });
    return;
  }

  const delay = await send(db, api, order, outgoingBody, services, (step.modality ?? 'video') as AmrMediaModality,
    hasQuotedPortraits(step) || hasBoundMediaInputs(step), step.quoteCapabilities);
  return typeof delay === 'number' ? delay : undefined;
}

export async function recoverStaleEditorHandoffs(db: Pool): Promise<number> {
  // If tv-worker-media restarted or lost a queued stitch ticket after dispatchEditorStitch
  // handed it off (o.status='running', o.task_id LIKE 'media:%', j.status='queued'), reset
  // the order lease once inspect_at expires so reconcile()'s advance() re-dispatches cleanly.
  const res = await db.query(
    `UPDATE tv_video_orders o
     SET status = 'queued', task_id = NULL, inspect_at = now()
     FROM tv_jobs j
     WHERE o.workspace_id = j.workspace_id
       AND o.job_id = j.job_id
       AND j.status = 'queued'
       AND o.status = 'running'
       AND o.task_id LIKE 'media:%'
       AND o.inspect_at <= now()`,
  );
  return res.rowCount ?? 0;
}

export async function inspectDue(db: Pool, api: Amr, services?: Services, pollOnly = false) {
  // Commit leases before network I/O. Queued jobs without an ID have never been dispatched.
  // Skip media-worker-owned editor stitch orders (task_id LIKE 'media:%').
  const { rows } = await db.query<Order>(`
    WITH due AS (
      SELECT idempotency_key FROM tv_video_orders
      WHERE status IN ('submitting','queued','running','cancelling') AND inspect_at<=now()
        AND (status<>'queued' OR task_id IS NOT NULL)
        AND (task_id IS NULL OR task_id NOT LIKE 'media:%')
        ${pollOnly ? 'AND task_id IS NOT NULL' : ''}
      ORDER BY inspect_at LIMIT 16 FOR UPDATE SKIP LOCKED
    )
    UPDATE tv_video_orders o SET inspect_at=now()+interval '30 seconds'
    FROM due, tv_jobs j, tv_dag_runs r WHERE o.idempotency_key=due.idempotency_key
      AND j.workspace_id=o.workspace_id AND j.job_id=o.job_id
      AND r.workspace_id=j.workspace_id AND r.run_id=j.run_id RETURNING ${columns},
      j.error_code AS prior_error_code,
      (extract(epoch from (now()-o.uncertain_since))*1000)::float8 AS uncertain_ms,
      (extract(epoch from (now()-COALESCE(j.heartbeat_at,r.created_at)))*1000)::float8 AS run_age_ms`);
  const results = await Promise.allSettled(rows.map(async order => {
    const { modality, plan } = await resolveOrderContext(order, services);
    if (modality === 'editor') return;
    const inspectOrder = async () => {
      if (modality === 'text') {
        // Renew the concurrency slot during the live POST. Chat has neither receipts nor asynchronous tasks.
        if (order.uncertain_ms != null && order.uncertain_ms < chatTimeoutMs + 15_000) return;
        await finish(db, order, order.status === 'cancelling' ? 'cancelled' : 'failed', order.task_id, services, { modality }, {
          code: 'TEXT_COMPLETION_TIMEOUT', message: 'The chat completion timed out before a result was saved.',
        });
        return;
      }
      if (order.task_id === `sync-${order.job_id}`) {
        await finish(db, order, 'failed', order.task_id, services, { modality }, {
          code: 'GENERATION_PERSIST_FAILED', message: 'The synchronous media result was not saved.',
        });
        return;
      }
      // Older workers left these conflicts active. Never turn them into a new paid order.
      const prior = order.prior_error_code?.toLowerCase();
      if (prior === 'request_state_unknown' || prior === 'upstream_request_state_unknown') {
        return finishUnknownRequest(db, order, services, modality, order.task_id);
      }
      if (prior === 'idempotency_key_reused' || prior === 'upstream_idempotency_key_reused') {
        return finish(db, order, 'failed', order.task_id, services, { modality }, reusedKeyFailure);
      }
      if (modality === 'video' && order.task_id && order.status === 'cancelling' && services) {
        const outcome = await services.media.cancel(order, order.task_id);
        if (outcome === 'cancelled') {
          return finish(db, order, 'cancelled', order.task_id, services, { modality });
        }
        // A rejected or failed cancellation can still have a paid result.
      }
      let response: Response;
      try {
        if (order.task_id) {
          response = await api.inspect(order, order.task_id, modality);
        } else {
          const receiptRef = await loadReceiptRef(services, order);
          response = await api.receipt(order, receiptRef.key, receiptRef.sha, modality);
        }
      } catch (error) {
        const reqFailure = requestFailure(error);
        services?.logMultimodalFailure?.({
          event: 'multimodal_upstream_failure',
          modality,
          failureCode: reqFailure.code === 'UPSTREAM_TIMEOUT' ? 'timeout' : 'upstream_error',
          upstreamErrorCode: reqFailure.code,
          jobId: order.job_id,
          workspaceId: order.workspaceId,
          phase: 'poll',
        });
        await recordUncertainOutcome(db, order, services, modality, reqFailure);
        throw error;
      }
      await persistResponse(db, order, response, services, modality, 'poll');
    };
    const runTracked = async () => {
      try {
        if (services && await services.bus.reserve(order.workspaceId, order.job_id, modality, order.idempotency_key)) {
          await withSlotHeartbeat(services, order, modality, inspectOrder);
        } else {
          await inspectOrder();
        }
      } catch (error) {
        if (services?.onError) {
          services.onError(error, 'inspect');
          return;
        }
        throw error;
      }
    };
    if (services?.withTrace && plan?._trace) {
      await services.withTrace(plan._trace, runTracked, 'tv-worker-gen.inspect');
    } else {
      await runTracked();
    }
  }));
  const failed = results.find(result => result.status === 'rejected');
  if (failed) throw failed.reason;
  return rows.length;
}

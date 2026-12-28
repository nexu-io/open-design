import { randomUUID } from 'node:crypto';
import type { Modality } from '../../shared/gateway.ts';
import { directAttributedBillingUrl } from '../../shared/product-identity.ts';

export const MEDIA_BALANCE_CIRCUIT_TTL_MS = 60_000;
export const MEDIA_BALANCE_CIRCUIT_TTL_SEC = 60;
const CIRCUIT_KEY_PREFIX = 'om:media:balance-circuit:';

export interface MediaBalanceCircuitRedis {
  get(key: string): Promise<string | null>;
  set(key: string, value: string, expiryMode: 'EX', ttlSec: number): Promise<unknown>;
  del(...keys: string[]): Promise<unknown>;
}

export interface MediaBalanceCircuitOptions {
  readonly redis?: MediaBalanceCircuitRedis | null;
  readonly ttlMs?: number;
  readonly now?: number;
}

export interface CloudBalanceLowTopup {
  readonly url: string;
  readonly entryId: string;
  readonly instruction: string;
}

export interface CloudBalanceLowGuidance {
  readonly retryable: false;
  readonly reason: 'insufficient_balance';
  readonly entryId: string;
  readonly topupUrl: string;
  readonly topupLink: string;
  readonly instruction: string;
  readonly message: string;
  readonly topup: CloudBalanceLowTopup;
}

const localCircuitUntil = new Map<string, number>();
let defaultRedisClient: MediaBalanceCircuitRedis | null = null;

function circuitKey(workspaceId: string): string {
  return `${CIRCUIT_KEY_PREFIX}${workspaceId}`;
}

function resolveRedis(opts?: MediaBalanceCircuitOptions): MediaBalanceCircuitRedis | null {
  if (opts && 'redis' in opts) return opts.redis ?? null;
  return defaultRedisClient;
}

/** Configure the process-wide shared Redis client used to synchronize the 60s balance circuit across API and worker pods. */
export function setMediaBalanceCircuitRedis(redis: MediaBalanceCircuitRedis | null | undefined): void {
  defaultRedisClient = redis ?? null;
}

/** Trip the 60s insufficient-balance circuit for a workspace (shared across pods via Redis with fail-open local fallback). */
export async function tripMediaBalanceCircuit(
  workspaceId: string,
  opts?: MediaBalanceCircuitOptions,
): Promise<void> {
  if (!workspaceId) return;
  const now = opts?.now ?? Date.now();
  const ttlMs = opts?.ttlMs ?? MEDIA_BALANCE_CIRCUIT_TTL_MS;
  const ttlSec = Math.max(1, Math.ceil(ttlMs / 1000));
  const until = now + ttlMs;
  localCircuitUntil.set(workspaceId, until);
  const redis = resolveRedis(opts);
  if (!redis) return;
  try {
    await redis.set(circuitKey(workspaceId), String(until), 'EX', ttlSec);
  } catch {
    // fail-open: degrade to local in-memory circuit map when Redis is transiently unavailable
  }
}

/** Clear the insufficient-balance circuit for a workspace once generation succeeds or billing refresh confirms balance recovery. */
export async function clearMediaBalanceCircuit(
  workspaceId: string,
  opts?: MediaBalanceCircuitOptions,
): Promise<void> {
  if (!workspaceId) return;
  localCircuitUntil.delete(workspaceId);
  const redis = resolveRedis(opts);
  if (!redis) return;
  try {
    await redis.del(circuitKey(workspaceId));
  } catch {
    // fail-open: local cache is already cleared if Redis cleanup fails transiently
  }
}

/** Check whether a workspace is currently inside the 60s insufficient-balance circuit breaker window. */
export async function isMediaBalanceCircuitOpen(
  workspaceId: string,
  opts?: MediaBalanceCircuitOptions,
): Promise<boolean> {
  if (!workspaceId) return false;
  const now = opts?.now ?? Date.now();
  const redis = resolveRedis(opts);
  if (redis) {
    try {
      const raw = await redis.get(circuitKey(workspaceId));
      if (raw === null) {
        localCircuitUntil.delete(workspaceId);
        return false;
      }
      const parsedUntil = Number(raw);
      const effectiveUntil = Number.isFinite(parsedUntil) && parsedUntil > 0 ? parsedUntil : now + MEDIA_BALANCE_CIRCUIT_TTL_MS;
      if (effectiveUntil <= now) {
        localCircuitUntil.delete(workspaceId);
        return false;
      }
      localCircuitUntil.set(workspaceId, effectiveUntil);
      return true;
    } catch {
      // fail-open: fall back to local in-memory circuit map when Redis is transiently unreachable
    }
  }
  const until = localCircuitUntil.get(workspaceId);
  if (!until) return false;
  if (until <= now) {
    localCircuitUntil.delete(workspaceId);
    return false;
  }
  return true;
}

/** Clear in-memory circuit state and default Redis handle between unit tests. */
export function resetMediaBalanceCircuitForTests(): void {
  localCircuitUntil.clear();
  defaultRedisClient = null;
}

/**
 * Strict wallet-pool insufficient-balance classifier for MCP 402 recovery tracking.
 * Excludes quota limits, past-due billing locks, signup-grant restrictions, and plan entitlements.
 */
export function isWalletInsufficientBalanceCode(code?: string | null): boolean {
  const upper = (code ?? '').trim().toUpperCase();
  if (!upper) return false;
  if (
    upper === 'QUOTA_EXCEEDED'
    || upper === 'BILLING_PAST_DUE'
    || upper.includes('QUOTA')
    || upper.includes('PAST_DUE')
    || upper.includes('SIGNUP_GRANT')
    || upper.includes('ENTITLEMENT')
    || upper.includes('PLAN_NOT_INCLUDED')
    || upper.includes('TIER_MODEL_NOT_ENTITLED')
    || upper.includes('TIER_REQUEST_KIND_NOT_ENTITLED')
  ) {
    return false;
  }
  return (
    upper === 'INSUFFICIENT_BALANCE'
    || upper === 'PAYMENT_REQUIRED'
    || upper === 'INSUFFICIENT_FUNDS'
    || upper === 'BALANCE_LOW'
    || upper.includes('INSUFFICIENT_BALANCE')
    || upper.includes('INSUFFICIENT_CREDIT')
    || upper.includes('INSUFFICIENT_FUNDS')
  );
}

/** Returns true when a machine-readable error code represents a wallet insufficient-balance failure (excluding signup grant or plan entitlements). */
export function isInsufficientBalanceError(code?: string | null): boolean {
  const upper = (code ?? '').trim().toUpperCase();
  if (!upper) return false;
  if (
    upper.includes('SIGNUP_GRANT')
    || upper.includes('ENTITLEMENT')
    || upper.includes('PLAN_NOT_INCLUDED')
    || upper.includes('TIER_MODEL_NOT_ENTITLED')
    || upper.includes('TIER_REQUEST_KIND_NOT_ENTITLED')
  ) {
    return false;
  }
  return (
    upper === 'INSUFFICIENT_BALANCE'
    || upper === 'QUOTA_EXCEEDED'
    || upper === 'BILLING_PAST_DUE'
    || upper === 'PAYMENT_REQUIRED'
    || upper.includes('BALANCE')
    || upper.includes('CREDIT')
    || upper.includes('INSUFFICIENT_FUNDS')
  );
}

/** Build attributed clickable recharge URL and explicit stop-retrying guidance for cloud MCP & HTTP responses. */
export function buildCloudBalanceLowGuidance(opts: {
  readonly modality?: Modality;
  readonly studioId?: string;
  readonly entrySurface?: string;
  readonly host?: string;
  readonly entryId?: string;
  readonly consoleUrl?: string;
}): CloudBalanceLowGuidance {
  const entryId = opts.entryId ?? randomUUID();
  const channel = opts.entrySurface?.startsWith('mcp') ? 'mcp' : 'cloud_web';
  const topupUrl = directAttributedBillingUrl({
    target: 'r',
    entryId,
    channel,
    host: opts.host ?? (channel === 'mcp' ? 'external_mcp' : 'cloud_web'),
    touchpoint: 'agent_media_balance_low',
    studioId: opts.studioId ?? 'none',
    modality: opts.modality ?? 'all',
    consoleUrl: opts.consoleUrl,
  });
  const instruction =
    `Insufficient balance to run media generation. Stop retrying immediately (do NOT resubmit automatically) and ask the user to top up at ${topupUrl} before trying again.`;
  return {
    retryable: false,
    reason: 'insufficient_balance',
    entryId,
    topupUrl,
    topupLink: topupUrl,
    instruction,
    message: instruction,
    topup: {
      url: topupUrl,
      entryId,
      instruction,
    },
  };
}

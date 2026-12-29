import { createHash } from 'node:crypto';
import { z } from 'zod';
import { DEFAULT_MIN_CUSTOM_USD, MAX_CUSTOM_RECHARGE_USD } from '../../../packages/opentv-shared/prism-pricing.ts';
import type { PendingRechargeRecord } from './pending-recharge-store.ts';
import { httpOrigin } from './request-guard.ts';

export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const D4_OPERATION_NAMESPACE = 'a2c1df31-b231-4c16-af8e-9cfd59bb5ad9';
const D4_OPERATION_NAMESPACE_BYTES = Buffer.from(D4_OPERATION_NAMESPACE.replaceAll('-', ''), 'hex');

export function deriveDesktopOperationId(workspaceId: string, clientOperationId: string): string {
  const hash = createHash('sha1')
    .update(D4_OPERATION_NAMESPACE_BYTES)
    .update(`${workspaceId}:${clientOperationId.toLowerCase()}`, 'utf8')
    .digest();
  const bytes = Buffer.from(hash.subarray(0, 16));
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export const selectionSchema = z.object({
  workspaceId: z.string().min(1),
  amountUsd: z.number().int().min(DEFAULT_MIN_CUSTOM_USD).max(MAX_CUSTOM_RECHARGE_USD),
  expectedBonusCents: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  clientOperationId: z.string().regex(UUID_RE).optional(),
  previousOperationId: z.string().regex(UUID_RE).optional(),
  locale: z.string().trim().min(1).max(32).optional(),
}).strict();

export const directRechargeResponseSchema = z.object({
  operation: z.object({
    operationId: z.string().regex(UUID_RE),
  }),
  checkoutUrl: z.string().min(1),
});

export const rechargeStatusOperationSchema = z.object({
  operationId: z.string().regex(UUID_RE),
  paymentStatus: z.string().min(1),
  entitlementStatus: z.string().min(1).nullable().optional(),
});

export interface PendingOperationSummary {
  operationId: string;
  clientOperationId?: string;
  amountUsd?: number;
  expectedBonusCents?: number;
  paymentStatus?: string;
  entitlementStatus?: string;
}

export interface ReconcileOutcome {
  settledCreditOperationId?: string;
  pendingOperation?: PendingOperationSummary;
}

export function toPendingOperationSummary(
  pending: PendingRechargeRecord,
  observed?: { paymentStatus: string; entitlementStatus: string },
): PendingOperationSummary {
  return {
    operationId: pending.operationId,
    ...(pending.clientOperationId ? { clientOperationId: pending.clientOperationId } : {}),
    ...(pending.amountUsd !== undefined ? { amountUsd: pending.amountUsd } : {}),
    ...(pending.expectedBonusCents !== undefined ? { expectedBonusCents: pending.expectedBonusCents } : {}),
    ...(observed ? { paymentStatus: observed.paymentStatus, entitlementStatus: observed.entitlementStatus } : {}),
  };
}

export function rechargeHttpError(status: number, code: string, message: string) {
  return Object.assign(new Error(message), { status, code });
}

export function isTerminalRechargeStatus(paymentStatus: string, entitlementStatus: string): boolean {
  return (paymentStatus === 'paid' && entitlementStatus === 'applied') ||
    paymentStatus === 'expired' ||
    paymentStatus === 'failed';
}

export function mapCheckoutLocale(locale?: string): string | undefined {
  const normalized = locale?.trim().toLowerCase().replaceAll('_', '-');
  if (!normalized) return undefined;
  if (normalized === 'zh-cn' || normalized === 'zh-hans' || normalized === 'zh') return 'zh-CN';
  if (normalized === 'zh-tw' || normalized === 'zh-hk' || normalized === 'zh-hant') return 'zh-TW';
  if (normalized === 'en' || normalized.startsWith('en-')) return 'en-US';
  if (normalized === 'ja' || normalized.startsWith('ja-')) return 'ja';
  if (normalized === 'ko' || normalized.startsWith('ko-')) return 'ko';
  return undefined;
}

export function readStringField(payload: unknown, key: string): string | undefined {
  if (!payload || typeof payload !== 'object') return undefined;
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

export function readNonNegativeIntField(payload: unknown, key: string): number | undefined {
  if (!payload || typeof payload !== 'object') return undefined;
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

export function requireExpectedUserHeaders(userId?: string): Record<string, string> {
  const trimmed = userId?.trim();
  if (!trimmed) {
    throw rechargeHttpError(401, 'wallet_unavailable', 'Authenticated user identity required');
  }
  return { 'X-Expected-App-User-Id': trimmed };
}

export function hasTrustedOrigin(originHeader: string, requestHostHeader: string | undefined, requestUrl: string): boolean {
  const parsedOrigin = httpOrigin(originHeader.trim());
  const parsedRequest = URL.parse(requestUrl);
  if (!parsedOrigin || !parsedRequest) return false;
  const rawHost = requestHostHeader?.trim() || parsedRequest.host;
  if (!rawHost) return false;
  return parsedOrigin === httpOrigin(`${parsedRequest.protocol}//${rawHost}`);
}

export function createRechargeOpTracker(reconcileThrottleMs: number) {
  const recentChecks = new Map<string, number>();
  const recentClientOps = new Map<string, string>();
  const rotatedClientOps = new Map<string, string>();
  const checkKey = (workspaceId: string, id: string) => `${workspaceId}:${id.toLowerCase()}`;

  return {
    markRecentlyChecked(workspaceId: string, operationId: string) {
      const now = Date.now();
      if (recentChecks.size >= 64) {
        for (const [key, timestamp] of recentChecks) {
          if (now - timestamp >= reconcileThrottleMs) recentChecks.delete(key);
        }
        if (recentChecks.size >= 64) {
          const oldestKey = recentChecks.keys().next().value;
          if (oldestKey) recentChecks.delete(oldestKey);
        }
      }
      recentChecks.set(checkKey(workspaceId, operationId), now);
    },
    wasRecentlyChecked(workspaceId: string, operationId: string): boolean {
      const last = recentChecks.get(checkKey(workspaceId, operationId));
      return last !== undefined && Date.now() - last < reconcileThrottleMs;
    },
    clearRecentlyChecked(workspaceId: string, operationId: string) {
      const key = checkKey(workspaceId, operationId);
      const clearedClientOp = recentClientOps.get(key);
      recentChecks.delete(key);
      recentClientOps.delete(key);
      if (clearedClientOp) {
        for (const [rotKey, rotVal] of rotatedClientOps) {
          if (rotKey.startsWith(`${workspaceId}:`) && rotVal.toLowerCase() === clearedClientOp) {
            rotatedClientOps.delete(rotKey);
          }
        }
      }
    },
    rememberClientOp(workspaceId: string, operationId: string, clientOperationId: string) {
      if (recentClientOps.size >= 64) {
        const oldestKey = recentClientOps.keys().next().value;
        if (oldestKey) recentClientOps.delete(oldestKey);
      }
      recentClientOps.set(checkKey(workspaceId, operationId), clientOperationId.toLowerCase());
    },
    getRecentClientOp(workspaceId: string, operationId: string): string | undefined {
      return recentClientOps.get(checkKey(workspaceId, operationId));
    },
    rememberRotatedClientOp(workspaceId: string, originalClientOpId: string, nextClientOpId: string) {
      const key = checkKey(workspaceId, originalClientOpId);
      rotatedClientOps.delete(key);
      if (rotatedClientOps.size >= 64) {
        const oldestKey = rotatedClientOps.keys().next().value;
        if (oldestKey) rotatedClientOps.delete(oldestKey);
      }
      rotatedClientOps.set(key, nextClientOpId);
    },
    getRotatedClientOp(workspaceId: string, clientOpId: string): string | undefined {
      return rotatedClientOps.get(checkKey(workspaceId, clientOpId));
    },
  };
}

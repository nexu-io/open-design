import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import {
  containsBinaryPayload,
  JOB_REPORT_DOCUMENTS,
  createCanonicalError,
  isPrivilegedStudioDocument,
  type CallerPrincipal,
  type CanonicalError,
  type CapabilityDefinition,
  type ConfirmationFact,
  type JsonControlValue,
  type PrivilegedDocumentRule,
  type VerifiedCallContext,
} from "@open-design/bridge-contract";
import type { SessionPhase } from "../reducer/types.js";
import type { PolicySnapshot } from "../policy/evaluate-policy.js";

declare const AUTHORIZED_BRAND: unique symbol;
declare const INCIDENT_ID_BRAND: unique symbol;

export type IncidentId = string & { readonly [INCIDENT_ID_BRAND]: true };

export interface TraceContext {
  readonly incidentId: IncidentId;
  readonly startedAtMs: number;
}

const traceStorage = new AsyncLocalStorage<TraceContext>();

interface AuthorizedCallToken {
  readonly owner: object;
  consumed: boolean;
}

const authorizedCallTokens = new WeakMap<object, AuthorizedCallToken>();

function deepFreezeClone<T>(value: T): T {
  if (value === null || typeof value !== "object") {
    return value;
  }
  if (Array.isArray(value)) {
    const cloned = value.map((item) => deepFreezeClone(item));
    return Object.freeze(cloned) as unknown as T;
  }
  const cloned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    cloned[k] = deepFreezeClone(v);
  }
  return Object.freeze(cloned) as T;
}

export function consumeAuthorizedCall(owner: object, call: unknown): boolean {
  if (call === null || typeof call !== "object") {
    return false;
  }
  const token = authorizedCallTokens.get(call);
  if (token === undefined || token.consumed || token.owner !== owner) {
    return false;
  }
  token.consumed = true;
  return true;
}

export function runWithTraceContext<T>(fn: () => T, monotonicNowMs: number): T {
  const incidentId = `inc_${randomUUID().replaceAll("-", "")}` as IncidentId;
  return traceStorage.run({ incidentId, startedAtMs: monotonicNowMs }, fn);
}

export function getCurrentIncidentId(): IncidentId {
  const current = traceStorage.getStore();
  if (current === undefined) {
    throw new Error("Missing TraceContext: capability entrypoints must run inside runWithTraceContext()");
  }
  return current.incidentId;
}

export type AuthorizedCall<TInput extends JsonControlValue> = {
  readonly [AUTHORIZED_BRAND]: true;
  readonly input: TInput;
  readonly ctx: VerifiedCallContext;
};

export type AuthorizeResult<TInput extends JsonControlValue> =
  | { readonly ok: true; readonly call: AuthorizedCall<TInput> }
  | { readonly ok: false; readonly error: CanonicalError };

export interface RawInvocationEnvelope {
  readonly caller: CallerPrincipal;
  readonly origin: string;
  readonly pathname: string;
  readonly edgePrivilegeHeader: string | null;
  readonly accountId: string | null;
  readonly workspaceId: string | null;
  // Host observations only. A Studio URL or role cannot establish window ownership.
  readonly isPrivilegedView: boolean;
  readonly isMainFrame: boolean;
  readonly safeMode: boolean;
  readonly sessionPhase: SessionPhase;
  readonly rawInput: unknown;
  readonly monotonicNowMs: number;
  readonly hitlApproved?: ((fact: ConfirmationFact) => boolean) | undefined;
}

export interface PolicyAdmissionInput {
  readonly reportDocuments?: readonly string[] | undefined;
  readonly source: PolicySnapshot["source"];
  readonly privilegedDocuments: readonly PrivilegedDocumentRule[];
  readonly effectivePolicyDigest: string;
}

interface RateBucket {
  timestamps: number[];
  lastSeenMs: number;
}

const MAX_RATE_LIMIT_BUCKETS = 4_096;

export class ViewRateLimiter {
  private readonly buckets = new Map<string, RateBucket>();

  public checkAndRecord(
    principalKey: string,
    rateLimitClass: "standard" | "external-navigation",
    monotonicNowMs: number,
  ): boolean {
    if (!Number.isFinite(monotonicNowMs) || monotonicNowMs < 0) {
      return false;
    }

    const windowMs = rateLimitClass === "standard" ? 1_000 : 5_000;
    const maxCalls = rateLimitClass === "standard" ? 60 : 2;
    const bucketKey = `${principalKey}:${rateLimitClass}`;
    const existing = this.buckets.get(bucketKey);

    if (existing !== undefined && monotonicNowMs < existing.lastSeenMs) {
      return false;
    }

    const cutoff = monotonicNowMs - windowMs;
    const active = existing === undefined ? [] : existing.timestamps.filter((ts) => ts > cutoff);

    if (active.length >= maxCalls) {
      this.buckets.set(bucketKey, { timestamps: active, lastSeenMs: monotonicNowMs });
      return false;
    }

    if (existing === undefined && this.buckets.size >= MAX_RATE_LIMIT_BUCKETS) {
      this.pruneOldBuckets(monotonicNowMs);
      if (this.buckets.size >= MAX_RATE_LIMIT_BUCKETS) {
        const oldestKey = this.buckets.keys().next().value;
        if (oldestKey !== undefined) {
          this.buckets.delete(oldestKey);
        }
      }
    }

    active.push(monotonicNowMs);
    this.buckets.set(bucketKey, { timestamps: active, lastSeenMs: monotonicNowMs });
    return true;
  }

  private pruneOldBuckets(nowMs: number): void {
    for (const [key, bucket] of this.buckets.entries()) {
      const windowMs = key.endsWith(":external-navigation") ? 5_000 : 1_000;
      if (nowMs - bucket.lastSeenMs > windowMs) {
        this.buckets.delete(key);
      }
    }
  }

  public clear(principalKey?: string): void {
    if (principalKey === undefined) {
      this.buckets.clear();
      return;
    }
    for (const key of this.buckets.keys()) {
      if (key.startsWith(`${principalKey}:`)) {
        this.buckets.delete(key);
      }
    }
  }
}

export function isPrivilegedDocumentAllowed(
  origin: string,
  pathname: string,
  rules: readonly PrivilegedDocumentRule[],
): boolean {
  return isPrivilegedStudioDocument(origin, pathname, rules);
}

function principalKeyOf(caller: CallerPrincipal): string {
  switch (caller.kind) {
    case "web-frame":
      return `frame:${caller.frameToken}`;
    case "local-agent":
      return `agent:${caller.agentId}`;
    case "cloud-runner":
      return `runner:${caller.runnerId}`;
  }
}

export function authorizeCapabilityCall<TIn extends JsonControlValue, TOut extends JsonControlValue>(
  capability: CapabilityDefinition<TIn, TOut, AuthorizedCall<TIn>>,
  envelope: RawInvocationEnvelope,
  policy: PolicyAdmissionInput,
  rateLimiter: ViewRateLimiter,
  incidentIdOverride?: string,
): AuthorizeResult<TIn> {
  const incidentId = incidentIdOverride ?? traceStorage.getStore()?.incidentId ?? "inc_unscoped00";

  const report = capability.name === "jobs.v1.report";
  if (report && (envelope.sessionPhase !== "Active" || !envelope.accountId || !envelope.workspaceId)) {
    return { ok: false, error: createCanonicalError("FORBIDDEN", incidentId) };
  }
  if (envelope.sessionPhase !== "SignedOut" && envelope.sessionPhase !== "Active" &&
      envelope.sessionPhase !== "OfflineReadOnly") {
    return {
      ok: false,
      error: createCanonicalError("LIFECYCLE_CANCELLED", incidentId, "account_switching"),
    };
  }

  // Fail-closed for non-web-frame callers (local-agent / cloud-runner are unimplemented in P1).
  if (envelope.caller.kind !== "web-frame") {
    return {
      ok: false,
      error: createCanonicalError("FORBIDDEN", incidentId),
    };
  }

  // Fail-closed for recovery-workbench until a verified local bundled ASAR origin exists.
  if (envelope.caller.viewRole === "recovery-workbench") {
    return {
      ok: false,
      error: createCanonicalError("FORBIDDEN", incidentId),
    };
  }

  // Retained intentionally for the desktop loopback bridge (`apps/desktop/src/local-agent-loopback.ts`):
  // even though the standalone `od-local://` UI shell was replaced by native Studio integration,
  // `local-agent-loopback.ts` still dispatches verified Studio requests through `authorizeCapabilityCall`
  // using this internal origin after validating Host, trusted Studio Origin, single-use nonce, and
  // account-bound Bearer session token. `capability.allowedRoles` restricts it to `localAgent.*` only.
  const isLocalWorkbench =
    envelope.caller.viewRole === "local-agent-workbench" &&
    envelope.origin === "od-local://workbench" &&
    envelope.edgePrivilegeHeader === "local-workbench-v1";

  if ((!isLocalWorkbench && policy.source !== "verified-envelopes") || envelope.safeMode !== false ||
      envelope.isPrivilegedView !== true || envelope.isMainFrame !== true) {
    return { ok: false, error: createCanonicalError("FORBIDDEN", incidentId) };
  }

  const dualKeyOriginOk = isLocalWorkbench
    ? true
    : report
      ? (envelope.origin === "https://apps.open-design.ai" || envelope.origin === "https://open-design.ai") &&
        JOB_REPORT_DOCUMENTS.includes(envelope.origin + envelope.pathname) &&
        policy.reportDocuments?.includes(envelope.origin + envelope.pathname)
      : isPrivilegedDocumentAllowed(envelope.origin, envelope.pathname, policy.privilegedDocuments);
  const dualKeyHeaderOk = isLocalWorkbench || envelope.edgePrivilegeHeader === "studio-v1";

  if (!dualKeyOriginOk || !dualKeyHeaderOk) {
    return {
      ok: false,
      error: createCanonicalError("FORBIDDEN", incidentId),
    };
  }

  if (!capability.allowedRoles.includes(envelope.caller.viewRole)) {
    return {
      ok: false,
      error: createCanonicalError("FORBIDDEN", incidentId),
    };
  }

  if (
    !rateLimiter.checkAndRecord(
      principalKeyOf(envelope.caller),
      capability.rateLimitClass,
      envelope.monotonicNowMs,
    )
  ) {
    return {
      ok: false,
      error: createCanonicalError("QUOTA_EXCEEDED", incidentId),
    };
  }

  // Reports have no nested values. Reject graphs before the generic recursive validator.
  if (report) {
    const input = envelope.rawInput;
    if (!input || typeof input !== "object" || Array.isArray(input) ||
        (Object.getPrototypeOf(input) !== Object.prototype && Object.getPrototypeOf(input) !== null)) {
      return { ok: false, error: createCanonicalError("INVALID_INPUT", incidentId) };
    }
    for (const key in input) {
      if (!Object.hasOwn(input, key) || !["jobId", "seq", "progress", "state"].includes(key) ||
          !["string", "number"].includes(typeof Reflect.get(input, key))) {
        return { ok: false, error: createCanonicalError("INVALID_INPUT", incidentId) };
      }
    }
  }
  if (containsBinaryPayload(envelope.rawInput)) {
    return {
      ok: false,
      error: createCanonicalError("INVALID_INPUT", incidentId),
    };
  }

  const parsed = capability.inputSchema.safeParse(envelope.rawInput);
  if (!parsed.success) {
    return {
      ok: false,
      error: createCanonicalError("INVALID_INPUT", incidentId),
    };
  }

  const frozenInput = deepFreezeClone(parsed.data);
  const frozenCtx: VerifiedCallContext = deepFreezeClone({
    incidentId,
    caller: envelope.caller,
    origin: envelope.origin,
    accountId: envelope.accountId,
    workspaceId: envelope.workspaceId,
    policyDigest: policy.effectivePolicyDigest,
  });

  if (capability.hitl !== undefined) {
    const fact = capability.hitl(frozenInput, frozenCtx);
    const approved = envelope.hitlApproved?.(fact) ?? false;
    if (!approved) {
      return {
        ok: false,
        error: createCanonicalError("LIFECYCLE_CANCELLED", incidentId, "user_cancelled"),
      };
    }
  }

  const call = Object.freeze({
    input: frozenInput,
    ctx: frozenCtx,
  }) as AuthorizedCall<TIn>;

  authorizedCallTokens.set(call, { owner: capability, consumed: false });

  return { ok: true, call };
}

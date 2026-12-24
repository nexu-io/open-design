import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import {
  containsBinaryPayload,
  createCanonicalError,
  type CallerPrincipal,
  type CanonicalError,
  type CapabilityDefinition,
  type ConfirmationFact,
  type JsonControlValue,
  type PrivilegedDocumentRule,
  type VerifiedCallContext,
} from "@open-design/bridge-contract";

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
  readonly isDrainingAccount: boolean;
  readonly rawInput: unknown;
  readonly monotonicNowMs: number;
  readonly hitlApproved?: ((fact: ConfirmationFact) => boolean) | undefined;
}

export interface PolicyAdmissionInput {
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

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const DOT_SEGMENT_RE = /(?:^|\/)\.\.?(?:\/|$)/;
const PERCENT_ENCODING_RE = /%[0-9a-fA-F]{2}/;

function normalizePathPrefix(prefix: string): string {
  const lower = prefix.toLowerCase();
  if (lower === "/") return "/";
  return lower.endsWith("/") ? lower.slice(0, -1) : lower;
}

function matchesSegmentPrefix(lowerPathname: string, normalizedPrefix: string): boolean {
  if (normalizedPrefix === "/") return lowerPathname.startsWith("/");
  return lowerPathname === normalizedPrefix || lowerPathname.startsWith(`${normalizedPrefix}/`);
}

function isCanonicalHttpsOrigin(origin: string): boolean {
  if (!origin.startsWith("https://")) return false;
  const parsed = URL.parse(origin);
  return parsed !== null && parsed.origin === origin;
}

function validateAndCollectPathForms(pathname: string): readonly string[] | null {
  if (
    !pathname.startsWith("/") ||
    pathname.includes("\\") ||
    pathname.includes("?") ||
    pathname.includes("#") ||
    pathname.includes("//") ||
    CONTROL_CHAR_RE.test(pathname) ||
    DOT_SEGMENT_RE.test(pathname)
  ) {
    return null;
  }

  const forms: string[] = [pathname.toLowerCase()];
  let current = pathname;
  for (let round = 0; round < 3; round += 1) {
    const hasEncodedPercent =
      round === 0 ? current.includes("%") : PERCENT_ENCODING_RE.test(current);
    if (!hasEncodedPercent) break;
    let decoded: string;
    try {
      decoded = decodeURIComponent(current);
    } catch {
      return null;
    }
    if (
      !decoded.startsWith("/") ||
      decoded.includes("\\") ||
      decoded.includes("?") ||
      decoded.includes("#") ||
      decoded.includes("//") ||
      CONTROL_CHAR_RE.test(decoded) ||
      DOT_SEGMENT_RE.test(decoded)
    ) {
      return null;
    }
    if (decoded === current) break;
    current = decoded;
    forms.push(current.toLowerCase());
  }

  // Reject deeply nested percent-encoding smuggling attempts.
  if (PERCENT_ENCODING_RE.test(current)) {
    return null;
  }

  return forms;
}

export function isPrivilegedDocumentAllowed(
  origin: string,
  pathname: string,
  rules: readonly PrivilegedDocumentRule[],
): boolean {
  if (!isCanonicalHttpsOrigin(origin)) {
    return false;
  }
  const pathForms = validateAndCollectPathForms(pathname);
  if (pathForms === null) {
    return false;
  }

  for (const rule of rules) {
    if (rule.origin !== origin) continue;
    const normAllow = normalizePathPrefix(rule.pathPrefix);
    const allAllowed = pathForms.every((form) => matchesSegmentPrefix(form, normAllow));
    if (!allAllowed) continue;

    const anyExcluded = rule.excludedPathPrefixes.some((prefix) => {
      const normExcl = normalizePathPrefix(prefix);
      return pathForms.some((form) => matchesSegmentPrefix(form, normExcl));
    });
    if (!anyExcluded) {
      return true;
    }
  }
  return false;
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

  if (envelope.isDrainingAccount && envelope.accountId !== null) {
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

  const dualKeyOriginOk = isPrivilegedDocumentAllowed(
    envelope.origin,
    envelope.pathname,
    policy.privilegedDocuments,
  );
  const dualKeyHeaderOk = envelope.edgePrivilegeHeader === "studio-v1";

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

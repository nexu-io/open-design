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

export class ViewRateLimiter {
  private readonly buckets = new Map<string, number[]>();

  public checkAndRecord(
    principalKey: string,
    rateLimitClass: "standard" | "external-navigation",
    monotonicNowMs: number,
  ): boolean {
    const windowMs = rateLimitClass === "standard" ? 1_000 : 5_000;
    const maxCalls = rateLimitClass === "standard" ? 60 : 2;
    const bucketKey = `${principalKey}:${rateLimitClass}`;
    const existing = this.buckets.get(bucketKey) ?? [];
    const cutoff = monotonicNowMs - windowMs;
    const active = existing.filter((ts) => ts > cutoff);
    if (active.length >= maxCalls) {
      this.buckets.set(bucketKey, active);
      return false;
    }
    active.push(monotonicNowMs);
    this.buckets.set(bucketKey, active);
    return true;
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
  for (const rule of rules) {
    if (rule.origin !== origin) continue;
    if (!pathname.startsWith(rule.pathPrefix)) continue;
    const excluded = rule.excludedPathPrefixes.some((prefix) => pathname.startsWith(prefix));
    if (!excluded) return true;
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

  if (envelope.caller.kind === "web-frame") {
    const dualKeyOriginOk = isPrivilegedDocumentAllowed(
      envelope.origin,
      envelope.pathname,
      policy.privilegedDocuments,
    );
    const dualKeyHeaderOk = envelope.edgePrivilegeHeader === "studio-v1";
    const isRecoveryRole = envelope.caller.viewRole === "recovery-workbench";

    if (!isRecoveryRole && (!dualKeyOriginOk || !dualKeyHeaderOk)) {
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

  const ctx: VerifiedCallContext = {
    incidentId,
    caller: envelope.caller,
    origin: envelope.origin,
    accountId: envelope.accountId,
    workspaceId: envelope.workspaceId,
    policyDigest: policy.effectivePolicyDigest,
  };

  if (capability.hitl !== undefined) {
    const fact = capability.hitl(parsed.data, ctx);
    const approved = envelope.hitlApproved?.(fact) ?? false;
    if (!approved) {
      return {
        ok: false,
        error: createCanonicalError("LIFECYCLE_CANCELLED", incidentId, "user_cancelled"),
      };
    }
  }

  const call = {
    input: parsed.data,
    ctx,
  } as AuthorizedCall<TIn>;

  return { ok: true, call };
}

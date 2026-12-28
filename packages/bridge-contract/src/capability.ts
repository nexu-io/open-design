import { z } from "zod";

export const VIEW_ROLES = [
  "studio-main",
  "tv-isolated",
  "recovery-workbench",
  "dev-env-switcher",
] as const;

export type ViewRole = (typeof VIEW_ROLES)[number];

/**
 * 3-line discriminated union keeping desktop-core decoupled from Electron WebContents.
 * P1 instantiates only `web-frame`; `local-agent` / `cloud-runner` remain zero-cost typed slots.
 */
export type CallerPrincipal =
  | { readonly kind: "web-frame"; readonly viewRole: ViewRole; readonly frameToken: string; readonly docGeneration: number }
  | { readonly kind: "local-agent"; readonly agentId: string }
  | { readonly kind: "cloud-runner"; readonly runnerId: string };

/**
 * Closed HostInfo contract: NEVER exposes raw local filesystem paths (`dataDir`, `logDir`).
 */
export type HostInfo = {
  readonly appId: string;
  readonly shellVersion: string;
  readonly bridgeLevel: number;
  readonly platform: "darwin" | "win32" | "linux";
  readonly arch: "arm64" | "x64";
  readonly features: readonly string[];
  readonly deviceId?: string | undefined;
  readonly deviceName?: string | undefined;
  readonly localAgentIssues?: readonly {
    id: import("./local-agent.js").LocalEngine; code: "NOT_INSTALLED" | "SIGNED_OUT" | "INCOMPATIBLE" | "NETWORK_UNAVAILABLE";
  }[] | undefined;
  readonly localAgents?: readonly {
    id: import("./local-agent.js").LocalEngine; version: string | null; auth: "in" | "unknown"; models: readonly string[];
  }[] | undefined;
  readonly safeMode: boolean;
};

export const HostInfoSchema: z.ZodType<HostInfo> = z.strictObject({
  appId: z.string().min(1),
  shellVersion: z.string().min(1),
  bridgeLevel: z.number().int().min(1),
  platform: z.enum(["darwin", "win32", "linux"]),
  arch: z.enum(["arm64", "x64"]),
  features: z.array(z.string().min(1)),
  deviceId: z.uuid().optional(),
  deviceName: z.string().min(1).max(64).optional(),
  localAgentIssues: z.array(z.strictObject({
    id: z.enum(["codex", "claude", "antigravity"]),
    code: z.enum(["NOT_INSTALLED", "SIGNED_OUT", "INCOMPATIBLE", "NETWORK_UNAVAILABLE"]),
  })).max(3).optional(),
  localAgents: z.array(z.strictObject({
    id: z.enum(["codex", "claude", "antigravity"]), version: z.string().max(64).nullable(),
    auth: z.enum(["in", "unknown"]), models: z.array(z.string().max(128)).max(100),
  })).max(3).optional(),
  safeMode: z.boolean(),
});

export interface ConfirmationFact {
  readonly actionKey: string;
  readonly summaryHash: string;
  readonly displayArgs: Readonly<Record<string, string>>;
}

export interface VerifiedCallContext {
  readonly incidentId: string;
  readonly caller: CallerPrincipal;
  readonly origin: string;
  readonly accountId: string | null;
  readonly workspaceId: string | null;
  readonly policyDigest: string;
}

/** Rejects Buffer / Uint8Array on the JSON control plane (enforces binary separation). */
export type JsonControlValue =
  | string
  | number
  | boolean
  | null
  | readonly JsonControlValue[]
  | { readonly [key: string]: JsonControlValue | undefined };

export function containsBinaryPayload(value: unknown): boolean {
  // Structured clone accepts more than the JSON control plane. Bound work
  // before schema parsing and reject cycles, exotic prototypes, and deep/oversized graphs
  // while permitting acyclic shared plain-object references.
  const ancestors = new Set<object>();
  let count = 0;

  function visit(v: unknown, depth: number): boolean {
    if (++count > 100_000 || depth > 64) return true;
    if (
      v === undefined ||
      v === null ||
      typeof v === "string" ||
      typeof v === "boolean" ||
      Number.isFinite(v)
    ) {
      return false;
    }
    if (typeof v !== "object" || ancestors.has(v)) return true;
    const proto = Object.getPrototypeOf(v);
    if (!Array.isArray(v) && proto !== null && proto !== Object.prototype) return true;

    ancestors.add(v);
    try {
      if (Array.isArray(v)) {
        for (let i = 0; i < v.length; i += 1) {
          if (visit(v[i], depth + 1)) return true;
        }
      } else {
        for (const child of Object.values(v)) {
          if (visit(child, depth + 1)) return true;
        }
      }
      return false;
    } finally {
      ancestors.delete(v);
    }
  }

  return visit(value, 0);
}

export interface CapabilityDefinition<
  TIn extends JsonControlValue = JsonControlValue,
  TOut extends JsonControlValue = JsonControlValue,
  TCall = { readonly input: TIn; readonly ctx: VerifiedCallContext },
> {
  readonly name: string;
  readonly allowedRoles: readonly ViewRole[];
  readonly rateLimitClass: "standard" | "external-navigation";
  readonly inputSchema: z.ZodType<TIn>;
  readonly outputSchema: z.ZodType<TOut>;
  readonly hitl?: ((input: TIn, ctx: VerifiedCallContext) => ConfirmationFact) | undefined;
  readonly handle: (call: TCall) => Promise<TOut>;
}

export function defineCapability<
  TIn extends JsonControlValue,
  TOut extends JsonControlValue,
  TCall = { readonly input: TIn; readonly ctx: VerifiedCallContext },
>(
  spec: CapabilityDefinition<TIn, TOut, TCall>,
  consume: (owner: object, call: TCall) => boolean,
): CapabilityDefinition<TIn, TOut, TCall> {
  const handle = spec.handle;
  const capability: CapabilityDefinition<TIn, TOut, TCall> = Object.freeze({
    ...spec,
    allowedRoles: Object.freeze([...spec.allowedRoles]),
    async handle(call: TCall): Promise<TOut> {
      if (!consume(capability, call)) throw new Error("Unauthorized capability call");
      return handle(call);
    },
  });
  return capability;
}

export interface CapabilitiesManifestEntry {
  readonly name: string;
  readonly allowedRoles: readonly ViewRole[];
  readonly rateLimitClass: "standard" | "external-navigation";
  readonly requiresHitl: boolean;
}

export interface CapabilitiesManifest {
  readonly schemaVersion: 1;
  readonly capabilities: readonly CapabilitiesManifestEntry[];
}

/**
 * Static manifest emitter feeding `od-platform` Nightly Staging CDC contract checks.
 */
export function exportCapabilitiesManifest(
  capabilities: readonly CapabilityDefinition<any, any, any>[],
): CapabilitiesManifest {
  return {
    schemaVersion: 1,
    capabilities: [...capabilities]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((cap) => ({
        name: cap.name,
        allowedRoles: [...cap.allowedRoles],
        rateLimitClass: cap.rateLimitClass,
        requiresHitl: cap.hitl !== undefined,
      })),
  };
}

import {
  createCanonicalError,
  exportCapabilitiesManifest,
  type CapabilitiesManifest,
  type CapabilityDefinition,
  type CanonicalError,
  type JsonControlValue,
} from "@open-design/bridge-contract";
import {
  ViewRateLimiter,
  authorizeCapabilityCall,
  getCurrentIncidentId,
  runWithTraceContext,
  type AuthorizedCall,
  type PolicyAdmissionInput,
  type RawInvocationEnvelope,
} from "@open-design/desktop-core";

/**
 * SOLE chokepoint in the entire repository permitted to bind Electron `ipcMain` (enforced by guard.ts F2).
 * Business handlers NEVER touch raw ipcMain; every call passes through authorizeCapabilityCall().
 */
export interface IpcMainLike {
  handle(channel: string, listener: (event: unknown, payload: unknown) => Promise<unknown>): void;
  removeHandler(channel: string): void;
}

export type InvokeResponse<TOut extends JsonControlValue = JsonControlValue> =
  | { readonly ok: true; readonly data: TOut }
  | { readonly ok: false; readonly error: CanonicalError };

export class CapabilityDenied extends Error {
  readonly code: "FORBIDDEN" | "QUOTA_EXCEEDED";
  constructor(code: "FORBIDDEN" | "QUOTA_EXCEEDED") { super(code); this.code = code; }
}

export class CapabilityIpcTransport {
  private readonly capabilities = new Map<
    string,
    CapabilityDefinition<JsonControlValue, JsonControlValue, AuthorizedCall<JsonControlValue>>
  >();
  private readonly rateLimiter = new ViewRateLimiter();

  public register<TIn extends JsonControlValue, TOut extends JsonControlValue>(
    capability: CapabilityDefinition<TIn, TOut, AuthorizedCall<TIn>>,
  ): void {
    this.capabilities.set(
      capability.name,
      capability as unknown as CapabilityDefinition<
        JsonControlValue,
        JsonControlValue,
        AuthorizedCall<JsonControlValue>
      >,
    );
  }

  public bindIpcMain(
    ipcMain: IpcMainLike,
    resolveEnvelope: (event: unknown, payload: unknown) => {
      readonly capabilityName: string;
      readonly envelope: RawInvocationEnvelope;
      readonly policy: PolicyAdmissionInput;
    },
  ): () => void {
    const channel = "od:capability:invoke";
    ipcMain.handle(channel, async (event, payload) => {
      try {
        if (!boundedInput(payload)) throw new TypeError("Invalid control payload");
        const resolved = resolveEnvelope(event, payload);
        return await this.dispatch(resolved.capabilityName, resolved.envelope, resolved.policy);
      } catch {
        return runWithTraceContext(() => ({
          ok: false, error: createCanonicalError("INVALID_INPUT", getCurrentIncidentId()),
        }), Math.round(performance.now()));
      }
    });
    return () => {
      ipcMain.removeHandler(channel);
    };
  }

  public async dispatch(
    capabilityName: string,
    envelope: RawInvocationEnvelope,
    policy: PolicyAdmissionInput,
  ): Promise<InvokeResponse> {
    return await runWithTraceContext(async () => {
      const incidentId = getCurrentIncidentId();
      const cap = this.capabilities.get(capabilityName);
      if (cap === undefined) {
        return { ok: false, error: createCanonicalError("FORBIDDEN", incidentId) };
      }
      let auth;
      try {
        if (capabilityName !== "jobs.v1.report" && !boundedInput(envelope.rawInput)) {
          return { ok: false, error: createCanonicalError("INVALID_INPUT", incidentId) };
        }
        auth = authorizeCapabilityCall(cap, envelope, policy, this.rateLimiter, incidentId);
      } catch {
        return { ok: false, error: createCanonicalError("INVALID_INPUT", incidentId) };
      }
      if (!auth.ok) {
        return { ok: false, error: auth.error };
      }
      try {
        const rawOut = await cap.handle(auth.call);
        const closedOut = cap.outputSchema.parse(rawOut);
        return { ok: true, data: closedOut };
      } catch (error) {
        const code = error instanceof CapabilityDenied ? error.code : "INTERNAL_ERROR";
        return { ok: false, error: createCanonicalError(code, incidentId) };
      }
    }, envelope.monotonicNowMs);
  }

  public exportManifest(): CapabilitiesManifest {
    return exportCapabilitiesManifest([...this.capabilities.values()]);
  }
}

// Structured clone permits graphs. Bound traversal before recursive JSON validators.
function boundedInput(root: unknown): boolean {
  const ancestors = new WeakSet<object>();
  let remaining = 16_384;
  function visit(value: unknown, depth: number): boolean {
    if (--remaining < 0 || depth > 64) return false;
    if (value === null || typeof value !== "object") return true;
    if (ancestors.has(value) || ArrayBuffer.isView(value) || value instanceof ArrayBuffer) return false;
    const proto = Object.getPrototypeOf(value);
    if (!Array.isArray(value) && proto !== null && proto !== Object.prototype) return false;
    ancestors.add(value);
    for (const key in value) {
      if (Object.hasOwn(value, key) && !visit(Reflect.get(value, key), depth + 1)) return false;
    }
    ancestors.delete(value);
    return true;
  }
  return visit(root, 0);
}

// A transport ordering fence, not a capability invocation. The isolated
// preload passes no data and receives only this view's next sequence number.
// Both window.open and these markers synchronously reach the main process.
export function attachPopupSequence(view: Electron.WebContents): () => number {
  let sequence = 0;
  const next = () => ++sequence;
  view.on("ipc-message-sync", (event, channel) => {
    if (channel !== "od:popup-sequence") return;
    event.returnValue = event.senderFrame === view.mainFrame ? next() : null;
  });
  return next;
}

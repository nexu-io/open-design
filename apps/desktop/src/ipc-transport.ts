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
      const resolved = resolveEnvelope(event, payload);
      return await this.dispatch(resolved.capabilityName, resolved.envelope, resolved.policy);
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
      const auth = authorizeCapabilityCall(cap, envelope, policy, this.rateLimiter, incidentId);
      if (!auth.ok) {
        return { ok: false, error: auth.error };
      }
      try {
        const rawOut = await cap.handle(auth.call);
        const closedOut = cap.outputSchema.parse(rawOut);
        return { ok: true, data: closedOut };
      } catch {
        return { ok: false, error: createCanonicalError("INTERNAL_ERROR", incidentId) };
      }
    }, envelope.monotonicNowMs);
  }

  public exportManifest(): CapabilitiesManifest {
    return exportCapabilitiesManifest([...this.capabilities.values()]);
  }
}

import { z } from "zod";
import {
  LocalStart, LocalStop, LocalReplay, LocalApprove, defineCapability, type JsonControlValue,
} from "@open-design/bridge-contract";
import { consumeAuthorizedCall, type AuthorizedCall } from "@open-design/desktop-core";
import { createHostInfoCapability } from "./capabilities.js";
import { CapabilityIpcTransport, CapabilityDenied } from "./ipc-transport.js";
import { localActions, type LocalPort } from "./local-agent.js";
import type { DesktopShellRuntime } from "./main.js";

export function localCapabilities(runtime: DesktopShellRuntime, port: LocalPort): CapabilityIpcTransport {
  const transport = new CapabilityIpcTransport();
  const actions = localActions(runtime, port);
  function add<I extends JsonControlValue, O extends JsonControlValue>(
    name: string, inputSchema: z.ZodType<I>, outputSchema: z.ZodType<O>, run: (input: I) => Promise<O>,
  ) {
    transport.register(defineCapability<I, O, AuthorizedCall<I>>({
      name: "localAgent.v1." + name, allowedRoles: ["studio-main"], rateLimitClass: "standard",
      inputSchema, outputSchema,
      async handle({ ctx, input }) {
        if (!port.valid() || ctx.accountId !== port.account || ctx.workspaceId !== port.workspace)
          throw new CapabilityDenied("FORBIDDEN");
        return run(input);
      },
    }, consumeAuthorizedCall));
  }
  transport.register(createHostInfoCapability(runtime.manifest, () => runtime.getState().boot.safeModeActive,
    undefined, ["localAgent.v1"]));
  add("start", LocalStart, z.strictObject({ turnId: z.string() }), actions.start);
  add("stop", LocalStop, z.null(), actions.stop);
  add("approve", LocalApprove, z.null(), actions.approve);
  add("replay", LocalReplay, z.strictObject({
    ackSeq: z.int(), events: z.array(z.strictObject({
      turnId: z.string(), seq: z.int(), event: z.record(z.string(), z.union([z.boolean(), z.string()])),
    })).max(8),
    pending: z.strictObject({ approvalId: z.string(), kind: z.enum(["command", "file"]), summary: z.string() }).nullable(),
  }), actions.replay);
  return transport;
}

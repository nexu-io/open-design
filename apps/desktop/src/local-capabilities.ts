import { z } from "zod";
import {
  LocalStart, LocalStop, LocalReplay, defineCapability, type JsonControlValue,
} from "@open-design/bridge-contract";
import { consumeAuthorizedCall, type AuthorizedCall } from "@open-design/desktop-core";
import { createHostInfoCapability } from "./capabilities.js";
import { CapabilityIpcTransport, CapabilityDenied } from "./ipc-transport.js";
import { availableAgents } from "./local-drivers.js";
import { forgetLocal, localActions, type LocalPort } from "./local-agent.js";
import type { DesktopShellRuntime } from "./main.js";

export function localCapabilities(runtime: DesktopShellRuntime, port: LocalPort, signal?: AbortSignal): CapabilityIpcTransport {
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
  let probes: ReturnType<typeof availableAgents> | undefined;
  transport.register(createHostInfoCapability(runtime.manifest, () => runtime.getState().boot.safeModeActive,
    undefined, async () => ({ ...port.device, ...await (probes ??= availableAgents(signal)) })));
  add("start", LocalStart, z.strictObject({ turnId: z.string() }), actions.start);
  add("forget", z.strictObject({ chatId: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/) }), z.null(), async ({ chatId }) => {
    await forgetLocal(runtime, port.account, { workspace: port.workspace, id: chatId });
    return null;
  });
  add("stop", LocalStop, z.null(), actions.stop);
  add("replay", LocalReplay, z.strictObject({
    ackSeq: z.int(), events: z.array(z.strictObject({
      turnId: z.string(), seq: z.int(), event: z.record(z.string(), z.union([z.boolean(), z.string()])),
    })).max(8),
  }), actions.replay);
  return transport;
}

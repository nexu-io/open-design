import { z } from "zod";
import {
  AgentExecutionModeSchema,
  ByokConnectionTestResultSchema,
  ByokMediaProviderIdSchema,
  ByokMediaProviderSaveInputSchema,
  ByokMediaProviderSummarySchema,
  ByokTextProtocolSchema,
  ByokTextProviderSaveInputSchema,
  ByokTextProviderSummarySchema,
  CloudMcpAuthStatusSchema,
  LegacyConfigScanSummarySchema,
  LocalAgentBootstrapSnapshotSchema,
  LocalAgentCliStatusSchema,
  LocalAgentContextTagSchema,
  LocalAgentProviderIdSchema,
  LocalAgentSessionDetailSchema,
  LocalAgentSessionSchema,
  MediaRoutingModeSchema,
  defineCapability,
  type AgentExecutionMode,
  type ByokConnectionTestResult,
  type ByokMediaProviderId,
  type ByokMediaProviderSaveInput,
  type ByokMediaProviderSummary,
  type ByokTextProviderSaveInput,
  type ByokTextProviderSummary,
  type CloudMcpAuthStatus,
  type LegacyConfigScanSummary,
  type LocalAgentBootstrapSnapshot,
  type LocalAgentCliStatus,
  type LocalAgentContextTag,
  type LocalAgentProviderId,
  type LocalAgentSession,
  type LocalAgentSessionDetail,
  type MediaRoutingMode,
} from "@open-design/bridge-contract";
import { consumeAuthorizedCall, type AuthorizedCall } from "@open-design/desktop-core";
import type { LocalAgentRuntime } from "@open-design/desktop-adapters";
import type { CapabilityIpcTransport } from "./ipc-transport.js";

export interface LocalAgentShellHooks {
  readonly requestModeSwitch: (mode: AgentExecutionMode) => Promise<AgentExecutionMode>;
  readonly openStudioPreview: (url: string) => Promise<{ readonly opened: boolean; readonly url: string }>;
  readonly closeStudioPreview: () => Promise<{ readonly closed: boolean }>;
  readonly openExternalUrl: (url: string) => Promise<{ readonly opened: boolean }>;
}

const EmptyInputSchema: z.ZodType<Record<string, never>> = z.strictObject({});
const OkSchema: z.ZodType<{ readonly ok: boolean }> = z.strictObject({ ok: z.boolean() });

export function registerLocalAgentCapabilities(
  transport: CapabilityIpcTransport,
  runtime: LocalAgentRuntime,
  hooks: LocalAgentShellHooks,
): void {
  transport.register(
    defineCapability<Record<string, never>, LocalAgentBootstrapSnapshot, AuthorizedCall<Record<string, never>>>({
      name: "localAgent.bootstrap",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: EmptyInputSchema,
      outputSchema: LocalAgentBootstrapSnapshotSchema,
      handle: async () => runtime.getBootstrapSnapshot(),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<
      { readonly mode: AgentExecutionMode },
      { readonly mode: AgentExecutionMode },
      AuthorizedCall<{ readonly mode: AgentExecutionMode }>
    >({
      name: "localAgent.setMode",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({ mode: AgentExecutionModeSchema }),
      outputSchema: z.strictObject({ mode: AgentExecutionModeSchema }),
      handle: async ({ input }) => ({ mode: await hooks.requestModeSwitch(input.mode) }),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<Record<string, never>, readonly LocalAgentCliStatus[], AuthorizedCall<Record<string, never>>>({
      name: "localAgent.providers.refresh",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: EmptyInputSchema,
      outputSchema: z.array(LocalAgentCliStatusSchema),
      handle: async () => runtime.detectProviders({ forceRefresh: true }),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<Record<string, never>, readonly LocalAgentSession[], AuthorizedCall<Record<string, never>>>({
      name: "localAgent.sessions.list",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: EmptyInputSchema,
      outputSchema: z.array(LocalAgentSessionSchema),
      handle: async () => runtime.listSessions(),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<
      {
        readonly title?: string | undefined;
        readonly providerId?: LocalAgentProviderId | undefined;
        readonly model?: string | undefined;
        readonly textProviderConfigId?: string | undefined;
      },
      LocalAgentSession,
      AuthorizedCall<{
        readonly title?: string | undefined;
        readonly providerId?: LocalAgentProviderId | undefined;
        readonly model?: string | undefined;
        readonly textProviderConfigId?: string | undefined;
      }>
    >({
      name: "localAgent.sessions.create",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({
        title: z.string().max(200).optional(),
        providerId: LocalAgentProviderIdSchema.optional(),
        model: z.string().max(200).optional(),
        textProviderConfigId: z.string().max(64).optional(),
      }),
      outputSchema: LocalAgentSessionSchema,
      handle: async ({ input }) => runtime.createSession(input),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<{ readonly sessionId: string }, LocalAgentSessionDetail | null, AuthorizedCall<{ readonly sessionId: string }>>({
      name: "localAgent.sessions.get",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({ sessionId: z.string().min(1).max(128) }),
      outputSchema: LocalAgentSessionDetailSchema.nullable(),
      handle: async ({ input }) => runtime.getSessionDetail(input.sessionId),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<
      { readonly sessionId: string; readonly title: string },
      LocalAgentSession | null,
      AuthorizedCall<{ readonly sessionId: string; readonly title: string }>
    >({
      name: "localAgent.sessions.rename",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({
        sessionId: z.string().min(1).max(128),
        title: z.string().min(1).max(200),
      }),
      outputSchema: LocalAgentSessionSchema.nullable(),
      handle: async ({ input }) => runtime.renameSession(input.sessionId, input.title),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<{ readonly sessionId: string }, { readonly ok: boolean }, AuthorizedCall<{ readonly sessionId: string }>>({
      name: "localAgent.sessions.delete",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({ sessionId: z.string().min(1).max(128) }),
      outputSchema: OkSchema,
      handle: async ({ input }) => {
        runtime.deleteSession(input.sessionId);
        return { ok: true };
      },
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<
      {
        readonly sessionId: string;
        readonly content: string;
        readonly displayText?: string | undefined;
        readonly contextTags?: readonly LocalAgentContextTag[] | undefined;
        readonly providerId?: LocalAgentProviderId | undefined;
        readonly model?: string | undefined;
        readonly reasoning?: string | undefined;
        readonly textProviderConfigId?: string | undefined;
        readonly skipCloudMcp?: boolean | undefined;
      },
      { readonly turnId: string; readonly userMessageId: string; readonly assistantMessageId: string },
      AuthorizedCall<{
        readonly sessionId: string;
        readonly content: string;
        readonly displayText?: string | undefined;
        readonly contextTags?: readonly LocalAgentContextTag[] | undefined;
        readonly providerId?: LocalAgentProviderId | undefined;
        readonly model?: string | undefined;
        readonly reasoning?: string | undefined;
        readonly textProviderConfigId?: string | undefined;
        readonly skipCloudMcp?: boolean | undefined;
      }>
    >({
      name: "localAgent.turn.send",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({
        sessionId: z.string().min(1).max(128),
        content: z.string().min(1).max(60_000),
        displayText: z.string().max(60_000).optional(),
        contextTags: z.array(LocalAgentContextTagSchema).max(24).optional(),
        providerId: LocalAgentProviderIdSchema.optional(),
        model: z.string().max(200).optional(),
        reasoning: z.string().max(40).optional(),
        textProviderConfigId: z.string().max(64).optional(),
        skipCloudMcp: z.boolean().optional(),
      }),
      outputSchema: z.strictObject({
        turnId: z.string().min(1),
        userMessageId: z.string().min(1),
        assistantMessageId: z.string().min(1),
      }),
      handle: async ({ input }) => runtime.sendMessage(input),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<
      { readonly sessionId?: string | undefined; readonly turnId?: string | undefined },
      { readonly aborted: boolean },
      AuthorizedCall<{ readonly sessionId?: string | undefined; readonly turnId?: string | undefined }>
    >({
      name: "localAgent.turn.abort",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({
        sessionId: z.string().min(1).max(128).optional(),
        turnId: z.string().min(1).max(128).optional(),
      }),
      outputSchema: z.strictObject({ aborted: z.boolean() }),
      handle: async ({ input }) => ({ aborted: await runtime.abortTurn(input) }),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<
      { readonly forceSystemBrowser?: boolean | undefined },
      CloudMcpAuthStatus,
      AuthorizedCall<{ readonly forceSystemBrowser?: boolean | undefined }>
    >({
      name: "localAgent.cloudMcp.connect",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "external-navigation",
      inputSchema: z.strictObject({
        forceSystemBrowser: z.boolean().optional(),
      }),
      outputSchema: CloudMcpAuthStatusSchema,
      handle: async ({ input }) =>
        runtime.connectCloudMcp({ forceSystemBrowser: input.forceSystemBrowser }),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<Record<string, never>, CloudMcpAuthStatus, AuthorizedCall<Record<string, never>>>({
      name: "localAgent.cloudMcp.disconnect",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: EmptyInputSchema,
      outputSchema: CloudMcpAuthStatusSchema,
      handle: async () => runtime.disconnectCloudMcp(),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<ByokTextProviderSaveInput, readonly ByokTextProviderSummary[], AuthorizedCall<ByokTextProviderSaveInput>>({
      name: "localAgent.byok.saveText",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: ByokTextProviderSaveInputSchema,
      outputSchema: z.array(ByokTextProviderSummarySchema),
      handle: async ({ input }) => runtime.saveTextProvider(input),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<{ readonly id: string }, readonly ByokTextProviderSummary[], AuthorizedCall<{ readonly id: string }>>({
      name: "localAgent.byok.deleteText",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({ id: z.string().min(1).max(64) }),
      outputSchema: z.array(ByokTextProviderSummarySchema),
      handle: async ({ input }) => runtime.deleteTextProvider(input.id),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<
      {
        readonly id?: string | undefined;
        readonly protocol: ByokTextProviderSaveInput["protocol"];
        readonly baseUrl: string;
        readonly model?: string | undefined;
        readonly apiKey?: string | undefined;
      },
      ByokConnectionTestResult,
      AuthorizedCall<{
        readonly id?: string | undefined;
        readonly protocol: ByokTextProviderSaveInput["protocol"];
        readonly baseUrl: string;
        readonly model?: string | undefined;
        readonly apiKey?: string | undefined;
      }>
    >({
      name: "localAgent.byok.testText",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({
        id: z.string().max(64).optional(),
        protocol: ByokTextProtocolSchema,
        baseUrl: z.string().min(1).max(1024),
        model: z.string().max(200).optional(),
        apiKey: z.string().max(4096).optional(),
      }),
      outputSchema: ByokConnectionTestResultSchema,
      handle: async ({ input }) => runtime.testTextProvider(input),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<ByokMediaProviderSaveInput, readonly ByokMediaProviderSummary[], AuthorizedCall<ByokMediaProviderSaveInput>>({
      name: "localAgent.byok.saveMedia",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: ByokMediaProviderSaveInputSchema,
      outputSchema: z.array(ByokMediaProviderSummarySchema),
      handle: async ({ input }) => runtime.saveMediaProvider(input),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<
      { readonly providerId: ByokMediaProviderId },
      readonly ByokMediaProviderSummary[],
      AuthorizedCall<{ readonly providerId: ByokMediaProviderId }>
    >({
      name: "localAgent.byok.deleteMedia",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({ providerId: ByokMediaProviderIdSchema }),
      outputSchema: z.array(ByokMediaProviderSummarySchema),
      handle: async ({ input }) => runtime.deleteMediaProvider(input.providerId),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<
      {
        readonly providerId: ByokMediaProviderId;
        readonly baseUrl?: string | undefined;
        readonly apiKey?: string | undefined;
      },
      ByokConnectionTestResult,
      AuthorizedCall<{
        readonly providerId: ByokMediaProviderId;
        readonly baseUrl?: string | undefined;
        readonly apiKey?: string | undefined;
      }>
    >({
      name: "localAgent.byok.testMedia",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({
        providerId: ByokMediaProviderIdSchema,
        baseUrl: z.string().max(1024).optional(),
        apiKey: z.string().max(4096).optional(),
      }),
      outputSchema: ByokConnectionTestResultSchema,
      handle: async ({ input }) => runtime.testMediaProvider(input),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<
      {
        readonly mediaRoutingMode?: MediaRoutingMode | undefined;
        readonly defaultMediaProviders?: {
          readonly image?: ByokMediaProviderId | null | undefined;
          readonly video?: ByokMediaProviderId | null | undefined;
          readonly audio?: ByokMediaProviderId | null | undefined;
        } | undefined;
      },
      {
        readonly mediaRoutingMode: MediaRoutingMode;
        readonly defaultMediaProviders: {
          readonly image: ByokMediaProviderId | null;
          readonly video: ByokMediaProviderId | null;
          readonly audio: ByokMediaProviderId | null;
        };
      },
      AuthorizedCall<{
        readonly mediaRoutingMode?: MediaRoutingMode | undefined;
        readonly defaultMediaProviders?: {
          readonly image?: ByokMediaProviderId | null | undefined;
          readonly video?: ByokMediaProviderId | null | undefined;
          readonly audio?: ByokMediaProviderId | null | undefined;
        } | undefined;
      }>
    >({
      name: "localAgent.byok.updateMediaRouting",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({
        mediaRoutingMode: MediaRoutingModeSchema.optional(),
        defaultMediaProviders: z
          .strictObject({
            image: ByokMediaProviderIdSchema.nullable().optional(),
            video: ByokMediaProviderIdSchema.nullable().optional(),
            audio: ByokMediaProviderIdSchema.nullable().optional(),
          })
          .optional(),
      }),
      outputSchema: z.strictObject({
        mediaRoutingMode: MediaRoutingModeSchema,
        defaultMediaProviders: z.strictObject({
          image: ByokMediaProviderIdSchema.nullable(),
          video: ByokMediaProviderIdSchema.nullable(),
          audio: ByokMediaProviderIdSchema.nullable(),
        }),
      }),
      handle: async ({ input }) => runtime.updateMediaRoutingSettings(input),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<
      { readonly includeMedia?: boolean | undefined; readonly includeText?: boolean | undefined },
      { readonly importedTextCount: number; readonly importedMediaCount: number; readonly summary: LegacyConfigScanSummary },
      AuthorizedCall<{ readonly includeMedia?: boolean | undefined; readonly includeText?: boolean | undefined }>
    >({
      name: "localAgent.legacy.importScan",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({
        includeMedia: z.boolean().optional(),
        includeText: z.boolean().optional(),
      }),
      outputSchema: z.strictObject({
        importedTextCount: z.number().int().nonnegative(),
        importedMediaCount: z.number().int().nonnegative(),
        summary: LegacyConfigScanSummarySchema,
      }),
      handle: async ({ input }) => runtime.importFromLegacyScan(input),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<
      { readonly payload: string },
      { readonly importedTextCount: number; readonly importedMediaCount: number; readonly summary: LegacyConfigScanSummary },
      AuthorizedCall<{ readonly payload: string }>
    >({
      name: "localAgent.legacy.importPaste",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({ payload: z.string().min(1).max(256_000) }),
      outputSchema: z.strictObject({
        importedTextCount: z.number().int().nonnegative(),
        importedMediaCount: z.number().int().nonnegative(),
        summary: LegacyConfigScanSummarySchema,
      }),
      handle: async ({ input }) => runtime.importFromPastedPayload(input.payload),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<Record<string, never>, LegacyConfigScanSummary, AuthorizedCall<Record<string, never>>>({
      name: "localAgent.legacy.dismiss",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: EmptyInputSchema,
      outputSchema: LegacyConfigScanSummarySchema,
      handle: async () => runtime.dismissLegacyBanner(),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<
      { readonly url: string },
      { readonly opened: boolean; readonly url: string },
      AuthorizedCall<{ readonly url: string }>
    >({
      name: "localAgent.preview.open",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: z.strictObject({ url: z.string().min(1).max(2048) }),
      outputSchema: z.strictObject({ opened: z.boolean(), url: z.string() }),
      handle: async ({ input }) => hooks.openStudioPreview(input.url),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<Record<string, never>, { readonly closed: boolean }, AuthorizedCall<Record<string, never>>>({
      name: "localAgent.preview.close",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "standard",
      inputSchema: EmptyInputSchema,
      outputSchema: z.strictObject({ closed: z.boolean() }),
      handle: async () => hooks.closeStudioPreview(),
    }, consumeAuthorizedCall),
  );

  transport.register(
    defineCapability<
      { readonly url: string },
      { readonly opened: boolean },
      AuthorizedCall<{ readonly url: string }>
    >({
      name: "localAgent.preview.openExternal",
      allowedRoles: ["local-agent-workbench"],
      rateLimitClass: "external-navigation",
      inputSchema: z.strictObject({ url: z.string().min(1).max(2048) }),
      outputSchema: z.strictObject({ opened: z.boolean() }),
      handle: async ({ input }) => hooks.openExternalUrl(input.url),
    }, consumeAuthorizedCall),
  );
}

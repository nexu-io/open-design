import { z } from "zod";

export const AGENT_EXECUTION_MODES = ["cloud", "local"] as const;
export type AgentExecutionMode = (typeof AGENT_EXECUTION_MODES)[number];
export const AgentExecutionModeSchema: z.ZodType<AgentExecutionMode> = z.enum(AGENT_EXECUTION_MODES);

export const LOCAL_AGENT_PROVIDER_IDS = ["claude", "codex", "pi-byok"] as const;
export type LocalAgentProviderId = (typeof LOCAL_AGENT_PROVIDER_IDS)[number];
export const LocalAgentProviderIdSchema: z.ZodType<LocalAgentProviderId> = z.enum(LOCAL_AGENT_PROVIDER_IDS);

export const BYOK_TEXT_PROTOCOLS = [
  "openai",
  "anthropic",
  "google",
  "azure",
  "ollama",
  "senseaudio",
  "aihubmix",
] as const;
export type ByokTextProtocol = (typeof BYOK_TEXT_PROTOCOLS)[number];
export const ByokTextProtocolSchema: z.ZodType<ByokTextProtocol> = z.enum(BYOK_TEXT_PROTOCOLS);

/**
 * All 14 integrated legacy multimodal BYOK providers from Open Design 0.27.x,
 * migrated cleanly as pure HTTP protocol adapters without legacy stubs or plaintext storage.
 */
export const BYOK_MEDIA_PROVIDER_IDS = [
  "openai",
  "volcengine",
  "grok",
  "nanobanana",
  "imagerouter",
  "openrouter",
  "custom-image",
  "fal",
  "leonardo",
  "minimax",
  "elevenlabs",
  "fishaudio",
  "senseaudio",
  "aihubmix",
] as const;
export type ByokMediaProviderId = (typeof BYOK_MEDIA_PROVIDER_IDS)[number];
export const ByokMediaProviderIdSchema: z.ZodType<ByokMediaProviderId> = z.enum(BYOK_MEDIA_PROVIDER_IDS);

export const BYOK_MEDIA_MODALITIES = ["image", "video", "audio"] as const;
export type ByokMediaModality = (typeof BYOK_MEDIA_MODALITIES)[number];
export const ByokMediaModalitySchema: z.ZodType<ByokMediaModality> = z.enum(BYOK_MEDIA_MODALITIES);

export const MEDIA_ROUTING_MODES = ["byok-first", "cloud-only"] as const;
export type MediaRoutingMode = (typeof MEDIA_ROUTING_MODES)[number];
export const MediaRoutingModeSchema: z.ZodType<MediaRoutingMode> = z.enum(MEDIA_ROUTING_MODES);

export type ByokTextProviderSummary = {
  readonly id: string;
  readonly label: string;
  readonly protocol: ByokTextProtocol;
  readonly baseUrl: string;
  readonly defaultModel: string;
  readonly apiVersion?: string | undefined;
  readonly requiresApiKey: boolean;
  readonly hasApiKey: boolean;
  readonly keyMask?: string | undefined;
  readonly source: "keychain" | "env" | "none";
  readonly isDefault: boolean;
  readonly updatedAtMs: number;
}

export const ByokTextProviderSummarySchema: z.ZodType<ByokTextProviderSummary> = z.strictObject({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(120),
  protocol: ByokTextProtocolSchema,
  baseUrl: z.string().max(1024),
  defaultModel: z.string().max(200),
  apiVersion: z.string().max(64).optional(),
  requiresApiKey: z.boolean(),
  hasApiKey: z.boolean(),
  keyMask: z.string().max(32).optional(),
  source: z.enum(["keychain", "env", "none"]),
  isDefault: z.boolean(),
  updatedAtMs: z.number().int().nonnegative(),
}) as z.ZodType<ByokTextProviderSummary>;

export type ByokTextProviderSaveInput = {
  readonly id: string;
  readonly label: string;
  readonly protocol: ByokTextProtocol;
  readonly baseUrl: string;
  readonly defaultModel: string;
  readonly apiVersion?: string | undefined;
  readonly requiresApiKey?: boolean | undefined;
  readonly apiKey?: string | undefined;
  readonly preserveExistingKey?: boolean | undefined;
  readonly setAsDefault?: boolean | undefined;
}

export const ByokTextProviderSaveInputSchema: z.ZodType<ByokTextProviderSaveInput> = z.strictObject({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(120),
  protocol: ByokTextProtocolSchema,
  baseUrl: z.string().max(1024),
  defaultModel: z.string().min(1).max(200),
  apiVersion: z.string().max(64).optional(),
  requiresApiKey: z.boolean().optional(),
  apiKey: z.string().max(4096).optional(),
  preserveExistingKey: z.boolean().optional(),
  setAsDefault: z.boolean().optional(),
}) as z.ZodType<ByokTextProviderSaveInput>;

export type ByokMediaProviderSummary = {
  readonly providerId: ByokMediaProviderId;
  readonly label: string;
  readonly baseUrl: string;
  readonly defaultModel?: string | undefined;
  readonly modalities: readonly ByokMediaModality[];
  readonly hasApiKey: boolean;
  readonly keyMask?: string | undefined;
  readonly source: "keychain" | "env" | "none";
  readonly updatedAtMs: number;
}

export const ByokMediaProviderSummarySchema: z.ZodType<ByokMediaProviderSummary> = z.strictObject({
  providerId: ByokMediaProviderIdSchema,
  label: z.string().min(1).max(120),
  baseUrl: z.string().max(1024),
  defaultModel: z.string().max(200).optional(),
  modalities: z.array(ByokMediaModalitySchema),
  hasApiKey: z.boolean(),
  keyMask: z.string().max(32).optional(),
  source: z.enum(["keychain", "env", "none"]),
  updatedAtMs: z.number().int().nonnegative(),
}) as z.ZodType<ByokMediaProviderSummary>;

export type ByokMediaProviderSaveInput = {
  readonly providerId: ByokMediaProviderId;
  readonly baseUrl?: string | undefined;
  readonly defaultModel?: string | undefined;
  readonly apiKey?: string | undefined;
  readonly preserveExistingKey?: boolean | undefined;
}

export const ByokMediaProviderSaveInputSchema: z.ZodType<ByokMediaProviderSaveInput> = z.strictObject({
  providerId: ByokMediaProviderIdSchema,
  baseUrl: z.string().max(1024).optional(),
  defaultModel: z.string().max(200).optional(),
  apiKey: z.string().max(4096).optional(),
  preserveExistingKey: z.boolean().optional(),
}) as z.ZodType<ByokMediaProviderSaveInput>;

export type LocalAgentModelOption = {
  readonly id: string;
  readonly label: string;
  readonly reasoning?: readonly string[] | undefined;
}

export type LocalAgentCliStatus = {
  readonly id: LocalAgentProviderId;
  readonly label: string;
  readonly kind: "byoa-cli" | "byok-builtin";
  readonly installed: boolean;
  readonly version?: string | undefined;
  readonly authStatus: "ready" | "login-required" | "needs-key" | "not-installed" | "unknown";
  readonly detail?: string | undefined;
  readonly models: readonly LocalAgentModelOption[];
}

export const LocalAgentCliStatusSchema: z.ZodType<LocalAgentCliStatus> = z.strictObject({
  id: LocalAgentProviderIdSchema,
  label: z.string().min(1).max(80),
  kind: z.enum(["byoa-cli", "byok-builtin"]),
  installed: z.boolean(),
  version: z.string().max(64).optional(),
  authStatus: z.enum(["ready", "login-required", "needs-key", "not-installed", "unknown"]),
  detail: z.string().max(400).optional(),
  models: z.array(z.strictObject({
    id: z.string().min(1).max(200),
    label: z.string().min(1).max(200),
    reasoning: z.array(z.string().min(1).max(40)).max(16).optional(),
  })),
}) as z.ZodType<LocalAgentCliStatus>;

export type CloudMcpAuthStatus = {
  readonly connected: boolean;
  readonly endpoint: string;
  readonly accountId: string | null;
  readonly workspaceId: string | null;
  readonly expiresAtMs: number | null;
  readonly scope: string | null;
  readonly toolCount: number | null;
  readonly lastError: string | null;
}

export const CloudMcpAuthStatusSchema: z.ZodType<CloudMcpAuthStatus> = z.strictObject({
  connected: z.boolean(),
  endpoint: z.string().min(1),
  accountId: z.string().nullable(),
  workspaceId: z.string().nullable(),
  expiresAtMs: z.number().int().nonnegative().nullable(),
  scope: z.string().nullable(),
  toolCount: z.number().int().nonnegative().nullable(),
  lastError: z.string().max(400).nullable(),
}) as z.ZodType<CloudMcpAuthStatus>;

export const LOCAL_AGENT_TOOL_CATEGORIES = [
  "command",
  "file_read",
  "file_write",
  "file_edit",
  "file_delete",
  "search",
  "web",
  "mcp",
  "agent",
  "tool",
] as const;
export type LocalAgentToolCategory = (typeof LOCAL_AGENT_TOOL_CATEGORIES)[number];
export const LocalAgentToolCategorySchema: z.ZodType<LocalAgentToolCategory> = z.enum(LOCAL_AGENT_TOOL_CATEGORIES);

export type LocalAgentToolCall = {
  readonly callId: string;
  readonly name: string;
  readonly category?: LocalAgentToolCategory | undefined;
  readonly command?: string | undefined;
  readonly exitCode?: number | undefined;
  readonly argsSummary?: string | undefined;
  readonly status: "running" | "completed" | "failed";
  readonly resultSummary?: string | undefined;
  readonly route?: "byok-media" | "cloud-mcp" | "local" | undefined;
  readonly providerId?: string | undefined;
  readonly studioUrl?: string | undefined;
  readonly startedAtMs?: number | undefined;
  readonly finishedAtMs?: number | undefined;
}

export const LocalAgentToolCallSchema: z.ZodType<LocalAgentToolCall> = z.strictObject({
  callId: z.string().min(1).max(128),
  name: z.string().min(1).max(160),
  category: LocalAgentToolCategorySchema.optional(),
  command: z.string().max(800).optional(),
  exitCode: z.number().int().optional(),
  argsSummary: z.string().max(800).optional(),
  status: z.enum(["running", "completed", "failed"]),
  resultSummary: z.string().max(1200).optional(),
  route: z.enum(["byok-media", "cloud-mcp", "local"]).optional(),
  providerId: z.string().max(64).optional(),
  studioUrl: z.string().max(2048).optional(),
  startedAtMs: z.number().int().nonnegative().optional(),
  finishedAtMs: z.number().int().nonnegative().optional(),
}) as z.ZodType<LocalAgentToolCall>;

export type LocalAgentArtifact = {
  readonly id: string;
  readonly kind: "studio" | "image" | "video" | "audio" | "file";
  readonly title: string;
  readonly studio?: "design" | "game" | "tv" | "motion" | undefined;
  readonly projectId?: string | undefined;
  readonly studioUrl?: string | undefined;
  readonly localPath?: string | undefined;
  readonly mimeType?: string | undefined;
  readonly previewUrl?: string | undefined;
  readonly route?: "byok-media" | "cloud-mcp" | undefined;
  readonly providerId?: string | undefined;
}

export const LocalAgentArtifactSchema: z.ZodType<LocalAgentArtifact> = z.strictObject({
  id: z.string().min(1).max(128),
  kind: z.enum(["studio", "image", "video", "audio", "file"]),
  title: z.string().min(1).max(240),
  studio: z.enum(["design", "game", "tv", "motion"]).optional(),
  projectId: z.string().max(128).optional(),
  studioUrl: z.string().max(2048).optional(),
  localPath: z.string().max(1024).optional(),
  mimeType: z.string().max(120).optional(),
  previewUrl: z.string().max(2_000_000).optional(),
  route: z.enum(["byok-media", "cloud-mcp"]).optional(),
  providerId: z.string().max(64).optional(),
}) as z.ZodType<LocalAgentArtifact>;

export type LocalAgentContextTag = {
  readonly kind: "mode" | "param" | "skill";
  readonly label: string;
};

export const LocalAgentContextTagSchema: z.ZodType<LocalAgentContextTag> = z.strictObject({
  kind: z.enum(["mode", "param", "skill"]),
  label: z.string().min(1).max(120),
}) as z.ZodType<LocalAgentContextTag>;

export type LocalAgentMessage = {
  readonly messageId: string;
  readonly sessionId: string;
  readonly role: "user" | "assistant" | "system";
  readonly content: string;
  readonly displayText?: string | undefined;
  readonly contextTags?: readonly LocalAgentContextTag[] | undefined;
  readonly reasoning?: string | undefined;
  readonly toolCalls?: readonly LocalAgentToolCall[] | undefined;
  readonly artifacts?: readonly LocalAgentArtifact[] | undefined;
  readonly status: "streaming" | "completed" | "failed" | "aborted";
  readonly errorMessage?: string | undefined;
  readonly createdAtMs: number;
}

export const LocalAgentMessageSchema: z.ZodType<LocalAgentMessage> = z.strictObject({
  messageId: z.string().min(1).max(128),
  sessionId: z.string().min(1).max(128),
  role: z.enum(["user", "assistant", "system"]),
  content: z.string(),
  displayText: z.string().optional(),
  contextTags: z.array(LocalAgentContextTagSchema).max(24).optional(),
  reasoning: z.string().optional(),
  toolCalls: z.array(LocalAgentToolCallSchema).optional(),
  artifacts: z.array(LocalAgentArtifactSchema).optional(),
  status: z.enum(["streaming", "completed", "failed", "aborted"]),
  errorMessage: z.string().max(1000).optional(),
  createdAtMs: z.number().int().nonnegative(),
}) as z.ZodType<LocalAgentMessage>;

export type LocalAgentSession = {
  readonly sessionId: string;
  readonly accountKey: string;
  readonly title: string;
  readonly providerId: LocalAgentProviderId;
  readonly model: string;
  readonly textProviderConfigId?: string | undefined;
  readonly providerThreadId?: string | undefined;
  readonly state?: "idle" | "running" | "failed" | "cancelled" | undefined;
  readonly messageCount?: number | undefined;
  readonly lastTurnId?: string | undefined;
  readonly createdAtMs: number;
  readonly updatedAtMs: number;
}

export const LocalAgentSessionSchema: z.ZodType<LocalAgentSession> = z.strictObject({
  sessionId: z.string().min(1).max(128),
  accountKey: z.string().min(1).max(128),
  title: z.string().min(1).max(200),
  providerId: LocalAgentProviderIdSchema,
  model: z.string().max(200),
  textProviderConfigId: z.string().max(64).optional(),
  providerThreadId: z.string().max(256).optional(),
  state: z.enum(["idle", "running", "failed", "cancelled"]).optional(),
  messageCount: z.number().int().nonnegative().optional(),
  lastTurnId: z.string().max(128).optional(),
  createdAtMs: z.number().int().nonnegative(),
  updatedAtMs: z.number().int().nonnegative(),
}) as z.ZodType<LocalAgentSession>;

export type LocalAgentSessionDetail = {
  readonly session: LocalAgentSession;
  readonly messages: readonly LocalAgentMessage[];
}

export const LocalAgentSessionDetailSchema: z.ZodType<LocalAgentSessionDetail> = z.strictObject({
  session: LocalAgentSessionSchema,
  messages: z.array(LocalAgentMessageSchema),
}) as z.ZodType<LocalAgentSessionDetail>;

export type NormalizedAgentEvent =
  | {
      readonly type: "turn.started";
      readonly sessionId: string;
      readonly turnId: string;
      readonly messageId: string;
      readonly providerId: LocalAgentProviderId;
      readonly providerThreadId?: string | undefined;
    }
  | {
      readonly type: "text.delta";
      readonly sessionId: string;
      readonly turnId: string;
      readonly messageId: string;
      readonly delta: string;
    }
  | {
      readonly type: "reasoning.delta";
      readonly sessionId: string;
      readonly turnId: string;
      readonly messageId: string;
      readonly delta: string;
    }
  | {
      readonly type: "tool.started";
      readonly sessionId: string;
      readonly turnId: string;
      readonly messageId: string;
      readonly callId: string;
      readonly name: string;
      readonly category?: LocalAgentToolCategory | undefined;
      readonly command?: string | undefined;
      readonly argsSummary?: string | undefined;
      readonly route?: "byok-media" | "cloud-mcp" | "local" | undefined;
      readonly providerId?: string | undefined;
      readonly startedAtMs?: number | undefined;
    }
  | {
      readonly type: "tool.completed";
      readonly sessionId: string;
      readonly turnId: string;
      readonly messageId: string;
      readonly callId: string;
      readonly ok: boolean;
      readonly name?: string | undefined;
      readonly category?: LocalAgentToolCategory | undefined;
      readonly command?: string | undefined;
      readonly exitCode?: number | undefined;
      readonly summary?: string | undefined;
      readonly route?: "byok-media" | "cloud-mcp" | "local" | undefined;
      readonly providerId?: string | undefined;
      readonly studioUrl?: string | undefined;
      readonly artifact?: LocalAgentArtifact | undefined;
      readonly finishedAtMs?: number | undefined;
    }
  | {
      readonly type: "preview.ready";
      readonly sessionId: string;
      readonly turnId: string;
      readonly studio: "design" | "game" | "tv" | "motion";
      readonly projectId: string;
      readonly studioUrl: string;
      readonly title?: string | undefined;
    }
  | {
      readonly type: "approval.requested";
      readonly sessionId: string;
      readonly turnId: string;
      readonly approvalId: string;
      readonly kind: "spend" | "publish";
      readonly url?: string | undefined;
      readonly detail: string;
    }
  | {
      readonly type: "turn.completed";
      readonly sessionId: string;
      readonly turnId: string;
      readonly messageId: string;
    }
  | {
      readonly type: "turn.failed";
      readonly sessionId: string;
      readonly turnId: string;
      readonly messageId: string;
      readonly code: string;
      readonly message: string;
    };

export const NormalizedAgentEventSchema: z.ZodType<NormalizedAgentEvent> = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("turn.started"),
    sessionId: z.string().min(1),
    turnId: z.string().min(1),
    messageId: z.string().min(1),
    providerId: LocalAgentProviderIdSchema,
    providerThreadId: z.string().optional(),
  }),
  z.strictObject({
    type: z.literal("text.delta"),
    sessionId: z.string().min(1),
    turnId: z.string().min(1),
    messageId: z.string().min(1),
    delta: z.string(),
  }),
  z.strictObject({
    type: z.literal("reasoning.delta"),
    sessionId: z.string().min(1),
    turnId: z.string().min(1),
    messageId: z.string().min(1),
    delta: z.string(),
  }),
  z.strictObject({
    type: z.literal("tool.started"),
    sessionId: z.string().min(1),
    turnId: z.string().min(1),
    messageId: z.string().min(1),
    callId: z.string().min(1),
    name: z.string().min(1),
    category: LocalAgentToolCategorySchema.optional(),
    command: z.string().max(800).optional(),
    argsSummary: z.string().optional(),
    route: z.enum(["byok-media", "cloud-mcp", "local"]).optional(),
    providerId: z.string().optional(),
    startedAtMs: z.number().int().nonnegative().optional(),
  }),
  z.strictObject({
    type: z.literal("tool.completed"),
    sessionId: z.string().min(1),
    turnId: z.string().min(1),
    messageId: z.string().min(1),
    callId: z.string().min(1),
    ok: z.boolean(),
    name: z.string().min(1).optional(),
    category: LocalAgentToolCategorySchema.optional(),
    command: z.string().max(800).optional(),
    exitCode: z.number().int().optional(),
    summary: z.string().optional(),
    route: z.enum(["byok-media", "cloud-mcp", "local"]).optional(),
    providerId: z.string().optional(),
    studioUrl: z.string().optional(),
    artifact: LocalAgentArtifactSchema.optional(),
    finishedAtMs: z.number().int().nonnegative().optional(),
  }),
  z.strictObject({
    type: z.literal("preview.ready"),
    sessionId: z.string().min(1),
    turnId: z.string().min(1),
    studio: z.enum(["design", "game", "tv", "motion"]),
    projectId: z.string().min(1),
    studioUrl: z.string().min(1),
    title: z.string().optional(),
  }),
  z.strictObject({
    type: z.literal("approval.requested"),
    sessionId: z.string().min(1),
    turnId: z.string().min(1),
    approvalId: z.string().min(1),
    kind: z.enum(["spend", "publish"]),
    url: z.string().optional(),
    detail: z.string().min(1),
  }),
  z.strictObject({
    type: z.literal("turn.completed"),
    sessionId: z.string().min(1),
    turnId: z.string().min(1),
    messageId: z.string().min(1),
  }),
  z.strictObject({
    type: z.literal("turn.failed"),
    sessionId: z.string().min(1),
    turnId: z.string().min(1),
    messageId: z.string().min(1),
    code: z.string().min(1),
    message: z.string().min(1),
  }),
]) as z.ZodType<NormalizedAgentEvent>;

export type LegacyDetectedMediaEntry = {
  readonly providerId: ByokMediaProviderId;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly hasKey: boolean;
  readonly keyMask?: string | undefined;
  readonly source: "media-config.json" | "env";
}

export const LegacyDetectedMediaEntrySchema: z.ZodType<LegacyDetectedMediaEntry> = z.strictObject({
  providerId: ByokMediaProviderIdSchema,
  baseUrl: z.string().optional(),
  model: z.string().optional(),
  hasKey: z.boolean(),
  keyMask: z.string().optional(),
  source: z.enum(["media-config.json", "env"]),
}) as z.ZodType<LegacyDetectedMediaEntry>;

export type LegacyDetectedTextHint = {
  readonly id: string;
  readonly label: string;
  readonly protocol: ByokTextProtocol;
  readonly baseUrl: string;
  readonly defaultModel: string;
  readonly keyMask: string;
  readonly source: "media-config-seed" | "env" | "app-config-cli-env";
}

export const LegacyDetectedTextHintSchema: z.ZodType<LegacyDetectedTextHint> = z.strictObject({
  id: z.string().min(1),
  label: z.string().min(1),
  protocol: ByokTextProtocolSchema,
  baseUrl: z.string(),
  defaultModel: z.string(),
  keyMask: z.string(),
  source: z.enum(["media-config-seed", "env", "app-config-cli-env"]),
}) as z.ZodType<LegacyDetectedTextHint>;

export type LegacyConfigScanSummary = {
  readonly foundLegacyDir: boolean;
  readonly legacyDirLabel: string | null;
  readonly mediaEntries: readonly LegacyDetectedMediaEntry[];
  readonly textHints: readonly LegacyDetectedTextHint[];
  readonly preferredLegacyAgentId: string | null;
  readonly localStorageNote: string;
  readonly dismissed: boolean;
}

export const LegacyConfigScanSummarySchema: z.ZodType<LegacyConfigScanSummary> = z.strictObject({
  foundLegacyDir: z.boolean(),
  legacyDirLabel: z.string().nullable(),
  mediaEntries: z.array(LegacyDetectedMediaEntrySchema),
  textHints: z.array(LegacyDetectedTextHintSchema),
  preferredLegacyAgentId: z.string().nullable(),
  localStorageNote: z.string(),
  dismissed: z.boolean(),
}) as z.ZodType<LegacyConfigScanSummary>;

export type LocalAgentDefaultMediaProviders = {
  readonly image: ByokMediaProviderId | null;
  readonly video: ByokMediaProviderId | null;
  readonly audio: ByokMediaProviderId | null;
}

export type LocalAgentActiveTurnSummary = {
  readonly sessionId: string;
  readonly turnId: string;
  readonly messageId: string;
  readonly phase: "running" | "awaiting_approval" | "aborting";
};

export const LocalAgentActiveTurnSummarySchema: z.ZodType<LocalAgentActiveTurnSummary> = z.strictObject({
  sessionId: z.string().min(1).max(128),
  turnId: z.string().min(1).max(128),
  messageId: z.string().min(1).max(128),
  phase: z.enum(["running", "awaiting_approval", "aborting"]),
}) as z.ZodType<LocalAgentActiveTurnSummary>;

export type LocalAgentBootstrapSnapshot = {
  readonly mode: AgentExecutionMode;
  readonly accountId: string | null;
  readonly providers: readonly LocalAgentCliStatus[];
  readonly textProviders: readonly ByokTextProviderSummary[];
  readonly mediaProviders: readonly ByokMediaProviderSummary[];
  readonly mediaRoutingMode: MediaRoutingMode;
  readonly defaultMediaProviders: LocalAgentDefaultMediaProviders;
  readonly cloudMcp: CloudMcpAuthStatus;
  readonly sessions: readonly LocalAgentSession[];
  readonly activeTurn?: LocalAgentActiveTurnSummary | null | undefined;
  readonly legacyScan: LegacyConfigScanSummary;
}

export const LocalAgentBootstrapSnapshotSchema: z.ZodType<LocalAgentBootstrapSnapshot> = z.strictObject({
  mode: AgentExecutionModeSchema,
  accountId: z.string().nullable(),
  providers: z.array(LocalAgentCliStatusSchema),
  textProviders: z.array(ByokTextProviderSummarySchema),
  mediaProviders: z.array(ByokMediaProviderSummarySchema),
  mediaRoutingMode: MediaRoutingModeSchema,
  defaultMediaProviders: z.strictObject({
    image: ByokMediaProviderIdSchema.nullable(),
    video: ByokMediaProviderIdSchema.nullable(),
    audio: ByokMediaProviderIdSchema.nullable(),
  }),
  cloudMcp: CloudMcpAuthStatusSchema,
  sessions: z.array(LocalAgentSessionSchema),
  activeTurn: LocalAgentActiveTurnSummarySchema.nullable().optional(),
  legacyScan: LegacyConfigScanSummarySchema,
}) as z.ZodType<LocalAgentBootstrapSnapshot>;

export type ByokConnectionTestResult = {
  readonly ok: boolean;
  readonly statusCode: number | null;
  readonly latencyMs: number;
  readonly message: string;
  readonly discoveredModels?: readonly string[] | undefined;
}

export const ByokConnectionTestResultSchema: z.ZodType<ByokConnectionTestResult> = z.strictObject({
  ok: z.boolean(),
  statusCode: z.number().int().nullable(),
  latencyMs: z.number().int().nonnegative(),
  message: z.string().max(400),
  discoveredModels: z.array(z.string().max(200)).optional(),
}) as z.ZodType<ByokConnectionTestResult>;

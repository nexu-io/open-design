import type {
  AgentExecutionMode,
  ByokConnectionTestResult,
  ByokMediaModality,
  ByokMediaProviderId,
  ByokMediaProviderSaveInput,
  ByokMediaProviderSummary,
  ByokTextProviderSaveInput,
  ByokTextProviderSummary,
  CloudMcpAuthStatus,
  LegacyConfigScanSummary,
  LocalAgentBootstrapSnapshot,
  LocalAgentCliStatus,
  LocalAgentMessage,
  LocalAgentProviderId,
  LocalAgentSession,
  LocalAgentSessionDetail,
  MediaRoutingMode,
  NormalizedAgentEvent,
} from "@open-design/bridge-contract";

export interface WorkbenchBridge {
  readonly isDemo: boolean;
  bootstrap(): Promise<LocalAgentBootstrapSnapshot>;
  setMode(mode: AgentExecutionMode): Promise<{ readonly mode: AgentExecutionMode }>;
  refreshProviders(): Promise<readonly LocalAgentCliStatus[]>;
  listSessions(): Promise<readonly LocalAgentSession[]>;
  createSession(input?: {
    readonly title?: string;
    readonly providerId?: LocalAgentProviderId;
    readonly model?: string;
    readonly textProviderConfigId?: string;
  }): Promise<LocalAgentSession>;
  getSession(sessionId: string): Promise<LocalAgentSessionDetail | null>;
  deleteSession(sessionId: string): Promise<{ readonly ok: boolean }>;
  sendTurn(input: {
    readonly sessionId: string;
    readonly content: string;
    readonly providerId?: LocalAgentProviderId;
    readonly model?: string;
    readonly textProviderConfigId?: string;
  }): Promise<{ readonly turnId: string; readonly userMessageId: string; readonly assistantMessageId: string }>;
  abortTurn(): Promise<{ readonly aborted: boolean }>;
  connectCloudMcp(): Promise<CloudMcpAuthStatus>;
  disconnectCloudMcp(): Promise<CloudMcpAuthStatus>;
  saveTextProvider(input: ByokTextProviderSaveInput): Promise<readonly ByokTextProviderSummary[]>;
  deleteTextProvider(id: string): Promise<readonly ByokTextProviderSummary[]>;
  testTextProvider(input: {
    readonly id?: string;
    readonly protocol: ByokTextProviderSaveInput["protocol"];
    readonly baseUrl: string;
    readonly model?: string;
    readonly apiKey?: string;
  }): Promise<ByokConnectionTestResult>;
  saveMediaProvider(input: ByokMediaProviderSaveInput): Promise<readonly ByokMediaProviderSummary[]>;
  deleteMediaProvider(providerId: ByokMediaProviderId): Promise<readonly ByokMediaProviderSummary[]>;
  testMediaProvider(input: {
    readonly providerId: ByokMediaProviderId;
    readonly baseUrl?: string;
    readonly apiKey?: string;
  }): Promise<ByokConnectionTestResult>;
  updateMediaRouting(input: {
    readonly mediaRoutingMode?: MediaRoutingMode;
    readonly defaultMediaProviders?: {
      readonly image?: ByokMediaProviderId | null;
      readonly video?: ByokMediaProviderId | null;
      readonly audio?: ByokMediaProviderId | null;
    };
  }): Promise<{
    readonly mediaRoutingMode: MediaRoutingMode;
    readonly defaultMediaProviders: {
      readonly image: ByokMediaProviderId | null;
      readonly video: ByokMediaProviderId | null;
      readonly audio: ByokMediaProviderId | null;
    };
  }>;
  importLegacyScan(): Promise<{
    readonly importedTextCount: number;
    readonly importedMediaCount: number;
    readonly summary: LegacyConfigScanSummary;
  }>;
  importLegacyPaste(payload: string): Promise<{
    readonly importedTextCount: number;
    readonly importedMediaCount: number;
    readonly summary: LegacyConfigScanSummary;
  }>;
  dismissLegacy(): Promise<LegacyConfigScanSummary>;
  openStudioPreview(url: string): Promise<{ readonly opened: boolean; readonly url: string }>;
  closeStudioPreview(): Promise<{ readonly closed: boolean }>;
  openExternalUrl(url: string): Promise<{ readonly opened: boolean }>;
  subscribe(listener: (event: NormalizedAgentEvent) => void): () => void;
}

const DEMO_MEDIA_SVG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 360"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#0b1220"/><stop offset="55%" stop-color="#112822"/><stop offset="100%" stop-color="#00ff08" stop-opacity="0.35"/></linearGradient></defs><rect width="640" height="360" fill="url(#g)"/><circle cx="480" cy="120" r="88" fill="#00ff08" opacity="0.22"/><rect x="44" y="220" width="290" height="84" rx="14" fill="#121212" fill-opacity="0.72" stroke="#00ff08" stroke-opacity="0.55"/><text x="64" y="258" fill="#eaffeb" font-family="sans-serif" font-size="20" font-weight="700">BYOK Direct Render</text><text x="64" y="284" fill="#aaffab" font-family="monospace" font-size="13">volcengine / doubao-seedream-3.0</text></svg>',
  );

function buildInitialMediaProviders(): ByokMediaProviderSummary[] {
  const specs: Array<{
    id: ByokMediaProviderId;
    label: string;
    baseUrl: string;
    model: string;
    modalities: ByokMediaModality[];
    hasKey: boolean;
    mask?: string;
    source: "keychain" | "env" | "none";
  }> = [
    { id: "openai", label: "OpenAI (Image / TTS / Sora)", baseUrl: "https://api.openai.com/v1", model: "gpt-image-1", modalities: ["image", "audio", "video"], hasKey: true, mask: "sk-pro••••9a1f", source: "keychain" },
    { id: "volcengine", label: "Volcengine Ark (Seedream / Seedance)", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", model: "doubao-seedream-3-0-t2i-250415", modalities: ["image", "video"], hasKey: true, mask: "ark-88••••2c0e", source: "keychain" },
    { id: "grok", label: "xAI Grok (Aurora / Imagine)", baseUrl: "https://api.x.ai/v1", model: "grok-2-image", modalities: ["image", "video"], hasKey: false, source: "none" },
    { id: "nanobanana", label: "Google Gemini / Imagen (NanoBanana)", baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-2.5-flash-image-preview", modalities: ["image", "video"], hasKey: true, mask: "AIzaSy••••7xKq", source: "env" },
    { id: "imagerouter", label: "ImageRouter", baseUrl: "https://api.imagerouter.io/v1", model: "openai/gpt-image-1", modalities: ["image", "video"], hasKey: false, source: "none" },
    { id: "openrouter", label: "OpenRouter (Multimodal)", baseUrl: "https://openrouter.ai/api/v1", model: "google/gemini-2.5-flash-image-preview", modalities: ["image"], hasKey: false, source: "none" },
    { id: "custom-image", label: "Custom OpenAI-Compatible Image", baseUrl: "https://api.openai.com/v1", model: "gpt-image-1", modalities: ["image"], hasKey: false, source: "none" },
    { id: "fal", label: "fal.ai (Flux / Kling / Video / Audio)", baseUrl: "https://queue.fal.run", model: "fal-ai/flux/schnell", modalities: ["image", "video", "audio"], hasKey: false, source: "none" },
    { id: "leonardo", label: "Leonardo AI", baseUrl: "https://cloud.leonardo.ai/api/rest/v1", model: "b24e16ff-06e3-43eb-8d33-4416c2d75876", modalities: ["image"], hasKey: false, source: "none" },
    { id: "minimax", label: "MiniMax (Hailuo / T2A / Image)", baseUrl: "https://api.minimax.chat/v1", model: "image-01", modalities: ["image", "video", "audio"], hasKey: false, source: "none" },
    { id: "elevenlabs", label: "ElevenLabs (TTS / SFX)", baseUrl: "https://api.elevenlabs.io/v1", model: "eleven_multilingual_v2", modalities: ["audio"], hasKey: true, mask: "el_92a••••4f0b", source: "keychain" },
    { id: "fishaudio", label: "Fish Audio (TTS)", baseUrl: "https://api.fish.audio/v1", model: "speech-1.6", modalities: ["audio"], hasKey: false, source: "none" },
    { id: "senseaudio", label: "SenseAudio (TTS / Voice)", baseUrl: "https://api.senseaudio.cn/v1", model: "senseaudio-tts-v1", modalities: ["audio"], hasKey: false, source: "none" },
    { id: "aihubmix", label: "AIHubMix (Multimodal Gateway)", baseUrl: "https://aihubmix.com/v1", model: "gpt-image-1", modalities: ["image", "audio", "video"], hasKey: false, source: "none" },
  ];
  return specs.map((s) => ({
    providerId: s.id,
    label: s.label,
    baseUrl: s.baseUrl,
    defaultModel: s.model,
    modalities: s.modalities,
    hasApiKey: s.hasKey,
    ...(s.mask ? { keyMask: s.mask } : {}),
    source: s.source,
    updatedAtMs: s.hasKey ? Date.now() - 3600_000 : 0,
  }));
}

export function createDemoWorkbenchBridge(): WorkbenchBridge {
  const now = Date.now();
  const listeners = new Set<(ev: NormalizedAgentEvent) => void>();
  let mode: AgentExecutionMode = "local";
  let mediaRoutingMode: MediaRoutingMode = "byok-first";
  let defaultMediaProviders: {
    image: ByokMediaProviderId | null;
    video: ByokMediaProviderId | null;
    audio: ByokMediaProviderId | null;
  } = { image: "volcengine", video: "volcengine", audio: "elevenlabs" };

  let cloudMcp: CloudMcpAuthStatus = {
    connected: true,
    endpoint: "https://apps.open-design.ai/mcp",
    accountId: "local-workbench@open-design.ai",
    workspaceId: "ws_opendesign_main",
    expiresAtMs: now + 3600_000,
    scope: "mcp:tools",
    toolCount: 13,
    lastError: null,
  };

  let textProviders: ByokTextProviderSummary[] = [
    {
      id: "anthropic",
      label: "Anthropic (Claude)",
      protocol: "anthropic",
      baseUrl: "https://api.anthropic.com",
      defaultModel: "claude-sonnet-4-5",
      requiresApiKey: true,
      hasApiKey: true,
      keyMask: "sk-ant••••8d2c",
      source: "keychain",
      isDefault: true,
      updatedAtMs: now - 7200_000,
    },
    {
      id: "openai",
      label: "OpenAI",
      protocol: "openai",
      baseUrl: "https://api.openai.com/v1",
      defaultModel: "gpt-5",
      requiresApiKey: true,
      hasApiKey: true,
      keyMask: "sk-pro••••9a1f",
      source: "keychain",
      isDefault: false,
      updatedAtMs: now - 5400_000,
    },
    {
      id: "deepseek",
      label: "DeepSeek",
      protocol: "openai",
      baseUrl: "https://api.deepseek.com/v1",
      defaultModel: "deepseek-chat",
      requiresApiKey: true,
      hasApiKey: false,
      source: "none",
      isDefault: false,
      updatedAtMs: 0,
    },
    {
      id: "google-ai-studio",
      label: "Google Gemini",
      protocol: "google",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      defaultModel: "gemini-2.5-pro",
      requiresApiKey: true,
      hasApiKey: false,
      source: "none",
      isDefault: false,
      updatedAtMs: 0,
    },
    {
      id: "ollama",
      label: "Ollama (Local)",
      protocol: "ollama",
      baseUrl: "http://127.0.0.1:11434/v1",
      defaultModel: "qwen3:32b",
      requiresApiKey: false,
      hasApiKey: false,
      source: "none",
      isDefault: false,
      updatedAtMs: 0,
    },
  ];

  let mediaProviders: ByokMediaProviderSummary[] = buildInitialMediaProviders();

  let legacyScan: LegacyConfigScanSummary = {
    foundLegacyDir: true,
    legacyDirLabel: "Open Design 0.27.x (read-only)",
    mediaEntries: [
      { providerId: "volcengine", baseUrl: "https://ark.cn-beijing.volces.com/api/v3", model: "doubao-seedream-3-0-t2i-250415", hasKey: true, keyMask: "ark-88••••2c0e", source: "media-config.json" },
      { providerId: "elevenlabs", model: "eleven_multilingual_v2", hasKey: true, keyMask: "el_92a••••4f0b", source: "media-config.json" },
    ],
    textHints: [
      { id: "anthropic", label: "Anthropic (Claude)", protocol: "anthropic", baseUrl: "https://api.anthropic.com", defaultModel: "claude-sonnet-4-5", keyMask: "sk-ant••••8d2c", source: "app-config-cli-env" },
    ],
    preferredLegacyAgentId: "claude",
    localStorageNote:
      "Legacy Electron browser Profile is never accessed for isolation; paste legacy config JSON or .env lines if text API keys were only stored in web settings.",
    dismissed: false,
  };

  let sessions: LocalAgentSession[] = [
    {
      sessionId: "las_demo_001",
      accountKey: "demo",
      title: "Neon Runner 2D + BYOK Key Art",
      providerId: "pi-byok",
      model: "anthropic:claude-sonnet-4-5",
      textProviderConfigId: "anthropic",
      createdAtMs: now - 1800_000,
      updatedAtMs: now - 120_000,
    },
    {
      sessionId: "las_demo_002",
      accountKey: "demo",
      title: "Open TV 15s Product Launch Storyboard",
      providerId: "claude",
      model: "claude-sonnet-4-5",
      createdAtMs: now - 9600_000,
      updatedAtMs: now - 4800_000,
    },
  ];

  const messagesBySession = new Map<string, LocalAgentMessage[]>([
    [
      "las_demo_001",
      [
        {
          messageId: "msg_demo_u1",
          sessionId: "las_demo_001",
          role: "user",
          content:
            "Generate a cyber-neon key visual using my Volcengine Seedream BYOK provider, then create an Open Game prototype project via Cloud MCP.",
          status: "completed",
          createdAtMs: now - 180_000,
        },
        {
          messageId: "msg_demo_a1",
          sessionId: "las_demo_001",
          role: "assistant",
          content:
            "Done! I generated the key visual directly through your local Volcengine Ark BYOK endpoint (0 cloud credits used, key stayed in OS Keychain), and scaffolded the Open Game prototype via Open Design Cloud MCP.\n\nClick Open Studio Preview on the card below to inspect the live interactive game canvas side-by-side.",
          reasoning:
            "1. Detected BYOK media routing mode = byok-first with Volcengine configured for image modality.\n2. Executed opendesign_byok_media_generate locally via user's Ark endpoint.\n3. Created Open Game project via Local MCP Relay -> https://apps.open-design.ai/mcp.",
          toolCalls: [
            {
              callId: "call_byok_01",
              name: "opendesign_byok_media_generate",
              argsSummary: '{"modality":"image","providerId":"volcengine","prompt":"Neon cyber runner key visual"}',
              status: "completed",
              resultSummary: "Generated image via BYOK (volcengine / doubao-seedream-3-0-t2i-250415)",
              route: "byok-media",
              providerId: "volcengine",
            },
            {
              callId: "call_mcp_02",
              name: "opendesign_project_write",
              argsSummary: '{"studio":"game","action":"create","title":"Neon Runner 2D"}',
              status: "completed",
              resultSummary: "Created project proj_neon_runner_01 at https://apps.open-design.ai/game/proj_neon_runner_01",
              route: "cloud-mcp",
              studioUrl: "https://apps.open-design.ai/game/proj_neon_runner_01",
            },
          ],
          artifacts: [
            {
              id: "art_img_01",
              kind: "image",
              title: "volcengine image: neon-runner-keyart.png",
              localPath: "~/Library/Application Support/Open Design/local-agent-media/neon-runner-keyart.png",
              mimeType: "image/svg+xml",
              previewUrl: DEMO_MEDIA_SVG,
              route: "byok-media",
              providerId: "volcengine",
            },
            {
              id: "art_studio_01",
              kind: "studio",
              title: "GAME Studio · Neon Runner 2D",
              studio: "game",
              projectId: "proj_neon_runner_01",
              studioUrl: "https://apps.open-design.ai/game/proj_neon_runner_01",
              route: "cloud-mcp",
            },
          ],
          status: "completed",
          createdAtMs: now - 120_000,
        },
      ],
    ],
    ["las_demo_002", []],
  ]);

  const providers = (): LocalAgentCliStatus[] => [
    {
      id: "claude",
      label: "Claude Code",
      kind: "byoa-cli",
      installed: true,
      version: "2.1.12",
      authStatus: "ready",
      detail: "Local CLI ready (/opt/homebrew/bin/claude)",
      models: [
        { id: "claude-sonnet-4-5", label: "Claude Sonnet 4.5" },
        { id: "claude-opus-4-1", label: "Claude Opus 4.1" },
      ],
    },
    {
      id: "codex",
      label: "Codex CLI",
      kind: "byoa-cli",
      installed: true,
      version: "0.42.0",
      authStatus: "ready",
      detail: "Local CLI ready (/opt/homebrew/bin/codex)",
      models: [
        { id: "gpt-5.3-codex", label: "GPT-5.3 Codex" },
        { id: "gpt-5", label: "GPT-5" },
      ],
    },
    {
      id: "pi-byok",
      label: "Pi Agent (BYOK)",
      kind: "byok-builtin",
      installed: true,
      version: "built-in 1.0",
      authStatus: textProviders.some((t) => t.hasApiKey || !t.requiresApiKey) ? "ready" : "needs-key",
      detail: "Using Anthropic (Claude) directly via local OS Keychain",
      models: textProviders
        .filter((t) => t.hasApiKey || !t.requiresApiKey)
        .map((t) => ({ id: `${t.id}:${t.defaultModel}`, label: `${t.label} · ${t.defaultModel}` })),
    },
  ];

  const emit = (ev: NormalizedAgentEvent): void => {
    for (const l of listeners) l(ev);
  };

  return {
    isDemo: true,
    async bootstrap() {
      return {
        mode,
        accountId: cloudMcp.accountId,
        providers: providers(),
        textProviders,
        mediaProviders,
        mediaRoutingMode,
        defaultMediaProviders,
        cloudMcp,
        sessions,
        legacyScan,
      };
    },
    async setMode(next) {
      mode = next;
      return { mode };
    },
    async refreshProviders() {
      return providers();
    },
    async listSessions() {
      return sessions;
    },
    async createSession(input) {
      const created: LocalAgentSession = {
        sessionId: `las_${String(Date.now()).slice(-8)}`,
        accountKey: "demo",
        title: input?.title || "New Local Agent Session",
        providerId: input?.providerId ?? "pi-byok",
        model: input?.model ?? "anthropic:claude-sonnet-4-5",
        ...(input?.textProviderConfigId ? { textProviderConfigId: input.textProviderConfigId } : {}),
        createdAtMs: Date.now(),
        updatedAtMs: Date.now(),
      };
      sessions = [created, ...sessions];
      messagesBySession.set(created.sessionId, []);
      return created;
    },
    async getSession(sessionId) {
      const s = sessions.find((item) => item.sessionId === sessionId);
      if (!s) return null;
      return { session: s, messages: messagesBySession.get(sessionId) ?? [] };
    },
    async deleteSession(sessionId) {
      sessions = sessions.filter((s) => s.sessionId !== sessionId);
      messagesBySession.delete(sessionId);
      return { ok: true };
    },
    async sendTurn(input) {
      const list = messagesBySession.get(input.sessionId) ?? [];
      const userMessageId = `msg_u_${String(Date.now())}`;
      const assistantMessageId = `msg_a_${String(Date.now() + 1)}`;
      const turnId = `turn_${String(Date.now())}`;
      const providerId = input.providerId ?? "pi-byok";

      const userMsg: LocalAgentMessage = {
        messageId: userMessageId,
        sessionId: input.sessionId,
        role: "user",
        content: input.content,
        status: "completed",
        createdAtMs: Date.now(),
      };
      const assistantMsg: LocalAgentMessage = {
        messageId: assistantMessageId,
        sessionId: input.sessionId,
        role: "assistant",
        content: "",
        status: "streaming",
        createdAtMs: Date.now() + 1,
      };
      messagesBySession.set(input.sessionId, [...list, userMsg, assistantMsg]);

      setTimeout(() => {
        emit({ type: "turn.started", sessionId: input.sessionId, turnId, messageId: assistantMessageId, providerId });
        emit({
          type: "text.delta",
          sessionId: input.sessionId,
          turnId,
          messageId: assistantMessageId,
          delta: `Executed via ${providerId} (${input.model ?? "default"}) with local BYOK routing (${mediaRoutingMode}).\n\nPrompt received: "${input.content}"`,
        });
        const updated = (messagesBySession.get(input.sessionId) ?? []).map((m) =>
          m.messageId === assistantMessageId
            ? {
                ...m,
                content: `Executed via ${providerId} (${input.model ?? "default"}) with local BYOK routing (${mediaRoutingMode}).\n\nPrompt received: "${input.content}"`,
                status: "completed" as const,
              }
            : m,
        );
        messagesBySession.set(input.sessionId, updated);
        emit({ type: "turn.completed", sessionId: input.sessionId, turnId, messageId: assistantMessageId });
      }, 280);

      return { turnId, userMessageId, assistantMessageId };
    },
    async abortTurn() {
      return { aborted: true };
    },
    async connectCloudMcp() {
      cloudMcp = { ...cloudMcp, connected: true, toolCount: 13, lastError: null };
      return cloudMcp;
    },
    async disconnectCloudMcp() {
      cloudMcp = { ...cloudMcp, connected: false, toolCount: null };
      return cloudMcp;
    },
    async saveTextProvider(input) {
      const exists = textProviders.some((p) => p.id === input.id);
      const mask = input.apiKey ? `${input.apiKey.slice(0, 6)}••••${input.apiKey.slice(-4)}` : undefined;
      textProviders = textProviders.map((p) => {
        if (p.id !== input.id) {
          return input.setAsDefault ? { ...p, isDefault: false } : p;
        }
        return {
          ...p,
          label: input.label,
          protocol: input.protocol,
          baseUrl: input.baseUrl,
          defaultModel: input.defaultModel,
          hasApiKey: input.apiKey ? true : input.preserveExistingKey === false ? false : p.hasApiKey,
          keyMask: mask ?? (input.preserveExistingKey === false ? undefined : p.keyMask),
          source: input.apiKey ? "keychain" : input.preserveExistingKey === false ? "none" : p.source,
          isDefault: input.setAsDefault ?? p.isDefault,
          updatedAtMs: Date.now(),
        };
      });
      if (!exists) {
        textProviders = [
          ...textProviders,
          {
            id: input.id,
            label: input.label,
            protocol: input.protocol,
            baseUrl: input.baseUrl,
            defaultModel: input.defaultModel,
            requiresApiKey: input.requiresApiKey ?? true,
            hasApiKey: Boolean(input.apiKey),
            ...(mask ? { keyMask: mask } : {}),
            source: input.apiKey ? "keychain" : "none",
            isDefault: Boolean(input.setAsDefault),
            updatedAtMs: Date.now(),
          },
        ];
      }
      return textProviders;
    },
    async deleteTextProvider(id) {
      textProviders = textProviders.map((p) =>
        p.id === id ? { ...p, hasApiKey: false, keyMask: undefined, source: "none" } : p,
      );
      return textProviders;
    },
    async testTextProvider() {
      return {
        ok: true,
        statusCode: 200,
        latencyMs: 142,
        message: "Connected (200 OK · 142ms)",
        discoveredModels: ["claude-sonnet-4-5", "claude-opus-4-1"],
      };
    },
    async saveMediaProvider(input) {
      const mask = input.apiKey ? `${input.apiKey.slice(0, 6)}••••${input.apiKey.slice(-4)}` : undefined;
      mediaProviders = mediaProviders.map((p) =>
        p.providerId !== input.providerId
          ? p
          : {
              ...p,
              baseUrl: input.baseUrl ?? p.baseUrl,
              defaultModel: input.defaultModel ?? p.defaultModel,
              hasApiKey: input.apiKey ? true : input.preserveExistingKey === false ? false : p.hasApiKey,
              keyMask: mask ?? (input.preserveExistingKey === false ? undefined : p.keyMask),
              source: input.apiKey ? "keychain" : input.preserveExistingKey === false ? "none" : p.source,
              updatedAtMs: Date.now(),
            },
      );
      return mediaProviders;
    },
    async deleteMediaProvider(providerId) {
      mediaProviders = mediaProviders.map((p) =>
        p.providerId === providerId ? { ...p, hasApiKey: false, keyMask: undefined, source: "none" } : p,
      );
      return mediaProviders;
    },
    async testMediaProvider() {
      return { ok: true, statusCode: 200, latencyMs: 118, message: "Connected (200 OK · 118ms)" };
    },
    async updateMediaRouting(input) {
      if (input.mediaRoutingMode) mediaRoutingMode = input.mediaRoutingMode;
      if (input.defaultMediaProviders) {
        defaultMediaProviders = { ...defaultMediaProviders, ...input.defaultMediaProviders };
      }
      return { mediaRoutingMode, defaultMediaProviders };
    },
    async importLegacyScan() {
      legacyScan = { ...legacyScan, dismissed: true };
      return { importedTextCount: 1, importedMediaCount: 2, summary: legacyScan };
    },
    async importLegacyPaste() {
      legacyScan = { ...legacyScan, dismissed: true };
      return { importedTextCount: 1, importedMediaCount: 1, summary: legacyScan };
    },
    async dismissLegacy() {
      legacyScan = { ...legacyScan, dismissed: true };
      return legacyScan;
    },
    async openStudioPreview(url) {
      return { opened: true, url };
    },
    async closeStudioPreview() {
      return { closed: true };
    },
    async openExternalUrl() {
      return { opened: true };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

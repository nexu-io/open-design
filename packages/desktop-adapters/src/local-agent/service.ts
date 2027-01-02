import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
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
  LocalAgentActiveTurnSummary,
  LocalAgentBootstrapSnapshot,
  LocalAgentCliStatus,
  LocalAgentContextTag,
  LocalAgentMessage,
  LocalAgentProviderId,
  LocalAgentSession,
  LocalAgentSessionDetail,
  LocalAgentToolCall,
  MediaRoutingMode,
  NormalizedAgentEvent,
} from "@open-design/bridge-contract";
import {
  createInitialLocalAgentTurnState,
  reduceLocalAgentEvent,
  requestLocalAgentAbort,
  shouldAbortLocalAgentOnSessionChange,
  type LocalAgentTurnState,
} from "@open-design/desktop-core";
import { readLocalAgentEnv } from "../os-security/local-agent-env.js";
import { buildSecretBinding, type LocalAgentSecretVault, maskSecret } from "../os-security/secret-vault.js";
import { truncateRedacted } from "../redaction/redact.js";
import {
  parseLegacyImportPayload,
  readEnvMediaKey,
  scanLegacyConfigs,
  type LegacyImportedMediaCredential,
  type LegacyScanFullResult,
} from "../storage/legacy-config-reader.js";
import {
  LocalAgentStore,
  type StoredByokMediaRow,
  type StoredByokTextRow,
} from "../storage/local-agent-store.js";
import { testByokMediaConnection, testByokTextConnection } from "./byok-media.js";
import {
  LocalMcpRelayServer,
  type LocalMediaCredentialLookup,
  type LocalTextMediaFallbackLookup,
} from "./mcp-relay.js";
import { CloudMcpOAuthClient, type CloudMcpAuthorizeRequest } from "./oauth-mcp.js";
import {
  getDefaultHttpTransportFetch,
  setDefaultHttpTransportFetch,
  type HttpTransportFetch,
} from "./http-client.js";
import {
  BYOK_MEDIA_PROVIDER_PRESETS,
  BYOK_TEXT_PRESET_MAP,
  BYOK_TEXT_PROVIDER_PRESETS,
  getMediaPreset,
} from "./presets.js";
import { buildConversationHistoryDigest, buildLocalAgentInstructions } from "./instructions.js";
import { probeClaudeCli, runClaudeTurn } from "./providers/claude.js";
import { probeCodexCli, runCodexTurn } from "./providers/codex.js";
import { runPiByokTurn } from "./providers/pi-byok.js";

export interface LocalAgentRuntimeOptions {
  readonly dataRoot: string;
  readonly secretVault: LocalAgentSecretVault;
  readonly openExternalUrl: (url: string) => Promise<void> | void;
  readonly openAuthorizeUrl?: ((request: CloudMcpAuthorizeRequest) => Promise<void> | void) | undefined;
  readonly transportFetch?: HttpTransportFetch | undefined;
  readonly getMode: () => AgentExecutionMode;
  readonly setMode?: ((mode: AgentExecutionMode) => Promise<void> | void) | undefined;
  readonly getAccountContext: () => { readonly accountKey: string; readonly accountId: string | null };
  readonly mcpEndpoint?: string | undefined;
  readonly legacyCandidateDirs?: readonly string[] | undefined;
  readonly cwd?: string | undefined;
  readonly now?: (() => number) | undefined;
}

export interface SendMessageInput {
  readonly sessionId: string;
  readonly content: string;
  readonly displayText?: string | undefined;
  readonly contextTags?: readonly LocalAgentContextTag[] | undefined;
  readonly providerId?: LocalAgentProviderId | undefined;
  readonly model?: string | undefined;
  readonly reasoning?: string | undefined;
  readonly textProviderConfigId?: string | undefined;
  readonly skipCloudMcp?: boolean | undefined;
}

export interface AbortTurnInput {
  readonly sessionId?: string | undefined;
  readonly turnId?: string | undefined;
}

interface ActiveTurnRecord {
  readonly sessionId: string;
  readonly turnId: string;
  readonly messageId: string;
  readonly abortController: AbortController;
  readonly settledPromise: Promise<void>;
  readonly resolveSettled: () => void;
  phase: "running" | "awaiting_approval" | "aborting";
}

function finalizeToolCallsForPersistence(
  toolCalls: readonly LocalAgentToolCall[],
  terminalStatus: "completed" | "failed",
  finishedAtMs: number,
): readonly LocalAgentToolCall[] {
  return toolCalls.map((tc) =>
    tc.status === "running"
      ? { ...tc, status: terminalStatus, finishedAtMs: tc.finishedAtMs ?? finishedAtMs }
      : tc,
  );
}

export interface LegacyImportResult {
  readonly importedTextCount: number;
  readonly importedMediaCount: number;
  readonly summary: LegacyConfigScanSummary;
}

function sameUrlOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    // fail-open: invalid URLs never match origins
    return false;
  }
}

export class LocalAgentRuntime {
  private readonly dataRoot: string;
  private readonly store: LocalAgentStore;
  private readonly vault: LocalAgentSecretVault;
  private readonly oauthClient: CloudMcpOAuthClient;
  private readonly relay: LocalMcpRelayServer;
  private readonly getMode: () => AgentExecutionMode;
  private readonly setModeCallback?: ((mode: AgentExecutionMode) => Promise<void> | void) | undefined;
  private readonly getAccountContext: () => { readonly accountKey: string; readonly accountId: string | null };
  private readonly legacyCandidateDirs?: readonly string[] | undefined;
  private readonly transportFetch?: HttpTransportFetch | undefined;
  private readonly cwd: string;
  private readonly now: () => number;

  private readonly listeners = new Set<(event: NormalizedAgentEvent) => void>();
  private readonly turnStates = new Map<string, LocalAgentTurnState>();
  private readonly sessionToolFingerprints = new Map<string, string>();
  private readonly staleThreadSessions = new Set<string>();
  private readonly skipCloudMcpSessions = new Set<string>();
  private activeTurnRecord: ActiveTurnRecord | null = null;
  private activeTurnState: LocalAgentTurnState = createInitialLocalAgentTurnState();
  private lastAccountId: string | null = null;
  private disposed = false;
  private cachedCliProviders: {
    readonly atMs: number;
    readonly claude: LocalAgentCliStatus;
    readonly codex: LocalAgentCliStatus;
  } | null = null;
  private cliProbeInFlight: Promise<{
    readonly claude: LocalAgentCliStatus;
    readonly codex: LocalAgentCliStatus;
  }> | null = null;

  public constructor(options: LocalAgentRuntimeOptions) {
    this.dataRoot = options.dataRoot;
    this.getMode = options.getMode;
    this.setModeCallback = options.setMode;
    this.getAccountContext = options.getAccountContext;
    this.legacyCandidateDirs = options.legacyCandidateDirs;
    this.transportFetch = options.transportFetch;
    if (options.transportFetch) {
      setDefaultHttpTransportFetch(options.transportFetch);
    }
    this.cwd = options.cwd ?? readLocalAgentEnv().home;
    this.now = options.now ?? (() => Date.now());
    this.lastAccountId = options.getAccountContext().accountId;

    this.store = LocalAgentStore.open(join(options.dataRoot, "local-agent", "local-agent.sqlite"));
    this.vault = options.secretVault;

    const envEndpoint = readLocalAgentEnv().mcpEndpointOverride;
    this.oauthClient = new CloudMcpOAuthClient({
      store: this.store,
      vault: this.vault,
      accountKey: () => this.getAccountContext().accountKey,
      accountId: () => this.getAccountContext().accountId,
      mcpEndpoint: options.mcpEndpoint ?? (envEndpoint || undefined),
      openExternalUrl: options.openExternalUrl,
      openAuthorizeUrl: options.openAuthorizeUrl,
      transportFetch: options.transportFetch,
      now: this.now,
    });

    this.relay = new LocalMcpRelayServer({
      oauthClient: this.oauthClient,
      mediaOutputDir: (sessionId) =>
        join(this.dataRoot, "local-agent-media", sessionId ?? this.activeTurnState.sessionId ?? "shared"),
      getMediaRoutingConfig: () => this.buildMediaRoutingConfig(),
      onEvent: (event) => this.emitEvent(event),
    });
  }

  public async start(): Promise<void> {
    await this.relay.start();
  }

  public async dispose(): Promise<void> {
    this.disposed = true;
    await this.abortTurn();
    await this.relay.stop();
    this.store.close();
    if (this.transportFetch && getDefaultHttpTransportFetch() === this.transportFetch) {
      setDefaultHttpTransportFetch(null);
    }
  }

  public subscribe(listener: (event: NormalizedAgentEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public isTurnActive(): boolean {
    return this.activeTurnRecord !== null;
  }

  public getActiveTurnSummary(): LocalAgentActiveTurnSummary | null {
    const rec = this.activeTurnRecord;
    if (!rec) return null;
    return {
      sessionId: rec.sessionId,
      turnId: rec.turnId,
      messageId: rec.messageId,
      phase: rec.phase,
    };
  }

  public getActiveTurnState(): LocalAgentTurnState {
    return this.activeTurnState;
  }

  public getRelayUrl(): string {
    return this.relay.getRelayUrl();
  }

  public getMediaRootDir(): string {
    return join(this.dataRoot, "local-agent-media");
  }

  public getOAuthClient(): CloudMcpOAuthClient {
    return this.oauthClient;
  }

  public async handleAccountSessionChange(input: {
    readonly nextAccountId: string | null;
    readonly nextSessionPhase: "SignedOut" | "Hydrating" | "Active" | "Draining";
  }): Promise<boolean> {
    const shouldAbort = shouldAbortLocalAgentOnSessionChange({
      previousAccountId: this.lastAccountId,
      nextAccountId: input.nextAccountId,
      nextSessionPhase: input.nextSessionPhase,
    });
    this.lastAccountId = input.nextAccountId;
    if (shouldAbort) {
      await this.abortTurn();
      this.relay.resetAccountState();
      this.oauthClient.resetAccountState();
      this.sessionToolFingerprints.clear();
      this.staleThreadSessions.clear();
      this.skipCloudMcpSessions.clear();
    }
    return shouldAbort;
  }

  public getPersistedExecutionMode(): AgentExecutionMode {
    return this.store.getSettings().agentExecutionMode;
  }

  public async setExecutionMode(mode: AgentExecutionMode): Promise<AgentExecutionMode> {
    if (mode === "cloud") {
      await this.abortTurn();
    }
    this.store.saveSettings({ agentExecutionMode: mode });
    await this.setModeCallback?.(mode);
    return this.getMode();
  }

  public async getBootstrapSnapshot(): Promise<LocalAgentBootstrapSnapshot> {
    const { accountId } = this.getAccountContext();
    const [providers, textProviders, mediaProviders, cloudMcp] = await Promise.all([
      this.detectProviders(),
      this.listTextProviders(),
      this.listMediaProviders(),
      this.oauthClient.getStatus(),
    ]);
    const settings = this.store.getSettings();
    const sessions = this.listSessions();
    const legacyScan = this.scanLegacy().summary;

    return {
      mode: this.getMode(),
      accountId,
      providers,
      textProviders,
      mediaProviders,
      mediaRoutingMode: settings.mediaRoutingMode,
      defaultMediaProviders: settings.defaultMediaProviders,
      cloudMcp,
      sessions,
      activeTurn: this.getActiveTurnSummary(),
      legacyScan,
    };
  }

  private async probeCliProviders(forceRefresh = false): Promise<{
    readonly claude: LocalAgentCliStatus;
    readonly codex: LocalAgentCliStatus;
  }> {
    const nowMs = this.now();
    if (!forceRefresh && this.cachedCliProviders && nowMs - this.cachedCliProviders.atMs < 60_000) {
      return {
        claude: this.cachedCliProviders.claude,
        codex: this.cachedCliProviders.codex,
      };
    }
    if (!forceRefresh && this.cliProbeInFlight) {
      return this.cliProbeInFlight;
    }
    const probeTask = (async () => {
      const [claude, codex] = await Promise.all([probeClaudeCli(), probeCodexCli()]);
      this.cachedCliProviders = { atMs: this.now(), claude, codex };
      return { claude, codex };
    })();
    if (!forceRefresh) {
      this.cliProbeInFlight = probeTask.finally(() => {
        if (this.cliProbeInFlight === probeTask) {
          this.cliProbeInFlight = null;
        }
      });
      return this.cliProbeInFlight;
    }
    return probeTask;
  }

  public async detectProviders(options?: {
    readonly forceRefresh?: boolean | undefined;
  }): Promise<readonly LocalAgentCliStatus[]> {
    const [{ claude, codex }, textProviders] = await Promise.all([
      this.probeCliProviders(options?.forceRefresh === true),
      this.listTextProviders(),
    ]);
    const configuredText = textProviders.filter((p) => p.updatedAtMs > 0 && (!p.requiresApiKey || p.hasApiKey));
    const defaultText = configuredText.find((p) => p.isDefault) ?? configuredText[0];
    const piModels = configuredText.length > 0
      ? configuredText.map((p) => ({
          id: `${p.id}:${p.defaultModel}`,
          label: `${p.label} · ${p.defaultModel}`,
        }))
      : BYOK_TEXT_PROVIDER_PRESETS.slice(0, 4).map((preset) => ({
          id: `${preset.id}:${preset.defaultModel}`,
          label: `${preset.label} · ${preset.defaultModel}`,
        }));

    const piStatus: LocalAgentCliStatus = {
      id: "pi-byok",
      label: "Pi Agent (BYOK)",
      kind: "byok-builtin",
      installed: true,
      version: "built-in 1.0",
      authStatus: defaultText ? "ready" : "needs-key",
      detail: defaultText
        ? `Using ${defaultText.label} (${defaultText.defaultModel}) directly via local Keychain`
        : "Configure a local Text BYOK API key (or Ollama) in BYOK Settings to activate built-in Pi Agent.",
      models: piModels,
    };

    return [claude, codex, piStatus];
  }

  public async listTextProviders(): Promise<readonly ByokTextProviderSummary[]> {
    const saved = new Map(this.store.listTextProviders().map((row) => [row.id, row]));
    const out: ByokTextProviderSummary[] = [];

    for (const preset of BYOK_TEXT_PROVIDER_PRESETS) {
      const row = saved.get(preset.id);
      if (row) {
        out.push(this.toTextSummary(row));
        saved.delete(preset.id);
      } else {
        out.push({
          id: preset.id,
          label: preset.label,
          protocol: preset.protocol,
          baseUrl: preset.defaultBaseUrl,
          defaultModel: preset.defaultModel,
          requiresApiKey: preset.requiresApiKey,
          hasApiKey: false,
          source: "none",
          isDefault: false,
          updatedAtMs: 0,
        });
      }
    }
    for (const extra of saved.values()) {
      out.push(this.toTextSummary(extra));
    }
    return out;
  }

  public async saveTextProvider(input: ByokTextProviderSaveInput): Promise<readonly ByokTextProviderSummary[]> {
    const existing = this.store.getTextProvider(input.id);
    const preset = BYOK_TEXT_PRESET_MAP.get(input.id);
    const requiresApiKey = input.requiresApiKey ?? preset?.requiresApiKey ?? (input.protocol !== "ollama");
    const baseUrl = input.baseUrl.trim();

    let encryptedKeyB64: string | null = existing?.encryptedKeyB64 ?? null;
    let keyMask: string | null = existing?.keyMask ?? null;

    if (input.apiKey !== undefined && input.apiKey.trim().length > 0) {
      const sealed = await this.vault.seal(
        buildSecretBinding({
          scope: "local-agent",
          env: "desktop",
          id: input.id,
          kind: "byok-text-key",
          baseUrl,
        }),
        input.apiKey.trim(),
      );
      encryptedKeyB64 = sealed.ciphertextB64;
      keyMask = sealed.mask;
    } else if (input.preserveExistingKey === false) {
      encryptedKeyB64 = null;
      keyMask = null;
    } else if (existing?.encryptedKeyB64 && existing.baseUrl !== baseUrl) {
      if (!sameUrlOrigin(existing.baseUrl, baseUrl)) {
        throw new Error(
          `Changing the endpoint origin for ${existing.label} requires re-entering the API key.`,
        );
      }
      // Same-origin path tweak (e.g. /v1 -> /v1/beta): re-bind secret tuple safely.
      const prevSecret = await this.unsealTextKey(existing);
      if (!prevSecret) {
        throw new Error(
          `Could not decrypt existing API key for ${existing.label} to re-bind the new Base URL. Please re-enter the API key.`,
        );
      }
      const sealed = await this.vault.seal(
        buildSecretBinding({
          scope: "local-agent",
          env: "desktop",
          id: input.id,
          kind: "byok-text-key",
          baseUrl,
        }),
        prevSecret,
      );
      encryptedKeyB64 = sealed.ciphertextB64;
      keyMask = sealed.mask;
    }

    const row: StoredByokTextRow = {
      id: input.id,
      label: input.label.trim(),
      protocol: input.protocol,
      baseUrl,
      defaultModel: input.defaultModel.trim(),
      apiVersion: input.apiVersion?.trim() || null,
      requiresApiKey,
      encryptedKeyB64,
      keyMask,
      isDefault: input.setAsDefault ?? existing?.isDefault ?? false,
      updatedAtMs: this.now(),
    };
    this.store.upsertTextProvider(row);
    return this.listTextProviders();
  }

  public async deleteTextProvider(id: string): Promise<readonly ByokTextProviderSummary[]> {
    this.store.deleteTextProvider(id);
    return this.listTextProviders();
  }

  public async testTextProvider(input: {
    readonly id?: string | undefined;
    readonly protocol: ByokTextProviderSaveInput["protocol"];
    readonly baseUrl: string;
    readonly model?: string | undefined;
    readonly apiKey?: string | undefined;
  }): Promise<ByokConnectionTestResult> {
    let resolvedKey = input.apiKey?.trim() ?? "";
    if (!resolvedKey && input.id) {
      const row = this.store.getTextProvider(input.id);
      if (row) {
        if (!sameUrlOrigin(row.baseUrl, input.baseUrl)) {
          return {
            ok: false,
            latencyMs: 0,
            statusCode: null,
            message: "Enter an API key when testing a different endpoint origin.",
          };
        }
        resolvedKey = (await this.unsealTextKey(row)) ?? "";
      }
    }
    return testByokTextConnection({
      protocol: input.protocol,
      baseUrl: input.baseUrl,
      apiKey: resolvedKey,
      model: input.model,
    });
  }

  public async listMediaProviders(): Promise<readonly ByokMediaProviderSummary[]> {
    const saved = new Map(this.store.listMediaProviders().map((row) => [row.providerId, row]));
    const envKeys = readLocalAgentEnv().namedKeys;
    const out: ByokMediaProviderSummary[] = [];

    for (const preset of BYOK_MEDIA_PROVIDER_PRESETS) {
      const row = saved.get(preset.providerId);
      if (row && row.encryptedKeyB64) {
        out.push({
          providerId: preset.providerId,
          label: preset.label,
          baseUrl: row.baseUrl || preset.defaultBaseUrl,
          defaultModel: row.defaultModel || preset.defaultModel,
          modalities: preset.modalities,
          hasApiKey: true,
          ...(row.keyMask ? { keyMask: row.keyMask } : {}),
          source: "keychain" as const,
          updatedAtMs: row.updatedAtMs,
        });
        continue;
      }
      const effectiveBaseUrl = row?.baseUrl || preset.defaultBaseUrl;
      const envKey = sameUrlOrigin(effectiveBaseUrl, preset.defaultBaseUrl)
        ? readEnvMediaKey(preset.providerId, envKeys)
        : "";
      // Hide unverified legacy 0.27.x presets unless the user already configured or migrated a key.
      if (preset.visibility === "legacy" && !envKey) {
        continue;
      }
      out.push({
        providerId: preset.providerId,
        label: preset.label,
        baseUrl: effectiveBaseUrl,
        defaultModel: row?.defaultModel || preset.defaultModel,
        modalities: preset.modalities,
        hasApiKey: envKey.length > 0,
        ...(envKey ? { keyMask: maskSecret(envKey) } : {}),
        source: envKey ? ("env" as const) : ("none" as const),
        updatedAtMs: row?.updatedAtMs ?? 0,
      });
    }
    return out;
  }

  public async saveMediaProvider(input: ByokMediaProviderSaveInput): Promise<readonly ByokMediaProviderSummary[]> {
    const existing = this.store.getMediaProvider(input.providerId);
    const preset = getMediaPreset(input.providerId);
    const baseUrl = input.baseUrl?.trim() || existing?.baseUrl || preset.defaultBaseUrl;

    let encryptedKeyB64: string | null = existing?.encryptedKeyB64 ?? null;
    let keyMask: string | null = existing?.keyMask ?? null;
    if (input.apiKey !== undefined && input.apiKey.trim().length > 0) {
      const sealed = await this.vault.seal(
        buildSecretBinding({
          scope: "local-agent",
          env: "desktop",
          id: input.providerId,
          kind: "byok-media-key",
          baseUrl,
        }),
        input.apiKey.trim(),
      );
      encryptedKeyB64 = sealed.ciphertextB64;
      keyMask = sealed.mask;
    } else if (input.preserveExistingKey === false) {
      encryptedKeyB64 = null;
      keyMask = null;
    } else if (!existing?.encryptedKeyB64 && !sameUrlOrigin(preset.defaultBaseUrl, baseUrl) && readEnvMediaKey(input.providerId)) {
      throw new Error(
        `Setting a custom endpoint origin for ${preset.label} requires entering an explicit API key (environment keys are bound to the default origin).`,
      );
    } else if (existing?.encryptedKeyB64 && existing.baseUrl !== baseUrl) {
      if (!sameUrlOrigin(existing.baseUrl, baseUrl)) {
        throw new Error(
          `Changing the endpoint origin for ${preset.label} requires re-entering the API key.`,
        );
      }
      const prevSecret = await this.unsealMediaKey(existing);
      if (!prevSecret) {
        throw new Error(
          `Could not decrypt existing API key for ${preset.label} to re-bind the new Base URL. Please re-enter the API key.`,
        );
      }
      const sealed = await this.vault.seal(
        buildSecretBinding({
          scope: "local-agent",
          env: "desktop",
          id: input.providerId,
          kind: "byok-media-key",
          baseUrl,
        }),
        prevSecret,
      );
      encryptedKeyB64 = sealed.ciphertextB64;
      keyMask = sealed.mask;
    }

    const row: StoredByokMediaRow = {
      providerId: input.providerId,
      baseUrl,
      defaultModel: input.defaultModel?.trim() || existing?.defaultModel || preset.defaultModel,
      encryptedKeyB64,
      keyMask,
      updatedAtMs: this.now(),
    };
    this.store.upsertMediaProvider(row);
    return this.listMediaProviders();
  }

  public async deleteMediaProvider(providerId: ByokMediaProviderId): Promise<readonly ByokMediaProviderSummary[]> {
    this.store.deleteMediaProvider(providerId);
    return this.listMediaProviders();
  }

  public async testMediaProvider(input: {
    readonly providerId: ByokMediaProviderId;
    readonly baseUrl?: string | undefined;
    readonly apiKey?: string | undefined;
  }): Promise<ByokConnectionTestResult> {
    const preset = getMediaPreset(input.providerId);
    const row = this.store.getMediaProvider(input.providerId);
    const targetBaseUrl = input.baseUrl?.trim() || row?.baseUrl || preset.defaultBaseUrl;
    let resolvedKey = input.apiKey?.trim() ?? "";
    if (!resolvedKey) {
      if (row) {
        if (!sameUrlOrigin(row.baseUrl || preset.defaultBaseUrl, targetBaseUrl)) {
          return {
            ok: false,
            latencyMs: 0,
            statusCode: null,
            message: "Enter an API key when testing a different endpoint origin.",
          };
        }
        resolvedKey = (await this.unsealMediaKey(row)) ?? "";
      }
      if (!resolvedKey) {
        if (!sameUrlOrigin(preset.defaultBaseUrl, targetBaseUrl)) {
          return {
            ok: false,
            latencyMs: 0,
            statusCode: null,
            message: "Enter an API key when testing a custom endpoint origin.",
          };
        }
        resolvedKey = readEnvMediaKey(input.providerId);
      }
    }
    return testByokMediaConnection({
      providerId: input.providerId,
      baseUrl: targetBaseUrl,
      apiKey: resolvedKey,
    });
  }

  public updateMediaRoutingSettings(patch: {
    readonly mediaRoutingMode?: MediaRoutingMode | undefined;
    readonly defaultMediaProviders?: {
      readonly image?: ByokMediaProviderId | null | undefined;
      readonly video?: ByokMediaProviderId | null | undefined;
      readonly audio?: ByokMediaProviderId | null | undefined;
    } | undefined;
  }): {
    readonly mediaRoutingMode: MediaRoutingMode;
    readonly defaultMediaProviders: Readonly<Record<ByokMediaModality, ByokMediaProviderId | null>>;
  } {
    const current = this.store.getSettings();
    const nextDefaults = patch.defaultMediaProviders
      ? {
          image:
            patch.defaultMediaProviders.image !== undefined
              ? patch.defaultMediaProviders.image
              : current.defaultMediaProviders.image,
          video:
            patch.defaultMediaProviders.video !== undefined
              ? patch.defaultMediaProviders.video
              : current.defaultMediaProviders.video,
          audio:
            patch.defaultMediaProviders.audio !== undefined
              ? patch.defaultMediaProviders.audio
              : current.defaultMediaProviders.audio,
        }
      : undefined;
    const updated = this.store.saveSettings({
      ...(patch.mediaRoutingMode !== undefined ? { mediaRoutingMode: patch.mediaRoutingMode } : {}),
      ...(nextDefaults !== undefined ? { defaultMediaProviders: nextDefaults } : {}),
    });
    return {
      mediaRoutingMode: updated.mediaRoutingMode,
      defaultMediaProviders: updated.defaultMediaProviders,
    };
  }

  public scanLegacy(): LegacyScanFullResult {
    const settings = this.store.getSettings();
    return scanLegacyConfigs({
      candidateDirs: this.legacyCandidateDirs,
      includeEnv: true,
      dismissed: settings.legacyMigrationDismissed,
    });
  }

  public dismissLegacyBanner(): LegacyConfigScanSummary {
    this.store.saveSettings({ legacyMigrationDismissed: true });
    return this.scanLegacy().summary;
  }

  private async importMediaCredential(media: LegacyImportedMediaCredential): Promise<boolean> {
    const preset = getMediaPreset(media.providerId);
    const existing = this.store.getMediaProvider(media.providerId);
    // Environment keys are bound to the preset origin; never rebind them onto a saved custom endpoint.
    if (media.source === "env" && existing?.baseUrl && !sameUrlOrigin(existing.baseUrl, preset.defaultBaseUrl)) {
      return false;
    }
    await this.saveMediaProvider({
      providerId: media.providerId,
      baseUrl: media.baseUrl ?? preset.defaultBaseUrl,
      defaultModel: media.model,
      apiKey: media.apiKey,
    });
    return true;
  }

  public async importFromLegacyScan(options?: {
    readonly includeMedia?: boolean | undefined;
    readonly includeText?: boolean | undefined;
  }): Promise<LegacyImportResult> {
    const scan = this.scanLegacy();
    let importedTextCount = 0;
    let importedMediaCount = 0;

    if (options?.includeMedia !== false) {
      for (const media of scan.mediaCredentials) {
        if (await this.importMediaCredential(media)) importedMediaCount += 1;
      }
    }
    if (options?.includeText !== false) {
      for (const text of scan.textCredentials) {
        await this.saveTextProvider({
          id: text.id,
          label: text.label,
          protocol: text.protocol,
          baseUrl: text.baseUrl,
          defaultModel: text.defaultModel,
          apiKey: text.apiKey,
          setAsDefault: importedTextCount === 0,
        });
        importedTextCount += 1;
      }
    }
    this.store.saveSettings({ legacyMigrationDismissed: true });
    return {
      importedTextCount,
      importedMediaCount,
      summary: this.scanLegacy().summary,
    };
  }

  public async importFromPastedPayload(rawText: string): Promise<LegacyImportResult> {
    const parsed = parseLegacyImportPayload(rawText);
    let importedTextCount = 0;
    let importedMediaCount = 0;
    for (const text of parsed.textCredentials) {
      await this.saveTextProvider({
        id: text.id,
        label: text.label,
        protocol: text.protocol,
        baseUrl: text.baseUrl,
        defaultModel: text.defaultModel,
        apiKey: text.apiKey,
        setAsDefault: importedTextCount === 0,
      });
      importedTextCount += 1;
    }
    for (const media of parsed.mediaCredentials) {
      if (await this.importMediaCredential(media)) importedMediaCount += 1;
    }
    if (importedTextCount + importedMediaCount > 0) {
      this.store.saveSettings({ legacyMigrationDismissed: true });
    }
    return {
      importedTextCount,
      importedMediaCount,
      summary: this.scanLegacy().summary,
    };
  }

  private markExistingThreadsStale(): void {
    const { accountKey } = this.getAccountContext();
    for (const s of this.store.listSessions(accountKey)) {
      if (s.providerThreadId) {
        this.staleThreadSessions.add(s.sessionId);
      }
    }
  }

  public async connectCloudMcp(
    signalOrOptions?: AbortSignal | { readonly signal?: AbortSignal | undefined; readonly forceSystemBrowser?: boolean | undefined },
  ): Promise<CloudMcpAuthStatus> {
    const signal =
      signalOrOptions && "aborted" in signalOrOptions
        ? signalOrOptions
        : signalOrOptions?.signal;
    await this.oauthClient.connectInteractive(signalOrOptions);
    this.relay.notifyAuthStateChanged();
    this.skipCloudMcpSessions.clear();
    this.markExistingThreadsStale();
    await this.relay.listAvailableTools(signal);
    return this.oauthClient.getStatus();
  }

  public async disconnectCloudMcp(): Promise<CloudMcpAuthStatus> {
    this.relay.resetAccountState();
    this.markExistingThreadsStale();
    return this.oauthClient.disconnect();
  }

  public listSessions(): readonly LocalAgentSession[] {
    const sessions = this.store.listSessions(this.getAccountContext().accountKey);
    const active = this.activeTurnRecord;
    if (!active) return sessions;
    return sessions.map((session) =>
      session.sessionId === active.sessionId
        ? { ...session, state: "running", lastTurnId: active.turnId }
        : session,
    );
  }

  public createSession(input?: {
    readonly title?: string | undefined;
    readonly providerId?: LocalAgentProviderId | undefined;
    readonly model?: string | undefined;
    readonly textProviderConfigId?: string | undefined;
  }): LocalAgentSession {
    const nowMs = this.now();
    const session: LocalAgentSession = {
      sessionId: `las_${randomUUID().slice(0, 12)}`,
      accountKey: this.getAccountContext().accountKey,
      title: input?.title?.trim() || "New Local Agent Session",
      providerId: input?.providerId ?? "pi-byok",
      model: input?.model ?? "default",
      ...(input?.textProviderConfigId ? { textProviderConfigId: input.textProviderConfigId } : {}),
      createdAtMs: nowMs,
      updatedAtMs: nowMs,
    };
    this.store.upsertSession(session);
    return session;
  }

  public getSessionDetail(sessionId: string): LocalAgentSessionDetail | null {
    const { accountKey } = this.getAccountContext();
    const session = this.store.getSession(accountKey, sessionId);
    if (!session) return null;
    const rawMessages = this.store.listMessages(sessionId);
    const active = this.activeTurnRecord;
    const isActiveForSession = active !== null && active.sessionId === sessionId;
    const liveTurnState = isActiveForSession ? this.turnStates.get(active.turnId) : undefined;

    const messages =
      isActiveForSession && liveTurnState
        ? rawMessages.map((msg) => {
            if (msg.messageId !== active.messageId || msg.status !== "streaming") return msg;
            return {
              ...msg,
              content: liveTurnState.text || msg.content,
              ...(liveTurnState.reasoning
                ? { reasoning: liveTurnState.reasoning }
                : msg.reasoning
                  ? { reasoning: msg.reasoning }
                  : {}),
              ...(liveTurnState.toolCalls.length > 0
                ? { toolCalls: liveTurnState.toolCalls }
                : msg.toolCalls
                  ? { toolCalls: msg.toolCalls }
                  : {}),
              ...(liveTurnState.artifacts.length > 0
                ? { artifacts: liveTurnState.artifacts }
                : msg.artifacts
                  ? { artifacts: msg.artifacts }
                  : {}),
            };
          })
        : rawMessages;

    const lastAssistant = [...messages].reverse().find((m) => m.role === "assistant");
    const derivedState: LocalAgentSession["state"] = isActiveForSession
      ? "running"
      : lastAssistant?.status === "streaming"
        ? "running"
        : lastAssistant?.status === "failed"
          ? "failed"
          : lastAssistant?.status === "aborted"
            ? "cancelled"
            : "idle";
    const lastTurnId = isActiveForSession
      ? active.turnId
      : messages.length > 0
        ? messages[messages.length - 1]?.messageId
        : undefined;

    const enrichedSession: LocalAgentSession = {
      ...session,
      state: derivedState,
      messageCount: messages.length,
      ...(lastTurnId ? { lastTurnId } : {}),
    };
    return { session: enrichedSession, messages };
  }

  public renameSession(sessionId: string, title: string): LocalAgentSession | null {
    const trimmed = title.trim();
    if (!trimmed) {
      throw new Error("Session title cannot be empty");
    }
    const { accountKey } = this.getAccountContext();
    const renamed = this.store.renameSession(accountKey, sessionId, trimmed.slice(0, 200), this.now());
    if (!renamed) return null;
    const active = this.activeTurnRecord;
    if (active && active.sessionId === renamed.sessionId) {
      return { ...renamed, state: "running", lastTurnId: active.turnId };
    }
    return renamed;
  }

  public deleteSession(sessionId: string): void {
    const { accountKey } = this.getAccountContext();
    const session = this.store.getSession(accountKey, sessionId);
    if (!session) return;
    if (this.activeTurnRecord?.sessionId === session.sessionId) {
      this.abortActiveTurn();
    }
    this.sessionToolFingerprints.delete(session.sessionId);
    this.staleThreadSessions.delete(session.sessionId);
    this.skipCloudMcpSessions.delete(session.sessionId);
    this.store.deleteSession(accountKey, session.sessionId);
    const codexHomes = resolve(this.dataRoot, "local-agent", "codex-homes");
    const sessionHome = resolve(codexHomes, session.sessionId);
    const rel = relative(codexHomes, sessionHome);
    if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return;
    void rm(sessionHome, {
      recursive: true,
      force: true,
    }).catch(() => {
      // fail-open: persistent codex session dir may not exist
    });
  }

  public abortActiveTurn(): boolean {
    const record = this.activeTurnRecord;
    if (!record) return false;
    record.phase = "aborting";
    this.activeTurnState = requestLocalAgentAbort(this.activeTurnState);
    record.abortController.abort();
    this.relay.revokeNonce();
    return true;
  }

  public async abortTurn(target?: AbortTurnInput): Promise<boolean> {
    const record = this.activeTurnRecord;
    if (!record) return false;
    if (target?.sessionId && record.sessionId !== target.sessionId) {
      return false;
    }
    if (target?.turnId && record.turnId !== target.turnId) {
      return false;
    }
    record.phase = "aborting";
    this.activeTurnState = requestLocalAgentAbort(this.activeTurnState);
    record.abortController.abort();
    this.relay.revokeNonce();
    await Promise.race([
      record.settledPromise,
      new Promise<void>((resolveWait) => {
        const timer = setTimeout(resolveWait, 2500);
        timer.unref();
      }),
    ]);
    return true;
  }

  public async sendMessage(input: SendMessageInput): Promise<{
    readonly turnId: string;
    readonly userMessageId: string;
    readonly assistantMessageId: string;
  }> {
    if (this.activeTurnRecord) {
      throw new Error(
        `A local agent turn is already running in session ${this.activeTurnRecord.sessionId}. Stop it before starting another.`,
      );
    }
    const { accountKey } = this.getAccountContext();
    const session = this.store.getSession(accountKey, input.sessionId);
    if (!session) {
      throw new Error(`Session not found: ${input.sessionId}`);
    }
    const prompt = input.content.trim();
    if (!prompt) {
      throw new Error("Message content cannot be empty");
    }

    const displayText = input.displayText?.trim() || undefined;
    const contextTags = input.contextTags && input.contextTags.length > 0 ? input.contextTags : undefined;

    if (input.skipCloudMcp === true) {
      this.skipCloudMcpSessions.add(session.sessionId);
    } else if (input.skipCloudMcp === false) {
      this.skipCloudMcpSessions.delete(session.sessionId);
    }
    const skipCloudMcp = this.skipCloudMcpSessions.has(session.sessionId);

    const providerId = input.providerId ?? session.providerId;
    const model = input.model ?? session.model;
    const textProviderConfigId = input.textProviderConfigId ?? session.textProviderConfigId;
    const providerChanged =
      session.providerId !== providerId ||
      (providerId === "pi-byok" &&
        Boolean(textProviderConfigId && session.textProviderConfigId && textProviderConfigId !== session.textProviderConfigId));
    const nowMs = this.now();

    const historyBefore = this.store.listMessages(session.sessionId);
    const shouldAutoTitle = historyBefore.length === 0 && session.title === "New Local Agent Session";
    const titleSource = displayText ?? prompt;
    const nextTitle = shouldAutoTitle ? titleSource.slice(0, 48) : session.title;
    const updatedSession: LocalAgentSession = {
      sessionId: session.sessionId,
      accountKey: session.accountKey,
      title: nextTitle,
      providerId,
      model,
      ...(textProviderConfigId ? { textProviderConfigId } : {}),
      ...(!providerChanged && session.providerThreadId ? { providerThreadId: session.providerThreadId } : {}),
      createdAtMs: session.createdAtMs,
      updatedAtMs: nowMs,
    };
    this.store.upsertSession(updatedSession);

    const userMessageId = `msg_${randomUUID().slice(0, 12)}`;
    const assistantMessageId = `msg_${randomUUID().slice(0, 12)}`;
    const turnId = `turn_${randomUUID().slice(0, 12)}`;

    this.store.upsertMessage({
      messageId: userMessageId,
      sessionId: session.sessionId,
      role: "user",
      content: prompt,
      ...(displayText ? { displayText } : {}),
      ...(contextTags ? { contextTags } : {}),
      status: "completed",
      createdAtMs: nowMs,
    });
    this.store.upsertMessage({
      messageId: assistantMessageId,
      sessionId: session.sessionId,
      role: "assistant",
      content: "",
      status: "streaming",
      createdAtMs: nowMs + 1,
    });

    const abortController = new AbortController();
    let resolveSettled = (): void => undefined;
    const settledPromise = new Promise<void>((resolvePromise) => {
      resolveSettled = resolvePromise;
    });
    const record: ActiveTurnRecord = {
      sessionId: session.sessionId,
      turnId,
      messageId: assistantMessageId,
      abortController,
      settledPromise,
      resolveSettled,
      phase: "running",
    };
    this.activeTurnRecord = record;

    let relayNonce: string;
    try {
      await this.relay.start();
      relayNonce = this.relay.issueRunNonce({
        sessionId: session.sessionId,
        turnId,
        messageId: assistantMessageId,
        skipCloudMcp,
      });
    } catch (error) {
      if (this.activeTurnRecord === record) {
        this.activeTurnRecord = null;
      }
      record.resolveSettled();
      const errMsg = truncateRedacted(error instanceof Error ? error.message : "Failed to start local relay", 1000);
      if (!this.disposed) {
        this.store.upsertMessage({
          messageId: assistantMessageId,
          sessionId: session.sessionId,
          role: "assistant",
          content: "",
          status: "failed",
          errorMessage: errMsg,
          createdAtMs: this.now(),
        });
      }
      throw error;
    }

    this.turnStates.set(turnId, createInitialLocalAgentTurnState());
    this.emitEvent({
      type: "turn.started",
      sessionId: session.sessionId,
      turnId,
      messageId: assistantMessageId,
      providerId,
      ...(updatedSession.providerThreadId ? { providerThreadId: updatedSession.providerThreadId } : {}),
    });

    void this.executeTurnAsync({
      session: updatedSession,
      historyBefore,
      prompt,
      providerId,
      providerChanged,
      skipCloudMcp,
      model,
      reasoning: input.reasoning,
      textProviderConfigId,
      turnId,
      assistantMessageId,
      relayNonce,
      record,
    });

    return { turnId, userMessageId, assistantMessageId };
  }

  private async executeTurnAsync(args: {
    readonly session: LocalAgentSession;
    readonly historyBefore: readonly LocalAgentMessage[];
    readonly prompt: string;
    readonly providerId: LocalAgentProviderId;
    readonly providerChanged: boolean;
    readonly skipCloudMcp: boolean;
    readonly model: string;
    readonly reasoning?: string | undefined;
    readonly textProviderConfigId?: string | undefined;
    readonly turnId: string;
    readonly assistantMessageId: string;
    readonly relayNonce: string;
    readonly record: ActiveTurnRecord;
  }): Promise<void> {
    const {
      session,
      historyBefore,
      prompt,
      providerId,
      providerChanged,
      skipCloudMcp,
      model,
      reasoning,
      textProviderConfigId,
      turnId,
      assistantMessageId,
      relayNonce,
      record,
    } = args;
    const { abortController } = record;

    try {
      const availableTools = await this.relay.listAvailableTools(abortController.signal, { skipCloudMcp });
      const toolNames = availableTools.map((tool) => tool.name).sort();
      const toolFingerprint = `${skipCloudMcp ? "local-only:" : "full:"}${toolNames.join(",")}`;
      const byokMediaAvailable = toolNames.includes("opendesign_byok_media_generate");
      const cloudMcpConnected = !skipCloudMcp && toolNames.some((name) => name !== "opendesign_byok_media_generate");
      const systemInstructions = buildLocalAgentInstructions({
        providerId,
        cloudMcpConnected,
        byokMediaAvailable,
        toolNames,
      });

      const prevFingerprint = this.sessionToolFingerprints.get(session.sessionId);
      const toolsChanged =
        Boolean(session.providerThreadId) &&
        (this.staleThreadSessions.has(session.sessionId) ||
          (prevFingerprint !== undefined && prevFingerprint !== toolFingerprint));
      const mustResetCliThread = providerChanged || toolsChanged;
      const effectiveResumeThreadId = mustResetCliThread ? undefined : session.providerThreadId;
      const carryHistory = (mustResetCliThread || !effectiveResumeThreadId) && historyBefore.length > 0;
      const carryReason = providerChanged
        ? "Switched local agent engine mid-conversation; continue seamlessly from the prior context below."
        : undefined;
      const carriedDigest = carryHistory ? buildConversationHistoryDigest(historyBefore, carryReason) : "";
      const effectiveCliPrompt = carriedDigest ? `${carriedDigest}\n\n${prompt}` : prompt;

      let nextThreadId = effectiveResumeThreadId;
      if (providerId === "claude") {
        const res = await runClaudeTurn({
          sessionId: session.sessionId,
          turnId,
          messageId: assistantMessageId,
          prompt: effectiveCliPrompt,
          instructions: systemInstructions,
          model,
          reasoning,
          resumeThreadId: effectiveResumeThreadId,
          cwd: this.cwd,
          relayUrl: this.relay.getRelayUrl(),
          relayNonce,
          signal: abortController.signal,
          onEvent: (ev) => this.emitEvent(ev),
        });
        nextThreadId = res.providerThreadId ?? nextThreadId;
      } else if (providerId === "codex") {
        const res = await runCodexTurn({
          sessionId: session.sessionId,
          turnId,
          messageId: assistantMessageId,
          prompt: effectiveCliPrompt,
          instructions: systemInstructions,
          model,
          reasoning,
          resumeThreadId: effectiveResumeThreadId,
          sessionHomeDir: join(this.dataRoot, "local-agent", "codex-homes", session.sessionId),
          cwd: this.cwd,
          relayUrl: this.relay.getRelayUrl(),
          relayNonce,
          signal: abortController.signal,
          onEvent: (ev) => this.emitEvent(ev),
        });
        nextThreadId = res.providerThreadId ?? nextThreadId;
      } else {
        const resolvedProvider = await this.resolveActiveTextProvider(textProviderConfigId, model);
        await runPiByokTurn({
          sessionId: session.sessionId,
          turnId,
          messageId: assistantMessageId,
          history: historyBefore,
          userPrompt: prompt,
          systemInstructions,
          skipCloudMcp,
          provider: resolvedProvider,
          relay: this.relay,
          signal: abortController.signal,
          onEvent: (ev) => this.emitEvent(ev),
        });
        nextThreadId = undefined;
      }
      this.sessionToolFingerprints.set(session.sessionId, toolFingerprint);
      this.staleThreadSessions.delete(session.sessionId);

      const finishedAtMs = this.now();
      const finalState = this.turnStates.get(turnId) ?? createInitialLocalAgentTurnState();
      const convergedTools = finalizeToolCallsForPersistence(finalState.toolCalls, "completed", finishedAtMs);
      const latestSession = !this.disposed ? this.store.getSession(session.accountKey, session.sessionId) : null;
      if (latestSession) {
        this.store.upsertMessage({
          messageId: assistantMessageId,
          sessionId: session.sessionId,
          role: "assistant",
          content: finalState.text,
          ...(finalState.reasoning ? { reasoning: finalState.reasoning } : {}),
          ...(convergedTools.length > 0 ? { toolCalls: convergedTools } : {}),
          ...(finalState.artifacts.length > 0 ? { artifacts: finalState.artifacts } : {}),
          status: "completed",
          createdAtMs: finishedAtMs,
        });
        this.store.upsertSession({
          ...latestSession,
          ...(nextThreadId ? { providerThreadId: nextThreadId } : {}),
          updatedAtMs: finishedAtMs,
        });
      }
      this.emitEvent({
        type: "turn.completed",
        sessionId: session.sessionId,
        turnId,
        messageId: assistantMessageId,
      });
    } catch (error) {
      const aborted = abortController.signal.aborted;
      const errMsg = aborted
        ? "Turn aborted"
        : truncateRedacted(error instanceof Error ? error.message : "Local agent execution failed", 1000);
      const finishedAtMs = this.now();
      const finalState = this.turnStates.get(turnId) ?? createInitialLocalAgentTurnState();
      const convergedTools = finalizeToolCallsForPersistence(finalState.toolCalls, "failed", finishedAtMs);
      if (!this.disposed && this.store.getSession(session.accountKey, session.sessionId)) {
        this.store.upsertMessage({
          messageId: assistantMessageId,
          sessionId: session.sessionId,
          role: "assistant",
          content: finalState.text,
          ...(finalState.reasoning ? { reasoning: finalState.reasoning } : {}),
          ...(convergedTools.length > 0 ? { toolCalls: convergedTools } : {}),
          ...(finalState.artifacts.length > 0 ? { artifacts: finalState.artifacts } : {}),
          status: aborted ? "aborted" : "failed",
          errorMessage: errMsg,
          createdAtMs: finishedAtMs,
        });
      }
      this.emitEvent({
        type: "turn.failed",
        sessionId: session.sessionId,
        turnId,
        messageId: assistantMessageId,
        code: aborted ? "ABORTED" : "EXEC_FAILED",
        message: errMsg,
      });
    } finally {
      this.turnStates.delete(turnId);
      if (this.activeTurnRecord === record) {
        this.activeTurnRecord = null;
      }
      this.relay.revokeNonce(relayNonce);
      record.resolveSettled();
    }
  }

  private async resolveActiveTextProvider(
    preferredId: string | undefined,
    modelHint: string,
  ): Promise<{
    readonly id: string;
    readonly label: string;
    readonly protocol: StoredByokTextRow["protocol"];
    readonly baseUrl: string;
    readonly model: string;
    readonly apiKey: string;
    readonly apiVersion?: string | undefined;
  }> {
    const rows = this.store.listTextProviders();
    let targetId = preferredId;
    let modelOverride = modelHint;

    const firstColon = modelHint.indexOf(":");
    if (firstColon > 0) {
      const prefix = modelHint.slice(0, firstColon);
      const rest = modelHint.slice(firstColon + 1);
      if (rest && (rows.some((r) => r.id === prefix) || BYOK_TEXT_PRESET_MAP.has(prefix))) {
        targetId = prefix;
        modelOverride = rest;
      }
    }

    const row =
      (targetId ? rows.find((r) => r.id === targetId) : undefined) ??
      rows.find((r) => r.isDefault) ??
      rows.find((r) => !r.requiresApiKey || Boolean(r.encryptedKeyB64));

    if (!row) {
      throw new Error(
        "No Text BYOK provider configured for built-in Pi Agent. Open BYOK Settings to configure an API key or Ollama endpoint.",
      );
    }

    const apiKey = (await this.unsealTextKey(row)) ?? "";
    if (row.requiresApiKey && !apiKey) {
      throw new Error(`API key is missing or could not be decrypted for ${row.label}. Re-save the key in BYOK Settings.`);
    }

    const resolvedModel =
      modelOverride && modelOverride !== "default" && !modelOverride.startsWith(`${row.id}:`)
        ? modelOverride
        : modelOverride.startsWith(`${row.id}:`)
          ? modelOverride.slice(row.id.length + 1)
          : row.defaultModel;

    return {
      id: row.id,
      label: row.label,
      protocol: row.protocol,
      baseUrl: row.baseUrl,
      model: resolvedModel || row.defaultModel,
      apiKey,
      ...(row.apiVersion ? { apiVersion: row.apiVersion } : {}),
    };
  }

  private async buildMediaRoutingConfig(): Promise<{
    readonly mode: MediaRoutingMode;
    readonly defaultMediaProviders: Readonly<Record<ByokMediaModality, ByokMediaProviderId | null>>;
    readonly credentials: readonly LocalMediaCredentialLookup[];
    readonly textFallbacks: readonly LocalTextMediaFallbackLookup[];
  }> {
    const settings = this.store.getSettings();
    const rows = new Map(this.store.listMediaProviders().map((r) => [r.providerId, r]));
    const envKeys = readLocalAgentEnv().namedKeys;
    const credentials: LocalMediaCredentialLookup[] = [];

    for (const preset of BYOK_MEDIA_PROVIDER_PRESETS) {
      const row = rows.get(preset.providerId);
      const effectiveBaseUrl = row?.baseUrl || preset.defaultBaseUrl;
      let resolvedKey = row ? (await this.unsealMediaKey(row)) ?? "" : "";
      if (!resolvedKey && sameUrlOrigin(effectiveBaseUrl, preset.defaultBaseUrl)) {
        resolvedKey = readEnvMediaKey(preset.providerId, envKeys);
      }
      if (resolvedKey) {
        credentials.push({
          providerId: preset.providerId,
          apiKey: resolvedKey,
          baseUrl: effectiveBaseUrl,
          defaultModel: row?.defaultModel || preset.defaultModel,
          modalities: preset.modalities,
        });
      }
    }

    const textFallbacks: LocalTextMediaFallbackLookup[] = [];
    for (const textRow of this.store.listTextProviders()) {
      const key = await this.unsealTextKey(textRow);
      if (key) {
        textFallbacks.push({
          id: textRow.id,
          protocol: textRow.protocol,
          baseUrl: textRow.baseUrl,
          apiKey: key,
          isDefault: textRow.isDefault,
        });
      }
    }

    return {
      mode: settings.mediaRoutingMode,
      defaultMediaProviders: settings.defaultMediaProviders,
      credentials,
      textFallbacks,
    };
  }

  private async unsealTextKey(row: StoredByokTextRow): Promise<string | null> {
    if (!row.encryptedKeyB64) return null;
    try {
      const opened = await this.vault.unseal(
        buildSecretBinding({
          scope: "local-agent",
          env: "desktop",
          id: row.id,
          kind: "byok-text-key",
          baseUrl: row.baseUrl,
        }),
        row.encryptedKeyB64,
      );
      return opened.secret;
    } catch {
      // fail-open: unreadable keychain entry prompts user to re-enter key
      return null;
    }
  }

  private async unsealMediaKey(row: StoredByokMediaRow): Promise<string | null> {
    if (!row.encryptedKeyB64) return null;
    try {
      const opened = await this.vault.unseal(
        buildSecretBinding({
          scope: "local-agent",
          env: "desktop",
          id: row.providerId,
          kind: "byok-media-key",
          baseUrl: row.baseUrl,
        }),
        row.encryptedKeyB64,
      );
      return opened.secret;
    } catch {
      // fail-open: unreadable keychain entry falls back to env or re-entry
      return null;
    }
  }

  private toTextSummary(row: StoredByokTextRow): ByokTextProviderSummary {
    return {
      id: row.id,
      label: row.label,
      protocol: row.protocol,
      baseUrl: row.baseUrl,
      defaultModel: row.defaultModel,
      ...(row.apiVersion ? { apiVersion: row.apiVersion } : {}),
      requiresApiKey: row.requiresApiKey,
      hasApiKey: Boolean(row.encryptedKeyB64),
      ...(row.keyMask ? { keyMask: row.keyMask } : {}),
      source: row.encryptedKeyB64 ? "keychain" : "none",
      isDefault: row.isDefault,
      updatedAtMs: row.updatedAtMs,
    };
  }

  private emitEvent(event: NormalizedAgentEvent): void {
    this.activeTurnState = reduceLocalAgentEvent(this.activeTurnState, event);
    const prevTurnState = this.turnStates.get(event.turnId);
    if (prevTurnState) {
      this.turnStates.set(event.turnId, reduceLocalAgentEvent(prevTurnState, event));
    }
    for (const listener of this.listeners) {
      try {
        listener(event);
      } catch {
        // fail-open: listener error must not disrupt agent turn execution
      }
    }
  }
}

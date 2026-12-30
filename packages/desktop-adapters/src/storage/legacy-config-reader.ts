import { closeSync, constants, fstatSync, lstatSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  BYOK_MEDIA_PROVIDER_IDS,
  type ByokMediaProviderId,
  type ByokTextProtocol,
  type LegacyConfigScanSummary,
  type LegacyDetectedMediaEntry,
  type LegacyDetectedTextHint,
} from "@open-design/bridge-contract";
import { readLocalAgentEnv, type LocalAgentEnvSnapshot } from "../os-security/local-agent-env.js";
import { maskSecret } from "../os-security/secret-vault.js";

const MAX_LEGACY_CONFIG_BYTES = 2 * 1024 * 1024;
const MEDIA_PROVIDER_SET: ReadonlySet<string> = new Set(BYOK_MEDIA_PROVIDER_IDS);

export interface LegacyImportedMediaCredential {
  readonly providerId: ByokMediaProviderId;
  readonly apiKey: string;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly source: "media-config.json" | "env";
}

export interface LegacyImportedTextCredential {
  readonly id: string;
  readonly label: string;
  readonly protocol: ByokTextProtocol;
  readonly baseUrl: string;
  readonly defaultModel: string;
  readonly apiKey: string;
  readonly source: "media-config-seed" | "env" | "app-config-cli-env" | "manual-import";
}

export interface LegacyScanFullResult {
  readonly summary: LegacyConfigScanSummary;
  readonly mediaCredentials: readonly LegacyImportedMediaCredential[];
  readonly textCredentials: readonly LegacyImportedTextCredential[];
}

function readRegularUtf8File(filePath: string): string | null {
  try {
    const stat = lstatSync(filePath, { throwIfNoEntry: false });
    if (!stat || !stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_LEGACY_CONFIG_BYTES) {
      return null;
    }
    const fd = openSync(filePath, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
    try {
      const opened = fstatSync(fd);
      if (!opened.isFile() || opened.dev !== stat.dev || opened.ino !== stat.ino) return null;
      return readFileSync(fd, "utf8");
    } finally {
      closeSync(fd);
    }
  } catch {
    // fail-open: unreadable or missing legacy files simply report no detected legacy config
    return null;
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/**
 * Candidate read-only legacy 0.27.x data directories (strictly honoring
 * `contracts/legacy-handoff-v1.json`: neverMutateLegacyDataDir & neverReadLegacyElectronProfile).
 * Never inspects Chromium/Electron LevelDB or localStorage directories.
 */
export function defaultLegacyDataDirs(env: LocalAgentEnvSnapshot = readLocalAgentEnv()): string[] {
  const { home, platform, appData, xdgConfigHome } = env;
  if (platform === "darwin") {
    const root = join(home, "Library", "Application Support", "Open Design");
    return [
      join(root, "namespaces", "release-stable", "data"),
      join(root, "namespaces", "release-stable-intel", "data"),
      join(root, "data"),
      join(home, ".open-design"),
    ];
  }
  if (platform === "win32") {
    const root = join(appData, "Open Design");
    return [
      join(root, "namespaces", "release-stable-win", "data"),
      join(root, "data"),
      join(home, ".open-design"),
    ];
  }
  return [
    join(xdgConfigHome, "Open Design", "data"),
    join(home, ".open-design"),
  ];
}

const LEGACY_MEDIA_ENV_MAP: Readonly<Record<ByokMediaProviderId, readonly string[]>> = {
  openai: ["OD_OPENAI_API_KEY", "OPENAI_API_KEY", "AZURE_API_KEY", "AZURE_OPENAI_API_KEY"],
  volcengine: ["OD_VOLCENGINE_API_KEY", "ARK_API_KEY", "VOLCENGINE_API_KEY"],
  grok: ["OD_GROK_API_KEY", "XAI_API_KEY"],
  nanobanana: ["OD_NANOBANANA_API_KEY", "GOOGLE_API_KEY", "GEMINI_API_KEY"],
  imagerouter: ["OD_IMAGEROUTER_API_KEY", "IMAGEROUTER_API_KEY"],
  openrouter: ["OD_OPENROUTER_API_KEY", "OPENROUTER_API_KEY"],
  "custom-image": ["OD_CUSTOM_IMAGE_API_KEY", "CUSTOM_IMAGE_API_KEY"],
  fal: ["OD_FAL_KEY", "FAL_KEY"],
  leonardo: ["OD_LEONARDO_API_KEY", "LEONARDO_API_KEY"],
  minimax: ["OD_MINIMAX_API_KEY", "MINIMAX_API_KEY"],
  elevenlabs: ["OD_ELEVENLABS_API_KEY", "ELEVENLABS_API_KEY"],
  fishaudio: ["OD_FISHAUDIO_API_KEY", "FISH_AUDIO_API_KEY"],
  senseaudio: ["OD_SENSEAUDIO_API_KEY", "SENSEAUDIO_API_KEY"],
  aihubmix: ["OD_AIHUBMIX_API_KEY", "AIHUBMIX_API_KEY"],
};

export function readEnvMediaKey(
  providerId: ByokMediaProviderId,
  namedKeys: Readonly<Record<string, string>> = readLocalAgentEnv().namedKeys,
): string {
  for (const envName of LEGACY_MEDIA_ENV_MAP[providerId] ?? []) {
    const val = namedKeys[envName]?.trim() ?? "";
    if (val) return val;
  }
  return "";
}

export function scanLegacyConfigs(options?: {
  readonly candidateDirs?: readonly string[] | undefined;
  readonly includeEnv?: boolean | undefined;
  readonly dismissed?: boolean | undefined;
  readonly env?: LocalAgentEnvSnapshot | undefined;
}): LegacyScanFullResult {
  const env = options?.env ?? readLocalAgentEnv();
  const dirs = options?.candidateDirs ?? defaultLegacyDataDirs(env);
  const includeEnv = options?.includeEnv ?? true;
  let foundDir: string | null = null;
  let mediaJson: Record<string, unknown> | null = null;
  let appConfigJson: Record<string, unknown> | null = null;

  for (const dir of dirs) {
    const mediaRaw = readRegularUtf8File(join(dir, "media-config.json"));
    const appRaw = readRegularUtf8File(join(dir, "app-config.json"));
    if (mediaRaw !== null || appRaw !== null) {
      foundDir = dir;
      if (mediaRaw !== null) {
        try {
          const parsed: unknown = JSON.parse(mediaRaw);
          if (isPlainRecord(parsed)) mediaJson = parsed;
        } catch {
          // fail-open: ignore malformed legacy media-config.json
        }
      }
      if (appRaw !== null) {
        try {
          const parsed: unknown = JSON.parse(appRaw);
          if (isPlainRecord(parsed)) appConfigJson = parsed;
        } catch {
          // fail-open: ignore malformed legacy app-config.json
        }
      }
      break;
    }
  }

  const mediaMap = new Map<ByokMediaProviderId, LegacyImportedMediaCredential>();
  const textMap = new Map<string, LegacyImportedTextCredential>();

  if (mediaJson && isPlainRecord(mediaJson.providers)) {
    for (const [rawId, rawEntry] of Object.entries(mediaJson.providers)) {
      if (!MEDIA_PROVIDER_SET.has(rawId) || !isPlainRecord(rawEntry)) continue;
      const providerId = rawId as ByokMediaProviderId;
      const entryKey = typeof rawEntry.apiKey === "string" ? rawEntry.apiKey.trim() : "";
      const baseUrl = typeof rawEntry.baseUrl === "string" && rawEntry.baseUrl.trim()
        ? rawEntry.baseUrl.trim()
        : undefined;
      const model = typeof rawEntry.model === "string" && rawEntry.model.trim()
        ? rawEntry.model.trim()
        : undefined;
      if (!entryKey) continue;
      mediaMap.set(providerId, { providerId, apiKey: entryKey, baseUrl, model, source: "media-config.json" });

      // Legacy chat proxy mirrored OpenAI / OpenRouter / Volcengine / Google / AIHubMix keys into media-config.json.
      if (providerId === "openai" && !textMap.has("openai")) {
        textMap.set("openai", {
          id: "openai",
          label: "OpenAI",
          protocol: "openai",
          baseUrl: baseUrl ?? "https://api.openai.com/v1",
          defaultModel: "gpt-5",
          apiKey: entryKey,
          source: "media-config-seed",
        });
      } else if (providerId === "openrouter" && !textMap.has("openrouter")) {
        textMap.set("openrouter", {
          id: "openrouter",
          label: "OpenRouter",
          protocol: "openai",
          baseUrl: baseUrl ?? "https://openrouter.ai/api/v1",
          defaultModel: "anthropic/claude-sonnet-4.5",
          apiKey: entryKey,
          source: "media-config-seed",
        });
      } else if (providerId === "volcengine" && !textMap.has("volcengine")) {
        textMap.set("volcengine", {
          id: "volcengine",
          label: "Volcengine Ark",
          protocol: "openai",
          baseUrl: baseUrl ?? "https://ark.cn-beijing.volces.com/api/v3",
          defaultModel: "doubao-seed-1-6-250615",
          apiKey: entryKey,
          source: "media-config-seed",
        });
      } else if (providerId === "aihubmix" && !textMap.has("aihubmix")) {
        textMap.set("aihubmix", {
          id: "aihubmix",
          label: "AIHubMix",
          protocol: "aihubmix",
          baseUrl: baseUrl ?? "https://aihubmix.com/v1",
          defaultModel: "gpt-5",
          apiKey: entryKey,
          source: "media-config-seed",
        });
      } else if (providerId === "nanobanana" && !textMap.has("google-ai-studio")) {
        textMap.set("google-ai-studio", {
          id: "google-ai-studio",
          label: "Google Gemini",
          protocol: "google",
          baseUrl: baseUrl ?? "https://generativelanguage.googleapis.com/v1beta",
          defaultModel: "gemini-2.5-pro",
          apiKey: entryKey,
          source: "media-config-seed",
        });
      }
    }
  }

  let preferredLegacyAgentId: string | null = null;
  if (appConfigJson) {
    if (typeof appConfigJson.agentId === "string" && appConfigJson.agentId.trim()) {
      preferredLegacyAgentId = appConfigJson.agentId.trim();
    }
    if (isPlainRecord(appConfigJson.agentCliEnv)) {
      const claudeEnv = appConfigJson.agentCliEnv.claude;
      if (isPlainRecord(claudeEnv) && typeof claudeEnv.ANTHROPIC_API_KEY === "string" && claudeEnv.ANTHROPIC_API_KEY.trim()) {
        const claudeKey = claudeEnv.ANTHROPIC_API_KEY.trim();
        const baseUrl =
          typeof claudeEnv.ANTHROPIC_BASE_URL === "string" && claudeEnv.ANTHROPIC_BASE_URL.trim()
            ? claudeEnv.ANTHROPIC_BASE_URL.trim()
            : "https://api.anthropic.com";
        textMap.set("anthropic", {
          id: "anthropic",
          label: "Anthropic (Claude)",
          protocol: "anthropic",
          baseUrl,
          defaultModel: "claude-sonnet-4-5",
          apiKey: claudeKey,
          source: "app-config-cli-env",
        });
      }
      const codexEnv = appConfigJson.agentCliEnv.codex;
      if (isPlainRecord(codexEnv) && typeof codexEnv.OPENAI_API_KEY === "string" && codexEnv.OPENAI_API_KEY.trim() && !textMap.has("openai")) {
        const codexKey = codexEnv.OPENAI_API_KEY.trim();
        const baseUrl =
          typeof codexEnv.OPENAI_BASE_URL === "string" && codexEnv.OPENAI_BASE_URL.trim()
            ? codexEnv.OPENAI_BASE_URL.trim()
            : "https://api.openai.com/v1";
        textMap.set("openai", {
          id: "openai",
          label: "OpenAI",
          protocol: "openai",
          baseUrl,
          defaultModel: "gpt-5",
          apiKey: codexKey,
          source: "app-config-cli-env",
        });
      }
    }
  }

  if (includeEnv) {
    for (const providerId of BYOK_MEDIA_PROVIDER_IDS) {
      if (mediaMap.has(providerId)) continue;
      const key = readEnvMediaKey(providerId, env.namedKeys);
      if (key) {
        mediaMap.set(providerId, { providerId, apiKey: key, source: "env" });
      }
    }
    const envTextCandidates: Array<{
      id: string;
      label: string;
      protocol: ByokTextProtocol;
      baseUrl: string;
      defaultModel: string;
      envNames: readonly string[];
    }> = [
      { id: "anthropic", label: "Anthropic (Claude)", protocol: "anthropic", baseUrl: env.namedKeys.ANTHROPIC_BASE_URL || "https://api.anthropic.com", defaultModel: "claude-sonnet-4-5", envNames: ["ANTHROPIC_API_KEY"] },
      { id: "openai", label: "OpenAI", protocol: "openai", baseUrl: env.namedKeys.OPENAI_BASE_URL || "https://api.openai.com/v1", defaultModel: "gpt-5", envNames: ["OPENAI_API_KEY", "OD_OPENAI_API_KEY"] },
      { id: "deepseek", label: "DeepSeek", protocol: "openai", baseUrl: "https://api.deepseek.com/v1", defaultModel: "deepseek-chat", envNames: ["DEEPSEEK_API_KEY"] },
      { id: "openrouter", label: "OpenRouter", protocol: "openai", baseUrl: "https://openrouter.ai/api/v1", defaultModel: "anthropic/claude-sonnet-4.5", envNames: ["OPENROUTER_API_KEY"] },
      { id: "google-ai-studio", label: "Google Gemini", protocol: "google", baseUrl: "https://generativelanguage.googleapis.com/v1beta", defaultModel: "gemini-2.5-pro", envNames: ["GEMINI_API_KEY", "GOOGLE_API_KEY"] },
    ];
    for (const candidate of envTextCandidates) {
      if (textMap.has(candidate.id)) continue;
      const key = candidate.envNames.map((n) => env.namedKeys[n]?.trim() ?? "").find(Boolean);
      if (key) {
        textMap.set(candidate.id, {
          id: candidate.id,
          label: candidate.label,
          protocol: candidate.protocol,
          baseUrl: candidate.baseUrl,
          defaultModel: candidate.defaultModel,
          apiKey: key,
          source: "env",
        });
      }
    }
  }

  const mediaCredentials = [...mediaMap.values()];
  const textCredentials = [...textMap.values()];
  const mediaEntries: LegacyDetectedMediaEntry[] = mediaCredentials.map((item) => ({
    providerId: item.providerId,
    ...(item.baseUrl ? { baseUrl: item.baseUrl } : {}),
    ...(item.model ? { model: item.model } : {}),
    hasKey: true,
    keyMask: maskSecret(item.apiKey),
    source: item.source,
  }));
  const textHints: LegacyDetectedTextHint[] = textCredentials.map((item) => ({
    id: item.id,
    label: item.label,
    protocol: item.protocol,
    baseUrl: item.baseUrl,
    defaultModel: item.defaultModel,
    keyMask: maskSecret(item.apiKey),
    source: item.source === "manual-import" ? "env" : item.source,
  }));

  return {
    summary: {
      foundLegacyDir: foundDir !== null,
      legacyDirLabel: foundDir ? "Open Design 0.27.x (read-only)" : null,
      mediaEntries,
      textHints,
      preferredLegacyAgentId,
      localStorageNote:
        "Legacy Electron browser Profile is never accessed for isolation; paste legacy config JSON or .env lines if text API keys were only stored in web settings.",
      dismissed: options?.dismissed ?? false,
    },
    mediaCredentials,
    textCredentials,
  };
}

/**
 * Parses either a legacy `open-design:config` JSON export, a `media-config.json` payload,
 * or key=value lines (`.env` / quick paste) into clean text & media BYOK credentials.
 */
export function parseLegacyImportPayload(rawText: string): {
  readonly textCredentials: readonly LegacyImportedTextCredential[];
  readonly mediaCredentials: readonly LegacyImportedMediaCredential[];
} {
  const trimmed = rawText.trim();
  const textCredentials: LegacyImportedTextCredential[] = [];
  const mediaCredentials: LegacyImportedMediaCredential[] = [];
  if (!trimmed) return { textCredentials, mediaCredentials };

  if (trimmed.startsWith("{")) {
    const parsed: unknown = JSON.parse(trimmed);
    if (!isPlainRecord(parsed)) return { textCredentials, mediaCredentials };

    const topKey = typeof parsed.apiKey === "string" ? parsed.apiKey.trim() : "";
    const topProtocol = typeof parsed.apiProtocol === "string" ? parsed.apiProtocol.trim() : "anthropic";
    const topBaseUrl = typeof parsed.baseUrl === "string" ? parsed.baseUrl.trim() : "";
    const topModel = typeof parsed.model === "string" ? parsed.model.trim() : "";
    if (topKey && (topProtocol === "openai" || topProtocol === "anthropic" || topProtocol === "google" || topProtocol === "azure" || topProtocol === "ollama" || topProtocol === "senseaudio" || topProtocol === "aihubmix")) {
      textCredentials.push({
        id: topProtocol,
        label: topProtocol === "anthropic" ? "Anthropic (Imported)" : topProtocol === "openai" ? "OpenAI (Imported)" : `${topProtocol} (Imported)`,
        protocol: topProtocol,
        baseUrl: topBaseUrl || (topProtocol === "anthropic" ? "https://api.anthropic.com" : "https://api.openai.com/v1"),
        defaultModel: topModel || (topProtocol === "anthropic" ? "claude-sonnet-4-5" : "gpt-5"),
        apiKey: topKey,
        source: "manual-import",
      });
    }

    if (isPlainRecord(parsed.apiProtocolConfigs)) {
      for (const [proto, cfg] of Object.entries(parsed.apiProtocolConfigs)) {
        if (!isPlainRecord(cfg)) continue;
        if (proto !== "openai" && proto !== "anthropic" && proto !== "google" && proto !== "azure" && proto !== "ollama" && proto !== "senseaudio" && proto !== "aihubmix") continue;
        const key = typeof cfg.apiKey === "string" ? cfg.apiKey.trim() : "";
        if (!key || textCredentials.some((t) => t.id === proto)) continue;
        textCredentials.push({
          id: proto,
          label: `${proto.toUpperCase()} (Imported)`,
          protocol: proto,
          baseUrl: typeof cfg.baseUrl === "string" && cfg.baseUrl.trim() ? cfg.baseUrl.trim() : (proto === "anthropic" ? "https://api.anthropic.com" : "https://api.openai.com/v1"),
          defaultModel: typeof cfg.model === "string" && cfg.model.trim() ? cfg.model.trim() : (proto === "anthropic" ? "claude-sonnet-4-5" : "gpt-5"),
          apiKey: key,
          source: "manual-import",
        });
      }
    }

    const mediaSource = isPlainRecord(parsed.providers)
      ? parsed.providers
      : isPlainRecord(parsed.mediaProviders)
        ? parsed.mediaProviders
        : null;
    if (mediaSource) {
      for (const [id, entry] of Object.entries(mediaSource)) {
        if (!MEDIA_PROVIDER_SET.has(id) || !isPlainRecord(entry)) continue;
        const entryKey = typeof entry.apiKey === "string" ? entry.apiKey.trim() : "";
        if (!entryKey) continue;
        mediaCredentials.push({
          providerId: id as ByokMediaProviderId,
          apiKey: entryKey,
          baseUrl: typeof entry.baseUrl === "string" && entry.baseUrl.trim() ? entry.baseUrl.trim() : undefined,
          model: typeof entry.model === "string" && entry.model.trim() ? entry.model.trim() : undefined,
          source: "media-config.json",
        });
      }
    }
    return { textCredentials, mediaCredentials };
  }

  const envMap = new Map<string, string>();
  for (const line of trimmed.split(/\r?\n/)) {
    const clean = line.trim().replace(/^export\s+/, "");
    if (!clean || clean.startsWith("#")) continue;
    const eq = clean.indexOf("=");
    if (eq <= 0) continue;
    const k = clean.slice(0, eq).trim();
    const v = clean.slice(eq + 1).trim().replace(/^["']|["']$/g, "");
    if (k && v) envMap.set(k, v);
  }
  const anthropicKey = envMap.get("ANTHROPIC_API_KEY");
  if (anthropicKey) {
    textCredentials.push({
      id: "anthropic",
      label: "Anthropic (Claude)",
      protocol: "anthropic",
      baseUrl: envMap.get("ANTHROPIC_BASE_URL") ?? "https://api.anthropic.com",
      defaultModel: "claude-sonnet-4-5",
      apiKey: anthropicKey,
      source: "manual-import",
    });
  }
  const openaiKey = envMap.get("OPENAI_API_KEY") ?? envMap.get("OD_OPENAI_API_KEY");
  if (openaiKey) {
    textCredentials.push({
      id: "openai",
      label: "OpenAI",
      protocol: "openai",
      baseUrl: envMap.get("OPENAI_BASE_URL") ?? "https://api.openai.com/v1",
      defaultModel: "gpt-5",
      apiKey: openaiKey,
      source: "manual-import",
    });
  }
  for (const providerId of BYOK_MEDIA_PROVIDER_IDS) {
    const key = (LEGACY_MEDIA_ENV_MAP[providerId] ?? []).map((name) => envMap.get(name)).find(Boolean);
    if (key) {
      mediaCredentials.push({ providerId, apiKey: key, source: "env" });
    }
  }
  return { textCredentials, mediaCredentials };
}

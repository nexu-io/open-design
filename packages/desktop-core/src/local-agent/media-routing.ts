import type {
  ByokMediaModality,
  ByokMediaProviderId,
  ByokTextProtocol,
  MediaRoutingMode,
} from "@open-design/bridge-contract";

export interface ConfiguredMediaSlot {
  readonly providerId: ByokMediaProviderId;
  readonly baseUrl: string;
  readonly defaultModel?: string | undefined;
  readonly modalities: readonly ByokMediaModality[];
  readonly hasApiKey: boolean;
}

export interface ConfiguredTextSlot {
  readonly id: string;
  readonly protocol: ByokTextProtocol;
  readonly baseUrl: string;
  readonly hasApiKey: boolean;
  readonly isDefault: boolean;
}

export interface MediaRouteInput {
  readonly modality: ByokMediaModality;
  readonly routingMode: MediaRoutingMode;
  readonly requestedProviderId?: ByokMediaProviderId | undefined;
  readonly defaultProviderByModality: Readonly<Record<ByokMediaModality, ByokMediaProviderId | null>>;
  readonly configuredMedia: readonly ConfiguredMediaSlot[];
  readonly configuredText: readonly ConfiguredTextSlot[];
  readonly cloudMcpConnected: boolean;
}

export type MediaRouteDecision =
  | {
      readonly target: "byok";
      readonly providerId: ByokMediaProviderId;
      readonly keySource: "media" | "text-fallback";
      readonly textConfigId?: string | undefined;
      readonly baseUrl: string;
      readonly model?: string | undefined;
    }
  | {
      readonly target: "cloud-mcp";
      readonly reason: "cloud-only-policy" | "no-local-byok-for-modality";
    }
  | {
      readonly target: "unavailable";
      readonly reason: string;
    };

function hostnameOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    // fail-open: invalid URLs simply have no matching hostname
    return "";
  }
}

/**
 * Resolves a compatible multimodal provider from a text BYOK slot when the user did not
 * configure a separate media key, mirroring legacy `seedProviderIfMissing` ergonomics
 * without mutating storage — and without sending `/images/generations` to text-only
 * OpenAI-compatible endpoints (e.g. Kimi, Zhipu, DeepSeek).
 */
function resolveTextSlotMediaFallback(
  slot: ConfiguredTextSlot,
): { readonly providerId: ByokMediaProviderId; readonly modalities: readonly ByokMediaModality[] } | null {
  if (slot.protocol === "azure") {
    return { providerId: "openai", modalities: ["image", "audio"] };
  }
  if (slot.protocol === "google") {
    return { providerId: "nanobanana", modalities: ["image"] };
  }
  if (slot.protocol === "aihubmix") {
    return { providerId: "aihubmix", modalities: ["image", "video", "audio"] };
  }
  if (slot.protocol === "senseaudio") {
    return { providerId: "senseaudio", modalities: ["image", "audio"] };
  }
  if (slot.protocol === "openai") {
    const id = slot.id.toLowerCase();
    const host = hostnameOf(slot.baseUrl);
    if (id === "openai" || host === "api.openai.com") {
      return { providerId: "openai", modalities: ["image", "audio"] };
    }
    if (id === "minimax" || host === "api.minimax.io" || host === "api.minimax.chat") {
      return { providerId: "minimax", modalities: ["image", "audio"] };
    }
    if (id === "volcengine" || host.endsWith(".volces.com")) {
      return { providerId: "volcengine", modalities: ["image"] };
    }
    if (id === "openrouter" || host === "openrouter.ai") {
      return { providerId: "openrouter", modalities: ["image"] };
    }
  }
  return null;
}

function findConfiguredMedia(
  list: readonly ConfiguredMediaSlot[],
  providerId: ByokMediaProviderId,
  modality: ByokMediaModality,
): ConfiguredMediaSlot | undefined {
  return list.find(
    (entry) =>
      entry.providerId === providerId &&
      entry.hasApiKey &&
      entry.modalities.includes(modality),
  );
}

/**
 * Pure deterministic multimodal execution router:
 * 1. When routingMode === "cloud-only" and no explicit BYOK provider was forced, route to Cloud MCP.
 * 2. When an explicit BYOK provider is requested and configured for that modality, route strictly to BYOK.
 * 3. When routingMode === "byok-first":
 *    a. Check the user's preferred default BYOK provider for this modality.
 *    b. Otherwise pick the first configured BYOK media provider supporting this modality.
 *    c. Otherwise check compatible text BYOK provider fallback (OpenAI / Google / AIHubMix / SenseAudio).
 * 4. Otherwise fall back to Cloud MCP if connected, else report unavailable.
 */
export function resolveMediaRoute(input: MediaRouteInput): MediaRouteDecision {
  if (input.requestedProviderId) {
    const explicit = findConfiguredMedia(
      input.configuredMedia,
      input.requestedProviderId,
      input.modality,
    );
    if (explicit) {
      return {
        target: "byok",
        providerId: explicit.providerId,
        keySource: "media",
        baseUrl: explicit.baseUrl,
        ...(explicit.defaultModel ? { model: explicit.defaultModel } : {}),
      };
    }
    return {
      target: "unavailable",
      reason: `Requested BYOK provider "${input.requestedProviderId}" is not configured for ${input.modality}.`,
    };
  }

  if (input.routingMode === "cloud-only") {
    return input.cloudMcpConnected
      ? { target: "cloud-mcp", reason: "cloud-only-policy" }
      : {
          target: "unavailable",
          reason: "Cloud-only media routing is enabled, but Cloud MCP is not connected.",
        };
  }

  const preferredId = input.defaultProviderByModality[input.modality];
  if (preferredId) {
    const preferred = findConfiguredMedia(input.configuredMedia, preferredId, input.modality);
    if (preferred) {
      return {
        target: "byok",
        providerId: preferred.providerId,
        keySource: "media",
        baseUrl: preferred.baseUrl,
        ...(preferred.defaultModel ? { model: preferred.defaultModel } : {}),
      };
    }
  }

  const anyMedia = input.configuredMedia.find(
    (entry) => entry.hasApiKey && entry.modalities.includes(input.modality),
  );
  if (anyMedia) {
    return {
      target: "byok",
      providerId: anyMedia.providerId,
      keySource: "media",
      baseUrl: anyMedia.baseUrl,
      ...(anyMedia.defaultModel ? { model: anyMedia.defaultModel } : {}),
    };
  }

  const orderedText = [...input.configuredText].sort((a, b) => Number(b.isDefault) - Number(a.isDefault));
  for (const slot of orderedText) {
    if (!slot.hasApiKey) continue;
    const mapping = resolveTextSlotMediaFallback(slot);
    if (!mapping || !mapping.modalities.includes(input.modality)) continue;
    return {
      target: "byok",
      providerId: mapping.providerId,
      keySource: "text-fallback",
      textConfigId: slot.id,
      baseUrl: slot.baseUrl,
    };
  }

  if (input.cloudMcpConnected) {
    return { target: "cloud-mcp", reason: "no-local-byok-for-modality" };
  }

  return {
    target: "unavailable",
    reason: `No local BYOK ${input.modality} provider configured and Cloud MCP is disconnected.`,
  };
}

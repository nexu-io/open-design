import type { AppConfig } from '../types';
import litellmData from './litellm-models.json';

// Per-model output cap, used to default `max_tokens` so users on supported
// models don't have to find Settings to avoid mid-stream truncation.
//
// Source of truth: vendored slice of BerriAI/litellm's
// model_prices_and_context_window.json (MIT). Regenerate with:
//   node --experimental-strip-types scripts/sync-litellm-models.ts
//
// Anything LiteLLM doesn't track (or where its value is wrong for our
// usage) goes in OVERRIDES; unknown models fall through to FALLBACK.
export const FALLBACK_MAX_TOKENS = 8192;

// Bounds the user can express via the Settings override. Source of truth
// for both the UI input attributes and runtime validation in
// `effectiveMaxTokens`, so a stale or hand-edited localStorage value
// can't sneak past the UI's promise.
export const MIN_MAX_TOKENS = 1024;
export const MAX_MAX_TOKENS = 200000;

const LITELLM_MODELS = litellmData.models as Record<string, number>;

const OVERRIDES: Record<string, number> = {
  // LiteLLM lists MiMo via OpenRouter and Novita aliases (16k / 32k) but
  // not the canonical `mimo-v2.5-pro` id we hand to Xiaomi's direct API.
  // 32k matches what issue #29 reports as the working ceiling.
  'mimo-v2.5-pro': 32768,

  // DeepSeek v4 models not tracked by LiteLLM as of 2026-05-07.
  // Spec: https://platform.deepseek.com/docs/model-cards
  'deepseek-v4-pro': 384000,
  'deepseek-v4-flash': 384000,

  // Ollama Cloud models. LiteLLM keys this set under `ollama/`-prefixed
  // ids (many with `-cloud` suffixes), so the bare model-id lookups never
  // match. Add overrides so chat doesn't silently clip at 8192 tokens.
  // 131072 (128k) is a safe floor for all Ollama Cloud models.
  // Exception: cogito-2.1:671b caps at 65536 (confirmed via upstream 400).
  'cogito-2.1:671b': 65536,
  'deepseek-v3.1:671b': 163840,
  'deepseek-v3.2': 163840,
  'devstral-2:123b': 131072,
  'devstral-small-2:24b': 131072,
  'gemini-3-flash-preview': 131072,
  'gemma3:4b': 131072,
  'gemma3:12b': 131072,
  'gemma3:27b': 131072,
  'gemma4:31b': 131072,
  'glm-4.6': 131072,
  'glm-4.7': 131072,
  'glm-5': 131072,
  'glm-5.1': 131072,
  'glm-5.2': 131072,
  'gpt-oss:20b': 131072,
  'gpt-oss:120b': 131072,
  'kimi-k2:1t': 131072,
  'kimi-k2-thinking': 131072,
  'kimi-k2.5': 131072,
  'kimi-k2.6': 131072,
  'kimi-k2.7-code': 131072,
  'minimax-m2': 131072,
  'minimax-m2.1': 131072,
  'minimax-m2.5': 131072,
  'minimax-m2.7': 131072,
  'minimax-m3': 131072,
  'ministral-3:3b': 131072,
  'ministral-3:8b': 131072,
  'ministral-3:14b': 131072,
  'mistral-large-3:675b': 131072,
  'nemotron-3-nano:30b': 131072,
  'nemotron-3-super': 131072,
  'nemotron-3-ultra': 131072,
  'qwen3-coder:480b': 262144,
  'qwen3-coder-next': 131072,
  'qwen3-next:80b': 131072,
  'qwen3-vl:235b': 131072,
  'qwen3-vl:235b-instruct': 131072,
  'qwen3.5:397b': 131072,
  'rnj-1:8b': 131072,
};

// Output ceilings reported by a provider's own /models catalogue, keyed by
// `${protocol}|${baseUrl}` and then model id. They only fill the gap for ids
// that neither OVERRIDES nor LiteLLM know about, such as gateway aliases or
// router "combos" whose name the operator picked, so those models stop
// falling back to 8192. Kept in localStorage so the value survives a reload
// before the catalogue is fetched again.
const DISCOVERED_LIMITS_STORAGE_KEY = 'open-design:discovered-output-limits:v1';

type DiscoveredLimits = Record<string, Record<string, number>>;

/** The provider connection a discovered limit belongs to. */
export interface DiscoveryEndpoint {
  protocol?: string | undefined;
  baseUrl?: string | undefined;
}

let discoveredLimits: DiscoveredLimits | null = null;

function endpointKey(endpoint: DiscoveryEndpoint | undefined): string | null {
  const protocol = endpoint?.protocol?.trim();
  const baseUrl = endpoint?.baseUrl?.trim().replace(/\/+$/, '');
  return protocol && baseUrl ? `${protocol}|${baseUrl}` : null;
}

// Only the upper bound of the Settings override is applied: a huge advertised
// limit is capped at MAX_MAX_TOKENS. A limit below MIN_MAX_TOKENS is kept on
// purpose, because the endpoint is saying that is all the model can produce
// and raising it would make the request fail.
function boundedLimit(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value <= 0) {
    return undefined;
  }
  return Math.min(value, MAX_MAX_TOKENS);
}

function loadDiscoveredLimits(): DiscoveredLimits {
  if (discoveredLimits) return discoveredLimits;
  discoveredLimits = {};
  try {
    const raw = globalThis.localStorage?.getItem(DISCOVERED_LIMITS_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [key, models] of Object.entries(parsed)) {
        if (!models || typeof models !== 'object' || Array.isArray(models)) continue;
        const slot: Record<string, number> = {};
        for (const [model, limit] of Object.entries(models)) {
          const bounded = boundedLimit(limit);
          if (bounded) slot[model] = bounded;
        }
        if (Object.keys(slot).length > 0) discoveredLimits[key] = slot;
      }
    }
  } catch {
    // Storage unavailable or corrupt: start empty, discovery refills it.
  }
  return discoveredLimits;
}

/**
 * Record the output ceilings a provider advertised in its model catalogue.
 * Replaces the whole slot for that protocol and base URL, so models the
 * provider no longer lists (or no longer reports a limit for) are dropped.
 */
export function rememberDiscoveredOutputLimits(
  endpoint: DiscoveryEndpoint,
  models: ReadonlyArray<{ id: string; maxOutputTokens?: number | undefined }>,
): void {
  const key = endpointKey(endpoint);
  if (!key) return;
  const slot: Record<string, number> = {};
  for (const model of models) {
    const bounded = boundedLimit(model.maxOutputTokens);
    if (model.id && bounded) slot[model.id] = bounded;
  }
  const limits = loadDiscoveredLimits();
  if (Object.keys(slot).length > 0) {
    limits[key] = slot;
  } else if (limits[key]) {
    delete limits[key];
  } else {
    return;
  }
  try {
    globalThis.localStorage?.setItem(DISCOVERED_LIMITS_STORAGE_KEY, JSON.stringify(limits));
  } catch {
    // Best effort: the in-memory copy still applies for this session.
  }
}

/** Test-only: forget the in-memory copy so the next read reloads storage. */
export function resetDiscoveredOutputLimitsForTests(): void {
  discoveredLimits = null;
}

function discoveredMaxTokens(
  model: string,
  endpoint: DiscoveryEndpoint | undefined,
): number | undefined {
  const key = endpointKey(endpoint);
  return key ? loadDiscoveredLimits()[key]?.[model] : undefined;
}

export function modelMaxTokensDefault(model: string, endpoint?: DiscoveryEndpoint): number {
  return (
    OVERRIDES[model] ??
    LITELLM_MODELS[model] ??
    discoveredMaxTokens(model, endpoint) ??
    FALLBACK_MAX_TOKENS
  );
}

function isValidOverride(value: number | undefined): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= MIN_MAX_TOKENS &&
    value <= MAX_MAX_TOKENS
  );
}

export function effectiveMaxTokens(
  cfg: Pick<AppConfig, 'maxTokens' | 'model'> &
    Partial<Pick<AppConfig, 'apiProtocol' | 'baseUrl'>>,
): number {
  // Out-of-range or non-integer overrides (stale localStorage, hand-edited
  // config, future schema drift) fall back to the model default rather
  // than silently shipping an invalid `max_tokens` upstream.
  if (isValidOverride(cfg.maxTokens)) return cfg.maxTokens;
  return modelMaxTokensDefault(cfg.model, { protocol: cfg.apiProtocol, baseUrl: cfg.baseUrl });
}

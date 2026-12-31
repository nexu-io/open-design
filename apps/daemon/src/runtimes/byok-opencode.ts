import type { ByokChatProviderConfig } from '@open-design/contracts';
import { agentCapabilities } from './capabilities.js';

export const BYOK_OPENCODE_AGENT_ID = 'byok-opencode';
export const BYOK_OPENCODE_PROVIDER_ID = 'open-design-byok';
export const BYOK_OPENCODE_API_KEY_ENV = 'OPEN_DESIGN_BYOK_API_KEY';
export const BYOK_OPENCODE_PROVIDER_REQUIRED_MESSAGE =
  'BYOK OpenCode requires a complete provider configuration for this run.';
const DEFAULT_CONTEXT_TOKEN_LIMIT = 128_000;
const DEFAULT_OUTPUT_TOKEN_LIMIT = 16_384;

const DEFAULT_BASE_URL_BY_PROTOCOL: Record<ByokChatProviderConfig['protocol'], string> = {
  anthropic: 'https://api.anthropic.com/v1',
  openai: 'https://api.openai.com/v1',
  azure: '',
  google: 'https://generativelanguage.googleapis.com/v1beta',
  ollama: 'https://ollama.com',
  senseaudio: 'https://api.senseaudio.cn',
  aihubmix: 'https://aihubmix.com/v1',
};

type ProviderPackage =
  | '@ai-sdk/anthropic'
  | '@ai-sdk/openai'
  | '@ai-sdk/openai-compatible'
  | '@ai-sdk/azure'
  | '@ai-sdk/google';

/**
 * OpenCode 2.x renamed the BYOK provider schema:
 *   provider → providers, npm → package (@opencode/ai/providers/*),
 *   options → settings, model modalities → model capabilities.
 * The v2 CLI also proxies to the user's background server — which never sees
 * the run-scoped `OPENCODE_CONFIG_CONTENT` — unless it runs `--standalone`.
 */
const OPENCODE_V2_PROVIDER_PACKAGE: Record<ByokChatProviderConfig['protocol'], string> = {
  anthropic: '@opencode/ai/providers/anthropic',
  openai: '@opencode/ai/providers/openai-compatible',
  azure: '@opencode/ai/providers/azure',
  google: '@opencode/ai/providers/google',
  ollama: '@opencode/ai/providers/openai-compatible',
  senseaudio: '@opencode/ai/providers/openai-compatible',
  aihubmix: '@opencode/ai/providers/openai-compatible',
};

/**
 * `--standalone` only exists on OpenCode 2.x and the version probe records the
 * major, so prefer that over the `--help` probe: `--help` is a best-effort 5s
 * read, and a miss used to silently fall back to the 1.x schema — which a 2.x
 * CLI rejects with a config error naming the user's own global file.
 */
export function openCodeUsesV2ProviderSchema(
  agentId: string = BYOK_OPENCODE_AGENT_ID,
): boolean {
  const caps = agentCapabilities.get(agentId);
  if (typeof caps?.openCodeV2 === 'boolean') return caps.openCodeV2;
  return caps?.standalone === true;
}

function openCodeV2ProviderPackage(
  protocol: ByokChatProviderConfig['protocol'],
  baseUrl: string,
): string {
  if (protocol === 'openai' && isRealOpenAIHost(baseUrl)) {
    return '@opencode/ai/providers/openai';
  }
  return OPENCODE_V2_PROVIDER_PACKAGE[protocol];
}

export interface OpenCodeByokProviderConfig {
  providerId: string;
  modelId: string;
  env: Record<string, string>;
  config: Record<string, unknown>;
}

export function opencodeByokModelId(model: string | null | undefined): string | null {
  const trimmed = typeof model === 'string' ? model.trim() : '';
  if (!trimmed || trimmed.toLowerCase() === 'default') return null;
  if (trimmed.startsWith(`${BYOK_OPENCODE_PROVIDER_ID}/`)) return trimmed;
  return `${BYOK_OPENCODE_PROVIDER_ID}/${trimmed}`;
}

export function buildOpenCodeByokProviderConfig(
  provider: ByokChatProviderConfig | null | undefined,
  model: string | null | undefined,
): OpenCodeByokProviderConfig | null {
  if (!provider || typeof provider !== 'object') return null;
  const protocol = provider.protocol;
  if (!Object.prototype.hasOwnProperty.call(DEFAULT_BASE_URL_BY_PROTOCOL, protocol)) {
    return null;
  }
  const apiKey = typeof provider.apiKey === 'string' ? provider.apiKey.trim() : '';
  const rawModel = typeof model === 'string' ? model.trim() : '';
  const defaultBaseUrl = DEFAULT_BASE_URL_BY_PROTOCOL[protocol];
  const baseUrl = normalizeProviderBaseUrl(
    protocol,
    typeof provider.baseUrl === 'string' && provider.baseUrl.trim()
      ? provider.baseUrl.trim()
      : defaultBaseUrl,
  );
  const needsApiKey = requiresApiKey(provider, baseUrl);
  if (needsApiKey && !apiKey) return null;
  if (!rawModel || rawModel.toLowerCase() === 'default') return null;
  if (!baseUrl) return null;

  const modelId = opencodeByokModelId(rawModel);
  if (!modelId) return null;

  const providerEntry = buildProviderEntry(
    protocol,
    baseUrl,
    provider.apiVersion,
    needsApiKey,
  );
  const config = openCodeUsesV2ProviderSchema()
    ? {
        providers: {
          [BYOK_OPENCODE_PROVIDER_ID]: {
            name: 'OpenDesign BYOK',
            package: openCodeV2ProviderPackage(protocol, baseUrl),
            settings: providerEntry.options,
            models: {
              [rawModel]: {
                name: rawModel,
                capabilities: { tools: true, input: ['text', 'image'], output: ['text'] },
                limit: {
                  context: DEFAULT_CONTEXT_TOKEN_LIMIT,
                  output: DEFAULT_OUTPUT_TOKEN_LIMIT,
                },
              },
            },
          },
        },
      }
    : {
        provider: {
          [BYOK_OPENCODE_PROVIDER_ID]: {
            name: 'OpenDesign BYOK',
            ...providerEntry,
            models: {
              [rawModel]: {
                name: rawModel,
                // BYOK capability is unknown, not text-only. Allow OpenCode to
                // forward images (including later Read tool results) and let the
                // configured endpoint validate them. This run-scoped transport
                // policy is not a persisted claim about the model's capabilities.
                modalities: { input: ['text', 'image'], output: ['text'] },
                limit: {
                  context: DEFAULT_CONTEXT_TOKEN_LIMIT,
                  output: DEFAULT_OUTPUT_TOKEN_LIMIT,
                },
              },
            },
          },
        },
      };

  return {
    providerId: BYOK_OPENCODE_PROVIDER_ID,
    modelId,
    env: needsApiKey ? { [BYOK_OPENCODE_API_KEY_ENV]: apiKey } : {},
    config,
  };
}

function normalizeProviderBaseUrl(
  protocol: ByokChatProviderConfig['protocol'],
  baseUrl: string,
): string {
  const trimmed = baseUrl.trim().replace(/\/+$/, '');
  if (!trimmed) return trimmed;
  if (protocol === 'anthropic' && !hasVersionedApiPath(trimmed)) {
    return appendVersionedApiPath(trimmed);
  }
  if (protocol === 'openai' && isExactOrigin(trimmed, 'https://api.openai.com')) {
    return 'https://api.openai.com/v1';
  }
  if (protocol === 'google' && isExactOrigin(trimmed, 'https://generativelanguage.googleapis.com')) {
    return 'https://generativelanguage.googleapis.com/v1beta';
  }
  if (protocol === 'ollama') {
    if (isExactOrigin(trimmed, 'https://ollama.com')) return 'https://ollama.com/v1';
    if (isLocalOllamaOriginPath(trimmed)) return `${trimmed}/v1`;
    if (trimmed.endsWith('/api')) return `${trimmed.slice(0, -4)}/v1`;
  }
  return trimmed;
}

function requiresApiKey(
  provider: ByokChatProviderConfig,
  baseUrl: string,
): boolean {
  const protocol = provider.protocol;
  if (provider.requiresApiKey === false) return false;
  return protocol !== 'ollama' || !isLocalOllamaBaseUrl(baseUrl);
}

function isLocalOllamaBaseUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    const hostname = parsed.hostname.toLowerCase();
    return hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '[::1]';
  } catch {
    return false;
  }
}

function isLocalOllamaOriginPath(value: string): boolean {
  try {
    const parsed = new URL(value);
    return (
      isLocalOllamaBaseUrl(value) &&
      (parsed.pathname === '' || parsed.pathname === '/')
    );
  } catch {
    return false;
  }
}

function isExactOrigin(value: string, origin: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.origin === origin && (parsed.pathname === '' || parsed.pathname === '/');
  } catch {
    return value === origin;
  }
}

function isRealOpenAIHost(baseUrl: string): boolean {
  if (!baseUrl) return true;
  try {
    return new URL(baseUrl).hostname === 'api.openai.com';
  } catch {
    return true;
  }
}

function buildProviderEntry(
  protocol: ByokChatProviderConfig['protocol'],
  baseUrl: string,
  apiVersion: string | undefined,
  includeApiKey: boolean,
): { npm: ProviderPackage; options: Record<string, unknown> } {
  const apiKeyOption = includeApiKey
    ? { apiKey: `{env:${BYOK_OPENCODE_API_KEY_ENV}}` }
    : {};
  const usesAzureOpenAICompatiblePath =
    protocol === 'azure' && /\/openai\/v\d+(?:$|\/)/.test(safeUrlPathname(baseUrl));
  switch (protocol) {
    case 'anthropic':
      return {
        npm: '@ai-sdk/anthropic',
        options: {
          ...apiKeyOption,
          ...(baseUrl ? { baseURL: baseUrl } : {}),
        },
      };
    case 'azure':
      return {
        npm: '@ai-sdk/azure',
        options: {
          ...apiKeyOption,
          ...(baseUrl ? { baseURL: baseUrl } : {}),
          ...(usesAzureOpenAICompatiblePath
            ? {}
            : { useDeploymentBasedUrls: true }),
          ...apiVersionOption(apiVersion, usesAzureOpenAICompatiblePath),
        },
      };
    case 'google':
      return {
        npm: '@ai-sdk/google',
        options: {
          ...apiKeyOption,
          ...(baseUrl ? { baseURL: baseUrl } : {}),
        },
      };
    case 'ollama':
      return {
        npm: '@ai-sdk/openai-compatible',
        options: {
          baseURL: baseUrl,
          ...apiKeyOption,
        },
      };
    case 'openai':
      // Real OpenAI speaks the Responses API via @ai-sdk/openai. Every other
      // host under the "openai" protocol (DeepSeek, vLLM, etc.) only serves
      // /chat/completions, so route it through @ai-sdk/openai-compatible.
      if (isRealOpenAIHost(baseUrl)) {
        return {
          npm: '@ai-sdk/openai',
          options: {
            ...apiKeyOption,
            ...(baseUrl ? { baseURL: baseUrl } : {}),
          },
        };
      }
      return {
        npm: '@ai-sdk/openai-compatible',
        options: {
          baseURL: baseUrl,
          ...apiKeyOption,
        },
      };
    case 'senseaudio':
    case 'aihubmix':
      return {
        npm: '@ai-sdk/openai-compatible',
        options: {
          baseURL: baseUrl,
          ...apiKeyOption,
        },
      };
  }
}

function safeUrlPathname(value: string): string {
  try {
    return new URL(value).pathname.replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function hasVersionedApiPath(value: string): boolean {
  return /\/v\d+(?:\/|$)/.test(safeUrlPathname(value));
}

function appendVersionedApiPath(value: string): string {
  try {
    const url = new URL(value);
    url.pathname = `${url.pathname.replace(/\/+$/, '')}/v1`;
    return url.toString();
  } catch {
    return `${value}/v1`;
  }
}

function apiVersionOption(
  apiVersion: string | undefined,
  omitWhenBlank: boolean,
): Record<string, string> {
  const trimmed = apiVersion?.trim() ?? '';
  if (trimmed) return { apiVersion: trimmed };
  return omitWhenBlank ? {} : { apiVersion: '2024-10-21' };
}

import type { AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import type { AgentModel, LocalAgent } from '../../../shared/local-agents';
import type { SuperAgentEngine } from '../../../shared/super-agent';
import { getPrivateSwrIdentity, subscribePrivateCacheInvalidation } from '../motion/swrCache';
import { safeLocalStorage } from '../utils/safeStorage';
import type {
  ByokTextProtocol,
  ByokTextProviderSummary,
  LocalAgentBootstrapSnapshot,
  LocalAgentCliStatus,
  LocalAgentProviderId,
} from './desktopLocalAgentClient';

export interface LocalAgentHandoffAttachment {
  readonly kind?: string;
  readonly title?: string;
  readonly name?: string;
  readonly filePath?: string;
  readonly previewUrl?: string;
  readonly url?: string;
  readonly assetId?: string;
  readonly artifactId?: string;
  readonly id?: string;
}

export function composeLocalAgentHandoffPrompt(
  promptText: string,
  options?: {
    readonly hiddenInstructions?: string | null;
    readonly contextTags?: readonly { readonly label?: string; readonly value?: string }[] | null;
    readonly attachments?: readonly LocalAgentHandoffAttachment[] | null;
  },
): string {
  const sections: string[] = [];
  const main = promptText.trim();
  if (main) sections.push(main);

  const attachmentLines: string[] = [];
  for (const item of options?.attachments ?? []) {
    const label = item.title?.trim() || item.name?.trim() || item.id?.trim() || '';
    const safePreviewUrl =
      item.previewUrl?.trim() && !item.previewUrl.trim().toLowerCase().startsWith('data:')
        ? item.previewUrl.trim()
        : '';
    const refParts = [
      item.filePath?.trim(),
      item.url?.trim() || safePreviewUrl,
      item.assetId?.trim() ? `asset:${item.assetId.trim()}` : '',
      item.artifactId?.trim() ? `artifact:${item.artifactId.trim()}` : '',
    ].filter(Boolean);
    const ref = refParts.join(', ');
    if (!label && !ref) continue;
    const prefix = item.kind ? `[${item.kind}] ` : '';
    attachmentLines.push(`- ${prefix}${label || ref}${label && ref ? ` (${ref})` : ''}`);
  }
  if (attachmentLines.length > 0) {
    sections.push(`Studio attachments:\n${attachmentLines.join('\n')}`);
  }

  const tagLabels = (options?.contextTags ?? [])
    .map(tag => tag.label?.trim() || tag.value?.trim() || '')
    .filter(Boolean);
  if (tagLabels.length > 0) {
    sections.push(`Studio context: ${tagLabels.join(', ')}`);
  }

  const hidden = options?.hiddenInstructions?.trim();
  if (hidden) {
    sections.push(`Workflow instructions:\n${hidden}`);
  }

  return sections.join('\n\n');
}

export const DESKTOP_LOCAL_RUNTIME_ID = 'desktop:local';

export function isDesktopLocalRuntimeId(runtimeId: string | null | undefined): boolean {
  return runtimeId === DESKTOP_LOCAL_RUNTIME_ID;
}

export function normalizeDesktopLocalProviderId(engine: string | null | undefined): LocalAgentProviderId {
  if (engine === 'claude' || engine === 'codex' || engine === 'pi-byok') {
    return engine;
  }
  return 'claude';
}

export function isConfiguredTextProvider(provider: ByokTextProviderSummary): boolean {
  return provider.hasApiKey || provider.updatedAtMs > 0;
}

export interface TextProviderPresetMeta {
  readonly id: string;
  readonly label: string;
  readonly protocol: ByokTextProtocol;
  readonly baseUrl: string;
  readonly defaultModel: string;
  readonly requiresApiKey: boolean;
}

export const DESKTOP_TEXT_PROVIDER_PRESETS: readonly TextProviderPresetMeta[] = [
  {
    id: 'openai',
    label: 'OpenAI',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-5',
    requiresApiKey: true,
  },
  {
    id: 'anthropic',
    label: 'Anthropic Claude',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-4-5',
    requiresApiKey: true,
  },
  {
    id: 'minimax',
    label: 'MiniMax',
    protocol: 'openai',
    baseUrl: 'https://api.minimax.io/v1',
    defaultModel: 'MiniMax-M4',
    requiresApiKey: true,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-sonnet-4.5',
    requiresApiKey: true,
  },
  {
    id: 'kimi',
    label: 'Kimi (Moonshot)',
    protocol: 'openai',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'kimi-k3.1-pro',
    requiresApiKey: true,
  },
  {
    id: 'zhipu',
    label: 'Zhipu GLM',
    protocol: 'openai',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    requiresApiKey: true,
  },
  {
    id: 'siliconflow',
    label: 'SiliconFlow',
    protocol: 'openai',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'deepseek-ai/DeepSeek-V3',
    requiresApiKey: true,
  },
  {
    id: 'volcengine',
    label: 'Volcengine Ark (Doubao)',
    protocol: 'openai',
    baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    defaultModel: 'doubao-seed-2-1-pro-260915',
    requiresApiKey: true,
  },
  {
    id: 'google-ai-studio',
    label: 'Google Gemini',
    protocol: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-pro',
    requiresApiKey: true,
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    protocol: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    requiresApiKey: true,
  },
  {
    id: 'ollama',
    label: 'Ollama (Local)',
    protocol: 'ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen3:32b',
    requiresApiKey: false,
  },
  {
    id: 'custom-openai',
    label: 'Custom OpenAI-Compatible',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-5',
    requiresApiKey: true,
  },
];

function providerWebsite(providerId: LocalAgentProviderId): string {
  if (providerId === 'claude') return 'https://docs.anthropic.com/en/docs/claude-code';
  if (providerId === 'codex') return 'https://github.com/openai/codex';
  return 'https://open-design.ai';
}

function providerIcon(providerId: LocalAgentProviderId): string {
  if (providerId === 'claude') return 'claude';
  if (providerId === 'codex') return 'codex';
  return 'opendesign';
}

function mapProviderToStudioAgent(
  provider: LocalAgentCliStatus,
  snapshot: LocalAgentBootstrapSnapshot,
): LocalAgent {
  const isReady = provider.installed && provider.authStatus === 'ready';
  const auth: LocalAgent['auth'] =
    provider.authStatus === 'ready'
      ? 'signed-in'
      : provider.authStatus === 'login-required' || provider.authStatus === 'needs-key'
        ? 'signed-out'
        : 'unknown';

  const models: AgentModel[] =
    provider.id === 'pi-byok'
      ? snapshot.textProviders
          .filter(tp => isConfiguredTextProvider(tp) && (!tp.requiresApiKey || tp.hasApiKey))
          .map(tp => ({
            id: `${tp.id}:${tp.defaultModel}`,
            label: `${tp.label} · ${tp.defaultModel}`,
            source: 'custom' as const,
            ...(tp.isDefault ? { default: true } : {}),
          }))
      : provider.models
          // `AgentModelPicker` already synthesizes the top "Default" option for `id === 'default'`.
          .filter(item => item.id !== 'default')
          .map((item, idx) => ({
            id: item.id,
            label: item.label || item.id,
            source: 'cli' as const,
            ...(item.reasoning?.length ? { reasoning: [...item.reasoning] } : {}),
            ...(idx === 0 ? { default: true } : {}),
          }));

  return {
    id: provider.id,
    label: provider.id === 'pi-byok' ? 'Custom API Key' : provider.label,
    bin: provider.id,
    icon: providerIcon(provider.id),
    website: providerWebsite(provider.id),
    installed: provider.installed,
    ...(provider.version ? { version: provider.version } : {}),
    auth,
    models,
    ...(isReady ? { connectedAt: new Date().toISOString() } : {}),
    ...(provider.detail ? { loginHint: provider.detail } : {}),
  };
}

/**
 * Projects the desktop Local Agent daemon snapshot into Studio's native `AgentRuntimeInfo`
 * shape so `AgentModelPicker` and `StudioLauncherModelPicker` can list Local Agent
 * seamlessly alongside Cloud Super Agent without altering cloud backend APIs.
 */
export function buildDesktopLocalRuntime(snapshot: LocalAgentBootstrapSnapshot): AgentRuntimeInfo {
  const mappedAgents = snapshot.providers.map(provider => mapProviderToStudioAgent(provider, snapshot));
  const runnableAgentIds = mappedAgents
    .filter(agent => agent.installed && agent.auth === 'signed-in')
    .map(agent => agent.id);

  return {
    id: DESKTOP_LOCAL_RUNTIME_ID,
    kind: 'local-direct',
    name: 'Local Agent',
    status: 'online',
    protocol: 'local-agent-daemon-v1',
    agents: mappedAgents,
    runnableAgentIds,
  };
}

export function pickPreferredDesktopLocalEngine(
  snapshot: LocalAgentBootstrapSnapshot | null,
): { readonly providerId: LocalAgentProviderId; readonly model: string } {
  if (!snapshot) {
    return { providerId: 'claude', model: 'default' };
  }
  const readyOrder: LocalAgentProviderId[] = ['claude', 'codex', 'pi-byok'];
  for (const id of readyOrder) {
    const found = snapshot.providers.find(p => p.id === id && p.installed && p.authStatus === 'ready');
    if (found) {
      if (id === 'pi-byok') {
        const configured = snapshot.textProviders.filter(
          tp => isConfiguredTextProvider(tp) && (!tp.requiresApiKey || tp.hasApiKey),
        );
        const def = configured.find(tp => tp.isDefault) ?? configured[0];
        return {
          providerId: 'pi-byok',
          model: def ? `${def.id}:${def.defaultModel}` : 'default',
        };
      }
      return { providerId: id, model: 'default' };
    }
  }
  return { providerId: 'claude', model: 'default' };
}

export interface RememberedComposerSelection {
  readonly runtimeId?: string;
  readonly engine: SuperAgentEngine;
  readonly model: string;
  readonly reasoning: string;
}

const REMEMBERED_COMPOSER_SELECTION_KEY = 'om.studio.composerAgentSelection.v1';
let memoryFallbackSelection: RememberedComposerSelection | null = null;
const composerSelectionListeners = new Set<(next: RememberedComposerSelection | null) => void>();
let cachedCloudModelHint: { scope: string | null; epoch: number; value: string | null } | null = null;

subscribePrivateCacheInvalidation(() => {
  cachedCloudModelHint = null;
});

function normalizeRememberedSelection(raw: unknown): RememberedComposerSelection | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const engine = typeof record.engine === 'string' && record.engine.trim() ? record.engine.trim() : '';
  const model = typeof record.model === 'string' && record.model.trim() ? record.model.trim() : 'default';
  const reasoning = typeof record.reasoning === 'string' && record.reasoning.trim() ? record.reasoning.trim() : 'default';
  const runtimeId = typeof record.runtimeId === 'string' && record.runtimeId.trim() ? record.runtimeId.trim() : undefined;
  if (!engine) return null;
  return {
    ...(runtimeId ? { runtimeId } : {}),
    engine: engine as SuperAgentEngine,
    model,
    reasoning,
  };
}

function notifyComposerSelectionListeners(next: RememberedComposerSelection | null): void {
  for (const listener of composerSelectionListeners) {
    try {
      listener(next);
    } catch {
      // fail-open: isolate subscriber callback errors so other pickers keep syncing
    }
  }
}

export function readRememberedComposerSelection(): RememberedComposerSelection | null {
  const storage = safeLocalStorage();
  if (!storage) return memoryFallbackSelection;
  try {
    const raw = storage.getItem(REMEMBERED_COMPOSER_SELECTION_KEY);
    if (!raw) return null;
    return normalizeRememberedSelection(JSON.parse(raw));
  } catch {
    // fail-open: ignore malformed or restricted storage entries
    return null;
  }
}

export function saveRememberedComposerSelection(selection: RememberedComposerSelection): void {
  const normalized = normalizeRememberedSelection(selection);
  if (!normalized) return;
  const storage = safeLocalStorage();
  if (storage) {
    try {
      storage.setItem(REMEMBERED_COMPOSER_SELECTION_KEY, JSON.stringify(normalized));
    } catch {
      // fail-open: quota or private-mode restriction falls back to in-memory copy
      memoryFallbackSelection = normalized;
    }
  } else {
    memoryFallbackSelection = normalized;
  }
  notifyComposerSelectionListeners(normalized);
}

export function clearRememberedComposerSelection(options?: { readonly keepDesktopLocal?: boolean }): void {
  const current = readRememberedComposerSelection();
  if (options?.keepDesktopLocal && current && isDesktopLocalRuntimeId(current.runtimeId)) {
    return;
  }
  memoryFallbackSelection = null;
  const storage = safeLocalStorage();
  if (storage) {
    try {
      storage.removeItem(REMEMBERED_COMPOSER_SELECTION_KEY);
    } catch {
      // fail-open: storage may be read-only in restricted contexts
    }
  }
  notifyComposerSelectionListeners(null);
}

export function subscribeRememberedComposerSelection(
  listener: (next: RememberedComposerSelection | null) => void,
): () => void {
  composerSelectionListeners.add(listener);
  return () => {
    composerSelectionListeners.delete(listener);
  };
}

export function resetRememberedComposerSelectionForTest(): void {
  cachedCloudModelHint = null;
  clearRememberedComposerSelection();
}

export function readCachedLastCloudModelHint(accountEpoch: number): string | null | undefined {
  if (!cachedCloudModelHint) return undefined;
  if (cachedCloudModelHint.epoch !== accountEpoch || cachedCloudModelHint.scope !== getPrivateSwrIdentity()) {
    return undefined;
  }
  return cachedCloudModelHint.value;
}

export function writeCachedLastCloudModelHint(accountEpoch: number, value: string | null): void {
  cachedCloudModelHint = {
    scope: getPrivateSwrIdentity(),
    epoch: accountEpoch,
    value,
  };
}

export function resolveRememberedDesktopLocalSelection(
  saved: RememberedComposerSelection | null,
  snapshot: LocalAgentBootstrapSnapshot | null,
): RememberedComposerSelection | null {
  if (!saved || !isDesktopLocalRuntimeId(saved.runtimeId)) return null;
  if (!snapshot) return saved;
  const providerId = normalizeDesktopLocalProviderId(saved.engine);
  const matched = snapshot.providers.find(p => p.id === providerId && p.installed && p.authStatus === 'ready');
  if (matched) {
    const modelValid =
      saved.model === 'default'
      || (providerId === 'pi-byok'
        ? snapshot.textProviders.some(
            tp =>
              isConfiguredTextProvider(tp)
              && (!tp.requiresApiKey || tp.hasApiKey)
              && `${tp.id}:${tp.defaultModel}` === saved.model,
          )
        : matched.models.some(item => item.id === saved.model));
    return {
      runtimeId: DESKTOP_LOCAL_RUNTIME_ID,
      engine: providerId,
      model: modelValid ? saved.model : 'default',
      reasoning: saved.reasoning || 'default',
    };
  }
  const preferred = pickPreferredDesktopLocalEngine(snapshot);
  return {
    runtimeId: DESKTOP_LOCAL_RUNTIME_ID,
    engine: preferred.providerId,
    model: preferred.model,
    reasoning: 'default',
  };
}

import type { AgentRuntimeInfo } from '../../../shared/agent-runtimes';
import type { AgentModel, LocalAgent } from '../../../shared/local-agents';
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
    id: 'google',
    label: 'Google Gemini',
    protocol: 'google',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-pro',
    requiresApiKey: true,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    protocol: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'anthropic/claude-sonnet-4',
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
    id: 'aihubmix',
    label: 'AiHubMix',
    protocol: 'aihubmix',
    baseUrl: 'https://aihubmix.com/v1',
    defaultModel: 'gpt-4.1',
    requiresApiKey: true,
  },
  {
    id: 'ollama',
    label: 'Ollama (Local)',
    protocol: 'ollama',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5-coder:14b',
    requiresApiKey: false,
  },
  {
    id: 'custom-openai',
    label: 'Custom OpenAI-Compatible',
    protocol: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4.1',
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
            ...(idx === 0 ? { default: true } : {}),
          }));

  return {
    id: provider.id,
    label: provider.label,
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
      return { providerId: id, model: found.models[0]?.id ?? 'default' };
    }
  }
  return { providerId: 'claude', model: 'default' };
}

import type { LocalAgentInfo, ModelDescriptor } from './types.ts';

export const LOCAL_CODING_AGENT_PROVIDER_ID = 'local-agent';
export const LOCAL_CODING_AGENT_MODEL_PREFIX = 'local-agent/';

/**
 * Local agents whose CLI adapters cannot enforce read-only / plan execution
 * (e.g. Aider uses `--yes-always` for file edits; custom CLI templates can
 * pass arbitrary flags) are excluded from canvas text-node execution.
 */
const UNSUPPORTED_LOCAL_NODE_TEXT_AGENT_IDS = new Set(['aider']);

export function isLocalCodingAgentIdSupportedForNodeText(
  agentId: string,
  agent?: Pick<LocalAgentInfo, 'isCustom'>,
): boolean {
  const normalized = agentId.trim().toLowerCase();
  if (!normalized || normalized === 'opentv-native') return false;
  if (agent?.isCustom) return false;
  if (UNSUPPORTED_LOCAL_NODE_TEXT_AGENT_IDS.has(normalized)) return false;
  return true;
}

export function isLocalCodingAgentSupportedForNodeText(
  agent: Pick<LocalAgentInfo, 'id' | 'installed' | 'isCustom'>,
): boolean {
  return Boolean(agent?.installed) && isLocalCodingAgentIdSupportedForNodeText(agent.id, agent);
}

export function buildLocalCodingAgentModelId(agentId: string): string {
  const cleaned = agentId.trim();
  if (!cleaned) return '';
  if (cleaned.startsWith(LOCAL_CODING_AGENT_MODEL_PREFIX)) return cleaned;
  return `${LOCAL_CODING_AGENT_MODEL_PREFIX}${cleaned}`;
}

export function parseLocalCodingAgentId(
  modelId?: string | null,
  providerId?: string | null,
): string | undefined {
  const rawModel = (modelId ?? '').trim();
  if (rawModel.startsWith(LOCAL_CODING_AGENT_MODEL_PREFIX)) {
    const id = rawModel.slice(LOCAL_CODING_AGENT_MODEL_PREFIX.length).trim();
    return id || undefined;
  }
  if ((providerId ?? '').trim() === LOCAL_CODING_AGENT_PROVIDER_ID && rawModel) {
    return rawModel;
  }
  return undefined;
}

export function isLocalCodingAgentModel(
  modelId?: string | null,
  providerId?: string | null,
): boolean {
  return Boolean(parseLocalCodingAgentId(modelId, providerId));
}

export function localAgentToModelDescriptor(agent: LocalAgentInfo): ModelDescriptor {
  const modelId = buildLocalCodingAgentModelId(agent.id);
  const installed = Boolean(agent.installed);
  return {
    id: modelId,
    name: agent.label,
    displayName: agent.label,
    providerId: LOCAL_CODING_AGENT_PROVIDER_ID,
    providerKind: 'local-agent',
    modality: 'text',
    categories: ['local-agent', 'coding-agent', 'text'],
    description: agent.description || `${agent.label} local coding agent CLI`,
    costTier: 'standard',
    priceUsd: 0,
    priceLabel: '$0',
    estimatedSeconds: 12,
    available: installed,
    ...(!installed ? { disabledReason: 'Local CLI not installed' } : {}),
  };
}

export function buildLocalCodingAgentModels(
  agents: readonly LocalAgentInfo[],
  options: { includeUnavailable?: boolean } = {},
): ModelDescriptor[] {
  const out: ModelDescriptor[] = [];
  const seen = new Set<string>();
  for (const agent of agents) {
    if (!agent?.id || !isLocalCodingAgentIdSupportedForNodeText(agent.id, agent)) continue;
    if (!options.includeUnavailable && !agent.installed) continue;
    const model = localAgentToModelDescriptor(agent);
    if (!model.id || seen.has(model.id)) continue;
    seen.add(model.id);
    out.push(model);
  }
  return out;
}

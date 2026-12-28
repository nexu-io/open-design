import { normalizeAgentId } from '@shared/agent-selection';

export interface RememberedAgentSelection {
  agentId: string;
  modelId?: string;
  reasoning?: string;
}

const LAST_AGENT_SELECTION_KEY = 'opentv.agent.lastSelection.v1';

export function normalizeRememberedSelection(raw: unknown): RememberedAgentSelection | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const rec = raw as Record<string, unknown>;
  if (typeof rec.agentId !== 'string') return null;
  const trimmedAgent = rec.agentId.trim();
  if (!trimmedAgent) return null;
  const agentId = trimmedAgent === 'native' ? 'opentv-native' : normalizeAgentId(trimmedAgent);
  const modelId =
    typeof rec.modelId === 'string' && rec.modelId.trim() ? rec.modelId.trim() : undefined;
  const reasoning =
    typeof rec.reasoning === 'string' && rec.reasoning.trim() ? rec.reasoning.trim() : undefined;
  return {
    agentId,
    ...(modelId ? { modelId } : {}),
    ...(reasoning ? { reasoning } : {}),
  };
}

export function readLastAgentSelection(): RememberedAgentSelection | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(LAST_AGENT_SELECTION_KEY);
    if (!raw) return null;
    return normalizeRememberedSelection(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function writeLastAgentSelection(
  selection: RememberedAgentSelection,
): RememberedAgentSelection | null {
  const normalized = normalizeRememberedSelection(selection);
  if (!normalized) return null;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LAST_AGENT_SELECTION_KEY, JSON.stringify(normalized));
    }
  } catch {
    // Ignore storage quota or private-mode errors
  }
  return normalized;
}

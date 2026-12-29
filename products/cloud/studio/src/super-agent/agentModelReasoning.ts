import type { AgentModel } from '../../../shared/local-agents';

const REASONING_LABEL_MAP: Record<string, string> = {
  default: 'Default',
  off: 'Off',
  none: 'Off',
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra',
  extra: 'Extra',
  max: 'Max',
};

export function formatReasoningLabel(level: string, t: (key: string) => string): string {
  const normalized = (level || 'default').trim().toLowerCase();
  const mapped = REASONING_LABEL_MAP[normalized];
  if (mapped) return t(mapped);
  return level.charAt(0).toUpperCase() + level.slice(1);
}

export function matchSupportedReasoning(levels: readonly string[] | undefined, candidate: string | undefined): string | null {
  if (!levels?.length || !candidate || candidate === 'default') return null;
  if (levels.includes(candidate)) return candidate;
  const lower = candidate.toLowerCase();
  const ci = levels.find(item => item.toLowerCase() === lower);
  if (ci) return ci;
  if (lower === 'xhigh' || lower === 'extra') {
    const alias = levels.find(item => {
      const l = item.toLowerCase();
      return l === 'xhigh' || l === 'extra' || l === 'max';
    });
    if (alias) return alias;
  }
  if (lower === 'none' || lower === 'off') {
    const alias = levels.find(item => {
      const l = item.toLowerCase();
      return l === 'none' || l === 'off';
    });
    if (alias) return alias;
  }
  return null;
}

export function resolveReasoningForModel(
  nextModel: AgentModel | undefined,
  currentReasoning: string,
  rememberedReasoning?: string,
): string {
  const levels = nextModel?.reasoning;
  if (!levels?.length) return 'default';
  const fromCurrent = matchSupportedReasoning(levels, currentReasoning);
  if (fromCurrent) return fromCurrent;
  const fromMemory = matchSupportedReasoning(levels, rememberedReasoning);
  if (fromMemory) return fromMemory;
  return 'default';
}

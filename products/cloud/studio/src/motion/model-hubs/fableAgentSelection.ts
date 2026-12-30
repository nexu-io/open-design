import type { LocalAgent } from '../../../../shared/local-agents';
import type { SuperAgentEngine } from '../../../../shared/super-agent';

export const FABLE_5_2_PATTERN = /fable[\s._/-]*5[.\s_-]2(?!\d|\.\d)/i;

export interface FableAgentSelectionMatch {
  engine: SuperAgentEngine;
  agentLabel: string;
  model: string;
  label: string;
  exactFable: boolean;
}

const FABLE_FAMILY_PATTERN = /\bfable\b|claude-fable/i;
const FABLE_ENGINE_PRIORITY: readonly SuperAgentEngine[] = ['claude', 'antigravity', 'openclaude', 'opencode', 'cursor-agent', 'codex'];

function engineRank(id: SuperAgentEngine): number {
  const idx = FABLE_ENGINE_PRIORITY.indexOf(id);
  return idx >= 0 ? idx : FABLE_ENGINE_PRIORITY.length;
}

/**
 * Resolve the best runnable Super Agent engine + model for Claude Fable 5.2.
 * Priority: exact Fable 5.2 model -> Fable family model -> ready Claude Code / OpenClaude agent.
 */
export function resolveFableAgentSelection(agents: readonly LocalAgent[]): FableAgentSelectionMatch | null {
  const ready = agents
    .filter(agent => agent.installed && agent.auth !== 'signed-out')
    .sort((a, b) => engineRank(a.id) - engineRank(b.id));

  for (const agent of ready) {
    const exact = agent.models.find(m => FABLE_5_2_PATTERN.test(m.id) || FABLE_5_2_PATTERN.test(m.label));
    if (exact) {
      return {
        engine: agent.id,
        agentLabel: agent.label || agent.id,
        model: exact.id,
        label: exact.label || 'Claude Fable 5.2',
        exactFable: true,
      };
    }
  }

  for (const agent of ready) {
    const family = agent.models.find(m => FABLE_FAMILY_PATTERN.test(m.id) || FABLE_FAMILY_PATTERN.test(m.label));
    if (family) {
      return {
        engine: agent.id,
        agentLabel: agent.label || agent.id,
        model: family.id,
        label: family.label || 'Claude Fable 5.2',
        exactFable: false,
      };
    }
  }

  const claudeAgent = ready.find(agent => agent.id === 'claude' || agent.id === 'openclaude');
  if (claudeAgent) {
    const preferredModel = claudeAgent.models.find(m => /\bopus\b/i.test(m.id) || /\bsonnet\b/i.test(m.id));
    return {
      engine: claudeAgent.id,
      agentLabel: claudeAgent.label || claudeAgent.id,
      model: preferredModel?.id ?? 'default',
      label: preferredModel?.label ?? claudeAgent.label,
      exactFable: false,
    };
  }

  return null;
}

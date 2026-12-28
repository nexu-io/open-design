import { pickPreferredLocalAgent, type AgentChoice, type LocalAgent } from './local-agents.ts';

/**
 * Host apps that open Studio through MCP, keyed by the `host_agent` bucket from `tracking/host.ts`.
 * `engines` lists local Agent ids in preference order; `label` is the product name shown in
 * "Continue in {host}" guidance. Hosts without engines still get the guidance but never preselect.
 */
export const hostAppAgents: Readonly<Record<string, { label: string; engines: readonly string[] }>> = {
  codex: { label: 'Codex', engines: ['codex'] },
  claude: { label: 'Claude', engines: ['claude'] },
  deepseek: { label: 'DeepSeek', engines: ['deepseek-harness', 'deepseek', 'reasonix'] },
  cursor: { label: 'Cursor', engines: ['cursor-agent'] },
  gemini: { label: 'Gemini CLI', engines: ['gemini'] },
  opencode: { label: 'OpenCode', engines: ['opencode'] },
  copilot: { label: 'GitHub Copilot', engines: ['copilot'] },
  kimi: { label: 'Kimi Code', engines: ['kimi'] },
  qwen: { label: 'Qwen Code', engines: ['qwen'] },
  antigravity: { label: 'Antigravity', engines: ['antigravity'] },
  qoder: { label: 'Qoder', engines: ['qoder'] },
  trae: { label: 'Trae', engines: ['trae-cli'] },
  codebuddy: { label: 'CodeBuddy', engines: ['codebuddy'] },
  hermes: { label: 'Hermes Agent', engines: ['hermes'] },
  pi: { label: 'Pi', engines: ['pi'] },
  kiro: { label: 'Kiro', engines: ['kiro'] },
  kilo: { label: 'Kilo Code', engines: ['kilo'] },
  vibe: { label: 'Mistral Vibe', engines: ['vibe'] },
  amp: { label: 'Amp', engines: ['amp'] },
  devin: { label: 'Devin', engines: ['devin'] },
  'grok-build': { label: 'Grok Build', engines: ['grok-build'] },
  mimo: { label: 'MiMo Code', engines: ['mimo'] },
  aider: { label: 'Aider', engines: ['aider'] },
  atomcode: { label: 'AtomCode', engines: ['atomcode'] },
  reasonix: { label: 'DeepSeek Reasonix', engines: ['reasonix'] },
  openclaude: { label: 'OpenClaude', engines: ['openclaude'] },
  cline: { label: 'Cline', engines: ['cline'] },
  bob: { label: 'IBM Bob', engines: ['bob'] },
  // Apps without a local CLI Agent: guidance only, never a preselect.
  workbuddy: { label: 'WorkBuddy', engines: [] },
  chatgpt: { label: 'ChatGPT', engines: [] },
  zcode: { label: 'ZCode', engines: [] },
};

/** The host app label for guidance, or null when the caller is unknown or not a named app. */
export function hostAppLabel(hostAgent: string | null | undefined): string | null {
  return hostAgent && Object.hasOwn(hostAppAgents, hostAgent) ? hostAppAgents[hostAgent].label : null;
}

const runnable = (agent: LocalAgent) => agent.installed && agent.auth !== 'signed-out';

export type DefaultAgentPick = { agent: LocalAgent; source: 'saved' | 'host' | 'preferred'; choice: AgentChoice | null };

/**
 * Picks the Agent a new conversation starts with. A runnable saved default wins, then the
 * runnable Agent matching the app that opened Studio, then the most recently verified runnable
 * Agent. Returns null when nothing can run, so an uninstalled Agent is never shown as the default.
 */
export function pickDefaultAgent(
  agents: readonly LocalAgent[],
  savedDefault: AgentChoice | null | undefined,
  hostAgent: string | null | undefined,
): DefaultAgentPick | null {
  if (savedDefault?.agent) {
    const saved = agents.find(item => item.id === savedDefault.agent && runnable(item));
    if (saved) return { agent: saved, source: 'saved', choice: savedDefault };
  }
  const engines = hostAgent && Object.hasOwn(hostAppAgents, hostAgent) ? hostAppAgents[hostAgent].engines : [];
  for (const engine of engines) {
    const match = agents.find(item => item.id === engine && runnable(item));
    if (match) return { agent: match, source: 'host', choice: null };
  }
  const preferred = pickPreferredLocalAgent(agents, null);
  return preferred ? { agent: preferred, source: 'preferred', choice: null } : null;
}

import type { AgentPreviewModel } from '../../../shared/agent-runtimes.ts';

// Update manually when Free access changes. This list only controls guest visibility.
// Signed-in users always receive their actual Pilot grants.
export const pilotFreeModels = new Set([
  'deepseek/deepseek-v4.1-flash',
  'deepseek/deepseek-v4.1-flash-1214',
]);

/**
 * Chat previews verified against international production plan rules on 2026-12-25. Manually verify text-only
 * output and the minimum plan before listing a model. Pilot reports input
 * capabilities (including image and file reading), not guaranteed output
 * modalities. Output hints can veto a listing but cannot qualify a model.
 * Example: { provider: 'example', id: 'chat', minPlan: 'plus' }
 */
export const pilotPreviewModels: Omit<AgentPreviewModel, 'label'>[] = [
  { provider: 'openai', id: 'minimax-m4', minPlan: 'go' },
  { provider: 'anthropic', id: 'claude-haiku-5.5', minPlan: 'go' },
  { provider: 'openai', id: 'gpt-6-luna', minPlan: 'go' },
  { provider: 'deepseek', id: 'deepseek-v4.1-flash-eco', minPlan: 'go' },
  { provider: 'openai', id: 'minimax-m3.1-flash', minPlan: 'go' },
  { provider: 'openai', id: 'mimo-v2.6-flash', minPlan: 'go' },
  { provider: 'openai', id: 'mimo-v2.6-pro', minPlan: 'go' },
  { provider: 'deepseek', id: 'deepseek-v4-flash', minPlan: 'go' },
  { provider: 'deepseek', id: 'deepseek-v4-flash-vision-exp', minPlan: 'go' },
  { provider: 'deepseek', id: 'deepseek-v4-pro', minPlan: 'go' },
  { provider: 'zhipu', id: 'glm-5.3-flash', minPlan: 'go' },
  { provider: 'moonshot', id: 'kimi-k2.7-code', minPlan: 'go' },
  { provider: 'moonshot', id: 'kimi-k3.2-flash', minPlan: 'go' },
  { provider: 'openai', id: 'muse-ember-1.1', minPlan: 'go' },
  { provider: 'zhipu', id: 'glm-5.3-flashx', minPlan: 'go' },
  { provider: 'zhipu', id: 'glm-5.4', minPlan: 'go' },
  { provider: 'openai', id: 'hy4-flash', minPlan: 'plus' },
  { provider: 'openai', id: 'hy4', minPlan: 'plus' },
  { provider: 'openai', id: 'hy4.1-flash', minPlan: 'plus' },
  { provider: 'qwen', id: 'qwen4-max', minPlan: 'plus' },
  { provider: 'qwen', id: 'qwen3.7-max', minPlan: 'plus' },
  { provider: 'openai', id: 'gpt-6.1-sol', minPlan: 'plus' },
  { provider: 'openai', id: 'gpt-6-sol', minPlan: 'plus' },
  { provider: 'openai', id: 'gpt-6.1-terra', minPlan: 'plus' },
  { provider: 'openai', id: 'gpt-6.2-sol', minPlan: 'plus' },
  { provider: 'anthropic', id: 'claude-sonnet-5.6', minPlan: 'plus' },
  { provider: 'anthropic', id: 'claude-sonnet-5.5', minPlan: 'plus' },
  { provider: 'google', id: 'gemini-4-neon', minPlan: 'plus' },
  { provider: 'google', id: 'gemini-4-hydrogen', minPlan: 'plus' },
  { provider: 'google', id: 'gemini-4-argon', minPlan: 'plus' },
  { provider: 'google', id: 'gemini-4-carbon', minPlan: 'plus' },
  { provider: 'google', id: 'gemini-3.8-flash', minPlan: 'plus' },
  { provider: 'moonshot', id: 'kimi-k3.1-pro', minPlan: 'plus' },
  { provider: 'moonshot', id: 'kimi-k3', minPlan: 'plus' },
  { provider: 'openai', id: 'grok-4.7', minPlan: 'plus' },
  { provider: 'openai', id: 'muse-ember-1.0', minPlan: 'plus' },
  { provider: 'openai', id: 'muse-spark-1.3', minPlan: 'plus' },
  { provider: 'openai', id: 'muse-wonder', minPlan: 'plus' },
  { provider: 'openai', id: 'gpt-6-astra', minPlan: 'pro' },
  { provider: 'openai', id: 'gpt-6.2-astra', minPlan: 'pro' },
  { provider: 'openai', id: 'gpt-6.3-astra', minPlan: 'pro' },
  { provider: 'anthropic', id: 'claude-opus-5.6', minPlan: 'pro' },
  { provider: 'anthropic', id: 'claude-opus-5.5', minPlan: 'pro' },
  { provider: 'anthropic', id: 'claude-fable-5.2', minPlan: 'pro' },
  { provider: 'anthropic', id: 'claude-fable-5.1', minPlan: 'pro' },
];

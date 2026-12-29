import type { SuperAgentUsage } from '../shared/super-agent.ts';

/** Upper bound for token counts in telemetry (10B tokens), replacing the mistaken 24h duration cap. */
export const MAX_SUPER_AGENT_TOKEN_COUNT = 10_000_000_000;

export function sanitizeSuperAgentTokenCount(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return undefined;
  return Math.min(MAX_SUPER_AGENT_TOKEN_COUNT, Math.round(value));
}

export function normalizeSuperAgentUsage(raw: unknown): SuperAgentUsage | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const u = raw as Record<string, unknown>;
  const count = sanitizeSuperAgentTokenCount;
  const cachedInputTokens = count(
    u.cachedInputTokens ?? u.cached_input_tokens ?? u.cacheReadInputTokens ?? u.cache_read_input_tokens
    ?? u.cachedReadTokens ?? u.cacheReadTokens ?? u.prompt_cache_hit_tokens
    ?? (u.prompt_tokens_details as Record<string, unknown> | undefined)?.cached_tokens
    ?? (u.input_tokens_details as Record<string, unknown> | undefined)?.cached_tokens,
  );
  const cacheWriteInputTokens = count(
    u.cacheWriteInputTokens ?? u.cacheCreationInputTokens ?? u.cache_creation_input_tokens
    ?? u.cache_write_input_tokens ?? u.cachedWriteTokens ?? u.cacheWriteTokens,
  );
  let inputTokens = count(u.inputTokens ?? u.prompt_tokens ?? u.input_tokens);
  const outputTokens = count(u.outputTokens ?? u.output_tokens ?? u.completion_tokens);
  const reportedTotal = count(u.totalTokens ?? u.total_tokens);
  // Codex, OpenAI, DeepSeek and canonical bridge inputs include cache tokens.
  // Raw Anthropic Messages counts them separately. For ACP variants only
  // expand an input when the reported total confirms the exclusive sum.
  const anthropic = u.inputTokens == null && u.prompt_tokens == null
    && (u.cache_read_input_tokens != null || u.cache_creation_input_tokens != null);
  const acp = u.cachedReadTokens != null || u.cachedWriteTokens != null || u.cacheReadTokens != null || u.cacheWriteTokens != null;
  const cacheTokens = (cachedInputTokens ?? 0) + (cacheWriteInputTokens ?? 0);
  if (inputTokens !== undefined && cacheTokens > 0 && (
    (anthropic && (reportedTotal === undefined || outputTokens === undefined))
    || ((anthropic || acp) && outputTokens !== undefined && reportedTotal === inputTokens + cacheTokens + outputTokens)
  )) {
    inputTokens = count(inputTokens + cacheTokens);
  }
  const reasoningOutputTokens = count(u.reasoningOutputTokens ?? u.reasoning_output_tokens);
  const thoughtTokens = count(u.thoughtTokens ?? u.thought_tokens ?? reasoningOutputTokens);
  const totalTokens = reportedTotal ?? count(u.used)
    ?? (inputTokens !== undefined && outputTokens !== undefined ? count(inputTokens + outputTokens) : undefined);
  if (
    inputTokens === undefined
    && cachedInputTokens === undefined
    && cacheWriteInputTokens === undefined
    && outputTokens === undefined
    && reasoningOutputTokens === undefined
    && thoughtTokens === undefined
    && totalTokens === undefined
  ) {
    return undefined;
  }
  return {
    ...(inputTokens !== undefined ? { inputTokens } : {}),
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(cacheWriteInputTokens !== undefined ? { cacheWriteInputTokens } : {}),
    ...(outputTokens !== undefined ? { outputTokens } : {}),
    ...(reasoningOutputTokens !== undefined ? { reasoningOutputTokens } : {}),
    ...(thoughtTokens !== undefined ? { thoughtTokens } : {}),
    ...(totalTokens !== undefined ? { totalTokens } : {}),
  };
}

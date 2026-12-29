/**
 * Reusable OpenTV Cloud TextGeneratorLike adapter backed by AMR Link `/v1/chat/completions`
 * (`amr.submit(..., 'text')`, OPEND-8397).
 *
 * Shared across cloud prompt optimization/translation and future cloud LLM workflows
 * (such as entity extraction and director breakdown) so model resolution, response
 * extraction, and abort/fallback behavior have a single source of truth.
 */
import { randomUUID } from 'node:crypto';
import type { TextGeneratorLike } from '../../prompt-optimizer.ts';
import type { Amr, Attribution } from '../auth/amr.ts';
import { normalizeCloudMediaModel, resolveCloudTextModels } from './media.ts';

const MAX_FALLBACK_CANDIDATES = 2;
const MIN_CLOUD_COMPLETION_MAX_TOKENS = 2048;
const MAX_CLOUD_COMPLETION_MAX_TOKENS = 8192;

export interface CloudTextGeneratorOptions {
  env?: NodeJS.ProcessEnv;
  defaultModel?: string;
}

function resolveMaxTokens(requested?: number): number | undefined {
  if (typeof requested !== 'number' || !Number.isFinite(requested) || requested <= 0) {
    return undefined;
  }
  // Cloud default text models (e.g. Gemini 3.8 Flash, DeepSeek V4.1 Flash) charge hidden
  // reasoning tokens against `max_tokens`; reserve headroom so short prompt/JSON calls
  // are never truncated mid-sentence.
  return Math.min(
    MAX_CLOUD_COMPLETION_MAX_TOKENS,
    Math.max(MIN_CLOUD_COMPLETION_MAX_TOKENS, Math.floor(requested)),
  );
}

function extractFinishReason(payload: unknown): string {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return '';
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return '';
  const first = choices[0] as { finish_reason?: unknown } | undefined;
  return typeof first?.finish_reason === 'string' ? first.finish_reason.trim().toLowerCase() : '';
}

function extractCompletionText(payload: unknown): string {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return '';
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return '';
  const first = choices[0] as { message?: { content?: unknown }; text?: unknown } | undefined;
  const content = first?.message?.content;
  if (typeof content === 'string') return content.trim();
  if (Array.isArray(content)) {
    return content
      .map(part => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && typeof (part as { text?: unknown }).text === 'string') {
          return (part as { text: string }).text;
        }
        return '';
      })
      .join('')
      .trim();
  }
  return typeof first?.text === 'string' ? first.text.trim() : '';
}

function resolveCandidateModels(
  explicitModel: string | undefined,
  options: CloudTextGeneratorOptions,
): string[] {
  const env = options.env ?? process.env;
  if (explicitModel?.trim()) {
    return [normalizeCloudMediaModel(explicitModel, env)];
  }
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (raw: string | undefined) => {
    const trimmed = raw?.trim();
    if (!trimmed) return;
    const normalized = normalizeCloudMediaModel(trimmed, env);
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    out.push(normalized);
  };
  push(options.defaultModel);
  push(env.OPENTV_CLOUD_PROMPT_MODEL);
  for (const entry of resolveCloudTextModels(env)) {
    push(entry.id);
    if (out.length >= MAX_FALLBACK_CANDIDATES) break;
  }
  return out;
}

function shouldTryNextCandidate(status: number): boolean {
  // Never retry auth, billing, or rate-limit rejections against a fallback model.
  if (status === 401 || status === 402 || status === 429) return false;
  return status === 400 || status === 403 || status === 404 || status >= 500;
}

export function createCloudTextGenerator(
  amr: Pick<Amr, 'submit'>,
  actor: Attribution,
  options: CloudTextGeneratorOptions = {},
): TextGeneratorLike {
  return {
    async generateText(input) {
      input.signal?.throwIfAborted();
      const candidates = resolveCandidateModels(input.model, options);
      if (candidates.length === 0) {
        throw new Error('No cloud text model configured');
      }

      const messages: Array<{ role: 'system' | 'user'; content: string }> = [];
      if (input.systemPrompt?.trim()) {
        messages.push({ role: 'system', content: input.systemPrompt.trim() });
      }
      messages.push({ role: 'user', content: input.prompt });

      let lastError: Error | undefined;
      for (let i = 0; i < candidates.length; i++) {
        input.signal?.throwIfAborted();
        const model = candidates[i];
        const maxTokens = resolveMaxTokens(input.maxTokens);
        const body = JSON.stringify({
          model,
          messages,
          stream: false,
          ...(typeof input.temperature === 'number' && Number.isFinite(input.temperature)
            ? { temperature: input.temperature }
            : {}),
          ...(maxTokens !== undefined ? { max_tokens: maxTokens } : {}),
        });
        const response = await amr.submit(actor, randomUUID(), body, 'text');
        input.signal?.throwIfAborted();

        if (!response.ok) {
          await response.body?.cancel().catch(() => {});
          lastError = new Error(`Cloud text model ${model} returned HTTP ${response.status}`);
          if (i + 1 < candidates.length && shouldTryNextCandidate(response.status)) {
            continue;
          }
          throw lastError;
        }

        const payload = (await response.json().catch(() => null)) as Record<string, unknown> | null;
        const finishReason = extractFinishReason(payload);
        if (finishReason === 'length' || finishReason === 'max_tokens') {
          lastError = new Error(`Cloud text model ${model} truncated output (${finishReason})`);
          if (i + 1 < candidates.length) continue;
          throw lastError;
        }
        const text = extractCompletionText(payload);
        if (!text) {
          lastError = new Error(`Cloud text model ${model} returned empty content`);
          if (i + 1 < candidates.length) continue;
          throw lastError;
        }

        const returnedModel = typeof payload?.model === 'string' && payload.model.trim()
          ? payload.model.trim()
          : model;
        return {
          text,
          model: returnedModel,
          providerId: 'opendesign-account',
        };
      }

      throw lastError ?? new Error('Cloud text generation failed');
    },
  };
}

import type { SuperAgentHandoffPayload } from '../../../shared/capability-hub';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';

/**
 * `/agent?prompt=…[&mode=game]` or `/agent?prompt_key=…[&mode=website]` opens a
 * new Super Agent chat with the prompt filled into the composer. It is never
 * sent automatically: the user reviews it and presses send. External Agents and
 * same-origin landing pages use this to hand a task to Super Agent; long prompts
 * use same-origin `sessionStorage` via `prompt_key` to avoid HTTP 431 errors.
 */
export const SUPER_AGENT_PROMPT_PARAMS = ['prompt', 'prompt_key', 'mode'] as const;
export const SUPER_AGENT_PROMPT_STORAGE_PREFIX = 'od:studio:prompt:';
const MAX_PROMPT = 8000;
const MAX_STORED_PROMPT = 32000;
const MAX_STORED_PROMPT_AGE_MS = 10 * 60 * 1000;
const PROMPT_KEY_RE = /^[a-zA-Z0-9_-]{1,64}$/;
const MODES = new Set<NonNullable<SuperAgentHandoffPayload['mode']>>(['game', 'website', 'motion', 'deck', 'image', 'media', 'audio']);

type PromptDraftStorage = Pick<Storage, 'getItem' | 'removeItem'>;

const boundarySessionStorage: PromptDraftStorage = {
  getItem: (key: string) => readStorage('session', key),
  removeItem: (key: string) => {
    writeStorage('session', key, null);
  },
};

function consumeStoredPrompt(
  promptKey: string | null,
  storage: PromptDraftStorage | null,
  now: number,
): string | null {
  if (!promptKey || !PROMPT_KEY_RE.test(promptKey) || !storage) return null;
  const storageKey = `${SUPER_AGENT_PROMPT_STORAGE_PREFIX}${promptKey}`;
  let raw: string | null = null;
  try {
    raw = storage.getItem(storageKey);
    storage.removeItem(storageKey);
  } catch {
    return null;
  }
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as { prompt?: unknown; createdAt?: unknown };
    if (typeof parsed.prompt !== 'string') return null;
    if (
      typeof parsed.createdAt === 'number' &&
      (!Number.isFinite(parsed.createdAt) || now - parsed.createdAt > MAX_STORED_PROMPT_AGE_MS)
    ) {
      return null;
    }
    const prompt = parsed.prompt.trim();
    return prompt ? prompt.slice(0, MAX_STORED_PROMPT) : null;
  } catch {
    return null;
  }
}

export function readSuperAgentPromptLink(
  search: string,
  options?: {
    storage?: PromptDraftStorage | null;
    now?: number;
  },
): SuperAgentHandoffPayload | null {
  const params = new URLSearchParams(search);
  const inlinePrompt = params.get('prompt')?.trim();
  const prompt = inlinePrompt
    ? inlinePrompt.slice(0, MAX_PROMPT)
    : consumeStoredPrompt(
        params.get('prompt_key'),
        options && 'storage' in options ? options.storage ?? null : boundarySessionStorage,
        options?.now ?? Date.now(),
      );
  if (!prompt) return null;
  const mode = params.get('mode') as SuperAgentHandoffPayload['mode'] | null;
  return {
    prompt,
    ...(mode && MODES.has(mode) ? { mode } : {}),
    newChat: true,
    autoSend: false,
  };
}

/** The same address without the one-shot prompt parameters. */
export function withoutSuperAgentPromptLink(href: string): string {
  const url = new URL(href);
  for (const key of SUPER_AGENT_PROMPT_PARAMS) url.searchParams.delete(key);
  return `${url.pathname}${url.search}${url.hash}`;
}

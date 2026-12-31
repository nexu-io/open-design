import { describe, expect, it } from 'vitest';
import {
  SUPER_AGENT_PROMPT_STORAGE_PREFIX,
  readSuperAgentPromptLink,
  withoutSuperAgentPromptLink,
} from './superAgentPromptLink';

function makeMemoryStorage(initial: Record<string, string> = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => map.get(key) ?? null,
    removeItem: (key: string) => {
      map.delete(key);
    },
    has: (key: string) => map.has(key),
  };
}

describe('Super Agent prompt link', () => {
  it('reads a prefilled new-chat handoff that is never auto-sent', () => {
    expect(readSuperAgentPromptLink('?prompt=Remix%20this&mode=game')).toEqual({
      prompt: 'Remix this', mode: 'game', newChat: true, autoSend: false,
    });
  });
  it('ignores empty prompts and unknown modes', () => {
    expect(readSuperAgentPromptLink('?prompt=%20%20')).toBeNull();
    expect(readSuperAgentPromptLink('')).toBeNull();
    expect(readSuperAgentPromptLink('?prompt=x&mode=shell')).toEqual({ prompt: 'x', newChat: true, autoSend: false });
  });
  it('caps the inline prompt length', () => {
    expect(readSuperAgentPromptLink(`?prompt=${'a'.repeat(9000)}`)?.prompt).toHaveLength(8000);
  });
  it('reads and consumes a long prompt stored in same-origin sessionStorage via prompt_key', () => {
    const longPrompt = 'L'.repeat(12500);
    const storageKey = `${SUPER_AGENT_PROMPT_STORAGE_PREFIX}abc_123-xyz`;
    const storage = makeMemoryStorage({
      [storageKey]: JSON.stringify({ prompt: `  ${longPrompt}  `, createdAt: 1000 }),
    });
    expect(readSuperAgentPromptLink('?prompt_key=abc_123-xyz&mode=website', { storage, now: 5000 })).toEqual({
      prompt: longPrompt,
      mode: 'website',
      newChat: true,
      autoSend: false,
    });
    expect(storage.has(storageKey)).toBe(false);
    expect(readSuperAgentPromptLink('?prompt_key=abc_123-xyz&mode=website', { storage, now: 5000 })).toBeNull();
  });
  it('rejects expired, malformed, or invalid prompt_key entries and caps stored prompts at 32000 chars', () => {
    const expiredKey = `${SUPER_AGENT_PROMPT_STORAGE_PREFIX}expired`;
    const expiredStorage = makeMemoryStorage({
      [expiredKey]: JSON.stringify({ prompt: 'stale', createdAt: 1000 }),
    });
    expect(readSuperAgentPromptLink('?prompt_key=expired', { storage: expiredStorage, now: 1000 + 10 * 60 * 1000 + 1 })).toBeNull();
    expect(expiredStorage.has(expiredKey)).toBe(false);

    const malformedStorage = makeMemoryStorage({
      [`${SUPER_AGENT_PROMPT_STORAGE_PREFIX}bad`]: '{not-json',
    });
    expect(readSuperAgentPromptLink('?prompt_key=bad', { storage: malformedStorage, now: 5000 })).toBeNull();
    expect(readSuperAgentPromptLink('?prompt_key=../escape', { storage: malformedStorage, now: 5000 })).toBeNull();

    const hugeStorage = makeMemoryStorage({
      [`${SUPER_AGENT_PROMPT_STORAGE_PREFIX}huge`]: JSON.stringify({ prompt: 'z'.repeat(40000), createdAt: 1000 }),
    });
    expect(readSuperAgentPromptLink('?prompt_key=huge', { storage: hugeStorage, now: 5000 })?.prompt).toHaveLength(32000);
  });
  it('strips only the one-shot parameters', () => {
    expect(withoutSuperAgentPromptLink('http://127.0.0.1:5/agent?prompt=x&prompt_key=k1&mode=game&lang=zh#a')).toBe('/agent?lang=zh#a');
  });
});

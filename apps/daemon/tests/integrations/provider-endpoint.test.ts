import { describe, expect, it } from 'vitest';

import { appendVersionedApiPath } from '../../src/integrations/provider-endpoint.js';

describe('appendVersionedApiPath', () => {
  it.each([
    ['https://api.deepseek.com', '/chat/completions', 'https://api.deepseek.com/v1/chat/completions'],
    ['https://gateway.example/', '', 'https://gateway.example/v1'],
    ['https://api.minimax.io/anthropic', '/messages', 'https://api.minimax.io/anthropic/v1/messages'],
    ['https://openrouter.ai/api/v1/', '/models', 'https://openrouter.ai/api/v1/models'],
    ['https://api.deepinfra.com/v1/openai', '/chat/completions', 'https://api.deepinfra.com/v1/openai/chat/completions'],
    ['https://generativelanguage.googleapis.com/v1beta/openai', '', 'https://generativelanguage.googleapis.com/v1beta/openai'],
    ['https://gateway.example/anthropic?tenant=x', '', 'https://gateway.example/anthropic/v1?tenant=x'],
  ])('resolves %s + %j to %s', (baseUrl, suffix, expected) => {
    expect(appendVersionedApiPath(baseUrl, suffix)).toBe(expected);
  });
});

import { describe, expect, it } from 'vitest';
import { extractOpenAiModels } from '../src/integrations/provider-models.js';

describe('OpenAI-compatible model discovery', () => {
  it('prefers display_name then name for the label and falls back to the id', () => {
    const models = extractOpenAiModels({
      data: [
        { id: 'my-pool', display_name: 'Fast pool' },
        { id: 'auto-coding-fast', name: 'Coding fast' },
        { id: 'plain-id' },
      ],
    });
    expect(models.map((model) => model.label)).toEqual([
      'Fast pool',
      'Coding fast',
      'plain-id',
    ]);
  });

  it('carries an advertised output limit as model metadata', () => {
    const [combo, viaOpenRouter, invalid] = extractOpenAiModels({
      data: [
        { id: 'my-pool', max_output_tokens: 65536 },
        {
          id: 'auto-coding-fast',
          top_provider: { max_completion_tokens: 131072 },
        },
        { id: 'broken', max_output_tokens: -1 },
      ],
    });
    expect(combo?.metadata?.maxOutputTokens).toBe(65536);
    expect(viaOpenRouter?.metadata?.maxOutputTokens).toBe(131072);
    expect(invalid?.metadata?.maxOutputTokens).toBeUndefined();
  });
});

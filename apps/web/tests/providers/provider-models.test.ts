import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { fetchProviderModels } from '../../src/providers/provider-models';
import {
  FALLBACK_MAX_TOKENS,
  modelMaxTokensDefault,
  resetDiscoveredOutputLimitsForTests,
} from '../../src/state/maxTokens';

describe('fetchProviderModels', () => {
  const endpoint = { protocol: 'openai' as const, baseUrl: 'http://localhost:20128/v1' };

  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
      clear: () => store.clear(),
    });
    resetDiscoveredOutputLimitsForTests();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetDiscoveredOutputLimitsForTests();
  });

  it('records the output limits from a successful catalogue fetch', async () => {
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          ok: true,
          kind: 'success',
          latencyMs: 4,
          models: [
            { id: 'my-pool', label: 'Coding pool', maxOutputTokens: 32000 },
            { id: 'plain', label: 'plain' },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const result = await fetchProviderModels({ ...endpoint, apiKey: 'sk-test' });

    expect(result.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledWith('/api/provider/models', expect.anything());
    expect(modelMaxTokensDefault('my-pool', endpoint)).toBe(32000);
    expect(modelMaxTokensDefault('plain', endpoint)).toBe(FALLBACK_MAX_TOKENS);
  });

  it('leaves recorded limits alone when the fetch fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            ok: true,
            kind: 'success',
            latencyMs: 4,
            models: [{ id: 'my-pool', label: 'my-pool', maxOutputTokens: 32000 }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      ),
    );
    await fetchProviderModels({ ...endpoint, apiKey: 'sk-test' });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('upstream down', { status: 502 })),
    );
    const result = await fetchProviderModels({ ...endpoint, apiKey: 'sk-test' });

    expect(result.ok).toBe(false);
    expect(modelMaxTokensDefault('my-pool', endpoint)).toBe(32000);
  });
});

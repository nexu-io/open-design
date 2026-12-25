import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import litellmData from '../../src/state/litellm-models.json';
import {
  effectiveMaxTokens,
  FALLBACK_MAX_TOKENS,
  MAX_MAX_TOKENS,
  MIN_MAX_TOKENS,
  modelMaxTokensDefault,
  rememberDiscoveredOutputLimits,
  resetDiscoveredOutputLimitsForTests,
} from '../../src/state/maxTokens';

describe('modelMaxTokensDefault', () => {
  it('falls through to LiteLLM data for canonical Anthropic ids', () => {
    // 64k for the 4.5 line is the upstream value; this guards against the
    // sync script silently dropping or rewriting these entries.
    expect(modelMaxTokensDefault('claude-sonnet-4-5')).toBe(64000);
    expect(modelMaxTokensDefault('claude-opus-4-5')).toBe(64000);
    expect(modelMaxTokensDefault('claude-haiku-4-5')).toBe(64000);
  });

  it('lets OVERRIDES win over LiteLLM data', () => {
    // mimo-v2.5-pro is not in LiteLLM, so this asserts the OVERRIDES path
    // (not the LiteLLM path) supplied the answer.
    expect((litellmData.models as Record<string, number>)['mimo-v2.5-pro']).toBeUndefined();
    expect(modelMaxTokensDefault('mimo-v2.5-pro')).toBe(32768);
  });

  it('returns DeepSeek v4 output caps from OVERRIDES (not in LiteLLM upstream)', () => {
    // DeepSeek v4 models are not tracked by LiteLLM as of 2026-05-07,
    // so OVERRIDES must supply 384K to avoid falling back to 8192.
    expect((litellmData.models as Record<string, number>)['deepseek-v4-pro']).toBeUndefined();
    expect((litellmData.models as Record<string, number>)['deepseek-v4-flash']).toBeUndefined();
    expect(modelMaxTokensDefault('deepseek-v4-pro')).toBe(384000);
    expect(modelMaxTokensDefault('deepseek-v4-flash')).toBe(384000);
  });

  it('keeps recent Ollama Cloud models out of the unknown-model fallback', () => {
    expect(modelMaxTokensDefault('glm-5.2')).toBe(131072);
    expect(modelMaxTokensDefault('kimi-k2.7-code')).toBe(131072);
  });

  it('returns FALLBACK_MAX_TOKENS for unknown ids', () => {
    expect(modelMaxTokensDefault('definitely-not-a-real-model-x9z')).toBe(FALLBACK_MAX_TOKENS);
    expect(FALLBACK_MAX_TOKENS).toBe(8192);
  });
});

describe('effectiveMaxTokens', () => {
  it('honors an explicit user override over the model default', () => {
    expect(effectiveMaxTokens({ maxTokens: 12345, model: 'claude-sonnet-4-5' })).toBe(12345);
  });

  it('uses the model default when no override is set', () => {
    expect(effectiveMaxTokens({ model: 'mimo-v2.5-pro' })).toBe(32768);
    expect(effectiveMaxTokens({ model: 'claude-sonnet-4-5' })).toBe(64000);
  });

  it('falls back to FALLBACK_MAX_TOKENS for unknown models with no override', () => {
    expect(effectiveMaxTokens({ model: 'unknown-model' })).toBe(FALLBACK_MAX_TOKENS);
  });
});

describe('effectiveMaxTokens override validation', () => {
  // Stale localStorage, hand-edited config, or future schema drift can put
  // anything in cfg.maxTokens. The Settings UI advertises a [1024, 200000]
  // integer-stepped range, and the daemon proxy already clamps `> 0`, so
  // we tighten this entry point to match the advertised contract.

  it('rejects negative overrides and falls back to the model default', () => {
    expect(effectiveMaxTokens({ maxTokens: -5, model: 'claude-sonnet-4-5' })).toBe(64000);
  });

  it('rejects zero', () => {
    expect(effectiveMaxTokens({ maxTokens: 0, model: 'claude-sonnet-4-5' })).toBe(64000);
  });

  it('rejects overrides below MIN_MAX_TOKENS', () => {
    expect(effectiveMaxTokens({ maxTokens: MIN_MAX_TOKENS - 1, model: 'claude-sonnet-4-5' })).toBe(64000);
  });

  it('rejects overrides above MAX_MAX_TOKENS', () => {
    expect(effectiveMaxTokens({ maxTokens: MAX_MAX_TOKENS + 1, model: 'claude-sonnet-4-5' })).toBe(64000);
    expect(effectiveMaxTokens({ maxTokens: 999_999_999, model: 'claude-sonnet-4-5' })).toBe(64000);
  });

  it('rejects non-integer overrides', () => {
    expect(effectiveMaxTokens({ maxTokens: 123.9, model: 'claude-sonnet-4-5' })).toBe(64000);
    expect(effectiveMaxTokens({ maxTokens: Number.NaN, model: 'claude-sonnet-4-5' })).toBe(64000);
    expect(effectiveMaxTokens({ maxTokens: Number.POSITIVE_INFINITY, model: 'claude-sonnet-4-5' })).toBe(64000);
  });

  it('accepts the boundary values exactly', () => {
    expect(effectiveMaxTokens({ maxTokens: MIN_MAX_TOKENS, model: 'claude-sonnet-4-5' })).toBe(MIN_MAX_TOKENS);
    expect(effectiveMaxTokens({ maxTokens: MAX_MAX_TOKENS, model: 'claude-sonnet-4-5' })).toBe(MAX_MAX_TOKENS);
  });
});

describe('discovered output limits', () => {
  const gateway = { protocol: 'openai', baseUrl: 'http://localhost:20128/v1' };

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

  it('uses the advertised limit for an id the tables do not know', () => {
    expect(modelMaxTokensDefault('my-pool', gateway)).toBe(FALLBACK_MAX_TOKENS);
    rememberDiscoveredOutputLimits(gateway, [
      { id: 'my-pool', maxOutputTokens: 32000 },
      { id: 'no-limit' },
    ]);
    expect(modelMaxTokensDefault('my-pool', gateway)).toBe(32000);
    expect(
      modelMaxTokensDefault('my-pool', { ...gateway, baseUrl: `${gateway.baseUrl}/` }),
    ).toBe(32000);
    expect(modelMaxTokensDefault('no-limit', gateway)).toBe(FALLBACK_MAX_TOKENS);
  });

  it('scopes the limit to the protocol and base URL that reported it', () => {
    rememberDiscoveredOutputLimits(gateway, [{ id: 'my-pool', maxOutputTokens: 32000 }]);
    expect(modelMaxTokensDefault('my-pool')).toBe(FALLBACK_MAX_TOKENS);
    expect(
      modelMaxTokensDefault('my-pool', { protocol: 'anthropic', baseUrl: gateway.baseUrl }),
    ).toBe(FALLBACK_MAX_TOKENS);
    expect(
      modelMaxTokensDefault('my-pool', { protocol: 'openai', baseUrl: 'https://other.example.com/v1' }),
    ).toBe(FALLBACK_MAX_TOKENS);
    expect(modelMaxTokensDefault('my-pool', { baseUrl: gateway.baseUrl })).toBe(
      FALLBACK_MAX_TOKENS,
    );
  });

  it('keeps OVERRIDES and LiteLLM ahead of the advertised limit', () => {
    rememberDiscoveredOutputLimits(gateway, [
      { id: 'claude-sonnet-4-5', maxOutputTokens: 16000 },
      { id: 'mimo-v2.5-pro', maxOutputTokens: 4096 },
    ]);
    expect(modelMaxTokensDefault('claude-sonnet-4-5', gateway)).toBe(64000);
    expect(modelMaxTokensDefault('mimo-v2.5-pro', gateway)).toBe(32768);
  });

  it('preserves valid large provider limits and ignores invalid metadata', () => {
    rememberDiscoveredOutputLimits(gateway, [
      { id: 'fractional', maxOutputTokens: 1.5 },
      { id: 'unsafe', maxOutputTokens: 1e21 },
      { id: 'infinite', maxOutputTokens: Infinity },
      { id: 'negative', maxOutputTokens: -1 },
      { id: 'large', maxOutputTokens: 384000 },
      { id: 'out-of-range', maxOutputTokens: 1_000_001 },
    ]);
    expect(modelMaxTokensDefault('fractional', gateway)).toBe(FALLBACK_MAX_TOKENS);
    expect(modelMaxTokensDefault('unsafe', gateway)).toBe(FALLBACK_MAX_TOKENS);
    expect(modelMaxTokensDefault('infinite', gateway)).toBe(FALLBACK_MAX_TOKENS);
    expect(modelMaxTokensDefault('negative', gateway)).toBe(FALLBACK_MAX_TOKENS);
    expect(effectiveMaxTokens({ model: 'large', apiProtocol: 'openai', baseUrl: gateway.baseUrl })).toBe(384000);
    expect(modelMaxTokensDefault('out-of-range', gateway)).toBe(FALLBACK_MAX_TOKENS);
  });

  it('keeps an advertised limit below MIN_MAX_TOKENS instead of raising it', () => {
    rememberDiscoveredOutputLimits(gateway, [{ id: 'tiny', maxOutputTokens: 512 }]);
    expect(512).toBeLessThan(MIN_MAX_TOKENS);
    expect(modelMaxTokensDefault('tiny', gateway)).toBe(512);
  });

  it('still lets a valid user override win', () => {
    rememberDiscoveredOutputLimits(gateway, [{ id: 'my-pool', maxOutputTokens: 32000 }]);
    const cfg = { model: 'my-pool', apiProtocol: 'openai' as const, baseUrl: gateway.baseUrl };
    expect(effectiveMaxTokens({ ...cfg, maxTokens: 4096 })).toBe(4096);
    expect(effectiveMaxTokens(cfg)).toBe(32000);
  });

  it('replaces the slot on each fetch so dropped models lose their limit', () => {
    rememberDiscoveredOutputLimits(gateway, [{ id: 'my-pool', maxOutputTokens: 32000 }]);
    rememberDiscoveredOutputLimits(gateway, [{ id: 'other', maxOutputTokens: 4096 }]);
    expect(modelMaxTokensDefault('my-pool', gateway)).toBe(FALLBACK_MAX_TOKENS);
    rememberDiscoveredOutputLimits(gateway, []);
    expect(modelMaxTokensDefault('other', gateway)).toBe(FALLBACK_MAX_TOKENS);
  });

  it('survives a reload through localStorage and ignores corrupt entries', () => {
    rememberDiscoveredOutputLimits(gateway, [{ id: 'my-pool', maxOutputTokens: 32000 }]);
    resetDiscoveredOutputLimitsForTests();
    expect(modelMaxTokensDefault('my-pool', gateway)).toBe(32000);

    const key = `${gateway.protocol}|${gateway.baseUrl}`;
    localStorage.setItem(
      'open-design:discovered-output-limits:v1',
      JSON.stringify({ [key]: { 'my-pool': 'lots', ok: 2048, big: 1e21 }, broken: [1] }),
    );
    resetDiscoveredOutputLimitsForTests();
    expect(modelMaxTokensDefault('my-pool', gateway)).toBe(FALLBACK_MAX_TOKENS);
    expect(modelMaxTokensDefault('big', gateway)).toBe(FALLBACK_MAX_TOKENS);
    expect(modelMaxTokensDefault('ok', gateway)).toBe(2048);

    localStorage.setItem('open-design:discovered-output-limits:v1', '{not json');
    resetDiscoveredOutputLimitsForTests();
    expect(modelMaxTokensDefault('ok', gateway)).toBe(FALLBACK_MAX_TOKENS);
  });
});

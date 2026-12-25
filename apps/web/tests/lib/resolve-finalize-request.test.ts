import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  buildFinalizeCredentialsMissingToast,
  buildFinalizeRequest,
  isFinalizeByokConfigured,
} from '../../src/lib/resolve-finalize-request';
import { DEFAULT_CONFIG } from '../../src/state/config';
import {
  rememberDiscoveredOutputLimits,
  resetDiscoveredOutputLimitsForTests,
} from '../../src/state/maxTokens';

describe('resolve-finalize-request', () => {
  it('returns null when BYOK credentials are missing', () => {
    expect(
      buildFinalizeRequest({
        ...DEFAULT_CONFIG,
        mode: 'daemon',
        apiKey: '',
        model: 'claude-sonnet-4-5',
      }),
    ).toBeNull();
    expect(isFinalizeByokConfigured(DEFAULT_CONFIG)).toBe(false);
  });

  it('resolves credentials from apiProtocolConfigs when top-level fields are empty', () => {
    const request = buildFinalizeRequest({
      ...DEFAULT_CONFIG,
      mode: 'daemon',
      apiProtocol: 'google',
      apiKey: '',
      baseUrl: '',
      model: '',
      apiProtocolConfigs: {
        google: {
          apiKey: 'google-key',
          baseUrl: 'https://generativelanguage.googleapis.com',
          model: 'gemini-2.5-pro',
        },
      },
    });

    expect(request).toMatchObject({
      protocol: 'google',
      apiKey: 'google-key',
      baseUrl: 'https://generativelanguage.googleapis.com',
      model: 'gemini-2.5-pro',
    });
    expect(isFinalizeByokConfigured({
      ...DEFAULT_CONFIG,
      mode: 'daemon',
      apiProtocol: 'google',
      apiKey: '',
      model: '',
      apiProtocolConfigs: {
        google: {
          apiKey: 'google-key',
          baseUrl: 'https://generativelanguage.googleapis.com',
          model: 'gemini-2.5-pro',
        },
      },
    })).toBe(true);
  });

  it('surfaces a Local CLI-specific toast when finalize lacks BYOK settings', () => {
    expect(
      buildFinalizeCredentialsMissingToast({
        ...DEFAULT_CONFIG,
        mode: 'daemon',
      }).message,
    ).toContain('Local CLI login is used for chat only');
  });

  it('surfaces the generic BYOK toast when execution mode is api', () => {
    expect(
      buildFinalizeCredentialsMissingToast({
        ...DEFAULT_CONFIG,
        mode: 'api',
      }).message,
    ).toBe('Bad request — check the API key and model.');
  });
});

describe('resolve-finalize-request max tokens', () => {
  const baseUrl = 'http://localhost:20128/v1';

  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
      removeItem: (key: string) => void store.delete(key),
      clear: () => store.clear(),
    });
    resetDiscoveredOutputLimitsForTests();
    rememberDiscoveredOutputLimits({ protocol: 'openai', baseUrl }, [
      { id: 'coding-pool', maxOutputTokens: 32000 },
    ]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    resetDiscoveredOutputLimitsForTests();
  });

  it('passes the protocol and base URL through to the advertised limit', () => {
    const request = buildFinalizeRequest({
      ...DEFAULT_CONFIG,
      mode: 'api',
      apiProtocol: 'openai',
      apiKey: 'sk-test',
      baseUrl,
      model: 'coding-pool',
    });

    expect(request).toMatchObject({ protocol: 'openai', baseUrl, model: 'coding-pool', maxTokens: 32000 });
  });

  it('uses the saved per-protocol endpoint when the top-level fields are empty', () => {
    const request = buildFinalizeRequest({
      ...DEFAULT_CONFIG,
      mode: 'api',
      apiProtocol: 'openai',
      apiKey: '',
      baseUrl: '',
      model: '',
      apiProtocolConfigs: {
        openai: { apiKey: 'sk-test', baseUrl, model: 'coding-pool' },
      },
    });

    expect(request).toMatchObject({ baseUrl, model: 'coding-pool', maxTokens: 32000 });
  });

  it('still prefers the user override', () => {
    const request = buildFinalizeRequest({
      ...DEFAULT_CONFIG,
      mode: 'api',
      apiProtocol: 'openai',
      apiKey: 'sk-test',
      baseUrl,
      model: 'coding-pool',
      maxTokens: 4096,
    });

    expect(request?.maxTokens).toBe(4096);
  });
});

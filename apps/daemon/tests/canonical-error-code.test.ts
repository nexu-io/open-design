import { describe, expect, it } from 'vitest';
import {
  canonicalErrorCodeForFailure,
  classifyRunFailure,
  isNonRetryableCanonicalErrorCode,
  isStreamErrorRetryable,
  resolveStreamErrorCode,
} from '../src/run-failure-classification.js';
import { statusForError } from '../src/http/response.js';
import { createApiError } from '@open-design/contracts';

describe('canonicalErrorCodeForFailure (OPEND-9028)', () => {
  it('maps QUOTA_EXCEEDED to HTTP 429 in statusForError', () => {
    expect(statusForError(createApiError('QUOTA_EXCEEDED', 'Quota exhausted'))).toBe(429);
  });

  it('maps AMR insufficient balance over coarse execution / rate-limit / exit codes', () => {
    for (const coarse of ['AGENT_EXECUTION_FAILED', 'RATE_LIMITED', 'AGENT_EXIT_1', undefined]) {
      expect(
        canonicalErrorCodeForFailure(
          { failure_category: 'insufficient_balance', failure_detail: 'amr_insufficient_balance' },
          { currentErrorCode: coarse, agentId: 'amr' },
        ),
      ).toBe('AMR_INSUFFICIENT_BALANCE');
    }
    expect(
      canonicalErrorCodeForFailure(
        { failure_category: 'insufficient_balance', failure_detail: 'amr_insufficient_balance' },
        { currentErrorCode: 'AGENT_EXECUTION_FAILED', agentId: 'byok-opencode', isVelaKeyBalance: true },
      ),
    ).toBe('AMR_INSUFFICIENT_BALANCE');
    // Explicit Vela/AMR balance detail converges to AMR_INSUFFICIENT_BALANCE even on non-amr agents
    // and even when an upstream coarse/payment layer stamped PROVIDER_PAYMENT_REQUIRED.
    for (const currentErrorCode of ['AGENT_EXECUTION_FAILED', 'RATE_LIMITED', 'PROVIDER_PAYMENT_REQUIRED']) {
      expect(
        canonicalErrorCodeForFailure(
          { failure_category: 'insufficient_balance', failure_detail: 'amr_insufficient_balance' },
          { currentErrorCode, agentId: 'claude' },
        ),
      ).toBe('AMR_INSUFFICIENT_BALANCE');
      expect(
        canonicalErrorCodeForFailure(
          { failure_category: 'insufficient_balance', failure_detail: 'amr_insufficient_balance' },
          { currentErrorCode, agentId: 'byok-opencode' },
        ),
      ).toBe('AMR_INSUFFICIENT_BALANCE');
    }
    // Domain-specific non-balance codes are never overwritten.
    expect(
      canonicalErrorCodeForFailure(
        { failure_category: 'insufficient_balance', failure_detail: 'amr_insufficient_balance' },
        { currentErrorCode: 'PI_PARENT_SESSION_FAILED', agentId: 'claude' },
      ),
    ).toBe('PI_PARENT_SESSION_FAILED');
  });

  it('maps third-party BYOK insufficient balance to PROVIDER_PAYMENT_REQUIRED', () => {
    expect(
      canonicalErrorCodeForFailure(
        { failure_category: 'insufficient_balance', failure_detail: 'provider_payment_required' },
        { currentErrorCode: 'AGENT_EXECUTION_FAILED', agentId: 'byok-opencode' },
      ),
    ).toBe('PROVIDER_PAYMENT_REQUIRED');
    expect(
      canonicalErrorCodeForFailure(
        { failure_category: 'insufficient_balance', failure_detail: 'provider_payment_required' },
        { currentErrorCode: 'RATE_LIMITED', agentId: 'claude' },
      ),
    ).toBe('PROVIDER_PAYMENT_REQUIRED');
    expect(
      canonicalErrorCodeForFailure(
        { failure_category: 'insufficient_balance', failure_detail: 'provider_payment_required' },
        { currentErrorCode: 'AMR_INSUFFICIENT_BALANCE', agentId: 'byok-opencode' },
      ),
    ).toBe('PROVIDER_PAYMENT_REQUIRED');
    // Explicit provider_payment_required detail must not be contradicted by agentId='amr' or
    // an earlier attempt's Vela Key balance event.
    expect(
      canonicalErrorCodeForFailure(
        { failure_category: 'insufficient_balance', failure_detail: 'provider_payment_required' },
        { currentErrorCode: 'PROVIDER_PAYMENT_REQUIRED', agentId: 'amr' },
      ),
    ).toBe('PROVIDER_PAYMENT_REQUIRED');
    expect(
      canonicalErrorCodeForFailure(
        { failure_category: 'insufficient_balance', failure_detail: 'provider_payment_required' },
        { currentErrorCode: 'PROVIDER_PAYMENT_REQUIRED', agentId: 'byok-opencode', isVelaKeyBalance: true },
      ),
    ).toBe('PROVIDER_PAYMENT_REQUIRED');
    expect(
      canonicalErrorCodeForFailure(
        { failure_category: 'insufficient_balance', failure_detail: 'provider_payment_required' },
        { currentErrorCode: 'AGENT_EXECUTION_FAILED' },
      ),
    ).toBe('PROVIDER_PAYMENT_REQUIRED');

    const providerVerdict = classifyRunFailure({
      result: 'failed',
      status: {
        status: 'failed',
        error: 'Your credit balance is too low to access the Anthropic API.',
        errorCode: 'PROVIDER_PAYMENT_REQUIRED',
      },
      errorCode: 'PROVIDER_PAYMENT_REQUIRED',
      agentId: 'claude',
    });
    expect(providerVerdict?.failure_category).toBe('insufficient_balance');
    expect(providerVerdict?.failure_detail).toBe('provider_payment_required');
  });

  it('maps hard_quota and workspace_credits_exhausted to QUOTA_EXCEEDED over coarse codes', () => {
    for (const detail of ['hard_quota', 'workspace_credits_exhausted'] as const) {
      for (const coarse of ['AGENT_EXECUTION_FAILED', 'RATE_LIMITED', 'AGENT_EXIT_1']) {
        expect(
          canonicalErrorCodeForFailure(
            { failure_category: 'rate_limit', failure_detail: detail },
            { currentErrorCode: coarse, agentId: 'amr' },
          ),
        ).toBe('QUOTA_EXCEEDED');
      }
    }
  });

  it('keeps transient rate limits (rate_limit_429 / model_window_limit / membership_concurrency_limit) on RATE_LIMITED', () => {
    for (const detail of [
      'rate_limit_429',
      'model_window_limit',
      'membership_concurrency_limit',
    ] as const) {
      expect(
        canonicalErrorCodeForFailure(
          { failure_category: 'rate_limit', failure_detail: detail },
          { currentErrorCode: 'AGENT_EXECUTION_FAILED', agentId: 'amr' },
        ),
      ).toBe('RATE_LIMITED');
    }
  });

  it('maps auth failures to AMR_AUTH_REQUIRED for amr and AGENT_AUTH_REQUIRED for local CLIs, including TRANSPORT', () => {
    expect(
      canonicalErrorCodeForFailure(
        { failure_category: 'auth', failure_detail: 'auth_required' },
        { currentErrorCode: 'TRANSPORT', agentId: 'amr' },
      ),
    ).toBe('AMR_AUTH_REQUIRED');
    expect(
      canonicalErrorCodeForFailure(
        { failure_category: 'auth', failure_detail: 'invalid_api_key' },
        { currentErrorCode: 'AGENT_EXECUTION_FAILED', agentId: 'claude' },
      ),
    ).toBe('AGENT_AUTH_REQUIRED');
  });

  it('does NOT map account_suspended to an auth-required sign-in code', () => {
    expect(
      canonicalErrorCodeForFailure(
        { failure_category: 'auth', failure_detail: 'account_suspended' },
        { currentErrorCode: 'AGENT_EXECUTION_FAILED', agentId: 'amr' },
      ),
    ).toBe('AGENT_EXECUTION_FAILED');
  });

  it('maps prompt_too_large and request_too_large over UPSTREAM_UNAVAILABLE and coarse codes', () => {
    for (const detail of ['prompt_too_large', 'request_too_large'] as const) {
      for (const coarse of ['AGENT_EXECUTION_FAILED', 'UPSTREAM_UNAVAILABLE', 'AGENT_EXIT_1']) {
        expect(
          canonicalErrorCodeForFailure(
            { failure_category: 'prompt_too_large', failure_detail: detail },
            { currentErrorCode: coarse, agentId: 'byok-opencode' },
          ),
        ).toBe('AGENT_PROMPT_TOO_LARGE');
      }
    }
  });

  it('preserves tool_error (gh/npm 401) and platform upstream_provider_unauthenticated without promotion', () => {
    const toolFailure = classifyRunFailure({
      result: 'failed',
      status: {
        status: 'failed',
        error: 'gh: not authenticated. run gh auth login',
        errorCode: 'AGENT_EXECUTION_FAILED',
      },
      errorCode: 'AGENT_EXECUTION_FAILED',
      agentId: 'claude',
    });
    expect(toolFailure?.failure_category).toBe('tool_error');
    expect(
      canonicalErrorCodeForFailure(toolFailure, {
        currentErrorCode: 'AGENT_EXECUTION_FAILED',
        agentId: 'claude',
      }),
    ).toBe('AGENT_EXECUTION_FAILED');

    const platformFailure = classifyRunFailure({
      result: 'failed',
      status: {
        status: 'failed',
        error: '[code=upstream_provider_unauthenticated] Upstream provider credentials are missing or invalid.',
        errorCode: 'UPSTREAM_UNAVAILABLE',
      },
      errorCode: 'UPSTREAM_UNAVAILABLE',
      agentId: 'amr',
    });
    expect(platformFailure?.failure_category).toBe('upstream_unavailable');
    expect(
      canonicalErrorCodeForFailure(platformFailure, {
        currentErrorCode: 'UPSTREAM_UNAVAILABLE',
        agentId: 'amr',
      }),
    ).toBe('UPSTREAM_UNAVAILABLE');
  });

  it('never overwrites non-coarse domain-specific codes', () => {
    expect(
      canonicalErrorCodeForFailure(
        { failure_category: 'auth', failure_detail: 'auth_required' },
        { currentErrorCode: 'AGENT_CLI_SESSION_REFUSED', agentId: 'kimi' },
      ),
    ).toBe('AGENT_CLI_SESSION_REFUSED');
  });

  it('resolveStreamErrorCode preserves non-coarse codes like PI_PARENT_SESSION_FAILED even when stderr mentions HTTP 503', () => {
    expect(
      resolveStreamErrorCode(
        'HTTP 503 Service temporarily unavailable',
        'PI_PARENT_SESSION_FAILED',
        'pi',
      ),
    ).toBe('PI_PARENT_SESSION_FAILED');
    expect(
      resolveStreamErrorCode(
        'You exceeded your current quota',
        'AGENT_EXECUTION_FAILED',
        'amr',
      ),
    ).toBe('QUOTA_EXCEEDED');
    expect(
      resolveStreamErrorCode(
        '余额不足',
        'AGENT_EXECUTION_FAILED',
        'claude',
      ),
    ).toBe('PROVIDER_PAYMENT_REQUIRED');
  });

  it('separates Vela Key balance events (amr_insufficient_balance) from third-party BYOK credit failures (provider_payment_required) under coarse error codes', () => {
    const velaKeyRun = classifyRunFailure({
      result: 'failed',
      status: { status: 'failed', error: 'HTTP 402 insufficient credits', errorCode: 'AGENT_EXECUTION_FAILED' },
      errorCode: 'AGENT_EXECUTION_FAILED',
      agentId: 'byok-opencode',
      events: [
        {
          event: 'error',
          data: {
            message: 'HTTP 402 insufficient credits',
            error: {
              code: 'AGENT_EXECUTION_FAILED',
              retryable: false,
              details: { kind: 'vela_key_balance' },
            },
          },
        },
      ],
    });
    expect(velaKeyRun?.failure_detail).toBe('amr_insufficient_balance');

    const byokThirdPartyRun = classifyRunFailure({
      result: 'failed',
      status: {
        status: 'failed',
        error: 'Your credit balance is too low to access the Anthropic API.',
        errorCode: 'AGENT_EXECUTION_FAILED',
      },
      errorCode: 'AGENT_EXECUTION_FAILED',
      agentId: 'byok-opencode',
      events: [
        {
          event: 'error',
          data: {
            message: 'Your credit balance is too low to access the Anthropic API.',
            error: { code: 'AGENT_EXECUTION_FAILED', retryable: false },
          },
        },
      ],
    });
    expect(byokThirdPartyRun?.failure_detail).toBe('provider_payment_required');
  });

  it('marks non-retryable canonical codes and membership concurrency limits as non-retryable', () => {
    for (const code of [
      'AMR_INSUFFICIENT_BALANCE',
      'PROVIDER_PAYMENT_REQUIRED',
      'QUOTA_EXCEEDED',
      'AGENT_PROMPT_TOO_LARGE',
      'AMR_AUTH_REQUIRED',
      'AGENT_AUTH_REQUIRED',
    ]) {
      expect(isNonRetryableCanonicalErrorCode(code, 'error')).toBe(true);
      expect(isStreamErrorRetryable(code, 'error')).toBe(false);
    }
    expect(
      isNonRetryableCanonicalErrorCode(
        'RATE_LIMITED',
        'tier_limit_exceeded: membership concurrency limit exceeded',
      ),
    ).toBe(true);
    expect(
      isStreamErrorRetryable(
        'RATE_LIMITED',
        'tier_limit_exceeded: membership concurrency limit exceeded',
      ),
    ).toBe(false);
    expect(isStreamErrorRetryable('RATE_LIMITED', '429 Too Many Requests')).toBe(true);
    expect(isStreamErrorRetryable('UPSTREAM_UNAVAILABLE', '503 Service Unavailable')).toBe(true);
  });
});

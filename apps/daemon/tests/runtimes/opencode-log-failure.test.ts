import { mkdirSync, mkdtempSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  extractOpenCodeServiceFailure,
  readLatestOpenCodeLogTail,
  readOpenCodeServiceFailure,
  readOpenCodePaymentFailure,
  resolveOpenCodeLogDir,
} from '../../src/runtimes/opencode-log.js';

// Faithful `service=llm` error line for an over-quota opencode-go call. The
// embedded request body carries decoy phrases ("api key", "rate limit")
// inside a `"content"` field to prove the classifier keys on the error's
// statusCode + `"message"`, never arbitrary prompt text.
const USAGE_LIMIT_LINE =
  'ERROR 2026-05-29T10:00:00 +5ms service=llm providerID=opencode-go modelID=deepseek-v4-pro session.id=ses_x ' +
  'error={"error":{"name":"AI_APICallError",' +
  '"requestBodyValues":{"messages":[{"role":"system","content":"Provide your api key and mind the rate limit."}]},' +
  '"statusCode":429,"isRetryable":true,' +
  '"message":"Monthly usage limit reached. Resets in 6 days. Enable usage at https://opencode.ai/workspace/wrk_x/go"}}';

function fresh(): string {
  return mkdtempSync(path.join(tmpdir(), 'od-opencode-log-'));
}

describe('extractOpenCodeServiceFailure', () => {
  it('returns a non-retryable provider payment error from a 402 log', () => {
    const entry = 'ERROR service=llm error={"statusCode":402,"message":"Add credits to continue"}';
    expect(extractOpenCodeServiceFailure(entry)).toEqual({
      code: 'PROVIDER_PAYMENT_REQUIRED', statusCode: 402, retryable: false, message: 'Add credits to continue',
    });

    // Explicit Vela/AMR 402 balance rejection converges to AMR_INSUFFICIENT_BALANCE even on non-amr agents.
    const vela402 =
      'ERROR 2026-05-29T10:00:00 +5ms service=llm providerID=vela ' +
      'error={"error":{"name":"AI_APICallError","statusCode":402,"message":"预扣费额度失败, 用户[141283]剩余额度: 0.04"}}';
    expect(extractOpenCodeServiceFailure(vela402, { agentId: 'byok-opencode' })).toEqual({
      code: 'AMR_INSUFFICIENT_BALANCE',
      statusCode: 402,
      retryable: false,
      message: '预扣费额度失败, 用户[141283]剩余额度: 0.04',
    });

    const amrCode402 =
      'ERROR 2026-05-29T10:00:00 +5ms service=llm providerID=vela ' +
      'error={"error":{"name":"AI_APICallError","statusCode":402,"message":"amr_insufficient_balance: top up wallet"}}';
    expect(extractOpenCodeServiceFailure(amrCode402, { agentId: 'opencode' })?.code).toBe(
      'AMR_INSUFFICIENT_BALANCE',
    );

    // Third-party provider 402s (Anthropic / OpenRouter / DeepSeek) stay PROVIDER_PAYMENT_REQUIRED.
    for (const msg of [
      'Your credit balance is too low to access the Anthropic API.',
      'This request requires more credits, or fewer max_tokens.',
      '余额不足，请充值',
    ]) {
      const thirdParty402 =
        `ERROR 2026-05-29T10:00:00 +5ms service=llm providerID=openrouter ` +
        `error={"error":{"name":"AI_APICallError","statusCode":402,"message":${JSON.stringify(msg)}}}`;
      expect(extractOpenCodeServiceFailure(thirdParty402, { agentId: 'byok-opencode' })?.code).toBe(
        'PROVIDER_PAYMENT_REQUIRED',
      );
    }
  });

  it('reads structured payment errors without treating other failures as payment problems', () => {
    const error = (statusCode: number) => JSON.stringify({ error: { data: {
      statusCode, responseBody: JSON.stringify({ error: { message: 'Add credits to continue' } }),
    } } });
    expect(readOpenCodePaymentFailure(error(402))).toBe('Add credits to continue');
    expect(readOpenCodePaymentFailure(error(429))).toBeNull();
  });
  it('classifies a 429 usage-limit line as QUOTA_EXCEEDED with the real message', () => {
    const failure = extractOpenCodeServiceFailure(USAGE_LIMIT_LINE);
    expect(failure).not.toBeNull();
    expect(failure!.code).toBe('QUOTA_EXCEEDED');
    expect(failure!.retryable).toBe(false);
    expect(failure!.statusCode).toBe(429);
    expect(failure!.message).toContain('Monthly usage limit reached');
    expect(failure!.message).toContain('Resets in 6 days');
    // Decoy text in the request body must not leak into the reason.
    expect(failure!.message).not.toContain('api key');
  });

  it('classifies a 401 line as AGENT_AUTH_REQUIRED', () => {
    const line =
      'ERROR 2026-05-29T10:00:00 +5ms service=llm providerID=openai ' +
      'error={"error":{"name":"AI_APICallError","statusCode":401,"message":"Unauthorized: invalid API key"}}';
    const failure = extractOpenCodeServiceFailure(line);
    expect(failure!.code).toBe('AGENT_AUTH_REQUIRED');
    expect(failure!.statusCode).toBe(401);
  });

  it('classifies a 503 line as UPSTREAM_UNAVAILABLE', () => {
    const line =
      'ERROR 2026-05-29T10:00:00 +5ms service=llm providerID=opencode-go ' +
      'error={"error":{"name":"AI_APICallError","statusCode":503,"message":"Service temporarily unavailable"}}';
    expect(extractOpenCodeServiceFailure(line)!.code).toBe('UPSTREAM_UNAVAILABLE');
  });

  it('falls back to message keywords when no statusCode is present', () => {
    const line =
      'ERROR 2026-05-29T10:00:00 +5ms service=llm providerID=opencode-go ' +
      'error={"error":{"name":"ProviderError","message":"You have exceeded your current quota."}}';
    expect(extractOpenCodeServiceFailure(line)!.code).toBe('QUOTA_EXCEEDED');
  });

  it('keeps 429 rolling window limits and transient RPM limits on retryable RATE_LIMITED instead of QUOTA_EXCEEDED', () => {
    const line =
      'ERROR 2026-05-29T10:00:00 +5ms service=llm providerID=opencode-go ' +
      'error={"error":{"name":"AI_APICallError","statusCode":429,"message":"5-hour usage limit reached. Try again after 2026-05-29 14:00:00 UTC"}}';
    const failure = extractOpenCodeServiceFailure(line, { agentId: 'opencode' });
    expect(failure!.code).toBe('RATE_LIMITED');
    expect(failure!.retryable).toBe(true);

    const openaiRpmLine =
      'ERROR 2026-05-29T10:00:00 +5ms service=llm providerID=openai ' +
      'error={"error":{"name":"AI_APICallError","statusCode":429,"message":"Rate limit reached for gpt-4o on requests per min (RPM)"}}';
    const rpmFailure = extractOpenCodeServiceFailure(openaiRpmLine, { agentId: 'byok-opencode' });
    expect(rpmFailure!.code).toBe('RATE_LIMITED');
    expect(rpmFailure!.retryable).toBe(true);

    const gemini429ResourceExhausted =
      'ERROR 2026-05-29T10:00:00 +5ms service=llm providerID=google ' +
      'error={"error":{"name":"AI_APICallError","statusCode":429,"message":"RESOURCE_EXHAUSTED: Resource has been exhausted."}}';
    const reFailure = extractOpenCodeServiceFailure(gemini429ResourceExhausted, { agentId: 'byok-opencode' });
    expect(reFailure!.code).toBe('RATE_LIMITED');
    expect(reFailure!.retryable).toBe(true);
  });

  it('does not let 429 Too Many Requests or per-day quota metric mask hard quota or payment errors', () => {
    const hardQuota429 =
      'ERROR 2026-05-29T10:00:00 +5ms service=llm providerID=openai ' +
      'error={"error":{"name":"AI_APICallError","statusCode":429,"message":"Too many requests: You exceeded your current quota (insufficient_quota)"}}';
    const f1 = extractOpenCodeServiceFailure(hardQuota429, { agentId: 'byok-opencode' });
    expect(f1!.code).toBe('QUOTA_EXCEEDED');
    expect(f1!.retryable).toBe(false);

    const creditShortage429 =
      'ERROR 2026-05-29T10:00:00 +5ms service=llm providerID=openrouter ' +
      'error={"error":{"name":"AI_APICallError","statusCode":429,"message":"Too many requests: This request requires more credits, or fewer max_tokens."}}';
    const f2 = extractOpenCodeServiceFailure(creditShortage429, { agentId: 'byok-opencode' });
    expect(f2!.code).toBe('PROVIDER_PAYMENT_REQUIRED');
    expect(f2!.retryable).toBe(false);

    const geminiPerDay =
      'ERROR 2026-05-29T10:00:00 +5ms service=llm providerID=google ' +
      'error={"error":{"name":"AI_APICallError","statusCode":429,"message":"Quota exceeded for quota metric Generate Content API requests per day"}}';
    const f3 = extractOpenCodeServiceFailure(geminiPerDay, { agentId: 'byok-opencode' });
    expect(f3!.code).toBe('QUOTA_EXCEEDED');
    expect(f3!.retryable).toBe(false);
  });

  it('classifies 429 or no-status insufficient credits/balance as non-retryable PROVIDER_PAYMENT_REQUIRED', () => {
    const line429 =
      'ERROR 2026-05-29T10:00:00 +5ms service=llm providerID=openrouter ' +
      'error={"error":{"name":"AI_APICallError","statusCode":429,"message":"Insufficient credits on account"}}';
    const f1 = extractOpenCodeServiceFailure(line429, { agentId: 'byok-opencode' });
    expect(f1!.code).toBe('PROVIDER_PAYMENT_REQUIRED');
    expect(f1!.retryable).toBe(false);

    const lineNoStatus =
      'ERROR 2026-05-29T10:00:00 +5ms service=llm providerID=deepseek ' +
      'error={"error":{"name":"ProviderError","message":"Insufficient balance in your account"}}';
    const f2 = extractOpenCodeServiceFailure(lineNoStatus, { agentId: 'byok-opencode' });
    expect(f2!.code).toBe('PROVIDER_PAYMENT_REQUIRED');
    expect(f2!.retryable).toBe(false);

    const lineChineseBalance =
      'ERROR 2026-05-29T10:00:00 +5ms service=llm providerID=deepseek ' +
      'error={"error":{"name":"AI_APICallError","statusCode":429,"message":"余额不足，请充值"}}';
    const f3 = extractOpenCodeServiceFailure(lineChineseBalance, { agentId: 'byok-opencode' });
    expect(f3!.code).toBe('PROVIDER_PAYMENT_REQUIRED');
    expect(f3!.retryable).toBe(false);
  });

  it('picks the most recent llm error when several are present', () => {
    const tail = [
      'ERROR 2026-05-29T10:00:00 +5ms service=llm error={"error":{"statusCode":503,"message":"unavailable"}}',
      'ERROR 2026-05-29T10:00:10 +5ms service=llm error={"error":{"statusCode":429,"message":"usage limit reached"}}',
    ].join('\n');
    const failure = extractOpenCodeServiceFailure(tail);
    expect(failure!.code).toBe('QUOTA_EXCEEDED');
    expect(failure!.statusCode).toBe(429);
  });

  it('returns null for ordinary (non-error) log output', () => {
    const tail = [
      'INFO 2026-05-29T10:00:00 +1ms service=bus type=message.part.delta publishing',
      'INFO 2026-05-29T10:00:00 +1ms service=bus type=message.part.updated publishing',
    ].join('\n');
    expect(extractOpenCodeServiceFailure(tail)).toBeNull();
    expect(extractOpenCodeServiceFailure('')).toBeNull();
  });
});

describe('resolveOpenCodeLogDir', () => {
  it('prefers XDG_DATA_HOME, falls back to HOME, else null', () => {
    expect(resolveOpenCodeLogDir({ XDG_DATA_HOME: '/x' })).toBe(
      path.join('/x', 'opencode', 'log'),
    );
    expect(resolveOpenCodeLogDir({ HOME: '/home/u' })).toBe(
      path.join('/home/u', '.local', 'share', 'opencode', 'log'),
    );
    expect(resolveOpenCodeLogDir({})).toBeNull();
  });
});

describe('readLatestOpenCodeLogTail', () => {
  it('reads the lexicographically-newest .log file', () => {
    const dir = fresh();
    writeFileSync(path.join(dir, '2026-05-29T090000.log'), 'OLD');
    writeFileSync(path.join(dir, '2026-05-29T100000.log'), 'NEWEST');
    expect(readLatestOpenCodeLogTail(dir)).toBe('NEWEST');
  });

  it('returns only the tail when the file exceeds maxBytes', () => {
    const dir = fresh();
    writeFileSync(path.join(dir, 'a.log'), 'X'.repeat(100) + 'TAIL');
    expect(readLatestOpenCodeLogTail(dir, { maxBytes: 4 })).toBe('TAIL');
  });

  it('returns null when the log dir does not exist', () => {
    expect(readLatestOpenCodeLogTail(path.join(fresh(), 'missing'))).toBeNull();
  });

  it('skips a log last written before `since` (binds to the current run)', () => {
    const dir = fresh();
    const stale = path.join(dir, '2026-05-29T080000.log');
    writeFileSync(stale, 'STALE');
    const runStart = Date.now();
    // Backdate the file to before the run started → it belongs to an
    // earlier session and must not be read for this run.
    const before = new Date(runStart - 60_000);
    utimesSync(stale, before, before);
    expect(readLatestOpenCodeLogTail(dir, { since: runStart })).toBeNull();
  });

  it('returns a log written at/after `since`', () => {
    const dir = fresh();
    const current = path.join(dir, '2026-05-29T100000.log');
    writeFileSync(current, 'CURRENT');
    expect(readLatestOpenCodeLogTail(dir, { since: Date.now() - 5_000 })).toBe(
      'CURRENT',
    );
  });
});

describe('readOpenCodeServiceFailure (end to end from env)', () => {
  it('resolves HOME → log dir → newest tail → classification', () => {
    const home = fresh();
    const logDir = path.join(home, '.local', 'share', 'opencode', 'log');
    mkdirSync(logDir, { recursive: true });
    writeFileSync(path.join(logDir, '2026-05-29T100000.log'), USAGE_LIMIT_LINE);

    const failure = readOpenCodeServiceFailure({ HOME: home });
    expect(failure!.code).toBe('QUOTA_EXCEEDED');
    expect(failure!.message).toContain('Monthly usage limit reached');
  });

  it('returns null when env carries no usable home', () => {
    expect(readOpenCodeServiceFailure({})).toBeNull();
  });

  it('does not attribute a stale session error to the current run (since gate)', () => {
    const home = fresh();
    const logDir = path.join(home, '.local', 'share', 'opencode', 'log');
    mkdirSync(logDir, { recursive: true });
    const stale = path.join(logDir, '2026-05-29T080000.log');
    writeFileSync(stale, USAGE_LIMIT_LINE);
    const runStart = Date.now();
    const before = new Date(runStart - 60_000);
    utimesSync(stale, before, before);
    expect(
      readOpenCodeServiceFailure({ HOME: home }, { since: runStart }),
    ).toBeNull();
  });
});
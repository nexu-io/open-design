// OpenCode swallows provider failures in headless `run --format json` mode:
// on a 429 usage-limit (and similar), it marks the error retryable, retries
// silently, and emits NOTHING on stdout/stderr — so the daemon only sees an
// inactivity-watchdog timeout with no reason. The real error is recorded
// only in OpenCode's own session log (`service=llm … error={…}`). This
// module recovers that signal so the chat UI can show "usage limit reached"
// instead of a bare timeout. OpenCode-specific by design; see issue #982.

import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import {
  isMembershipConcurrencyLimitFailure,
  isModelWindowLimitFailure,
} from '@open-design/contracts';
import { redactSecrets } from '../redact.js';
import {
  classifyAgentServiceFailure,
  isExplicitAmrBalanceText,
  type AgentServiceFailureCode,
} from './auth.js';

export interface OpenCodeServiceFailure {
  code: AgentServiceFailureCode | 'PROVIDER_PAYMENT_REQUIRED';
  message: string;
  retryable: boolean;
  statusCode: number | null;
}

// OpenCode resolves its data dir as `$XDG_DATA_HOME/opencode` (when set) or
// `$HOME/.local/share/opencode`, with session logs under `log/`. Mirror that
// so we read the same files the spawned CLI wrote. Null when neither var is
// set (we have no basis to guess a path).
export function resolveOpenCodeLogDir(
  env: Record<string, string | undefined>,
): string | null {
  const xdg = typeof env.XDG_DATA_HOME === 'string' ? env.XDG_DATA_HOME.trim() : '';
  const home = typeof env.HOME === 'string' ? env.HOME.trim() : '';
  const base = xdg || (home ? path.join(home, '.local', 'share') : '');
  if (!base) return null;
  return path.join(base, 'opencode', 'log');
}

// Read the tail of OpenCode's most recent session log. Filenames are
// `<ISO-like-timestamp>.log`, so a lexicographic sort orders them by recency.
// `since` (when provided) binds the lookup to the current run: a file last
// written before the run started can only belong to an earlier session, so
// it is skipped rather than risk surfacing a stale provider error for this
// run. (This does not disambiguate two OpenCode runs writing into the same
// HOME concurrently — OpenCode only emits its session id on the stdout
// stream, which is empty in the silent-stall case, so mtime is the only
// run-binding signal available here.) The 2 MB tail comfortably holds the
// final error frame even though
// OpenCode embeds the entire request body (system prompt + tool schemas) in
// each `service=llm` line. Synchronous on purpose: the only callers are the
// (non-async) run close handler and the inactivity watchdog, once per failed
// OpenCode run. Returns null on any fs error (no dir yet, perms).
export function readLatestOpenCodeLogTail(
  logDir: string,
  options: { maxBytes?: number; since?: number } = {},
): string | null {
  const { maxBytes = 2_000_000, since } = options;
  let names: string[];
  try {
    names = readdirSync(logDir).filter((name) => name.endsWith('.log'));
  } catch {
    return null;
  }
  if (names.length === 0) return null;
  names.sort().reverse(); // newest filename first
  for (const name of names) {
    const full = path.join(logDir, name);
    if (since != null) {
      try {
        if (statSync(full).mtimeMs < since) continue;
      } catch {
        continue;
      }
    }
    try {
      const buf = readFileSync(full, 'utf8');
      return buf.length > maxBytes ? buf.slice(-maxBytes) : buf;
    } catch {
      continue;
    }
  }
  return null;
}

// Only treat a `"message":"…"` value as the failure reason when it reads
// like a service error. The embedded request body uses `"content":` for
// prompt text, but tool schemas and user prompts could still contain a
// stray `"message"` key, so this keyword gate keeps unrelated payload text
// from masquerading as the error.
const SERVICE_ERROR_MESSAGE_RE =
  /usage limit|rate[ _-]?limit|quota|limit reached|insufficient|credit|balance|overloaded|unavailable|unauthor|authenticat|invalid[ _-]?(?:api[ _-]?)?key|api key|\/login|exhaust|too many requests|预扣费额度失败|余额不足|用户额度不足|额度不足/i;

const TRANSIENT_OPENCODE_RATE_RE =
  /\b(?:rate[ _-]?limit[ _-]?reached|requests?[ _-]?per[ _-]?(?:min(?:ute)?|sec(?:ond)?)|tokens?[ _-]?per[ _-]?(?:min(?:ute)?|sec(?:ond)?)|per[ _-]?(?:minute|second)|rpm|tpm|qps)\b/i;

const HARD_QUOTA_MESSAGE_RE =
  /\b(session limit|usage limit|(?:session|usage|monthly|weekly|daily|individual|spend(?:ing)?|billing|plan|credit|quota)\s+limit\s+reached|quota reached|quota exceeded|billing (?:hard )?limit|insufficient[ _-]?quota|exceeded your current quota)\b/i;

function pickServiceErrorMessage(line: string): string | null {
  const re = /"message":"((?:[^"\\]|\\.)*)"/g;
  let fallback: string | null = null;
  let match: RegExpExecArray | null;
  while ((match = re.exec(line)) !== null) {
    let value: string;
    try {
      value = JSON.parse(`"${match[1]}"`);
    } catch {
      value = match[1]!;
    }
    value = value.trim();
    if (SERVICE_ERROR_MESSAGE_RE.test(value)) return value;
    if (!fallback) fallback = value;
  }
  return fallback && SERVICE_ERROR_MESSAGE_RE.test(fallback) ? fallback : null;
}

function codeFromStatus(statusCode: number): OpenCodeServiceFailure['code'] | null {
  if (statusCode === 402) return 'PROVIDER_PAYMENT_REQUIRED';
  if (statusCode === 401 || statusCode === 403) return 'AGENT_AUTH_REQUIRED';
  if (statusCode === 429) return 'RATE_LIMITED';
  if (statusCode >= 500 && statusCode <= 599) return 'UPSTREAM_UNAVAILABLE';
  return null;
}

function defaultMessageForCode(code: OpenCodeServiceFailure['code']): string {
  switch (code) {
    case 'AMR_INSUFFICIENT_BALANCE':
      return 'AMR Cloud reported insufficient balance. Top up your balance and retry.';
    case 'PROVIDER_PAYMENT_REQUIRED':
      return 'The model provider requires payment. Check your balance with the provider.';
    case 'QUOTA_EXCEEDED':
      return 'OpenCode hit a provider quota or billing limit.';
    case 'AGENT_AUTH_REQUIRED':
      return 'OpenCode could not authenticate with the model provider.';
    case 'RATE_LIMITED':
      return 'OpenCode hit a provider usage or rate limit.';
    case 'AGENT_PROMPT_TOO_LARGE':
      return 'The conversation context exceeded the model limit. Shorten the prompt or start a new conversation.';
    case 'UPSTREAM_UNAVAILABLE':
      return "OpenCode's model provider is temporarily unavailable.";
  }
}

// Classify the latest `service=llm` provider error in an OpenCode log tail.
// We scope to that single line so the huge request body of *other* lines
// can't leak in, key the classification on the unambiguous HTTP `statusCode`
// first, and fall back to keyword matching the extracted message only.
export function extractOpenCodeServiceFailure(
  logTail: string,
  options: { agentId?: string | null } = {},
): OpenCodeServiceFailure | null {
  if (!logTail || !logTail.trim()) return null;
  const lines = logTail.split(/\r?\n/);
  let line: string | null = null;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    const candidate = lines[i]!;
    if (
      candidate.includes('service=llm') &&
      /\bERROR\b/.test(candidate) &&
      candidate.includes('error=')
    ) {
      line = candidate;
      break;
    }
  }
  if (!line) return null;

  const statusMatch = /"statusCode":\s*(\d{3})/.exec(line);
  const statusCode = statusMatch ? Number(statusMatch[1]) : null;
  const message = pickServiceErrorMessage(line);
  const effectiveAgentId = options.agentId ?? 'opencode';

  let code: OpenCodeServiceFailure['code'] | null =
    statusCode != null ? codeFromStatus(statusCode) : null;
  if (
    code === 'PROVIDER_PAYMENT_REQUIRED' &&
    (effectiveAgentId === 'amr' || (message && isExplicitAmrBalanceText(message)))
  ) {
    code = 'AMR_INSUFFICIENT_BALANCE';
  }
  if (code === 'RATE_LIMITED' && message) {
    const isRollingOrConcurrencyWindow =
      isModelWindowLimitFailure(message) || isMembershipConcurrencyLimitFailure(message);
    if (!isRollingOrConcurrencyWindow) {
      // Preserve the sibling `statusCode: 429` context so `RESOURCE_EXHAUSTED`
      // without hard-quota wording stays retryable `RATE_LIMITED` on non-Antigravity.
      const signalText =
        statusCode === 429 && !/\b429\b/.test(message)
          ? `HTTP 429: ${message}`
          : message;
      const classified = classifyAgentServiceFailure(signalText, { agentId: effectiveAgentId });
      if (
        classified === 'PROVIDER_PAYMENT_REQUIRED' ||
        classified === 'AMR_INSUFFICIENT_BALANCE' ||
        classified === 'QUOTA_EXCEEDED'
      ) {
        code = classified;
      } else if (
        !TRANSIENT_OPENCODE_RATE_RE.test(message) &&
        HARD_QUOTA_MESSAGE_RE.test(message)
      ) {
        code = 'QUOTA_EXCEEDED';
      }
    }
  }
  if (!code && message) {
    code = classifyAgentServiceFailure(message, { agentId: effectiveAgentId });
  }
  if (!code) return null;
  const isModelWindow = Boolean(message && isModelWindowLimitFailure(message));
  const isConcurrencyLimit = Boolean(message && isMembershipConcurrencyLimitFailure(message));
  const isTransientRate = Boolean(message && TRANSIENT_OPENCODE_RATE_RE.test(message));
  const retryable =
    code === 'UPSTREAM_UNAVAILABLE' ||
    (code === 'RATE_LIMITED' &&
      !isConcurrencyLimit &&
      (isModelWindow || isTransientRate || !HARD_QUOTA_MESSAGE_RE.test(message ?? '')));

  const detail =
    (code === 'PROVIDER_PAYMENT_REQUIRED' || code === 'AMR_INSUFFICIENT_BALANCE') && message
      ? redactSecrets(message).slice(0, 300)
      : message;
  return { code, message: detail || defaultMessageForCode(code), retryable, statusCode };
}

/** OpenCode emits APIError data as a structured error event when it exits directly. */
export function readOpenCodePaymentFailure(raw: string): string | null {
  try {
    const data = JSON.parse(raw)?.error?.data;
    if (data?.statusCode !== 402) return null;
    let response;
    try {
      response = JSON.parse(data.responseBody);
    } catch {
      response = null;
    }
    const message = [response?.error?.message, response?.message, data.message]
      .find((value): value is string => typeof value === 'string' && !!value.trim());
    return message ? redactSecrets(message).trim().slice(0, 300)
      : defaultMessageForCode('PROVIDER_PAYMENT_REQUIRED');
  } catch {
    return null;
  }
}

// Convenience for the run close handler / inactivity watchdog: resolve the
// log dir from the spawned agent's env, read the newest log tail (bound to
// the current run via `since`), and classify it.
export function readOpenCodeServiceFailure(
  env: Record<string, string | undefined>,
  options: { since?: number; agentId?: string | null } = {},
): OpenCodeServiceFailure | null {
  const logDir = resolveOpenCodeLogDir(env);
  if (!logDir) return null;
  const tail = readLatestOpenCodeLogTail(logDir, options);
  if (!tail) return null;
  return extractOpenCodeServiceFailure(tail, { agentId: options.agentId ?? 'opencode' });
}
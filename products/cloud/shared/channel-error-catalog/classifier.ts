/**
 * Pure classifier mapping explicit codes, HTTP status codes, platforms,
 * and raw provider/runtime error messages to canonical ChannelErrorCode values.
 *
 * Strictly erasable TypeScript with zero Node-only or browser-only imports.
 */

import { CHANNEL_PLATFORMS, type ChannelPlatform } from '../channels.ts';
import { isChannelErrorCode, type ChannelErrorCode } from './codes.ts';

export type ClassifyChannelErrorInput = {
  code?: string | null;
  httpStatus?: number | null;
  platform?: ChannelPlatform | string | null;
  rawMessage?: string | null;
  error?: unknown;
};

export type ClassifiedChannelError = {
  code: ChannelErrorCode;
  confidence: 'explicit' | 'pattern' | 'status' | 'fallback';
  rawMessage?: string;
  httpStatus?: number;
  platform?: ChannelPlatform;
};

const VALID_PLATFORMS: ReadonlySet<string> = new Set(CHANNEL_PLATFORMS);

const EXPLICIT_CODE_ALIASES: Readonly<Record<string, ChannelErrorCode>> = {
  daily_limit_exceeded: 'BILLING_DAILY_LIMIT_EXCEEDED',
  quota_exceeded: 'BILLING_DAILY_LIMIT_EXCEEDED',
  workspace_daily_limit: 'BILLING_DAILY_LIMIT_EXCEEDED',
  insufficient_credits: 'BILLING_INSUFFICIENT_CREDITS',
  payment_required: 'BILLING_INSUFFICIENT_CREDITS',
  insufficient_balance: 'BILLING_INSUFFICIENT_CREDITS',
  billing_workspace_forbidden: 'BILLING_WORKSPACE_FORBIDDEN',
  billing_forbidden: 'BILLING_WORKSPACE_FORBIDDEN',
  workspace_billing_scope_forbidden: 'BILLING_WORKSPACE_FORBIDDEN',
  workspace_billing_scope_locked: 'BILLING_WORKSPACE_FORBIDDEN',
  workspace_billing_scope_not_supported: 'BILLING_WORKSPACE_FORBIDDEN',
  billing_service_unauthenticated: 'BILLING_SERVICE_UNAUTHENTICATED',
  unauthenticated: 'BILLING_SERVICE_UNAUTHENTICATED',
  cloud_model_auth_failed: 'CLOUD_MODEL_AUTH_FAILED',
  invalid_internal_token: 'CLOUD_MODEL_AUTH_FAILED',
  missing_workspace_context: 'CLOUD_MODEL_AUTH_FAILED',
  model_not_entitled: 'MODEL_NOT_ENTITLED',
  tier_model_not_entitled: 'MODEL_NOT_ENTITLED',
  amr_session_required: 'AMR_SESSION_REQUIRED',
  pilot_auth_unavailable: 'PILOT_AUTH_UNAVAILABLE',
  billing_unavailable: 'BILLING_SERVICE_UNAVAILABLE',
  billing_service_unavailable: 'BILLING_SERVICE_UNAVAILABLE',
  pairing_required: 'PAIRING_REQUIRED',
  pairing_expired: 'PAIRING_EXPIRED',
  pairing_invalid: 'PAIRING_EXPIRED',
  join_invalid_or_expired: 'PAIRING_EXPIRED',
  workspace_write_forbidden: 'WORKSPACE_WRITE_FORBIDDEN',
  deploy_owner_only: 'DEPLOY_OWNER_ONLY',
  owner_only: 'DEPLOY_OWNER_ONLY',
  feishu_bot_not_enabled: 'FEISHU_BOT_NOT_ENABLED',
  feishu_invalid_credentials: 'FEISHU_INVALID_CREDENTIALS',
  feishu_scope_missing: 'FEISHU_SCOPE_MISSING',
  discord_intents_required: 'DISCORD_INTENTS_REQUIRED',
  discord_invalid_token: 'DISCORD_INVALID_TOKEN',
  slack_app_token_invalid: 'SLACK_APP_TOKEN_INVALID',
  slack_bot_token_invalid: 'SLACK_BOT_TOKEN_INVALID',
  slack_dm_disabled: 'SLACK_DM_DISABLED',
  attachment_unsupported: 'ATTACHMENT_UNSUPPORTED_IN_PHASE1',
  attachment_unsupported_in_phase1: 'ATTACHMENT_UNSUPPORTED_IN_PHASE1',
  attachment_blocked: 'ATTACHMENT_BLOCKED_OR_TOO_LARGE',
  attachment_too_large: 'ATTACHMENT_BLOCKED_OR_TOO_LARGE',
  rate_limited: 'RATE_LIMITED',
  rate_limit: 'RATE_LIMITED',
  too_many_requests: 'RATE_LIMITED',
  concurrency_limited: 'CONCURRENCY_LIMITED',
  busy: 'CONCURRENCY_LIMITED',
  chat_busy: 'CONCURRENCY_LIMITED',
  project_agent_active: 'CONCURRENCY_LIMITED',
  channel_bot_already_bound: 'CHANNEL_BOT_ALREADY_BOUND',
  bot_already_bound: 'CHANNEL_BOT_ALREADY_BOUND',
  channel_encryption_unavailable: 'CHANNEL_ENCRYPTION_UNAVAILABLE',
  encryption_unavailable: 'CHANNEL_ENCRYPTION_UNAVAILABLE',
  turn_timeout: 'TURN_TIMEOUT',
  timeout: 'TURN_TIMEOUT',
  turn_execution_failed: 'TURN_EXECUTION_FAILED',
};

type PatternRule = {
  code: ChannelErrorCode;
  platforms?: readonly ChannelPlatform[];
  pattern: RegExp;
};

const PATTERN_RULES: readonly PatternRule[] = [
  {
    code: 'CONTEXT_OVERFLOW',
    pattern: /context_length_exceeded|prompt\s+is\s+too\s+long|maximum\s+context\s+length|input_too_large|context_overflow/i,
  },
  // Cloud S2S / Pilot / Link / AMR auth errors (must precede platform 401 bot-token checks)
  {
    code: 'AMR_SESSION_REQUIRED',
    pattern: /amr_session_required|sign\s+in\s+again\s+to\s+use\s+cloud\s+models/i,
  },
  {
    code: 'PILOT_AUTH_UNAVAILABLE',
    pattern: /pilot_auth_unavailable|unable\s+to\s+(?:verify\s+your\s+cloud\s+session|authorize\s+the\s+cloud\s+agent)/i,
  },
  {
    code: 'CLOUD_MODEL_AUTH_FAILED',
    pattern: /cloud_model_auth_failed|invalid_internal_token|missing_workspace_context/i,
  },
  {
    code: 'MODEL_NOT_ENTITLED',
    pattern: /tier_model_not_entitled|model_not_entitled|model\s+(?:is\s+)?not\s+entitled/i,
  },
  {
    code: 'BILLING_SERVICE_UNAUTHENTICATED',
    pattern: /billing_service_unauthenticated|\bunauthenticated\b/i,
  },

  // Feishu-specific errors (must precede generic credential/http status checks)
  {
    code: 'FEISHU_BOT_NOT_ENABLED',
    platforms: ['feishu'],
    pattern: /app\s+do(?:es)?\s+not\s+have\s+bot|bot\s+(?:capability|ability)\s+(?:is\s+)?not\s+enabled|\b230001\b|\b100028\b/i,
  },
  {
    code: 'FEISHU_BOT_NOT_ENABLED',
    pattern: /app\s+do(?:es)?\s+not\s+have\s+bot/i,
  },
  {
    code: 'FEISHU_SCOPE_MISSING',
    platforms: ['feishu'],
    pattern: /no\s+permission|missing\s+scope|lack(?:ing)?\s+scope|scope\s+not\s+granted|\b99991672\b|\b99991663\b|\b99991664\b/i,
  },
  {
    code: 'FEISHU_INVALID_CREDENTIALS',
    platforms: ['feishu'],
    pattern: /invalid\s+app[_\s-]?(?:id|secret)|app[_\s-]?(?:id|secret)(?:\s+or\s+app[_\s-]?(?:id|secret))?\s+(?:is\s+)?invalid|app[_\s-]?(?:id|secret)(?:\s+and\s+app[_\s-]?(?:id|secret))?\s+(?:is|are)\s+required|feishu\s+ws\s+endpoint\s+(?:unauthorized|failed)\s*\(401\)|tenant_access_token|invalid\s+param|\b10003\b|\b10014\b|\b10013\b|\b99991661\b/i,
  },

  // Discord-specific errors
  {
    code: 'DISCORD_INTENTS_REQUIRED',
    platforms: ['discord'],
    pattern: /\b4014\b|disallowed\s+intent|privileged\s+intent|message\s+content\s+intent/i,
  },
  {
    code: 'DISCORD_INTENTS_REQUIRED',
    pattern: /disallowed\s+intent|privileged\s+gateway\s+intent|\bclose\s+(?:code\s+)?4014\b/i,
  },
  {
    code: 'DISCORD_INVALID_TOKEN',
    platforms: ['discord'],
    pattern: /\b4004\b|authentication\s+failed|invalid\s+(?:bot\s+)?token|(?:bot\s+)?token\s+is\s+required|unauthorized|\b401\b/i,
  },

  // Slack-specific errors
  {
    code: 'SLACK_APP_TOKEN_INVALID',
    platforms: ['slack'],
    pattern: /app[\s-]?token|xapp-|connections:write|apps\.connections\.open|invalid_app_token/i,
  },
  {
    code: 'SLACK_DM_DISABLED',
    platforms: ['slack'],
    pattern: /cannot_dm_bot|dm\s+(?:is\s+)?disabled|messages?\s+tab\s+(?:is\s+)?disabled|sending\s+messages?\s+to\s+this\s+app\s+(?:has\s+been\s+)?turned\s+off/i,
  },
  {
    code: 'SLACK_BOT_TOKEN_INVALID',
    platforms: ['slack'],
    pattern: /bot[\s-]?token|xoxb-|invalid_auth|not_authed|token_revoked|token_expired|account_inactive|auth\.test/i,
  },

  // Billing & quota errors
  {
    code: 'BILLING_DAILY_LIMIT_EXCEEDED',
    pattern: /daily\s+(?:spend|usage|credit|cost)?\s*limit|quota\s+exceeded|exceeded\s+daily|day\s+limit/i,
  },
  {
    code: 'BILLING_INSUFFICIENT_CREDITS',
    pattern: /insufficient\s+(?:credits?|balance|funds)|out\s+of\s+credits?|payment\s+required/i,
  },
  {
    code: 'BILLING_WORKSPACE_FORBIDDEN',
    pattern: /billing.*(?:forbidden|denied|not\s+allowed)|workspace\s+billing\s+(?:forbidden|denied)/i,
  },
  {
    code: 'BILLING_SERVICE_UNAVAILABLE',
    pattern: /billing\s+(?:service\s+)?unavailable|preflight.*unavailable|billing\s+(?:upstream|gateway)\s+(?:error|down|timeout)/i,
  },

  // Pairing & authorization errors
  {
    code: 'PAIRING_EXPIRED',
    pattern: /pairing\s+(?:code\s+)?(?:is\s+)?(?:invalid\s+or\s+)?expired|invite\s+code\s+(?:is\s+)?(?:invalid\s+or\s+)?expired|already\s+claimed/i,
  },
  {
    code: 'PAIRING_REQUIRED',
    pattern: /pairing\s+required|requires?\s+(?:\/claim\s+)?pairing|not\s+paired|awaiting\s+pairing|\/claim\b.*(?:first|required)/i,
  },
  {
    code: 'DEPLOY_OWNER_ONLY',
    pattern: /deploy.*owner\s+only|only\s+(?:the\s+)?(?:workspace\s+)?owner\s+can\s+deploy/i,
  },
  {
    code: 'WORKSPACE_WRITE_FORBIDDEN',
    pattern: /write\s+scope\s+is\s+required|workspace\s+write\s+forbidden|insufficient\s+workspace\s+permissions?/i,
  },

  // Attachment errors
  {
    code: 'ATTACHMENT_UNSUPPORTED_IN_PHASE1',
    pattern: /attachment.*(?:unsupported|not\s+supported)|unsupported\s+(?:attachment|file\s+type|media)/i,
  },
  {
    code: 'ATTACHMENT_BLOCKED_OR_TOO_LARGE',
    pattern: /attachment.*(?:too\s+large|blocked|invalid\s+ip|exceeds?\s+(?:size|limit))|file\s+too\s+large|payload\s+too\s+large/i,
  },

  // Rate limit, concurrency, encryption, timeout
  {
    code: 'RATE_LIMITED',
    pattern: /rate\s*limit(?:ed)?|too\s+many\s+requests|\b429\b|ratelimited/i,
  },
  {
    code: 'CONCURRENCY_LIMITED',
    pattern: /concurrency\s+limit|too\s+many\s+(?:active|concurrent|running)\s+(?:turns?|jobs?|requests?)|worker\s+busy/i,
  },
  {
    code: 'CHANNEL_BOT_ALREADY_BOUND',
    pattern: /channel_bot_already_bound|bot\s+is\s+already\s+(?:connected|bound)\s+to|already\s+bound\s+to\s+(?:another\s+)?workspace|idx_channels_platform_bot_unique_key/i,
  },
  {
    code: 'CHANNEL_ENCRYPTION_UNAVAILABLE',
    pattern: /encryption\s+(?:is\s+)?unavailable|credential\s+encryption|master\s+key.*missing|decrypt(?:ion)?\s+(?:failed|error|unavailable)/i,
  },
  {
    code: 'TURN_TIMEOUT',
    pattern: /(?:^|[\s_-])time[d\s_-]*out\b|deadline\s+exceeded|abort(?:ed|error)|gateway\s+timeout/i,
  },
];

function normalizePlatform(raw?: ChannelPlatform | string | null): ChannelPlatform | undefined {
  if (typeof raw !== 'string') return undefined;
  const cleaned = raw.trim().toLowerCase();
  return VALID_PLATFORMS.has(cleaned) ? (cleaned as ChannelPlatform) : undefined;
}

function extractRawMessage(input: ClassifyChannelErrorInput): string | undefined {
  if (typeof input.rawMessage === 'string' && input.rawMessage.trim()) {
    return input.rawMessage.trim();
  }
  if (input.error instanceof Error && input.error.message.trim()) {
    return input.error.message.trim();
  }
  if (typeof input.error === 'string' && input.error.trim()) {
    return input.error.trim();
  }
  return undefined;
}

function extractHttpStatus(input: ClassifyChannelErrorInput): number | undefined {
  if (typeof input.httpStatus === 'number' && Number.isFinite(input.httpStatus)) {
    return Math.trunc(input.httpStatus);
  }
  if (input.error && typeof input.error === 'object' && 'status' in input.error) {
    const status = (input.error as { status?: unknown }).status;
    if (typeof status === 'number' && Number.isFinite(status)) {
      return Math.trunc(status);
    }
  }
  return undefined;
}

function extractExplicitCode(input: ClassifyChannelErrorInput): ChannelErrorCode | undefined {
  const candidates: unknown[] = [input.code];
  if (input.error && typeof input.error === 'object') {
    const err = input.error as { errorCode?: unknown; code?: unknown };
    candidates.push(err.errorCode, err.code);
  }
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    const trimmed = candidate.trim();
    if (!trimmed) continue;
    if (isChannelErrorCode(trimmed)) return trimmed;
    const upper = trimmed.toUpperCase();
    if (isChannelErrorCode(upper)) return upper;
    const alias = EXPLICIT_CODE_ALIASES[trimmed.toLowerCase().replace(/-/g, '_')];
    if (alias) return alias;
  }
  return undefined;
}

function classifyByHttpStatus(
  httpStatus: number,
  platform: ChannelPlatform | undefined,
  rawMessage: string | undefined,
): ChannelErrorCode | undefined {
  if (httpStatus === 402) return 'BILLING_INSUFFICIENT_CREDITS';
  if (httpStatus === 422) return 'BILLING_DAILY_LIMIT_EXCEEDED';
  if (httpStatus === 429) return 'RATE_LIMITED';
  if (httpStatus === 408 || httpStatus === 504) return 'TURN_TIMEOUT';
  if (httpStatus === 401) {
    if (rawMessage && /sign\s+in\s+again|amr_session_required|cloud\s+session/i.test(rawMessage)) {
      return 'AMR_SESSION_REQUIRED';
    }
    if (rawMessage && /invalid_internal_token|missing_workspace_context|cloud_model_auth_failed/i.test(rawMessage)) {
      return 'CLOUD_MODEL_AUTH_FAILED';
    }
    if (rawMessage && /unauthenticated|billing/i.test(rawMessage)) {
      return 'BILLING_SERVICE_UNAUTHENTICATED';
    }
    if (platform === 'feishu') return 'FEISHU_INVALID_CREDENTIALS';
    if (platform === 'discord') return 'DISCORD_INVALID_TOKEN';
    if (platform === 'slack') return 'SLACK_BOT_TOKEN_INVALID';
  }
  if (httpStatus === 403) {
    if (rawMessage && /billing/i.test(rawMessage)) return 'BILLING_WORKSPACE_FORBIDDEN';
    if (rawMessage && /deploy/i.test(rawMessage)) return 'DEPLOY_OWNER_ONLY';
    return 'WORKSPACE_WRITE_FORBIDDEN';
  }
  if (httpStatus === 503) {
    if (rawMessage && /encrypt|cipher|kms|key/i.test(rawMessage)) return 'CHANNEL_ENCRYPTION_UNAVAILABLE';
    if (rawMessage && /billing|quota|credit/i.test(rawMessage)) return 'BILLING_SERVICE_UNAVAILABLE';
  }
  return undefined;
}

export function classifyChannelError(input: ClassifyChannelErrorInput): ClassifiedChannelError {
  const platform = normalizePlatform(input.platform);
  const rawMessage = extractRawMessage(input);
  const httpStatus = extractHttpStatus(input);
  const base = {
    ...(rawMessage ? { rawMessage } : {}),
    ...(httpStatus !== undefined ? { httpStatus } : {}),
    ...(platform ? { platform } : {}),
  };

  // 1. Explicit canonical code or known alias
  // Guard: HTTP 401 with generic QUOTA_EXCEEDED must never present as BILLING_DAILY_LIMIT_EXCEEDED.
  const explicit = extractExplicitCode(input);
  if (explicit && !(httpStatus === 401 && explicit === 'BILLING_DAILY_LIMIT_EXCEEDED')) {
    return { code: explicit, confidence: 'explicit', ...base };
  }

  // 2. Pattern matching (platform-scoped rules first, then cross-platform rules)
  if (rawMessage) {
    for (const rule of PATTERN_RULES) {
      if (rule.platforms && (!platform || !rule.platforms.includes(platform))) continue;
      if (rule.pattern.test(rawMessage)) {
        return { code: rule.code, confidence: 'pattern', ...base };
      }
    }
  }

  // 3. HTTP status mapping
  if (httpStatus !== undefined) {
    const statusCode = classifyByHttpStatus(httpStatus, platform, rawMessage);
    if (statusCode) {
      return { code: statusCode, confidence: 'status', ...base };
    }
  }

  // 4. Safe fallback
  return { code: 'TURN_EXECUTION_FAILED', confidence: 'fallback', ...base };
}

/**
 * Canonical error codes for multi-platform Bot Channels (Feishu / Discord / Slack)
 * and Studio channel configuration surfaces.
 *
 * Strictly erasable TypeScript with zero Node-only or browser-only imports.
 */

export const CHANNEL_ERROR_CODES = [
  'BILLING_DAILY_LIMIT_EXCEEDED',
  'BILLING_INSUFFICIENT_CREDITS',
  'BILLING_WORKSPACE_FORBIDDEN',
  'BILLING_SERVICE_UNAUTHENTICATED',
  'BILLING_SERVICE_UNAVAILABLE',
  'CLOUD_MODEL_AUTH_FAILED',
  'MODEL_NOT_ENTITLED',
  'AMR_SESSION_REQUIRED',
  'PILOT_AUTH_UNAVAILABLE',
  'PAIRING_REQUIRED',
  'PAIRING_EXPIRED',
  'WORKSPACE_WRITE_FORBIDDEN',
  'DEPLOY_OWNER_ONLY',
  'FEISHU_BOT_NOT_ENABLED',
  'FEISHU_INVALID_CREDENTIALS',
  'FEISHU_SCOPE_MISSING',
  'DISCORD_INTENTS_REQUIRED',
  'DISCORD_INVALID_TOKEN',
  'SLACK_APP_TOKEN_INVALID',
  'SLACK_BOT_TOKEN_INVALID',
  'SLACK_DM_DISABLED',
  'ATTACHMENT_UNSUPPORTED_IN_PHASE1',
  'ATTACHMENT_BLOCKED_OR_TOO_LARGE',
  'RATE_LIMITED',
  'CONCURRENCY_LIMITED',
  'CHANNEL_BOT_ALREADY_BOUND',
  'CHANNEL_ENCRYPTION_UNAVAILABLE',
  'TURN_TIMEOUT',
  'CONTEXT_OVERFLOW',
  'TURN_EXECUTION_FAILED',
] as const;

export type ChannelErrorCode = (typeof CHANNEL_ERROR_CODES)[number];

export type ChannelErrorSeverity = 'error' | 'warning' | 'info';

const CHANNEL_ERROR_CODE_SET: ReadonlySet<string> = new Set(CHANNEL_ERROR_CODES);

export function isChannelErrorCode(value: unknown): value is ChannelErrorCode {
  return typeof value === 'string' && CHANNEL_ERROR_CODE_SET.has(value);
}

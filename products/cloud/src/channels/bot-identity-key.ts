import { createHash } from 'node:crypto';
import type {
  ChannelBotIdentity,
  ChannelCredentialsInput,
  ChannelPlatform,
} from '../../shared/channels.ts';

const DISCORD_SNOWFLAKE_RE = /^\d{15,25}$/;
const SLACK_APP_TOKEN_ID_RE = /^xapp-\d+-([A-Z0-9]{8,})-/i;

function sha256Prefix(value: string): string {
  return createHash('sha256').update(value).digest('hex').slice(0, 32);
}

/**
 * Decodes the numeric bot user/application ID embedded in the first base64 segment
 * of a standard Discord Bot Token (`<base64(botUserId)>.<timestamp>.<hmac>`).
 */
export function decodeDiscordBotIdFromToken(botToken: string | undefined): string | null {
  const trimmed = botToken?.trim();
  if (!trimmed) return null;
  const firstSegment = trimmed.split('.')[0]?.trim();
  if (!firstSegment || !/^[A-Za-z0-9+/_=-]{16,40}$/.test(firstSegment)) return null;
  try {
    const normalized = firstSegment.replace(/-/g, '+').replace(/_/g, '/');
    const padLen = (4 - (normalized.length % 4)) % 4;
    const decoded = Buffer.from(normalized + '='.repeat(padLen), 'base64').toString('utf8').trim();
    return DISCORD_SNOWFLAKE_RE.test(decoded) ? decoded : null;
  } catch {
    // fail-open: synthetic or non-standard tokens fall back to token hash fingerprinting.
    return null;
  }
}

/**
 * Extracts the globally unique Slack App ID (`A...`) from an App-Level Token (`xapp-1-A...-`).
 */
export function extractSlackAppIdFromToken(appToken: string | undefined): string | null {
  const trimmed = appToken?.trim();
  if (!trimmed) return null;
  const match = SLACK_APP_TOKEN_ID_RE.exec(trimmed);
  return match?.[1] ? match[1].toUpperCase() : null;
}

/**
 * Returns the primary canonical uniqueness key for a bot on a given platform so the same
 * bot cannot be bound simultaneously to multiple workspaces (OPEND-9170 Scheme A).
 */
export function deriveChannelBotUniqueKey(
  platform: ChannelPlatform,
  credentials: ChannelCredentialsInput,
  botIdentity?: ChannelBotIdentity | null,
): string | null {
  if (platform === 'feishu') {
    const appId = credentials.appId?.trim();
    if (appId) return `app:${appId}`;
    const botId = botIdentity?.botId?.trim();
    return botId ? `bot:${botId}` : null;
  }

  if (platform === 'discord') {
    const botId = botIdentity?.botId?.trim()
      || credentials.applicationId?.trim()
      || decodeDiscordBotIdFromToken(credentials.botToken);
    if (botId) return `bot:${botId}`;
    const botToken = credentials.botToken?.trim();
    return botToken ? `token:${sha256Prefix(botToken)}` : null;
  }

  if (platform === 'slack') {
    const slackAppId = extractSlackAppIdFromToken(credentials.appToken);
    if (slackAppId) return `app:${slackAppId}`;
    const botId = botIdentity?.botId?.trim();
    if (botId) return `bot:${botId}`;
    const botToken = credentials.botToken?.trim();
    if (botToken) return `token:${sha256Prefix(botToken)}`;
    const appToken = credentials.appToken?.trim();
    return appToken ? `app_token:${sha256Prefix(appToken)}` : null;
  }

  return null;
}

/**
 * Returns all stable candidate uniqueness keys for a bot, enabling conflict detection against
 * both indexed rows (`bot_unique_key`) and legacy pre-migration rows (`bot_unique_key IS NULL`).
 */
export function deriveChannelBotMatchKeys(
  platform: ChannelPlatform,
  credentials: ChannelCredentialsInput,
  botIdentity?: ChannelBotIdentity | null,
): string[] {
  const keys = new Set<string>();
  const primary = deriveChannelBotUniqueKey(platform, credentials, botIdentity);
  if (primary) keys.add(primary);

  if (platform === 'feishu') {
    const appId = credentials.appId?.trim();
    if (appId) keys.add(`app:${appId}`);
    const botId = botIdentity?.botId?.trim();
    if (botId) keys.add(`bot:${botId}`);
  } else if (platform === 'discord') {
    const botId = botIdentity?.botId?.trim();
    if (botId) keys.add(`bot:${botId}`);
    const appId = credentials.applicationId?.trim();
    if (appId) keys.add(`bot:${appId}`);
    const tokenBotId = decodeDiscordBotIdFromToken(credentials.botToken);
    if (tokenBotId) keys.add(`bot:${tokenBotId}`);
    const botToken = credentials.botToken?.trim();
    if (botToken) keys.add(`token:${sha256Prefix(botToken)}`);
  } else if (platform === 'slack') {
    const slackAppId = extractSlackAppIdFromToken(credentials.appToken);
    if (slackAppId) keys.add(`app:${slackAppId}`);
    const botId = botIdentity?.botId?.trim();
    if (botId) keys.add(`bot:${botId}`);
    const botToken = credentials.botToken?.trim();
    if (botToken) keys.add(`token:${sha256Prefix(botToken)}`);
    const appToken = credentials.appToken?.trim();
    if (appToken) keys.add(`app_token:${sha256Prefix(appToken)}`);
  }

  return [...keys];
}

export function isPgBotUniqueViolation(error: unknown): boolean {
  const inspect = (value: unknown): boolean => {
    if (!value || typeof value !== 'object') return false;
    const rec = value as { code?: unknown; constraint?: unknown; constraint_name?: unknown; cause?: unknown };
    if (rec.code === '23505') {
      const constraint = typeof rec.constraint === 'string'
        ? rec.constraint
        : typeof rec.constraint_name === 'string'
          ? rec.constraint_name
          : '';
      if (!constraint || constraint === 'idx_channels_platform_bot_unique_key') {
        return true;
      }
    }
    return rec.cause ? inspect(rec.cause) : false;
  };
  return inspect(error);
}

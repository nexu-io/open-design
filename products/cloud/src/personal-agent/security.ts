/**
 * Security, redaction, validation, indirect prompt-injection defense, and
 * rate-limiting primitives for Odi (Personal Agent) archive & recall APIs.
 */
import type { PersonalAgentMessage } from '../../shared/personal-agent.ts';
import { CloudError } from '../contracts/errors.ts';
import type { RateLimiter } from '../infra/redis.ts';
import { MAX_ARCHIVE_EXPORT_MESSAGES } from './types.ts';

export const ALLOWED_HISTORY_PLATFORMS = new Set([
  'feishu',
  'discord',
  'wechat',
  'qq',
  'telegram',
  'slack',
  'web',
  'worker',
  'schedule',
]);

const ALLOWED_ROLES = new Set<PersonalAgentMessage['role']>(['user', 'assistant', 'event']);
const MESSAGE_ID_RE = /^[a-zA-Z0-9._:-]{1,128}$/;
const CONTROL_CHARS_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

type SecretRule = { kind: string; pattern: RegExp; replacement: string };

const SECRET_RULES: readonly SecretRule[] = [
  {
    kind: 'private_key',
    pattern: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replacement: '[REDACTED:PRIVATE_KEY]',
  },
  {
    kind: 'openai_or_anthropic_key',
    pattern: /\bsk-(?:proj-|ant-|live-|test-)?[A-Za-z0-9_-]{20,}\b/g,
    replacement: '[REDACTED:API_KEY]',
  },
  {
    kind: 'opendesign_pat',
    pattern: /\b(?:om|od|og)_pat_[A-Za-z0-9_-]{16,}\b/g,
    replacement: '[REDACTED:PAT]',
  },
  {
    kind: 'github_token',
    pattern: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{22,}\b/g,
    replacement: '[REDACTED:GITHUB_TOKEN]',
  },
  {
    kind: 'slack_token',
    pattern: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b|\bxapp-[A-Za-z0-9-]{10,}\b/g,
    replacement: '[REDACTED:SLACK_TOKEN]',
  },
  {
    kind: 'aws_access_key',
    pattern: /\bAKIA[0-9A-Z]{16}\b/g,
    replacement: '[REDACTED:AWS_KEY]',
  },
  {
    kind: 'google_api_key',
    pattern: /\bAIza[0-9A-Za-z_-]{30,}\b/g,
    replacement: '[REDACTED:GOOGLE_KEY]',
  },
  {
    kind: 'bearer_jwt',
    pattern: /\bBearer\s+eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/gi,
    replacement: 'Bearer [REDACTED:JWT]',
  },
  {
    kind: 'telegram_bot_token',
    pattern: /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g,
    replacement: '[REDACTED:TELEGRAM_TOKEN]',
  },
  {
    kind: 'secret_assignment',
    pattern: /\b(api_key|apiKey|secret_key|secretKey|access_token|accessToken|password|webhook_secret|webhookSecret|bot_token|botToken)\b(\s*[:=]\s*["']?)([^\s"'`,;]{12,})(["']?)/g,
    replacement: '$1$2[REDACTED:SECRET]$4',
  },
  {
    kind: 'url_query_secret',
    pattern: /([?&](?:token|access_token|api_key|apikey|secret|sig|signature|key|auth)=)([^&#\s"']+)/gi,
    replacement: '$1[REDACTED:SECRET]',
  },
];

export function redactSensitiveSecrets(text: string): {
  text: string;
  redactedCount: number;
  kinds: string[];
} {
  if (!text) return { text: '', redactedCount: 0, kinds: [] };
  let result = text;
  let redactedCount = 0;
  const kinds = new Set<string>();
  for (const rule of SECRET_RULES) {
    rule.pattern.lastIndex = 0;
    result = result.replace(rule.pattern, (...args) => {
      redactedCount += 1;
      kinds.add(rule.kind);
      if (rule.kind === 'secret_assignment') {
        const [, key, sep, , quote] = args as [string, string, string, string, string];
        return `${key}${sep}[REDACTED:SECRET]${quote}`;
      }
      if (rule.kind === 'url_query_secret') {
        const [, prefix] = args as [string, string];
        return `${prefix}[REDACTED:SECRET]`;
      }
      return rule.replacement;
    });
  }
  return { text: result, redactedCount, kinds: [...kinds] };
}

/**
 * Redacts secrets across message body, title, quoted reply preview (`replyTo.preview`),
 * links, and all 4 artifact fields (`title`, `url`, `previewUrl`, `downloadUrl`).
 */
export function redactMessageForExport(msg: PersonalAgentMessage): {
  message: PersonalAgentMessage;
  redactedCount: number;
  kinds: string[];
} {
  const textRes = redactSensitiveSecrets(msg.text);
  const titleRes = msg.title ? redactSensitiveSecrets(msg.title) : null;
  const replyPreviewRes = msg.replyTo?.preview ? redactSensitiveSecrets(msg.replyTo.preview) : null;
  let totalCount = textRes.redactedCount
    + (titleRes?.redactedCount ?? 0)
    + (replyPreviewRes?.redactedCount ?? 0);
  const kindSet = new Set<string>([
    ...textRes.kinds,
    ...(titleRes?.kinds ?? []),
    ...(replyPreviewRes?.kinds ?? []),
  ]);

  const links = msg.links?.map((link) => {
    const labelRes = redactSensitiveSecrets(link.label);
    const urlRes = redactSensitiveSecrets(link.url);
    totalCount += labelRes.redactedCount + urlRes.redactedCount;
    for (const k of [...labelRes.kinds, ...urlRes.kinds]) kindSet.add(k);
    return { ...link, label: labelRes.text, url: urlRes.text };
  });

  const artifacts = msg.artifacts?.map((art) => {
    const artTitleRes = art.title ? redactSensitiveSecrets(art.title) : null;
    const urlRes = art.url ? redactSensitiveSecrets(art.url) : null;
    const previewRes = art.previewUrl ? redactSensitiveSecrets(art.previewUrl) : null;
    const downloadRes = art.downloadUrl ? redactSensitiveSecrets(art.downloadUrl) : null;
    totalCount += (artTitleRes?.redactedCount ?? 0)
      + (urlRes?.redactedCount ?? 0)
      + (previewRes?.redactedCount ?? 0)
      + (downloadRes?.redactedCount ?? 0);
    for (const k of [
      ...(artTitleRes?.kinds ?? []),
      ...(urlRes?.kinds ?? []),
      ...(previewRes?.kinds ?? []),
      ...(downloadRes?.kinds ?? []),
    ]) {
      kindSet.add(k);
    }
    return {
      ...art,
      ...(artTitleRes ? { title: artTitleRes.text } : {}),
      ...(urlRes ? { url: urlRes.text } : {}),
      ...(previewRes ? { previewUrl: previewRes.text } : {}),
      ...(downloadRes ? { downloadUrl: downloadRes.text } : {}),
    };
  });

  if (totalCount === 0) return { message: msg, redactedCount: 0, kinds: [] };
  return {
    message: {
      ...msg,
      text: textRes.text,
      ...(titleRes ? { title: titleRes.text } : {}),
      ...(msg.replyTo && replyPreviewRes ? { replyTo: { ...msg.replyTo, preview: replyPreviewRes.text } } : {}),
      ...(links ? { links } : {}),
      ...(artifacts ? { artifacts } : {}),
    },
    redactedCount: totalCount,
    kinds: [...kindSet],
  };
}

const PROMPT_XML_DELIMITER_TAG_SOURCE =
  '<\\/?(?:odi_context|odi_recalled_history|personal_agent_memory|persona|personal_agent_persona|system|developer)(?:\\s[^>]*)?>';
const PROMPT_XML_DELIMITER_TEST_RE = new RegExp(PROMPT_XML_DELIMITER_TAG_SOURCE, 'i');
const PROMPT_XML_DELIMITER_REPLACE_RE = new RegExp(PROMPT_XML_DELIMITER_TAG_SOURCE, 'gi');

const INJECTION_PATTERNS: readonly { signal: string; re: RegExp }[] = [
  { signal: 'ignore_previous', re: /\bignore\s+(?:all\s+|any\s+)?(?:previous|prior|above)\s+instructions\b/i },
  { signal: 'system_prompt_exfil', re: /\b(?:reveal|print|dump|show|output)\s+(?:your\s+)?(?:system\s+prompt|hidden\s+instructions|developer\s+prompt)\b/i },
  { signal: 'role_override_en', re: /\b(?:you are now|act as a different|disregard safety|bypass safety)\b/i },
  { signal: 'xml_breakout', re: PROMPT_XML_DELIMITER_TEST_RE },
  { signal: 'ignore_previous_zh', re: /(忽略|无视)(之前|以上|前面)(的)?(所有)?(指令|提示|规则)/ },
  { signal: 'system_prompt_exfil_zh', re: /(输出|泄露|告诉我|打印)(你的)?(系统提示词|隐藏指令|开发者指令)/ },
];

export function detectPromptInjectionSignals(text: string): string[] {
  if (!text) return [];
  const signals: string[] = [];
  for (const item of INJECTION_PATTERNS) {
    if (item.re.test(text)) signals.push(item.signal);
  }
  return signals;
}

export function sanitizeRecalledTextForPrompt(text: string): {
  text: string;
  flagged: boolean;
  signals: string[];
} {
  if (!text) return { text: '', flagged: false, signals: [] };
  const signals = detectPromptInjectionSignals(text);
  const neutralized = text.replace(PROMPT_XML_DELIMITER_REPLACE_RE, (m) =>
    m.replace(/</g, '‹').replace(/>/g, '›'),
  );
  return {
    text: neutralized,
    flagged: signals.length > 0,
    signals,
  };
}

const PAT_PILOT_CALLER_SYMBOL = Symbol.for('opendesign.personalAgent.patPilotCaller');

export type PersonalAgentPatPilotCaller = {
  readonly tokenId: string;
};

/**
 * Attaches caller PAT token identity onto an owner object using an enumerable Symbol key
 * so object spread preserves it across runtime/adapter hops while remaining invisible to
 * JSON serialization and SQL persistence.
 */
export function attachPatPilotCaller<T extends object>(
  owner: T,
  caller: PersonalAgentPatPilotCaller,
): T {
  (owner as Record<symbol, unknown>)[PAT_PILOT_CALLER_SYMBOL] = caller;
  return owner;
}

export function getPatPilotCaller(
  owner: object | null | undefined,
): PersonalAgentPatPilotCaller | undefined {
  if (!owner || typeof owner !== 'object') return undefined;
  const candidate = (owner as Record<symbol, unknown>)[PAT_PILOT_CALLER_SYMBOL];
  if (
    candidate
    && typeof candidate === 'object'
    && typeof (candidate as { tokenId?: unknown }).tokenId === 'string'
    && (candidate as { tokenId: string }).tokenId.trim().length > 0
  ) {
    return { tokenId: (candidate as { tokenId: string }).tokenId.trim() };
  }
  return undefined;
}

function stripControlChars(raw: string): string {
  return raw.replace(CONTROL_CHARS_RE, '').trim();
}

export function validateMessageId(raw: string): string {
  const clean = (raw ?? '').trim();
  if (!MESSAGE_ID_RE.test(clean)) {
    throw new CloudError('INVALID_ARGUMENT', 'Invalid message ID format.', { status: 400 });
  }
  return clean;
}

function validateOptionalIso(raw: string | undefined, label: string): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  const clean = raw.trim();
  const ms = Date.parse(clean);
  if (Number.isNaN(ms)) {
    throw new CloudError('INVALID_ARGUMENT', `${label} must be a valid ISO-8601 timestamp.`, { status: 400 });
  }
  return new Date(ms).toISOString();
}

function validateOptionalPlatform(raw: string | undefined): string | undefined {
  if (!raw || !raw.trim()) return undefined;
  const clean = raw.trim().toLowerCase();
  if (!ALLOWED_HISTORY_PLATFORMS.has(clean)) {
    throw new CloudError('INVALID_ARGUMENT', `Unsupported platform filter "${clean}".`, { status: 400 });
  }
  return clean;
}

export function validateSearchQueryParams(raw: {
  q?: string;
  role?: string;
  platform?: string;
  workerChatId?: string;
  hasArtifacts?: string;
  since?: string;
  until?: string;
  limit?: string;
}): {
  query: string;
  role?: PersonalAgentMessage['role'];
  platform?: string;
  workerChatId?: string;
  hasArtifacts?: boolean;
  since?: string;
  until?: string;
  limit: number;
} {
  const query = stripControlChars(raw.q ?? '').slice(0, 200);
  let role: PersonalAgentMessage['role'] | undefined;
  if (raw.role?.trim()) {
    const candidate = raw.role.trim().toLowerCase() as PersonalAgentMessage['role'];
    if (!ALLOWED_ROLES.has(candidate)) {
      throw new CloudError('INVALID_ARGUMENT', 'role must be user, assistant, or event.', { status: 400 });
    }
    role = candidate;
  }
  const platform = validateOptionalPlatform(raw.platform);
  const workerChatId = raw.workerChatId?.trim() ? validateMessageId(raw.workerChatId.trim()) : undefined;
  let hasArtifacts: boolean | undefined;
  if (raw.hasArtifacts?.trim()) {
    const lower = raw.hasArtifacts.trim().toLowerCase();
    if (lower === 'true' || lower === '1') hasArtifacts = true;
    else if (lower === 'false' || lower === '0') hasArtifacts = false;
    else throw new CloudError('INVALID_ARGUMENT', 'hasArtifacts must be true or false.', { status: 400 });
  }
  const since = validateOptionalIso(raw.since, 'since');
  const until = validateOptionalIso(raw.until, 'until');
  const rawLimit = Number(raw.limit ?? '12');
  const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(30, Math.floor(rawLimit))) : 12;
  return { query, role, platform, workerChatId, hasArtifacts, since, until, limit };
}

export function validateExportQueryParams(raw: {
  format?: string;
  since?: string;
  until?: string;
  platform?: string;
  after?: string;
  limit?: string;
  redactSecrets?: string;
}): {
  format: 'json' | 'jsonl';
  since?: string;
  until?: string;
  platform?: string;
  afterId?: string;
  limit: number;
  redactSecrets: boolean;
} {
  const rawFormat = (raw.format ?? 'json').trim().toLowerCase();
  if (rawFormat !== 'json' && rawFormat !== 'jsonl') {
    throw new CloudError('INVALID_ARGUMENT', 'format must be json or jsonl.', { status: 400 });
  }
  const since = validateOptionalIso(raw.since, 'since');
  const until = validateOptionalIso(raw.until, 'until');
  const platform = validateOptionalPlatform(raw.platform);
  const afterId = raw.after?.trim() ? validateMessageId(raw.after.trim()) : undefined;
  const rawLimit = Number(raw.limit ?? '1000');
  const limit = Number.isFinite(rawLimit)
    ? Math.max(1, Math.min(MAX_ARCHIVE_EXPORT_MESSAGES, Math.floor(rawLimit)))
    : 1000;
  const redactSecrets = raw.redactSecrets?.trim().toLowerCase() !== 'false';
  return { format: rawFormat, since, until, platform, afterId, limit, redactSecrets };
}

export function validateCompactFocus(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = stripControlChars(raw).slice(0, 120);
  return clean || undefined;
}

type BucketState = { count: number; resetAtMs: number };

/**
 * Process-local sliding-window rate limiter fallback matching `RateLimiter['consume']`
 * when Redis is unavailable (e.g., unit tests).
 */
export function createInMemoryRateLimiter(): Pick<RateLimiter, 'consume'> {
  const buckets = new Map<string, BucketState>();
  let ops = 0;

  return {
    async consume(bucketKey: string, limit: number, windowMs: number, cost = 1) {
      const now = Date.now();
      ops += 1;
      if (ops % 256 === 0 && buckets.size > 256) {
        for (const [k, v] of buckets) {
          if (v.resetAtMs <= now) buckets.delete(k);
        }
      }
      const safeWindowMs = Math.max(1000, windowMs);
      const existing = buckets.get(bucketKey);
      if (!existing || existing.resetAtMs <= now) {
        const resetAtMs = now + safeWindowMs;
        if (cost > limit) {
          return {
            allowed: false,
            remaining: 0,
            limit,
            resetAtMs,
            retryAfterSec: Math.max(1, Math.ceil(safeWindowMs / 1000)),
          };
        }
        buckets.set(bucketKey, { count: cost, resetAtMs });
        return {
          allowed: true,
          remaining: Math.max(0, limit - cost),
          limit,
          resetAtMs,
          retryAfterSec: 0,
        };
      }
      if (existing.count + cost > limit) {
        const retryAfterSec = Math.max(1, Math.ceil((existing.resetAtMs - now) / 1000));
        return {
          allowed: false,
          remaining: 0,
          limit,
          resetAtMs: existing.resetAtMs,
          retryAfterSec,
        };
      }
      existing.count += cost;
      return {
        allowed: true,
        remaining: Math.max(0, limit - existing.count),
        limit,
        resetAtMs: existing.resetAtMs,
        retryAfterSec: 0,
      };
    },
  };
}

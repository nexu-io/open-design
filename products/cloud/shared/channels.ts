/**
 * Shared contracts for multi-platform Bot Channels connecting Feishu/Lark,
 * Discord, WeChat (iLink QR / WeCom), QQ, Telegram, and Slack bots to Super Agent.
 *
 * Strictly erasable TypeScript with zero Node-only or browser-only imports so
 * `src/`, `server.ts`, `gateway/`, and `studio/` share one canonical contract.
 */

export const CHANNEL_PLATFORMS = [
  'feishu',
  'discord',
  'slack',
] as const;

export type ChannelPlatform = typeof CHANNEL_PLATFORMS[number];

const CHANNEL_TRANSPORTS = [
  'feishu_ws',
  'discord_gateway',
  'slack_socket_mode',
] as const;

export type ChannelTransport = typeof CHANNEL_TRANSPORTS[number];

const CHANNEL_ACCESS_POLICIES = [
  'pairing',
  'allowlist',
  'open',
] as const;

export type ChannelAccessPolicy = typeof CHANNEL_ACCESS_POLICIES[number];

const CHANNEL_PAID_MEDIA_POLICIES = [
  'auto',
  'ask',
  'forbid',
] as const;

export type ChannelPaidMediaPolicy = typeof CHANNEL_PAID_MEDIA_POLICIES[number];

const CHANNEL_STATUSES = [
  'disconnected',
  'connecting',
  'connected',
  'error',
] as const;

export type ChannelStatus = typeof CHANNEL_STATUSES[number];

const CHANNEL_CREDENTIAL_FIELDS = [
  'appId',
  'appSecret',
  'verificationToken',
  'encryptKey',
  'botToken',
  'applicationId',
  'publicKey',
  'appToken',
  'signingSecret',
] as const;

export type ChannelCredentialField = typeof CHANNEL_CREDENTIAL_FIELDS[number];

export type ChannelCredentialFieldSpec = {
  key: ChannelCredentialField;
  label: string;
  placeholder: string;
  secret: boolean;
  requiredFor?: readonly ChannelTransport[];
  requiredWhen?: 'wecom' | 'ilink';
  advanced?: boolean;
};

export type ChannelPlatformSpec = {
  id: ChannelPlatform;
  name: string;
  shortDescription: string;
  defaultTransport: ChannelTransport;
  supportedTransports: readonly ChannelTransport[];
  credentialFields: readonly ChannelCredentialFieldSpec[];
  docsSlug: string;
  supportsMediaUpload: boolean;
  supportsQrLogin: boolean;
  maxMessageChars: number;
};

export const CHANNEL_PLATFORM_CATALOG: readonly ChannelPlatformSpec[] = [
  {
    id: 'feishu',
    name: 'Feishu / Lark',
    shortDescription: 'Enterprise chat bot with WebSocket long connection (no public IP needed) or Webhook.',
    defaultTransport: 'feishu_ws',
    supportedTransports: ['feishu_ws'],
    credentialFields: [
      { key: 'appId', label: 'App ID', placeholder: 'cli_a1b2c3d4e5f6', secret: false, requiredFor: ['feishu_ws'] },
      { key: 'appSecret', label: 'App Secret', placeholder: 'Paste App Secret from Feishu Open Platform', secret: true, requiredFor: ['feishu_ws'] },
      { key: 'verificationToken', label: 'Verification Token', placeholder: 'Optional for Webhook event verification', secret: true, advanced: true },
      { key: 'encryptKey', label: 'Encrypt Key', placeholder: 'Optional for Webhook payload decryption', secret: true, advanced: true },
    ],
    docsSlug: 'docs/channels/feishu.md',
    supportsMediaUpload: true,
    supportsQrLogin: true,
    maxMessageChars: 4000,
  },
  {
    id: 'discord',
    name: 'Discord',
    shortDescription: 'Server and DM bot over Gateway WebSocket or signed Interactions Webhook.',
    defaultTransport: 'discord_gateway',
    supportedTransports: ['discord_gateway'],
    credentialFields: [
      { key: 'botToken', label: 'Bot Token', placeholder: 'Paste Bot Token from Discord Developer Portal', secret: true, requiredFor: ['discord_gateway'] },
      { key: 'applicationId', label: 'Application ID', placeholder: '123456789012345678', secret: false, advanced: true },
      { key: 'publicKey', label: 'Public Key', placeholder: 'Hex Ed25519 key for Webhook verification', secret: false, requiredFor: ['feishu_ws'], advanced: true },
    ],
    docsSlug: 'docs/channels/discord.md',
    supportsMediaUpload: true,
    supportsQrLogin: false,
    maxMessageChars: 2000,
  },
  {
    id: 'slack',
    name: 'Slack',
    shortDescription: 'Workspace bot via Socket Mode (no public URL) or Events API Webhook.',
    defaultTransport: 'slack_socket_mode',
    supportedTransports: ['slack_socket_mode'],
    credentialFields: [
      { key: 'botToken', label: 'Bot Token (xoxb-...)', placeholder: 'xoxb-...', secret: true, requiredFor: ['slack_socket_mode'] },
      { key: 'appToken', label: 'App Token (xapp-...)', placeholder: 'xapp-...', secret: true, requiredFor: ['slack_socket_mode'] },
      { key: 'signingSecret', label: 'Signing Secret', placeholder: 'Required for Events API Webhook mode', secret: true, requiredFor: ['feishu_ws'], advanced: true },
    ],
    docsSlug: 'docs/channels/slack.md',
    supportsMediaUpload: true,
    supportsQrLogin: false,
    maxMessageChars: 3900,
  },
] as const;

const CHANNEL_ROUTING_MODES = [
  'personal_agent',
  'direct_session',
] as const;

export type ChannelRoutingMode = typeof CHANNEL_ROUTING_MODES[number];

export type ChannelConfig = {
  /** Missing on legacy rows. Null explicitly means no verified owner. */
  ownerSenderId?: string | null;
  /** Rotates on disconnect or credential reset, including rebind to the same sender. */
  ownerBindingId?: string;
  /** Server-selected Feishu account for a creator-confirmed recovery code. */
  ownerRecoverySenderId?: string;
  domain?: 'feishu' | 'lark';
  sandbox?: boolean;
  wechatMode?: 'ilink' | 'wecom';
  ilinkBaseUrl?: string;
  accessPolicy: ChannelAccessPolicy;
  autoClaimOwner?: boolean;
  allowedSenders: string[];
  collaboratorSenders?: string[];
  routingMode?: ChannelRoutingMode;
  groupRequireMention: boolean;
  paidGenerationPolicy: ChannelPaidMediaPolicy;
  allowWebDeploy: boolean;
  requireDeployApproval: boolean;
  defaultModel?: string;
};

const DEFAULT_CHANNEL_CONFIG: ChannelConfig = {
  accessPolicy: 'pairing',
  allowedSenders: [],
  collaboratorSenders: [],
  routingMode: 'personal_agent',
  groupRequireMention: true,
  paidGenerationPolicy: 'auto',
  allowWebDeploy: true,
  requireDeployApproval: true,
};

export type ChannelCredentialsInput = Partial<Record<ChannelCredentialField, string>>;

export type ChannelCredentialsMask = {
  configuredFields: ChannelCredentialField[];
  hints: Partial<Record<ChannelCredentialField, string>>;
};

export type ChannelBotIdentity = {
  botId?: string;
  botName?: string;
  botUsername?: string;
  teamName?: string;
};

export type ChannelOwnerClaimCode = {
  code: string;
  expiresAt: string;
};

export type ChannelSummary = {
  id: string;
  workspaceId: string;
  workspaceName?: string | null;
  ownerId: string;
  platform: ChannelPlatform;
  name: string;
  enabled: boolean;
  transport: ChannelTransport;
  config: ChannelConfig;
  credentials: ChannelCredentialsMask;
  hasWebhookSecret: boolean;
  webhookUrl: string;
  botIdentity: ChannelBotIdentity | null;
  status: ChannelStatus;
  lastError: string | null;
  lastConnectedAt: string | null;
  lastEventAt: string | null;
  ownerClaimCode?: ChannelOwnerClaimCode | null;
  createdAt: string;
  updatedAt: string;
};

export type ChannelCreateInput = {
  platform: ChannelPlatform;
  name?: string;
  enabled?: boolean;
  transport?: ChannelTransport;
  config?: Partial<ChannelConfig>;
  credentials?: ChannelCredentialsInput;
};

export type ChannelUpdateInput = {
  name?: string;
  enabled?: boolean;
  transport?: ChannelTransport;
  config?: Partial<ChannelConfig>;
  credentials?: ChannelCredentialsInput;
  rotateWebhookSecret?: boolean;
};

export type ChannelTestResult = {
  ok: boolean;
  botIdentity?: ChannelBotIdentity;
  message?: string;
  error?: string;
  errorCode?: string;
};

export type ChannelSessionRecord = {
  channelId: string;
  externalThreadKey: string;
  externalChatId: string;
  externalSenderId: string;
  externalSenderName: string | null;
  superAgentChatId: string;
  contextMeta: Record<string, unknown> | null;
  lastMessageAt: string;
  createdAt: string;
  updatedAt: string;
};

export type ChannelPairingKind = 'pairing_request' | 'collaborator_invite';
export type ChannelPairingStatus = 'pending' | 'approved' | 'rejected' | 'used' | 'expired';

export type ChannelPairingRecord = {
  id: string;
  channelId: string;
  kind: ChannelPairingKind;
  code: string;
  externalSenderId: string | null;
  externalSenderName: string | null;
  role: string;
  status: ChannelPairingStatus;
  expiresAt: string;
  createdAt: string;
  updatedAt: string;
};

export type ChannelMessageStatus = 'received' | 'accepted' | 'sent' | 'failed' | 'ignored';

export type ChannelMessageRecord = {
  id: string;
  channelId: string;
  externalEventId: string | null;
  direction: 'inbound' | 'outbound';
  externalChatId: string;
  externalSenderId: string | null;
  superAgentChatId: string | null;
  summary: string;
  status: ChannelMessageStatus;
  error: string | null;
  createdAt: string;
};

export type ChannelWechatQrStatus = 'wait' | 'scaned' | 'confirmed' | 'expired' | 'error';

export type ChannelWechatQrSession = {
  sessionId: string;
  status: ChannelWechatQrStatus;
  qrcodeSvg?: string;
  qrcodeUrl?: string;
  channelId?: string;
  botIdentity?: ChannelBotIdentity;
  error?: string;
  expiresAt: string;
};

export type FeishuRegistrationDomain = 'feishu' | 'lark';

export type FeishuRegistrationBeginInput = {
  domain?: FeishuRegistrationDomain;
  name?: string;
  accessPolicy?: ChannelAccessPolicy;
  groupRequireMention?: boolean;
  allowWebDeploy?: boolean;
};

export type FeishuRegistrationBeginResult = {
  registrationId: string;
  domain: FeishuRegistrationDomain;
  verificationUrl: string;
  userCode?: string;
  intervalSeconds: number;
  expiresAt: string;
};

export type FeishuRegistrationPollStatus = 'pending' | 'completed' | 'expired' | 'denied';

export type FeishuRegistrationPollResult = {
  status: FeishuRegistrationPollStatus;
  intervalSeconds?: number;
  expiresAt?: string;
  channel?: ChannelSummary;
  autoBoundOwner?: boolean;
  error?: string;
};

/**
 * Discord Bot permissions bitmask:
 * ADD_REACTIONS (64) | VIEW_CHANNEL (1024) | SEND_MESSAGES (2048)
 * | EMBED_LINKS (16384) | ATTACH_FILES (32768) | READ_MESSAGE_HISTORY (65536) = 117824.
 */
const DISCORD_BOT_INVITE_PERMISSIONS = '117824';

/**
 * Builds a 1-click Discord OAuth2 bot invite link once the bot's numeric application/user ID is known.
 */
export function buildDiscordBotInviteUrl(botId?: string | null): string | null {
  if (typeof botId !== 'string') return null;
  const trimmed = botId.trim();
  if (!/^\d{15,25}$/.test(trimmed)) return null;
  return `https://discord.com/oauth2/authorize?client_id=${encodeURIComponent(trimmed)}&scope=bot&permissions=${DISCORD_BOT_INVITE_PERMISSIONS}`;
}

const SLACK_APP_MANIFEST = {
  display_information: {
    name: 'Odi Bot',
  },
  features: {
    app_home: {
      messages_tab_enabled: true,
      messages_tab_read_only_enabled: false,
    },
    bot_user: {
      display_name: 'Odi Bot',
      always_online: true,
    },
  },
  oauth_config: {
    scopes: {
      bot: [
        'app_mentions:read',
        'chat:write',
        'im:history',
        'im:read',
        'im:write',
        'files:write',
        'reactions:write',
      ],
    },
  },
  settings: {
    event_subscriptions: {
      bot_events: [
        'app_mention',
        'message.im',
      ],
    },
    interactivity: {
      is_enabled: true,
    },
    org_deploy_enabled: false,
    socket_mode_enabled: true,
    token_rotation_enabled: false,
  },
} as const;

const _SLACK_APP_MANIFEST_JSON = JSON.stringify(SLACK_APP_MANIFEST, null, 2);

/**
 * Builds a 1-click prefilled Slack App creation URL using the canonical Socket Mode manifest.
 */
export function buildSlackPrefilledAppUrl(): string {
  return `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(JSON.stringify(SLACK_APP_MANIFEST))}`;
}

export type ChannelSimulateInput = {
  text: string;
  senderId?: string;
  senderName?: string;
  chatId?: string;
  chatType?: 'dm' | 'group';
  isMentioned?: boolean;
};

export type ChannelSimulateReplyLink = {
  label: string;
  url: string;
};

export type ChannelSimulateReplyAction = {
  id: string;
  label: string;
  kind: 'approve' | 'reject' | 'deploy' | 'pairing_approve' | 'pairing_reject';
};

export type ChannelSimulateResult = {
  handled: boolean;
  ignoredReason?: string;
  command?: string;
  superAgentChatId?: string;
  replies: Array<{
    title?: string;
    text: string;
    links?: ChannelSimulateReplyLink[];
    mediaCount?: number;
    actions?: ChannelSimulateReplyAction[];
  }>;
};

function isChannelAccessPolicy(value: unknown): value is ChannelAccessPolicy {
  return typeof value === 'string' && (CHANNEL_ACCESS_POLICIES as readonly string[]).includes(value);
}

function isChannelPaidMediaPolicy(value: unknown): value is ChannelPaidMediaPolicy {
  return typeof value === 'string' && (CHANNEL_PAID_MEDIA_POLICIES as readonly string[]).includes(value);
}

export function normalizeChannelConfig(
  platform: ChannelPlatform,
  raw?: Partial<ChannelConfig> | null,
): ChannelConfig {
  const base = DEFAULT_CHANNEL_CONFIG;
  const accessPolicy = isChannelAccessPolicy(raw?.accessPolicy) ? raw.accessPolicy : base.accessPolicy;
  const paidGenerationPolicy = isChannelPaidMediaPolicy(raw?.paidGenerationPolicy)
    ? raw.paidGenerationPolicy
    : accessPolicy === 'open'
      ? 'ask'
      : base.paidGenerationPolicy;
  const allowedSenders = Array.isArray(raw?.allowedSenders)
    ? [...new Set(raw.allowedSenders.map((id) => String(id).trim()).filter(Boolean))].slice(0, 500)
    : [];
  const collaboratorSenders = Array.isArray(raw?.collaboratorSenders)
    ? [...new Set(raw.collaboratorSenders.map((id) => String(id).trim()).filter(Boolean))].slice(0, 200)
    : [];
  const routingMode: ChannelRoutingMode = raw?.routingMode === 'direct_session'
    ? 'direct_session'
    : 'personal_agent';
  const config: ChannelConfig = {
    accessPolicy,
    allowedSenders,
    collaboratorSenders,
    routingMode,
    groupRequireMention: typeof raw?.groupRequireMention === 'boolean' ? raw.groupRequireMention : base.groupRequireMention,
    paidGenerationPolicy,
    allowWebDeploy: typeof raw?.allowWebDeploy === 'boolean' ? raw.allowWebDeploy : base.allowWebDeploy,
    requireDeployApproval: typeof raw?.requireDeployApproval === 'boolean' ? raw.requireDeployApproval : base.requireDeployApproval,
  };
  if (typeof raw?.autoClaimOwner === 'boolean') {
    config.autoClaimOwner = raw.autoClaimOwner;
  }
  if (platform === 'feishu') {
    if (raw?.ownerBindingId) config.ownerBindingId = raw.ownerBindingId;
    if (raw?.ownerSenderId !== undefined) config.ownerSenderId = raw.ownerSenderId;
    config.domain = raw?.domain === 'lark' ? 'lark' : 'feishu';
  }
  if (typeof raw?.defaultModel === 'string' && raw.defaultModel.trim()) {
    config.defaultModel = raw.defaultModel.trim().slice(0, 120);
  }
  return config;
}

/**
 * Splits a long message into platform-safe chunks, preferring paragraph, line,
 * and sentence boundaries while avoiding breaking HTTPS URLs mid-token.
 */
export function chunkChannelText(text: string, maxChars: number): string[] {
  const normalized = text.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];
  const limit = Math.max(64, Math.floor(maxChars));
  if (normalized.length <= limit) return [normalized];

  const chunks: string[] = [];
  let remaining = normalized;

  while (remaining.length > limit) {
    const window = remaining.slice(0, limit + 1);
    let splitAt = -1;

    // 1. Prefer paragraph break in the second half.
    const paragraphIdx = window.lastIndexOf('\n\n');
    if (paragraphIdx >= Math.floor(limit * 0.4)) {
      splitAt = paragraphIdx;
    }
    // 2. Prefer single newline.
    if (splitAt < 0) {
      const lineIdx = window.lastIndexOf('\n');
      if (lineIdx >= Math.floor(limit * 0.4)) {
        splitAt = lineIdx;
      }
    }
    // 3. Prefer sentence boundary or whitespace outside URLs (never exceeding `limit`).
    if (splitAt < 0) {
      for (let i = limit; i >= Math.floor(limit * 0.5); i -= 1) {
        const ch = remaining[i];
        if (ch === ' ' || ch === '\t') {
          splitAt = i;
          break;
        }
        if (i < limit && (ch === '。' || ch === '！' || ch === '？')) {
          splitAt = i + 1;
          break;
        }
      }
    }
    // 4. Last resort: hard split, backing up if inside a URL token.
    if (splitAt <= 0) {
      const lastSpace = remaining.slice(0, limit).lastIndexOf(' ');
      if (lastSpace > 0 && /https?:\/\/\S+$/i.test(remaining.slice(0, limit))) {
        splitAt = lastSpace;
      } else {
        splitAt = limit;
      }
    }

    const head = remaining.slice(0, splitAt).trim();
    if (head) chunks.push(head);
    remaining = remaining.slice(splitAt).trimStart();
  }

  if (remaining.trim()) chunks.push(remaining.trim());
  return chunks;
}

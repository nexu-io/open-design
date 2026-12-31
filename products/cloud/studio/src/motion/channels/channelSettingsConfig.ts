import { isDesktopApp, startDesktopBrowserLogin } from '../../utils/platformHost';
import { buildLoginUrl } from '../accountLogin';
import { currentReturnToPath, isUpstreamServiceAuthError } from '../authRecoveryStore';
import {
  getSeedChannelErrorCatalog,
  renderWebError,
} from '../../../../shared/channel-error-catalog/index';
import {
  buildDiscordBotInviteUrl,
  buildSlackPrefilledAppUrl,
  CHANNEL_PLATFORMS,
  type ChannelAccessPolicy,
  type ChannelCredentialsInput,
  type ChannelPairingRecord,
  type ChannelPlatform,
  type ChannelStatus,
  type ChannelSummary,
  type ChannelTestResult,
  type ChannelTransport,
  type FeishuRegistrationDomain,
} from '../../../../shared/channels';

export { buildDiscordBotInviteUrl, buildSlackPrefilledAppUrl };

export type ChannelsListResponse = {
  channels: ChannelSummary[];
};

export type PairingsResponse = {
  pairings: ChannelPairingRecord[];
};

export type CloudFieldSpec = {
  key: 'appId' | 'appSecret' | 'botToken' | 'appToken';
  label: string;
  placeholder: string;
  formatHint?: string;
  secret: boolean;
};

export type CloudPlatformConfig = {
  id: ChannelPlatform;
  name: string;
  transport: ChannelTransport;
  consoleUrl: string;
  consoleLabel: string;
  fields: readonly CloudFieldSpec[];
  setupSteps: readonly string[];
};

const FEISHU_CONSOLE_URL = ['https://open', 'feishu', 'cn/app'].join('.');
const LARK_CONSOLE_URL = ['https://open', 'larksuite', 'com/app'].join('.');

export function resolveConsoleLink(
  platform: ChannelPlatform,
  feishuDomain: FeishuRegistrationDomain = 'feishu',
): { url: string; label: string } {
  if (platform === 'feishu' && feishuDomain === 'lark') {
    return {
      url: LARK_CONSOLE_URL,
      label: 'Open Lark Console',
    };
  }
  const spec = CLOUD_PLATFORM_BY_ID[platform];
  return {
    url: spec.consoleUrl,
    label: spec.consoleLabel,
  };
}

/**
 * Pure cloud long-connection channel specifications.
 * Strictly limited to Feishu WS, Discord Gateway, and Slack Socket Mode.
 */
export const CLOUD_PLATFORM_SPECS: readonly CloudPlatformConfig[] = [
  {
    id: 'feishu',
    name: 'Feishu / Lark',
    transport: 'feishu_ws',
    consoleUrl: FEISHU_CONSOLE_URL,
    consoleLabel: 'Open Feishu Console',
    fields: [
      { key: 'appId', label: 'App ID', placeholder: 'cli_xxxxxxxxxxxxxxxx', secret: false },
      { key: 'appSecret', label: 'App Secret', placeholder: 'Paste App Secret', secret: true },
    ],
    setupSteps: [
      'Create a self-built app in Feishu Open Platform and enable Bot capability.',
      'Enable WebSocket long connection under Events & Callbacks and subscribe to im.message.receive_v1 / im.chat.member.bot.added_v1 / card.action.trigger.',
      'Paste App ID and App Secret below, then publish a version in Feishu Console.',
    ],
  },
  {
    id: 'discord',
    name: 'Discord',
    transport: 'discord_gateway',
    consoleUrl: 'https://discord.com/developers/applications',
    consoleLabel: 'Open Discord Developer Portal',
    fields: [
      { key: 'botToken', label: 'Bot Token', placeholder: 'Paste Discord Bot Token', secret: true },
    ],
    setupSteps: [
      'Create an application in Discord Developer Portal and open the Bot tab.',
      'Reset and copy the Bot Token, then paste it below and test connection.',
      'Invite the bot to your server with the generated link, then send your pairing code to the bot in DM.',
    ],
  },
  {
    id: 'slack',
    name: 'Slack',
    transport: 'slack_socket_mode',
    consoleUrl: 'https://api.slack.com/apps',
    consoleLabel: 'Open Slack App Dashboard',
    fields: [
      { key: 'botToken', label: 'Bot Token', placeholder: 'xoxb-...', formatHint: 'xoxb-...', secret: true },
      { key: 'appToken', label: 'App Token', placeholder: 'xapp-...', formatHint: 'xapp-...', secret: true },
    ],
    setupSteps: [
      'Click Create Slack App above to create a ready-to-use Socket Mode app.',
      'Generate an App-Level Token (connections:write) and install the app to copy the Bot Token (xoxb-).',
      'Paste both tokens below, save, then send your pairing code to this bot in DM.',
    ],
  },
];

export const CLOUD_PLATFORM_BY_ID: Record<ChannelPlatform, CloudPlatformConfig> = {
  feishu: CLOUD_PLATFORM_SPECS[0],
  discord: CLOUD_PLATFORM_SPECS[1],
  slack: CLOUD_PLATFORM_SPECS[2],
};

export const FEISHU_PERMISSIONS_JSON = JSON.stringify(
  {
    scopes: {
      tenant: [
        'im:chat.members:read',
        'im:message',
        'im:message.p2p_msg:readonly',
        'im:message.group_at_msg:readonly',
        'im:message:send_as_bot',
        'im:resource',
      ],
      user: [],
    },
  },
  null,
  2,
);

export type ChannelFormState = {
  editingId: string | null;
  platform: ChannelPlatform;
  name: string;
  enabled: boolean;
  credentials: ChannelCredentialsInput;
  feishuDomain: FeishuRegistrationDomain;
  accessPolicy: ChannelAccessPolicy;
  groupRequireMention: boolean;
  allowWebDeploy: boolean;
};

export function createEmptyForm(platform: ChannelPlatform = 'feishu'): ChannelFormState {
  return {
    editingId: null,
    platform,
    name: '',
    enabled: true,
    credentials: {},
    feishuDomain: 'feishu',
    accessPolicy: platform === 'feishu' ? 'open' : 'pairing',
    groupRequireMention: true,
    allowWebDeploy: true,
  };
}

export function formFromChannel(channel: ChannelSummary): ChannelFormState {
  const domain: FeishuRegistrationDomain = channel.config.domain === 'lark' ? 'lark' : 'feishu';
  return {
    editingId: channel.id,
    platform: channel.platform,
    name: channel.name,
    enabled: channel.enabled,
    credentials: {},
    feishuDomain: domain,
    accessPolicy: channel.config.accessPolicy,
    groupRequireMention: channel.config.groupRequireMention,
    allowWebDeploy: channel.config.allowWebDeploy,
  };
}

export function extractFeishuCredentials(raw: string): { appId?: string; appSecret?: string } {
  const appIdMatch = raw.match(/\b(cli_[a-zA-Z0-9]{8,40})\b/);
  const secretLabeled = raw.match(/(?:app[_\s-]*secret|secret)\s*[:=：]\s*["']?([a-zA-Z0-9_-]{16,80})["']?/i);
  let appSecret = secretLabeled?.[1];
  if (!appSecret && appIdMatch) {
    const tokens = raw
      .replace(appIdMatch[1], ' ')
      .split(/[\s,;:="']+/)
      .filter((tok) => /^[a-zA-Z0-9_-]{20,80}$/.test(tok) && !tok.startsWith('cli_'));
    if (tokens.length === 1) appSecret = tokens[0];
  }
  return { appId: appIdMatch?.[1], appSecret };
}

export function statusTone(channel: ChannelSummary): 'connected' | 'connecting' | 'error' | 'disabled' {
  if (!channel.enabled) return 'disabled';
  if (channel.status === 'connected') return 'connected';
  if (channel.status === 'connecting') return 'connecting';
  if (channel.status === 'error' || channel.lastError) return 'error';
  return 'connecting';
}

export function statusLabel(tone: ReturnType<typeof statusTone>): string {
  if (tone === 'connected') return 'Connected';
  if (tone === 'connecting') return 'Connecting';
  if (tone === 'error') return 'Attention needed';
  return 'Paused';
}

export function isSupportedPlatform(value: unknown): value is ChannelPlatform {
  return typeof value === 'string' && (CHANNEL_PLATFORMS as readonly string[]).includes(value);
}

/**
 * Structured 401 / auth-required check for Channel & Odi cloud API errors.
 * Inspects HTTP status and structured error codes without matching raw error strings,
 * and excludes upstream S2S / billing-preflight auth failures.
 */
export function isChannelAuthRequiredError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  if (isUpstreamServiceAuthError(err)) return false;
  const apiErr = err as { status?: unknown; code?: unknown; errorCode?: unknown };
  if (apiErr.status === 401) return true;
  for (const candidate of [apiErr.errorCode, apiErr.code]) {
    if (typeof candidate !== 'string') continue;
    const normalized = candidate.trim().toLowerCase();
    if (normalized === 'auth_required' || normalized === 'unauthorized') return true;
  }
  return false;
}

/**
 * Shared sign-in entry for Channels surfaces.
 * Uses the caller-provided callback when present; otherwise starts desktop browser login
 * or navigates to the OpenDesign sign-in route returning to the current page.
 */
export function startChannelSignIn(
  onSignIn?: () => void,
  attribution?: { hookId?: string; entryId?: string; studio?: string },
): void {
  if (onSignIn) {
    onSignIn();
    return;
  }
  if (typeof window === 'undefined') return;
  const returnTo = currentReturnToPath();
  const loginUrl = buildLoginUrl(returnTo, attribution);
  if (isDesktopApp()) {
    void startDesktopBrowserLogin({ loginUrl, returnTo });
    return;
  }
  window.location.assign(loginUrl);
}

export function formatChannelTestSuccessMessage(
  result: ChannelTestResult,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  const identity = result.botIdentity;
  const team = identity?.teamName?.trim();
  const username = identity?.botUsername?.trim();
  const name = identity?.botName?.trim();
  const botHandle = username || name || identity?.botId?.trim();
  if (team && botHandle) {
    return t('Connected to {team} as @{bot}', { team, bot: botHandle });
  }
  if (username) {
    return t('Connected as @{bot}', { bot: username });
  }
  if (name) {
    return t('Connected to {name}', { name });
  }
  if (team) {
    return t('Connected to {name}', { name: team });
  }
  return t('Connection verified');
}

export type ChannelErrorMeta = {
  code?: string;
  httpStatus?: number;
  workspaceName?: string;
  sameWorkspace?: boolean;
};

export function extractChannelErrorMeta(err: unknown): ChannelErrorMeta | null {
  if (!err || typeof err !== 'object') return null;
  const apiErr = err as {
    errorCode?: string;
    code?: string;
    status?: number;
    details?: Record<string, unknown>;
  };
  const code = (typeof apiErr.details?.errorCode === 'string' && apiErr.details.errorCode.trim()
    ? apiErr.details.errorCode.trim()
    : undefined) ?? apiErr.errorCode ?? apiErr.code;
  const httpStatus = typeof apiErr.status === 'number' ? apiErr.status : undefined;
  const workspaceName = typeof apiErr.details?.workspaceName === 'string' && apiErr.details.workspaceName.trim()
    ? apiErr.details.workspaceName.trim()
    : undefined;
  const sameWorkspace = typeof apiErr.details?.sameWorkspace === 'boolean'
    ? apiErr.details.sameWorkspace
    : undefined;
  if (!code && httpStatus === undefined && !workspaceName && sameWorkspace === undefined) return null;
  return {
    ...(code ? { code } : {}),
    ...(httpStatus !== undefined ? { httpStatus } : {}),
    ...(workspaceName ? { workspaceName } : {}),
    ...(sameWorkspace !== undefined ? { sameWorkspace } : {}),
  };
}

export function formatChannelErrorToastMessage(params: {
  platform?: ChannelPlatform;
  locale: string;
  rawMessage?: string | null;
  code?: string | null;
  httpStatus?: number | null;
  fallback: string;
}): string {
  const rendered = renderWebError({
    catalog: getSeedChannelErrorCatalog(),
    locale: params.locale,
    platform: params.platform,
    code: params.code,
    httpStatus: params.httpStatus,
    rawMessage: params.rawMessage,
  });
  return rendered.title || params.fallback;
}

export type SavedTestErrorEntry = {
  message: string;
  code?: string;
  httpStatus?: number;
  channelStatus?: ChannelStatus;
  channelUpdatedAt?: string;
  channelLastConnectedAt?: string | null;
};

export function pruneRecoveredSavedTestErrors(
  prev: Record<string, SavedTestErrorEntry>,
  channels: readonly ChannelSummary[],
): Record<string, SavedTestErrorEntry> {
  const keys = Object.keys(prev);
  if (keys.length === 0) return prev;
  const byId = new Map(channels.map((item) => [item.id, item]));
  let changed = false;
  const next = { ...prev };
  for (const id of keys) {
    const entry = prev[id];
    const channel = byId.get(id);
    if (!channel) {
      delete next[id];
      changed = true;
      continue;
    }
    if (channel.status === 'connected' && !channel.lastError) {
      const transitionedToConnected = entry?.channelStatus !== 'connected';
      const stateAdvanced = (entry?.channelUpdatedAt !== undefined && channel.updatedAt !== entry.channelUpdatedAt)
        || (entry?.channelLastConnectedAt !== undefined && channel.lastConnectedAt !== entry.channelLastConnectedAt);
      if (transitionedToConnected || stateAdvanced) {
        delete next[id];
        changed = true;
      }
    }
  }
  return changed ? next : prev;
}

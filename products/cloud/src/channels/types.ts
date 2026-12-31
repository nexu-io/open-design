import type { AmrWorkspaceRole, EffectiveWriteAccess } from '../contracts/auth.ts';
import {
  CHANNEL_PLATFORM_CATALOG,
  CHANNEL_PLATFORMS,
  type ChannelBotIdentity,
  type ChannelConfig,
  type ChannelCredentialField,
  type ChannelCredentialsInput,
  type ChannelMessageRecord,
  type ChannelMessageStatus,
  type ChannelPairingKind,
  type ChannelPairingRecord,
  type ChannelPairingStatus,
  type ChannelPlatform,
  type ChannelPlatformSpec,
  type ChannelSessionRecord,
  type ChannelStatus,
  type ChannelTestResult,
  type ChannelTransport,
} from '../../shared/channels.ts';

export const CHANNEL_CREDENTIAL_FIELDS: readonly ChannelCredentialField[] = [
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

export const CHANNEL_PLATFORM_BY_ID: Readonly<Record<ChannelPlatform, ChannelPlatformSpec>> =
  Object.fromEntries(CHANNEL_PLATFORM_CATALOG.map((spec) => [spec.id, spec])) as Record<ChannelPlatform, ChannelPlatformSpec>;

export type ChannelSlashCommandSpec = {
  command: string;
  usage: string;
  description: string;
};

export const CHANNEL_SLASH_COMMANDS: readonly ChannelSlashCommandSpec[] = [
  { command: '/help', usage: '/help', description: 'Show OpenDesign studios, capabilities, and bot commands.' },
  { command: '/new', usage: '/new [prompt]', description: 'Start a fresh OpenDesign task.' },
  { command: '/status', usage: '/status', description: 'Check the active OpenDesign task, outputs, and studio links.' },
  { command: '/stop', usage: '/stop', description: 'Stop the currently running OpenDesign task.' },
  { command: '/deploy', usage: '/deploy [status|stop|game|design|motion] [projectId]', description: 'Publish or manage a live HTTPS share link for the latest project.' },
  { command: '/invite', usage: '/invite [note]', description: 'Generate a collaborator join code and share workspace invite links.' },
  { command: '/join', usage: '/join <code>', description: 'Redeem a collaborator invite code to gain bot access.' },
  { command: '/approve', usage: '/approve [approvalId]', description: 'Approve a pending confirmation request.' },
  { command: '/reject', usage: '/reject [approvalId]', description: 'Decline a pending confirmation request.' },
] as const;

export const PERSONAL_AGENT_SESSION_ID = 'personal-agent';

const SUPPORTED_TRANSPORTS = new Set<string>(['feishu_ws', 'discord_gateway', 'slack_socket_mode']);

export function isChannelPlatform(value: unknown): value is ChannelPlatform {
  return typeof value === 'string' && (CHANNEL_PLATFORMS as readonly string[]).includes(value);
}

export function isChannelTransport(value: unknown): value is ChannelTransport {
  return typeof value === 'string' && SUPPORTED_TRANSPORTS.has(value);
}

export type ChannelOwner = {
  workspaceId: string;
  ownerId: string;
  authUserId?: string | null;
  appUserId?: string | null;
  externalWorkspaceId?: string | null;
  amrWorkspaceMemberId?: string | null;
  amrWorkspaceRole?: AmrWorkspaceRole | null;
  amrWorkspaceLifecycleState?: string | null;
  effectiveWriteAccess?: EffectiveWriteAccess;
};

export type StoredChannelRecord = {
  id: string;
  workspaceId: string;
  workspaceName?: string | null;
  ownerId: string;
  platform: ChannelPlatform;
  name: string;
  enabled: boolean;
  transport: ChannelTransport;
  config: ChannelConfig;
  credentialsKeyVersion: number;
  credentialsEncrypted: string;
  webhookSecretHash: string | null;
  botIdentity: ChannelBotIdentity | null;
  botUniqueKey?: string | null;
  status: ChannelStatus;
  lastError: string | null;
  lastConnectedAt: string | null;
  lastEventAt: string | null;
  createdAt: string;
  updatedAt: string;
};

export type DecryptedChannel = StoredChannelRecord & {
  credentials: ChannelCredentialsInput;
};

export type InboundAttachment = {
  filename: string;
  mimeType: string;
  url?: string;
  bytes?: Buffer;
};

export type InboundInteractionAction = {
  kind: 'approve' | 'reject' | 'deploy' | 'pairing_approve' | 'pairing_reject';
  targetId?: string;
  sessionId?: string;
};

export type InboundChannelEvent = {
  channelId: string;
  platform: ChannelPlatform;
  eventId: string;
  chatId: string;
  threadKey: string;
  threadId?: string;
  messageId?: string;
  senderId: string;
  senderName?: string;
  chatType: 'dm' | 'group';
  isMentioned: boolean;
  text: string;
  attachments?: InboundAttachment[];
  contextMeta?: Record<string, unknown>;
  interactionAction?: InboundInteractionAction;
};

export type OutboundMediaItem = {
  kind: 'image' | 'video' | 'audio' | 'file';
  filename: string;
  mimeType: string;
  bytes?: Buffer;
  url?: string;
  durationMs?: number;
  coverImageBytes?: Buffer;
  coverImageMimeType?: string;
};

export type OutboundActionItem = {
  id: string;
  label: string;
  kind: 'approve' | 'reject' | 'deploy' | 'pairing_approve' | 'pairing_reject';
  sessionId?: string;
};

export type OutboundLinkItem = {
  label: string;
  url: string;
};

export type ChannelReactionEmoji = 'working' | 'waiting' | 'done' | 'error';

export type ChannelReactionHandle = {
  emoji: string;
  reactionId?: string;
};

export type OutboundChannelMessage = {
  chatId: string;
  threadId?: string;
  replyToMessageId?: string;
  progressMessageId?: string;
  workingReactionHandle?: ChannelReactionHandle;
  title?: string;
  subtitle?: string;
  statusLabel?: string;
  footer?: string;
  text: string;
  cardTone?: 'working' | 'done' | 'error' | 'approval' | 'info';
  forceCard?: boolean;
  links?: OutboundLinkItem[];
  brandPortals?: OutboundLinkItem[];
  media?: OutboundMediaItem[];
  actions?: OutboundActionItem[];
  contextMeta?: Record<string, unknown>;
};


export type AdapterInboundCallbacks = {
  onInbound: (event: InboundChannelEvent) => Promise<void>;
  onStatus?: (status: ChannelStatus, error?: string | null, botIdentity?: ChannelBotIdentity | null) => Promise<void>;
};

export type AdapterRuntimeOptions = {
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
};

export type ActiveChannelTransport = {
  stop: () => Promise<void>;
};

export type ChannelAdapter = {
  readonly platform: ChannelPlatform;
  testConnection: (channel: DecryptedChannel, fetchImpl?: typeof fetch) => Promise<ChannelTestResult>;
  startTransport?: (
    channel: DecryptedChannel,
    callbacks: AdapterInboundCallbacks,
    options?: AdapterRuntimeOptions,
  ) => Promise<ActiveChannelTransport>;
  sendMessage: (
    channel: DecryptedChannel,
    message: OutboundChannelMessage,
    fetchImpl?: typeof fetch,
  ) => Promise<{ messageId?: string; deliveryStage?: 'provider_accepted' | 'sent' }>;
  updateMessage?: (
    channel: DecryptedChannel,
    messageId: string,
    message: OutboundChannelMessage,
    fetchImpl?: typeof fetch,
  ) => Promise<void>;
  sendTyping?: (
    channel: DecryptedChannel,
    target: { chatId: string; threadId?: string; contextMeta?: Record<string, unknown> },
    fetchImpl?: typeof fetch,
  ) => Promise<void>;
  addReaction?: (
    channel: DecryptedChannel,
    target: { chatId: string; messageId: string; threadId?: string },
    emoji: ChannelReactionEmoji,
    fetchImpl?: typeof fetch,
  ) => Promise<ChannelReactionHandle | null>;
  removeReaction?: (
    channel: DecryptedChannel,
    target: { chatId: string; messageId: string; threadId?: string },
    handle: ChannelReactionHandle,
    fetchImpl?: typeof fetch,
  ) => Promise<void>;
};

export type CreateChannelRecordInput = {
  id: string;
  workspaceId: string;
  ownerId: string;
  platform: ChannelPlatform;
  name: string;
  enabled: boolean;
  transport: ChannelTransport;
  config: ChannelConfig;
  credentials: ChannelCredentialsInput;
  botIdentity: ChannelBotIdentity | null;
  botUniqueKey?: string | null;
  webhookSecretHash: string | null;
};

export type UpdateChannelRecordPatch = {
  expectedConfig?: ChannelConfig;
  invalidateClaims?: 'all' | 'owner';
  issueOwnerCodeTtlMs?: number;
  name?: string;
  enabled?: boolean;
  transport?: ChannelTransport;
  config?: ChannelConfig;
  credentials?: ChannelCredentialsInput;
  botIdentity?: ChannelBotIdentity | null;
  botUniqueKey?: string | null;
  webhookSecretHash?: string | null;
  status?: ChannelStatus;
  lastError?: string | null;
  lastConnectedAt?: string | null;
  lastEventAt?: string | null;
};

export type ConflictingBotBinding = {
  channel: DecryptedChannel;
  workspaceName?: string | null;
};

export type ChannelStorePort = {
  listByOwner: (owner: ChannelOwner) => Promise<DecryptedChannel[]>;
  getByOwner: (owner: ChannelOwner, id: string) => Promise<DecryptedChannel | null>;
  getByIdPublic: (id: string) => Promise<DecryptedChannel | null>;
  listEnabledPersistent: () => Promise<DecryptedChannel[]>;
  findConflictingBot?: (
    platform: ChannelPlatform,
    candidateKeys: readonly string[],
    options?: { excludeChannelId?: string },
  ) => Promise<ConflictingBotBinding | null>;
  create: (input: CreateChannelRecordInput) => Promise<DecryptedChannel>;
  update: (owner: ChannelOwner, id: string, patch: UpdateChannelRecordPatch) => Promise<DecryptedChannel | null>;
  updateRuntimeState: (
    id: string,
    patch: { status?: ChannelStatus; lastError?: string | null; lastConnectedAt?: string | null; lastEventAt?: string | null; botIdentity?: ChannelBotIdentity | null },
  ) => Promise<void>;
  delete: (owner: ChannelOwner, id: string) => Promise<boolean>;

  getSession: (channelId: string, externalThreadKey: string) => Promise<ChannelSessionRecord | null>;
  upsertSession: (input: {
    channelId: string;
    externalThreadKey: string;
    externalChatId: string;
    externalSenderId: string;
    externalSenderName?: string | null;
    superAgentChatId: string;
    contextMeta?: Record<string, unknown> | null;
  }) => Promise<ChannelSessionRecord>;
  deleteSession: (channelId: string, externalThreadKey: string) => Promise<void>;
  listSessions: (channelId: string, limit?: number) => Promise<ChannelSessionRecord[]>;

  listPairings: (channelId: string, limit?: number, includeApprovedFor?: string[]) => Promise<ChannelPairingRecord[]>;
  findPendingPairingBySender: (channelId: string, externalSenderId: string) => Promise<ChannelPairingRecord | null>;
  findPairingByCode: (channelId: string, code: string) => Promise<ChannelPairingRecord | null>;
  findPairingById: (channelId: string, pairingId: string) => Promise<ChannelPairingRecord | null>;
  createPairing: (input: {
    channelId: string;
    kind: ChannelPairingKind;
    code: string;
    externalSenderId?: string | null;
    externalSenderName?: string | null;
    role?: string;
    expiresAt: string;
  }) => Promise<ChannelPairingRecord>;
  updatePairingStatus: (channelId: string, pairingId: string, status: ChannelPairingStatus) => Promise<ChannelPairingRecord | null>;
  grantFeishuMember?: (channel: DecryptedChannel, pairingId: string, status: 'approved' | 'used',
    senderId: string, approver?: string) => Promise<ChannelPairingRecord | null>;
  ensureFeishuOwnerCode?: (channel: DecryptedChannel, ttlMs: number) => Promise<ChannelPairingRecord | null>;
  bindFeishuOwner?: (channel: DecryptedChannel, pairingId: string, senderId: string) => Promise<boolean>;
  claimPairing?: (channelId: string, pairingId: string, claimant?: { platform?: string; chatId?: string }) => Promise<ChannelPairingRecord | null>;

  recordMessage: (input: {
    channelId: string;
    externalEventId?: string | null;
    direction: 'inbound' | 'outbound';
    externalChatId: string;
    externalSenderId?: string | null;
    superAgentChatId?: string | null;
    summary: string;
    status: ChannelMessageStatus;
    error?: string | null;
  }) => Promise<ChannelMessageRecord>;
  listMessages: (channelId: string, limit?: number) => Promise<ChannelMessageRecord[]>;
};

export type ChannelSyncMessage = {
  channelId: string;
  action: 'start' | 'stop' | 'restart' | 'reload' | 'revoke';
  workspaceId?: string;
  principal?: string;
};

export type ChannelCoordinatorPort = {
  readonly instanceId: string;
  acquireLease: (channelId: string, ttlMs?: number) => Promise<boolean>;
  renewLease: (channelId: string, ttlMs?: number) => Promise<boolean>;
  releaseLease: (channelId: string) => Promise<void>;
  claimEventDedup: (channelId: string, eventId: string, ttlSec?: number) => Promise<boolean>;
  releaseEventDedup?: (channelId: string, eventId: string) => Promise<void>;
  publishSync: (msg: ChannelSyncMessage) => Promise<void>;
  subscribeSync: (handler: (msg: ChannelSyncMessage) => void) => Promise<() => Promise<void>>;
};

export type ChannelArtifactSummary = {
  id: string;
  kind: string;
  title?: string;
  projectId?: string;
  assetId?: string;
  versionId?: string;
  sessionId?: string;
  jobId?: string;
  filePath?: string;
  rootKey?: string;
  url?: string;
  previewUrl?: string;
  downloadUrl?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  durationSec?: number;
};

export type ChannelApprovalSummary = {
  id: string;
  title: string;
  target?: string;
  estimatedCredits?: number;
};

export type ChannelSuperAgentTurnResult = {
  chatId: string;
  state: 'idle' | 'running' | 'waiting' | 'failed' | 'cancelled';
  assistantText: string;
  error?: string;
  artifacts: ChannelArtifactSummary[];
  approvals: ChannelApprovalSummary[];
};

export type ChannelUploadedAttachment = {
  id: string;
  kind: string;
  title?: string;
  subtitle?: string;
  url?: string;
  previewUrl?: string;
  filePath?: string;
  rootKey?: string;
  sizeBytes?: number;
  mimeType?: string;
  assetId?: string;
  versionId?: string;
  modality?: string;
};

export type ChannelTurnInboundContext = {
  platform: ChannelPlatform;
  chatId: string;
  threadKey: string;
  threadId?: string;
  messageId?: string;
  progressMessageId?: string;
  workingReactionHandle?: ChannelReactionHandle;
  senderId: string;
  senderName?: string;
  chatType: 'dm' | 'group';
  contextMeta?: Record<string, unknown>;
};

export type ChannelSuperAgentRunner = {
  durableFeishuApprovals?: boolean;
  runTurn: (
    owner: ChannelOwner,
    input: {
      channelId: string;
      chatId?: string;
      title: string;
      text: string;
      hiddenInstructions?: string;
      requestId: string;
      model?: string;
      paidGenerationPolicy?: 'auto' | 'ask' | 'forbid';
      attachments?: ChannelUploadedAttachment[];
      inboundContext?: ChannelTurnInboundContext;
      onProgress?: (label: string) => Promise<void>;
      signal?: AbortSignal;
    },
  ) => Promise<ChannelSuperAgentTurnResult>;
  stopTurn: (owner: ChannelOwner, chatId: string) => Promise<void>;
  answerApproval: (
    owner: ChannelOwner,
    chatId: string,
    approvalId: string,
    accepted: boolean,
  ) => Promise<ChannelSuperAgentTurnResult>;
  getChat: (owner: ChannelOwner, chatId: string) => Promise<ChannelSuperAgentTurnResult | null>;
  uploadAttachment?: (
    owner: ChannelOwner,
    input: { chatId?: string; filename: string; mimeType: string; bytes: Buffer },
  ) => Promise<ChannelUploadedAttachment>;
  readArtifactBytes?: (
    owner: ChannelOwner,
    chatId: string,
    artifact: ChannelArtifactSummary,
  ) => Promise<{
    bytes: Buffer;
    mimeType: string;
    filename: string;
    coverImageBytes?: Buffer;
    coverImageMimeType?: string;
  } | null>;
};

export type ChannelDeployTargetKind = 'game' | 'design' | 'motion';

export type ChannelDeployResult = {
  status: 'published' | 'stopped' | 'approval_required' | 'not_published';
  url?: string | null;
  approvalUrl?: string | null;
  message?: string;
  targetKind: ChannelDeployTargetKind;
  projectId: string;
};

export type ChannelDeployPort = {
  publishProject: (
    owner: ChannelOwner,
    input: {
      targetKind: ChannelDeployTargetKind;
      projectId: string;
      requireApproval: boolean;
      channelPlatform: ChannelPlatform;
    },
  ) => Promise<ChannelDeployResult>;
  stopPublication: (
    owner: ChannelOwner,
    input: {
      targetKind: ChannelDeployTargetKind;
      projectId: string;
      requireApproval?: boolean;
      channelPlatform?: ChannelPlatform;
    },
  ) => Promise<ChannelDeployResult>;
  getPublicationStatus: (
    owner: ChannelOwner,
    input: { targetKind: ChannelDeployTargetKind; projectId: string },
  ) => Promise<ChannelDeployResult>;
};

export type ChannelCollaborationPort = {
  getWorkspaceInviteInfo: (owner: ChannelOwner) => Promise<{
    consoleUrl?: string;
    workspaceName?: string;
    workspaceSlug?: string;
    role?: string;
  }>;
};

export type ChannelLogger = {
  info: (msg: string, meta?: Record<string, unknown>) => void;
  warn: (msg: string, meta?: Record<string, unknown>) => void;
  error: (msg: string, meta?: Record<string, unknown>) => void;
};

/**
 * Returns true when the given senderId is currently bound as a non-collaborator owner.
 */
export function isBoundChannelOwner(
  config: Pick<ChannelConfig, 'allowedSenders' | 'collaboratorSenders' | 'ownerSenderId' | 'domain' | 'accessPolicy'>,
  senderId: string,
): boolean {
  if (config.ownerSenderId !== undefined) return !!senderId && config.ownerSenderId === senderId;
  // Open channels never required a pairing. A sole member proves no ownership.
  if (config.domain && config.accessPolicy === 'open') return false;
  const collaborators = config.collaboratorSenders ?? [];
  if (config.domain && config.allowedSenders.filter(id => !collaborators.includes(id)).length !== 1) return false;
  return config.allowedSenders.includes(senderId) && !collaborators.includes(senderId);
}

export function canRedeemFeishuOwnerCode(config: ChannelConfig, sender: string): boolean {
  if (!/^ou_[A-Za-z0-9_-]+$/.test(sender) || hasBoundChannelOwner(config)) return false;
  if (config.ownerRecoverySenderId) {
    return sender === config.ownerRecoverySenderId && !!config.collaboratorSenders?.includes(sender)
      && config.allowedSenders.includes(sender);
  }
  return !config.collaboratorSenders?.includes(sender);
}

export function matchesPrivateBinding(channel: DecryptedChannel, sender: string | undefined, bindingId: unknown) {
  return channel.platform !== 'feishu' || (!!sender && isBoundChannelOwner(channel.config, sender)
    && channel.config.ownerBindingId === bindingId);
}

/**
 * Returns true only when at least one allowed sender is a non-collaborator owner.
 * Collaborator invite redemptions populate both allowedSenders and collaboratorSenders
 * and must not suppress or expire the pending owner claim code.
 */
export function hasBoundChannelOwner(
  config: Pick<ChannelConfig, 'allowedSenders' | 'collaboratorSenders' | 'ownerSenderId' | 'domain' | 'accessPolicy'>,
): boolean {
  if (config.ownerSenderId !== undefined) return Boolean(config.ownerSenderId);
  return config.allowedSenders.some((senderId) => isBoundChannelOwner(config, senderId));
}

/**
 * Internal server ports and domain types for the cloud-native Personal Agent
 * (Odi) control plane.
 *
 * Channel-facing turn/deploy/attachment shapes are declared structurally here
 * so `src/personal-agent/*` stays decoupled from `src/channels/*` while
 * remaining 100% structurally compatible at Stage 3 integration.
 */
import type { ChannelPlatform } from '../../shared/channels.ts';
import type { AmrWorkspaceRole, EffectiveWriteAccess } from '../contracts/auth.ts';
import type {
  ManagedSessionDetail,
  ManagedSessionSummary,
  PersonalAgentActionButton,
  PersonalAgentActivityItem,
  PersonalAgentActivityKind,
  PersonalAgentActivityStatus,
  PersonalAgentArtifactItem,
  PersonalAgentAuditAction,
  PersonalAgentAuditEvent,
  PersonalAgentBriefFeedback,
  PersonalAgentCompactionSummary,
  PersonalAgentHistoryHit,
  PersonalAgentLinkItem,
  PersonalAgentMemoryItem,
  PersonalAgentMemoryLimits,
  PersonalAgentMemoryScope,
  PersonalAgentMessage,
  PersonalAgentMessagesAroundResult,
  PersonalAgentMessagesPage,
  PersonalAgentProfile,
  PersonalAgentProfilePatchInput,
  PersonalAgentScheduleCadence,
  PersonalAgentScheduleKind,
  PersonalAgentSchedulePatchInput,
  PersonalAgentScheduleStatus,
  PersonalAgentScheduledTask,
} from '../../shared/personal-agent.ts';
import type {
  ChannelApprovalSummary,
  ChannelArtifactSummary,
  ChannelDeployPort,
  ChannelDeployResult,
  ChannelDeployTargetKind,
  ChannelSuperAgentTurnResult,
  ChannelUploadedAttachment,
} from '../channels/types.ts';

export type {
  ChannelApprovalSummary,
  ChannelArtifactSummary,
  ChannelDeployPort,
  ChannelDeployResult,
  ChannelDeployTargetKind,
  ChannelSuperAgentTurnResult,
  ChannelUploadedAttachment,
};

export const MAX_USER_PROFILE_CHARS = 1500;
export const MAX_WORKING_MEMORY_CHARS = 2500;
export const MAX_PERSONAL_AGENT_MESSAGES = 200;
export const DEFAULT_STATE_MESSAGE_PAGE_SIZE = 80;
export const MAX_PERSONAL_AGENT_COMPACTIONS = 60;
export const MAX_COMPACTED_DIGEST_CHARS = 3200;
export const MAX_ARCHIVE_EXPORT_MESSAGES = 5000;
export const MAX_PERSONAL_AGENT_AUDIT_LOGS = 500;
export const MAX_PERSONAL_AGENT_ACTIVITIES = 120;
export const MAX_PERSONAL_AGENT_SCHEDULES = 40;

export function isPersonalAgentMemoryScope(value: unknown): value is PersonalAgentMemoryScope {
  return value === 'user_profile' || value === 'working_memory';
}

export function computePersonalAgentMemoryLimits(
  memories: readonly PersonalAgentMemoryItem[],
): PersonalAgentMemoryLimits {
  let userProfileUsedChars = 0;
  let workingMemoryUsedChars = 0;
  for (const item of memories) {
    const used = item.key.length + item.content.length;
    if (item.scope === 'user_profile') userProfileUsedChars += used;
    else workingMemoryUsedChars += used;
  }
  return {
    userProfileMaxChars: MAX_USER_PROFILE_CHARS,
    workingMemoryMaxChars: MAX_WORKING_MEMORY_CHARS,
    userProfileUsedChars,
    workingMemoryUsedChars,
  };
}

export type PersonalAgentOwner = {
  workspaceId: string;
  ownerId: string;
  /** Canonical AMR identity projected by Web/Odi authentication when available. */
  authUserId?: string | null;
  appUserId?: string | null;
  externalWorkspaceId?: string | null;
  workspaceType?: 'personal' | 'team' | null;
  email?: string | null;
  amrWorkspaceMemberId?: string | null;
  amrWorkspaceRole?: AmrWorkspaceRole | null;
  amrWorkspaceLifecycleState?: string | null;
  effectiveWriteAccess?: EffectiveWriteAccess;
};

/**
 * Runtime audit action superset including cloud-only `archive.ttl_purge`
 * without mutating frozen `shared/personal-agent.ts`.
 */
export type PersonalAgentExtendedAuditAction = PersonalAgentAuditAction | 'archive.ttl_purge';

export type PersonalAgentRuntimeAuditEvent = Omit<PersonalAgentAuditEvent, 'action'> & {
  action: PersonalAgentExtendedAuditAction;
};

export type PersonalAgentBriefPreferences = {
  dismissedIds: string[];
  feedback: Record<string, 'up' | 'down'>;
};

export type PersonalAgentHistorySearchOptions = {
  query: string;
  role?: PersonalAgentMessage['role'];
  platform?: string;
  workerChatId?: string;
  hasArtifacts?: boolean;
  since?: string;
  until?: string;
  limit?: number;
};

export type PersonalAgentExportOptions = {
  since?: string;
  until?: string;
  platform?: string;
  afterId?: string;
  limit?: number;
};

export type PersonalAgentMessageCounts = {
  total: number;
  archived: number;
  hot: number;
};

export type PersonalAgentBulkPurgeResult = {
  acquired: boolean;
  purgedCount: number;
  affectedOwners: number;
};

export type PersonalAgentProfileInternalPatch = PersonalAgentProfilePatchInput & {
  compactedDigest?: string | null;
  compactedThroughMessageId?: string | null;
  compactedMessageCount?: number;
  compactionCount?: number;
  lastCompactedAt?: string | null;
};

export type PersonalAgentStorePort = {
  getProfile: (owner: PersonalAgentOwner) => Promise<PersonalAgentProfile>;
  updateProfile: (
    owner: PersonalAgentOwner,
    patch: PersonalAgentProfileInternalPatch,
  ) => Promise<PersonalAgentProfile>;
  listMessages: (owner: PersonalAgentOwner) => Promise<PersonalAgentMessage[]>;
  listAllMessages: (owner: PersonalAgentOwner) => Promise<PersonalAgentMessage[]>;
  listUncompactedMessages: (
    owner: PersonalAgentOwner,
    compactedThroughMessageId?: string | null,
    limit?: number,
  ) => Promise<{ compactedCount: number; uncompacted: PersonalAgentMessage[] }>;
  countMessages: (owner: PersonalAgentOwner) => Promise<PersonalAgentMessageCounts>;
  listMessagesPage: (
    owner: PersonalAgentOwner,
    opts?: { beforeId?: string; afterId?: string; limit?: number },
  ) => Promise<PersonalAgentMessagesPage>;
  getMessageById: (owner: PersonalAgentOwner, messageId: string) => Promise<PersonalAgentMessage | null>;
  listMessagesAround: (
    owner: PersonalAgentOwner,
    messageId: string,
    radius?: number,
  ) => Promise<PersonalAgentMessagesAroundResult>;
  searchMessages: (
    owner: PersonalAgentOwner,
    opts: PersonalAgentHistorySearchOptions,
  ) => Promise<PersonalAgentHistoryHit[]>;
  deleteMessage: (owner: PersonalAgentOwner, messageId: string) => Promise<boolean>;
  purgeExpiredMessages?: (owner: PersonalAgentOwner, olderThanIso: string) => Promise<number>;
  purgeAllExpiredMessages?: (
    olderThanIso: string,
    opts?: {
      retentionDays?: number;
      actorSource?: PersonalAgentRuntimeAuditEvent['actorSource'];
    },
  ) => Promise<PersonalAgentBulkPurgeResult>;
  withOwnerLock?: <T>(owner: PersonalAgentOwner, fn: () => Promise<T>) => Promise<T>;
  tryWithCompactionLock?: (owner: PersonalAgentOwner, fn: () => Promise<void>) => Promise<boolean>;
  exportMessages: (
    owner: PersonalAgentOwner,
    opts?: PersonalAgentExportOptions,
  ) => Promise<{
    messages: PersonalAgentMessage[];
    hasMore: boolean;
    totalMessages: number;
    nextAfterMessageId: string | null;
  }>;
  appendAuditLog: (
    owner: PersonalAgentOwner,
    entry: Omit<PersonalAgentRuntimeAuditEvent, 'id' | 'createdAt'> & { id?: string; createdAt?: string },
  ) => Promise<PersonalAgentRuntimeAuditEvent>;
  listAuditLogs: (owner: PersonalAgentOwner, limit?: number) => Promise<PersonalAgentRuntimeAuditEvent[]>;
  listCompactions: (owner: PersonalAgentOwner) => Promise<PersonalAgentCompactionSummary[]>;
  appendCompaction: (
    owner: PersonalAgentOwner,
    entry: Omit<PersonalAgentCompactionSummary, 'id' | 'createdAt'> & { id?: string; createdAt?: string },
  ) => Promise<PersonalAgentCompactionSummary>;
  appendMessage: (
    owner: PersonalAgentOwner,
    message: Omit<PersonalAgentMessage, 'id' | 'createdAt'> & { id?: string; createdAt?: string },
  ) => Promise<PersonalAgentMessage>;
  toggleMessageReaction: (
    owner: PersonalAgentOwner,
    messageId: string,
    emoji: string,
    by?: 'user' | 'assistant',
  ) => Promise<PersonalAgentMessage | null>;
  listMemories: (owner: PersonalAgentOwner) => Promise<PersonalAgentMemoryItem[]>;
  upsertMemory: (
    owner: PersonalAgentOwner,
    input: {
      scope: PersonalAgentMemoryScope;
      key: string;
      content: string;
      origin?: 'auto' | 'manual';
      sourceLabel?: string;
    },
  ) => Promise<PersonalAgentMemoryItem>;
  deleteMemory: (owner: PersonalAgentOwner, idOrKey: string) => Promise<boolean>;
  listActivities: (owner: PersonalAgentOwner) => Promise<PersonalAgentActivityItem[]>;
  upsertActivity: (
    owner: PersonalAgentOwner,
    input: {
      id?: string;
      kind: PersonalAgentActivityKind;
      title: string;
      summary: string;
      status: PersonalAgentActivityStatus;
      chatId?: string;
      platform?: string;
    },
  ) => Promise<PersonalAgentActivityItem>;
  listSchedules: (owner: PersonalAgentOwner) => Promise<PersonalAgentScheduledTask[]>;
  createSchedule: (
    owner: PersonalAgentOwner,
    input: {
      presetId?: string;
      title: string;
      description: string;
      prompt: string;
      kind: PersonalAgentScheduleKind;
      cadence: PersonalAgentScheduleCadence;
      scheduleLabel: string;
      status?: PersonalAgentScheduleStatus;
      targetPlatform?: string;
      nextRunAt?: string | null;
    },
  ) => Promise<PersonalAgentScheduledTask>;
  updateSchedule: (
    owner: PersonalAgentOwner,
    id: string,
    patch: PersonalAgentSchedulePatchInput & {
      lastRunAt?: string;
      nextRunAt?: string | null;
      runCount?: number;
      lastWorkerChatId?: string;
      lastResultSummary?: string;
    },
  ) => Promise<PersonalAgentScheduledTask | null>;
  deleteSchedule: (owner: PersonalAgentOwner, id: string) => Promise<boolean>;
  getBriefPreferences: (owner: PersonalAgentOwner) => Promise<PersonalAgentBriefPreferences>;
  recordBriefFeedback: (
    owner: PersonalAgentOwner,
    briefId: string,
    feedback: PersonalAgentBriefFeedback,
  ) => Promise<PersonalAgentBriefPreferences>;
};

export type PersonalAgentProgressEvent = {
  step: string;
  note?: string;
  phase: 'thinking' | 'tool' | 'worker';
};

export type PersonalAgentSessionsPort = {
  listSessions: (owner: PersonalAgentOwner) => Promise<ManagedSessionSummary[]>;
  inspectSession: (owner: PersonalAgentOwner, chatId: string) => Promise<ManagedSessionDetail | null>;
  searchSessions: (owner: PersonalAgentOwner, query: string) => Promise<ManagedSessionSummary[]>;
  createAndRunSession: (
    owner: PersonalAgentOwner,
    input: {
      title: string;
      text: string;
      hiddenInstructions?: string;
      requestId: string;
      model?: string;
      paidGenerationPolicy?: 'auto' | 'ask' | 'forbid';
      channelId?: string;
      attachments?: ChannelUploadedAttachment[];
    },
  ) => Promise<ChannelSuperAgentTurnResult>;
  sendToSession: (
    owner: PersonalAgentOwner,
    input: {
      chatId: string;
      title?: string;
      text: string;
      hiddenInstructions?: string;
      requestId: string;
      model?: string;
      paidGenerationPolicy?: 'auto' | 'ask' | 'forbid';
      channelId?: string;
      attachments?: ChannelUploadedAttachment[];
    },
  ) => Promise<ChannelSuperAgentTurnResult>;
  stopSession: (owner: PersonalAgentOwner, chatId: string) => Promise<void>;
  answerSessionApproval: (
    owner: PersonalAgentOwner,
    chatId: string,
    approvalId: string,
    accepted: boolean,
  ) => Promise<ChannelSuperAgentTurnResult>;
  renameSession: (owner: PersonalAgentOwner, chatId: string, title: string) => Promise<boolean>;
  startAsyncSession?: (
    owner: PersonalAgentOwner,
    input: {
      chatId?: string;
      title: string;
      text: string;
      hiddenInstructions?: string;
      requestId: string;
      model?: string;
      paidGenerationPolicy?: 'auto' | 'ask' | 'forbid';
      channelId?: string;
      attachments?: ChannelUploadedAttachment[];
    },
    onSettled: (result: ChannelSuperAgentTurnResult) => Promise<void>,
    onProgress?: (event: PersonalAgentProgressEvent) => Promise<void> | void,
  ) => Promise<{ chatId: string; state: 'idle' | 'running' | 'waiting' | 'failed' | 'cancelled' }>;
};

export type PersonalAgentChannelTurnInput = {
  channelId: string;
  channelName: string;
  platform: ChannelPlatform;
  senderId: string;
  senderName?: string;
  text: string;
  command?: string;
  commandArgs?: string;
  paidGenerationPolicy?: 'auto' | 'ask' | 'forbid';
  allowWebDeploy: boolean;
  requireDeployApproval: boolean;
  defaultModel?: string;
  attachments?: ChannelUploadedAttachment[];
  dryRun?: boolean;
  waitForResult?: boolean;
  onProgress?: (event: PersonalAgentProgressEvent) => Promise<void> | void;
  onAsyncResult?: (result: PersonalAgentChannelTurnResult) => Promise<void> | void;
  signal?: AbortSignal;
};

export type PersonalAgentChannelTurnResult = {
  title?: string;
  text: string;
  links: PersonalAgentLinkItem[];
  artifacts?: PersonalAgentArtifactItem[];
  actions: PersonalAgentActionButton[];
  activeWorkerChatId?: string | null;
  workerResult?: ChannelSuperAgentTurnResult;
  command?: string;
  dispatchedBackground?: boolean;
};

export type PersonalAgentChannelPort = {
  getAssistantName?: (owner: PersonalAgentOwner) => Promise<string>;
  handleChannelTurn: (
    owner: PersonalAgentOwner,
    input: PersonalAgentChannelTurnInput,
  ) => Promise<PersonalAgentChannelTurnResult>;
};

export type PersonalAgentBrainToolDef = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

export type PersonalAgentBrainToolResult = {
  ok: boolean;
  output: unknown;
};

export type PersonalAgentBrainToolExecutor = (
  name: string,
  args: Record<string, unknown>,
) => Promise<PersonalAgentBrainToolResult>;

export type PersonalAgentBrainHistoryTurn = {
  role: 'user' | 'assistant';
  text: string;
};

export type PersonalAgentBrainTurnRequest = {
  owner: PersonalAgentOwner;
  instructions: string;
  contextBlock: string;
  history: PersonalAgentBrainHistoryTurn[];
  userText: string;
  tools: readonly PersonalAgentBrainToolDef[];
  executeTool: PersonalAgentBrainToolExecutor;
  preferredModel?: string;
  signal?: AbortSignal;
  requestId?: string;
};

export type PersonalAgentBrainTurnResult = {
  text: string;
  provider?: string;
  model?: string;
};

export type PersonalAgentBrainSummarizeRequest = {
  owner: PersonalAgentOwner;
  instructions: string;
  userText: string;
  preferredModel?: string;
  maxTokens?: number;
  signal?: AbortSignal;
  requestId?: string;
};

export type PersonalAgentBrainPort = {
  runTurn: (req: PersonalAgentBrainTurnRequest) => Promise<PersonalAgentBrainTurnResult | null>;
  summarize?: (req: PersonalAgentBrainSummarizeRequest) => Promise<string | null>;
  resetSession?: (owner?: PersonalAgentOwner) => Promise<void> | void;
  close?: () => Promise<void> | void;
};

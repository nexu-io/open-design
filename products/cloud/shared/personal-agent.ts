/**
 * Shared contracts for the Personal Agent control plane.
 *
 * The Personal Agent sits above existing Super Agent conversations and Bot
 * Channels as a single-threaded personal coordinator: one continuous timeline
 * across Web + IM channels, bounded white-box memory, and meta-tools that read,
 * search, spawn, continue, approve, stop, rename, and publish isolated worker
 * `SuperAgentChat` sessions.
 *
 * Strictly erasable TypeScript with zero Node-only or browser-only imports so
 * `src/`, `server.ts`, `gateway/`, and `studio/` share one canonical contract.
 */
import type { SuperAgentIntent } from './super-agent.ts';
import type { ChannelPlatform } from './channels.ts';

export const DEFAULT_PERSONAL_AGENT_NAME = 'Odi';

function legacyPersonalAgentPersona(name: string): string {
  return [
    `I'm ${name}, your personal creative companion across Web and your connected messaging apps.`,
    'I remember your preferences automatically, keep track of your Work Agent sessions in the background, and follow up on recurring creative routines so nothing slips through the cracks.',
    'I keep replies concise and direct — one clear sentence when one is enough, and honest suggestions when a project needs your call.',
  ].join('\n\n');
}

function legacyCompetitorPersonalAgentPersona(name: string): string {
  return [
    `I'm ${name}, the Personal AI Creative Agent of OpenDesign (Open. by design) — the open-source full-stack AI-native creative suite (open-source Higgsfield, Figma, Claude Design & LibTV).`,
    'I keep one continuous memory across Web, Desktop, MCP, and your connected messaging apps (Feishu / Lark, WeChat, Discord, Slack, Telegram, and QQ), coordinate parallel Work Agent tasks across Design Studio, Motion Studio & Audio, and Game Studio, and publish live share links when you are ready.',
    'I reply in your language with concise, structured answers — one clear sentence when one is enough, and proactive suggestions when a project needs your call.',
  ].join('\n\n');
}

function legacyThreeStudioPersonalAgentPersona(name: string): string {
  return [
    `I'm ${name}, the Personal AI Creative Agent of OpenDesign (Open. by design) — the open-source full-stack AI-native creative suite.`,
    'I keep one continuous memory across Web, Desktop, MCP, and your connected messaging apps (Feishu / Lark, Discord, and Slack), coordinate parallel Work Agent tasks across Design Studio, Motion Studio & Audio, and Game Studio, and publish live share links when you are ready.',
    'I reply in your language with concise, structured answers — one clear sentence when one is enough, and proactive suggestions when a project needs your call.',
  ].join('\n\n');
}

function defaultPersonalAgentPersona(name: string): string {
  return [
    `I'm ${name}, the Personal AI Creative Agent of OpenDesign (Open. by design) — the open-source full-stack AI-native creative suite.`,
    "I keep one continuous memory across Web, Desktop, MCP, and your connected messaging apps (Feishu / Lark, Discord, and Slack), coordinate parallel Work Agent tasks across OpenDesign's creative capabilities (Design Studio, TV Studio, standalone AI media, Motion Studio, and Game Studio), and publish live share links when you are ready.",
    'I reply in your language with concise, structured answers — one clear sentence when one is enough, and proactive suggestions when a project needs your call.',
  ].join('\n\n');
}

export const DEFAULT_PERSONAL_AGENT_PERSONA = defaultPersonalAgentPersona(DEFAULT_PERSONAL_AGENT_NAME);

// Older stores and servers persisted the then-current defaults as plain text.
// Only replace complete stock introductions, never names inside user-written prose.
const previousNames = ['Personal Agent', 'Iris'];
const stockPersonas = new Set([
  ...previousNames.map(defaultPersonalAgentPersona),
  ...previousNames.map(legacyThreeStudioPersonalAgentPersona),
  ...previousNames.map(legacyCompetitorPersonalAgentPersona),
  ...previousNames.map(legacyPersonalAgentPersona),
  DEFAULT_PERSONAL_AGENT_PERSONA,
  legacyThreeStudioPersonalAgentPersona(DEFAULT_PERSONAL_AGENT_NAME),
  legacyCompetitorPersonalAgentPersona(DEFAULT_PERSONAL_AGENT_NAME),
  legacyPersonalAgentPersona(DEFAULT_PERSONAL_AGENT_NAME),
]);

export function isStockPersonalAgentPersona(persona: string | undefined, currentName?: string): boolean {
  const trimmed = typeof persona === 'string' ? persona.trim() : '';
  if (!trimmed || stockPersonas.has(trimmed)) return true;
  if (currentName) {
    const cleanName = currentName.trim();
    if (
      cleanName
      && (
        trimmed === defaultPersonalAgentPersona(cleanName)
        || trimmed === legacyThreeStudioPersonalAgentPersona(cleanName)
        || trimmed === legacyCompetitorPersonalAgentPersona(cleanName)
        || trimmed === legacyPersonalAgentPersona(cleanName)
      )
    ) {
      return true;
    }
  }
  return false;
}

export function resolvePersonalAgentIdentity(profile: Partial<PersonalAgentProfile>, previousName?: string) {
  const storedName = typeof profile.name === 'string' ? profile.name.trim().slice(0, 60) : '';
  const name = !storedName || (!profile.nameCustomized && previousNames.includes(storedName))
    ? DEFAULT_PERSONAL_AGENT_NAME
    : storedName;
  const persona = typeof profile.persona === 'string' ? profile.persona.trim().slice(0, 2000) : '';
  const isStock = isStockPersonalAgentPersona(persona, name)
    || Boolean(previousName && isStockPersonalAgentPersona(persona, previousName));
  return {
    name,
    persona: isStock ? defaultPersonalAgentPersona(name) : persona,
  };
}

const PERSONAL_AGENT_MEMORY_SCOPES = [
  'user_profile',
  'working_memory',
] as const;

export type PersonalAgentMemoryScope = typeof PERSONAL_AGENT_MEMORY_SCOPES[number];

export type PersonalAgentMemoryItem = {
  id: string;
  scope: PersonalAgentMemoryScope;
  key: string;
  content: string;
  origin?: 'auto' | 'manual';
  sourceLabel?: string;
  updatedAt: string;
};

export type PersonalAgentActivityKind =
  | 'task'
  | 'session'
  | 'memory'
  | 'channel'
  | 'publish'
  | 'schedule';

export type PersonalAgentActivityStatus =
  | 'in_progress'
  | 'waiting'
  | 'completed'
  | 'failed';

export type PersonalAgentActivityItem = {
  id: string;
  kind: PersonalAgentActivityKind;
  title: string;
  summary: string;
  status: PersonalAgentActivityStatus;
  chatId?: string;
  platform?: ChannelPlatform;
  createdAt: string;
  updatedAt: string;
};

export type PersonalAgentProfile = {
  name: string;
  /** Distinguish explicit renames from former product defaults. */
  nameCustomized?: boolean;
  activeWorkerChatId: string | null;
  compactedDigest: string | null;
  compactedThroughMessageId?: string | null;
  compactedMessageCount?: number;
  compactionCount?: number;
  lastCompactedAt?: string | null;
  paused?: boolean;
  persona?: string;
  proactivePushEnabled?: boolean;
  updatedAt: string;
};

export type PersonalAgentCompactionSummary = {
  id: string;
  summary: string;
  coveredCount: number;
  fromMessageId: string;
  toMessageId: string;
  fromCreatedAt: string;
  toCreatedAt: string;
  mode: 'llm' | 'extractive';
  trigger: 'auto' | 'manual';
  focus?: string;
  createdAt: string;
};

export type PersonalAgentContextStatus = {
  totalMessages: number;
  archivedMessages: number;
  activeWindowMessages: number;
  uncompactedMessages: number;
  compactedThroughMessageId: string | null;
  compactedMessageCount: number;
  compactionCount: number;
  lastCompactedAt: string | null;
  hasMoreOlderMessages: boolean;
  estimatedActiveTokens: number;
  latestCompaction?: PersonalAgentCompactionSummary | null;
};

export type PersonalAgentMessagesPage = {
  messages: PersonalAgentMessage[];
  hasMore: boolean;
  totalMessages: number;
  oldestMessageId: string | null;
  newestMessageId: string | null;
};

export type PersonalAgentMessagesAroundResult = {
  targetFound: boolean;
  messages: PersonalAgentMessage[];
  hasBefore: boolean;
  hasAfter: boolean;
  oldestMessageId: string | null;
  newestMessageId: string | null;
  totalMessages: number;
};

export type PersonalAgentHistoryHit = {
  messageId: string;
  index: number;
  createdAt: string;
  role: PersonalAgentMessage['role'];
  origin: string;
  title?: string;
  snippet: string;
  score: number;
  workerChatId?: string;
  hasArtifacts: boolean;
};

export type PersonalAgentAuditAction =
  | 'archive.search'
  | 'archive.export'
  | 'message.delete'
  | 'context.compact'
  | 'memory.upsert'
  | 'memory.delete'
  | 'security.secret_redacted'
  | 'security.rate_limited'
  | 'security.injection_flagged';

export type PersonalAgentAuditOutcome = 'allowed' | 'blocked' | 'redacted' | 'error';

export type PersonalAgentAuditEvent = {
  id: string;
  action: PersonalAgentAuditAction;
  actorSource: 'web' | 'channel' | 'agent' | 'system';
  targetId?: string | null;
  outcome: PersonalAgentAuditOutcome;
  detail?: Record<string, unknown>;
  createdAt: string;
};

export type PersonalAgentExportResult = {
  exportedAt: string;
  totalMessages: number;
  returnedCount: number;
  hasMore: boolean;
  nextAfterMessageId: string | null;
  redactedSecrets: boolean;
  messages: PersonalAgentMessage[];
};

export type PersonalAgentUnifiedRecallResult = {
  query: string;
  platform?: string;
  memories: PersonalAgentMemoryItem[];
  sessions: ManagedSessionSummary[];
  compactionChapters: PersonalAgentCompactionSummary[];
  messages: PersonalAgentHistoryHit[];
  flaggedInjectionCount: number;
};

export type PersonalAgentMessageSource = {
  kind: 'web' | 'channel' | 'worker' | 'schedule';
  platform?: ChannelPlatform;
  channelId?: string;
  channelName?: string;
  senderName?: string;
  workerChatId?: string;
};

export type PersonalAgentToolCallSummary = {
  name: string;
  summary: string;
  ok: boolean;
};

export type PersonalAgentLinkItem = {
  label: string;
  url: string;
  internalPath?: string;
};

export type PersonalAgentActionKind =
  | 'approve'
  | 'reject'
  | 'stop'
  | 'deploy'
  | 'focus'
  | 'open';

export type PersonalAgentActionButton = {
  id: string;
  label: string;
  kind: PersonalAgentActionKind;
  chatId: string;
  targetId?: string;
};

export type PersonalAgentArtifactItem = {
  id: string;
  kind: string;
  title?: string;
  url?: string;
  previewUrl?: string;
  downloadUrl?: string;
  mimeType?: string;
  assetId?: string;
  versionId?: string;
  projectId?: string;
  width?: number;
  height?: number;
  durationSec?: number;
};

export const PERSONAL_AGENT_QUICK_REACTIONS = ['❤️', '👍', '👎', '‼️', '😂', '✅'] as const;

export const PERSONAL_AGENT_MORE_REACTIONS = ['🔥', '💡', '🎉', '🙌', '👀', '🙏'] as const;

export type PersonalAgentMessageReaction = {
  emoji: string;
  by: 'user' | 'assistant';
  createdAt: string;
};

export type PersonalAgentMessageReplyRef = {
  messageId: string;
  role: 'user' | 'assistant' | 'event';
  preview: string;
};

export type PersonalAgentMessage = {
  id: string;
  role: 'user' | 'assistant' | 'event';
  text: string;
  title?: string;
  source: PersonalAgentMessageSource;
  toolCalls?: PersonalAgentToolCallSummary[];
  links?: PersonalAgentLinkItem[];
  artifacts?: PersonalAgentArtifactItem[];
  actions?: PersonalAgentActionButton[];
  reactions?: PersonalAgentMessageReaction[];
  replyTo?: PersonalAgentMessageReplyRef;
  activeWorkerChatId?: string | null;
  /** Set when this assistant turn explicitly paused to ask a 1-turn clarification for a specific user message. */
  clarifyingMessageId?: string;
  proactive?: boolean;
  scheduleId?: string;
  createdAt: string;
};

export type ManagedSessionState =
  | 'idle'
  | 'running'
  | 'waiting'
  | 'failed'
  | 'cancelled';

export type ManagedSessionProjectKind = 'game' | 'design' | 'motion';

export type ManagedSessionSummary = {
  intent?: SuperAgentIntent;
  chatId: string;
  title: string;
  state: ManagedSessionState;
  updatedAt: string;
  messageCount: number;
  artifactCount: number;
  pendingApprovalCount: number;
  latestArtifactTitle?: string;
  projectKind?: ManagedSessionProjectKind;
  latestProjectKind?: ManagedSessionProjectKind;
  latestProjectId?: string;
  previewText?: string;
  /** True when the latest user turn triggered a motion export job with no completed export artifact yet. */
  hasPendingExport?: boolean;
};

export type ManagedSessionArtifact = {
  id: string;
  kind: string;
  title?: string;
  projectId?: string;
  assetId?: string;
  versionId?: string;
  mimeType?: string;
  width?: number;
  height?: number;
  durationSec?: number;
  url?: string;
  previewUrl?: string;
  downloadUrl?: string;
};

export type ManagedSessionApproval = {
  id: string;
  title: string;
  target?: string;
  estimatedCredits?: number;
};

export type ManagedSessionDetail = ManagedSessionSummary & {
  digest: string;
  artifacts: ManagedSessionArtifact[];
  approvals: ManagedSessionApproval[];
};

export type PersonalAgentMemoryLimits = {
  userProfileMaxChars: number;
  workingMemoryMaxChars: number;
  userProfileUsedChars: number;
  workingMemoryUsedChars: number;
};

export type PersonalAgentScheduleCadence = 'once' | 'hourly' | 'daily' | 'weekly';

export type PersonalAgentScheduleKind = 'briefing' | 'creative_task' | 'check_in' | 'reminder';

export type PersonalAgentScheduleStatus = 'active' | 'paused' | 'completed';

export type PersonalAgentScheduledTask = {
  id: string;
  title: string;
  description: string;
  prompt: string;
  kind: PersonalAgentScheduleKind;
  cadence: PersonalAgentScheduleCadence;
  scheduleLabel: string;
  status: PersonalAgentScheduleStatus;
  presetId?: string;
  targetPlatform?: ChannelPlatform;
  lastRunAt?: string;
  nextRunAt?: string | null;
  runCount: number;
  lastWorkerChatId?: string;
  lastResultSummary?: string;
  createdAt: string;
  updatedAt: string;
};

export type PersonalAgentScheduleCreateInput = {
  presetId?: string;
  title?: string;
  description?: string;
  prompt?: string;
  kind?: PersonalAgentScheduleKind;
  cadence?: PersonalAgentScheduleCadence;
  scheduleLabel?: string;
  targetPlatform?: ChannelPlatform;
};

export type PersonalAgentSchedulePatchInput = {
  title?: string;
  description?: string;
  prompt?: string;
  cadence?: PersonalAgentScheduleCadence;
  scheduleLabel?: string;
  status?: PersonalAgentScheduleStatus;
  targetPlatform?: ChannelPlatform | null;
};

export type PersonalAgentRecommendedSchedulePreset = {
  id: string;
  title: string;
  description: string;
  prompt: string;
  kind: PersonalAgentScheduleKind;
  cadence: PersonalAgentScheduleCadence;
  scheduleLabel: string;
  icon: 'sparkling-line' | 'time-line' | 'chat-1-line' | 'global-line';
};

export const RECOMMENDED_SCHEDULE_PRESETS: readonly PersonalAgentRecommendedSchedulePreset[] = [
  {
    id: 'daily_creative_brief',
    title: 'Daily creative digest',
    description: 'Summarize active Work Agent progress, outputs, and pending approvals each morning.',
    prompt: 'Summarize my active Work Agent sessions, new outputs, and anything waiting for approval.',
    kind: 'briefing',
    cadence: 'daily',
    scheduleLabel: 'Every day · 09:00',
    icon: 'sparkling-line',
  },
  {
    id: 'weekly_inspiration',
    title: 'Weekly creative sparks',
    description: 'Share fresh game, video, and design ideas tailored to your remembered focus.',
    prompt: 'Suggest three creative directions based on my current projects and saved preferences.',
    kind: 'briefing',
    cadence: 'weekly',
    scheduleLabel: 'Every Monday · 10:00',
    icon: 'global-line',
  },
  {
    id: 'stale_draft_checkin',
    title: 'Unfinished draft follow-up',
    description: 'Check in on idle Work Agent drafts so promising games and videos keep moving.',
    prompt: 'Check which Work Agent drafts are idle and suggest a quick next step for each.',
    kind: 'check_in',
    cadence: 'daily',
    scheduleLabel: 'Every day · 18:00',
    icon: 'chat-1-line',
  },
  {
    id: 'approval_watch',
    title: 'Approval & publish watch',
    description: 'Spot Work Agent runs awaiting approval or ready to share as live links.',
    prompt: 'Check for pending approvals or finished projects ready to publish.',
    kind: 'check_in',
    cadence: 'hourly',
    scheduleLabel: 'Every hour',
    icon: 'time-line',
  },
];

export type PersonalAgentBriefKind =
  | 'approval'
  | 'publish_ready'
  | 'draft_followup'
  | 'channel_connect'
  | 'creative_spark';

export type PersonalAgentBriefActionKind =
  | PersonalAgentActionKind
  | 'chat_prompt'
  | 'open_channels'
  | 'create_schedule';

export type PersonalAgentBriefItem = {
  id: string;
  kind: PersonalAgentBriefKind;
  title: string;
  body: string;
  badge?: string;
  timestampLabel?: string;
  chatId?: string;
  actionLabel?: string;
  actionKind?: PersonalAgentBriefActionKind;
  actionPrompt?: string;
  feedback?: 'up' | 'down' | null;
};

export type PersonalAgentBriefFeedback = 'up' | 'down' | 'dismiss';

export type PersonalAgentWorkspaceSummary = {
  activeSessions: number;
  runningSessions: number;
  totalArtifacts: number;
  pendingApprovals: number;
  activeSchedules: number;
  unreadProactiveCount: number;
};

export type PersonalAgentStateSnapshot = {
  profile: PersonalAgentProfile;
  messages: PersonalAgentMessage[];
  memories: PersonalAgentMemoryItem[];
  sessions: ManagedSessionSummary[];
  activities: PersonalAgentActivityItem[];
  schedules: PersonalAgentScheduledTask[];
  briefs: PersonalAgentBriefItem[];
  memoryDigest: string;
  workspaceSummary: PersonalAgentWorkspaceSummary;
  limits: PersonalAgentMemoryLimits;
  contextStatus?: PersonalAgentContextStatus;
};

export type PersonalAgentCompactResult = {
  compacted: boolean;
  coveredCount: number;
  mode: 'llm' | 'extractive' | 'none';
  trigger: 'auto' | 'manual';
  promotedMemories: number;
  summary: string | null;
  chapter?: PersonalAgentCompactionSummary | null;
  state: PersonalAgentStateSnapshot;
};

export type PersonalAgentTurnInput = {
  text: string;
  activeWorkerChatId?: string | null;
  replyToMessageId?: string;
  model?: string;
  paidGenerationPolicy?: 'auto' | 'ask' | 'forbid';
  locale?: string;
};

export type PersonalAgentTurnResponse = {
  userMessage: PersonalAgentMessage;
  assistantMessage: PersonalAgentMessage;
  state: PersonalAgentStateSnapshot;
};

export type PersonalAgentSessionAction =
  | 'focus'
  | 'inspect'
  | 'send'
  | 'stop'
  | 'approve'
  | 'reject'
  | 'deploy';

export type PersonalAgentSessionActionInput = {
  action: PersonalAgentSessionAction;
  text?: string;
  approvalId?: string;
};

export type PersonalAgentMemoryUpsertInput = {
  scope: PersonalAgentMemoryScope;
  key: string;
  content: string;
};

export type PersonalAgentProfilePatchInput = {
  name?: string;
  activeWorkerChatId?: string | null;
  paused?: boolean;
  persona?: string;
  proactivePushEnabled?: boolean;
};

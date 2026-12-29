import type { ChannelPlatform } from '../../../../shared/channels';
import {
  RECOMMENDED_SCHEDULE_PRESETS,
  resolvePersonalAgentIdentity,
  type ManagedSessionState,
  type PersonalAgentMessage,
  type PersonalAgentScheduledTask,
  type PersonalAgentStateSnapshot,
} from '../../../../shared/personal-agent';
import { navigateWorkspaceHistory } from '../../utils/workspaceHistory';
import type { AgentExpression } from '../PersonalAgentAvatar';

export const DEFAULT_STOCK_PERSONA_TEMPLATE = [
  "I'm {name}, the Personal AI Creative Agent of OpenDesign (Open. by design) — the open-source full-stack AI-native creative suite.",
  "I keep one continuous memory across Web, Desktop, MCP, and your connected messaging apps (Feishu / Lark, Discord, and Slack), coordinate parallel Work Agent tasks across OpenDesign's creative capabilities (Design Studio, TV Studio, standalone AI media, Motion Studio, and Game Studio), and publish live share links when you are ready.",
  'I reply in your language with concise, structured answers — one clear sentence when one is enough, and proactive suggestions when a project needs your call.',
].join('\n\n');

const PRESET_BY_ID = new Map(RECOMMENDED_SCHEDULE_PRESETS.map((preset) => [preset.id, preset]));

function defaultScheduleLabelForCadence(cadence: PersonalAgentScheduledTask['cadence']): string {
  if (cadence === 'once') return 'One-time';
  if (cadence === 'hourly') return 'Every hour';
  if (cadence === 'weekly') return 'Every week';
  return 'Every day';
}

export function localizeScheduleLabel(
  label: string,
  t: (key: string, params?: Record<string, string | number>) => string,
  options?: { presetId?: string; cadence?: PersonalAgentScheduledTask['cadence'] },
): string {
  const preset = options?.presetId ? PRESET_BY_ID.get(options.presetId) : undefined;
  if (preset && label === preset.scheduleLabel) return t(preset.scheduleLabel);
  if (options?.cadence && label === defaultScheduleLabelForCadence(options.cadence)) {
    return t(label);
  }
  if (!options?.presetId && !options?.cadence) {
    if (label === 'One-time' || label === 'Every hour' || label === 'Every day' || label === 'Every week') {
      return t(label);
    }
  }
  return label;
}

export function localizeScheduleTask(
  item: Pick<PersonalAgentScheduledTask, 'presetId' | 'cadence' | 'title' | 'description' | 'scheduleLabel'>,
  t: (key: string, params?: Record<string, string | number>) => string,
): { title: string; description: string; scheduleLabel: string } {
  const preset = item.presetId ? PRESET_BY_ID.get(item.presetId) : undefined;
  const title = preset && item.title === preset.title ? t(preset.title) : item.title;
  const description = preset && item.description === preset.description ? t(preset.description) : item.description;
  const scheduleLabel = localizeScheduleLabel(item.scheduleLabel, t, {
    presetId: item.presetId,
    cadence: item.cadence,
  });
  return { title, description, scheduleLabel };
}

export function sessionStateLabel(
  state: ManagedSessionState,
  t: (key: string, params?: Record<string, string | number>) => string,
): string {
  if (state === 'running') return t('Running');
  if (state === 'waiting') return t('Waiting');
  if (state === 'failed') return t('Failed');
  if (state === 'cancelled') return t('Cancelled');
  return t('Session idle');
}

export type MainView = 'chat' | 'schedules' | 'about';

export type AttachedTarget = {
  kind: 'session' | 'channel' | 'schedule' | 'memory' | 'studio';
  id: string;
  label: string;
  chatId?: string;
  platform?: ChannelPlatform;
};

export type AlertItem = {
  id: string;
  title: string;
  summary: string;
  chatId?: string;
  isWaiting?: boolean;
};

export function navigateInternal(path: string) {
  if (typeof window === 'undefined') return;
  void navigateWorkspaceHistory(path);
}

export function formatMessageHoverTime(iso: string, locale?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay = date.getFullYear() === now.getFullYear()
    && date.getMonth() === now.getMonth()
    && date.getDate() === now.getDate();
  if (sameDay) {
    return date.toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  }
  return date.toLocaleString(locale, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function formatMessageFullTime(iso: string, locale?: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    second: '2-digit',
  });
}

export async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // fail-open: fall back to legacy textarea copy when clipboard API is unavailable or denied.
    }
  }
  if (typeof document === 'undefined') return false;
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    area.style.pointerEvents = 'none';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(area);
    return ok;
  } catch {
    // fail-open: clipboard copy is best-effort and may be blocked in sandboxed browsers.
    return false;
  }
}

export function shouldShowTimestamp(prev: PersonalAgentMessage | undefined, curr: PersonalAgentMessage): boolean {
  if (!prev) return true;
  const a = Date.parse(prev.createdAt);
  const b = Date.parse(curr.createdAt);
  if (Number.isNaN(a) || Number.isNaN(b)) return false;
  return b - a >= 10 * 60_000;
}

export function normalizeSnapshot(
  data: PersonalAgentStateSnapshot,
  t?: (key: string, params?: Record<string, string | number>) => string,
): PersonalAgentStateSnapshot {
  const profile = { ...data.profile, ...resolvePersonalAgentIdentity(data.profile) };
  const sessions = Array.isArray(data.sessions) ? data.sessions : [];
  const activities = Array.isArray(data.activities) ? data.activities : [];
  const schedules = Array.isArray(data.schedules) ? data.schedules : [];
  const briefs = Array.isArray(data.briefs) ? data.briefs : [];
  const messages = Array.isArray(data.messages) ? data.messages : [];
  const memories = Array.isArray(data.memories) ? data.memories : [];
  const digest = typeof data.memoryDigest === 'string' ? data.memoryDigest.trim() : '';
  const isOldIntro = profile.name !== data.profile.name && !memories.length && !sessions.length
    && digest.startsWith(`${data.profile.name} is still getting to know you.`);
  const fallbackDigest = memories.length > 0
    ? memories.slice(0, 3).map((m) => m.content).join(' · ')
    : (t
      ? t("{name} is still getting to know you. Chat naturally and I'll automatically remember what matters most.", { name: profile.name })
      : `${profile.name} is still getting to know you. Chat naturally and I'll automatically remember what matters most.`);
  return {
    ...data,
    profile,
    messages,
    memories,
    sessions,
    activities,
    schedules,
    briefs,
    memoryDigest: digest && !isOldIntro ? digest : fallbackDigest,
    workspaceSummary: data.workspaceSummary ?? {
      activeSessions: sessions.length,
      runningSessions: sessions.filter((s) => s.state === 'running').length,
      totalArtifacts: sessions.reduce((sum, s) => sum + s.artifactCount, 0),
      pendingApprovals: sessions.reduce((sum, s) => sum + s.pendingApprovalCount, 0),
      activeSchedules: schedules.filter((s) => s.status === 'active').length,
      unreadProactiveCount: messages.filter((m) => m.proactive).length,
    },
    contextStatus: data.contextStatus ?? {
      totalMessages: messages.length,
      archivedMessages: 0,
      activeWindowMessages: messages.length,
      uncompactedMessages: messages.length,
      compactedThroughMessageId: profile.compactedThroughMessageId ?? null,
      compactedMessageCount: profile.compactedMessageCount ?? 0,
      compactionCount: profile.compactionCount ?? 0,
      lastCompactedAt: profile.lastCompactedAt ?? null,
      hasMoreOlderMessages: false,
      estimatedActiveTokens: 0,
      latestCompaction: null,
    },
  };
}

export function resolveAgentPresence(args: {
  authRequired: boolean;
  error: string | null;
  isPaused: boolean;
  loading: boolean;
  hasState: boolean;
  sending: boolean;
  busySessionId: string | null;
  hasApproval: boolean;
  failed: boolean;
  isWaiting: boolean;
  isRunning: boolean;
  t: (key: string, params?: Record<string, string | number>) => string;
}): { mood: AgentExpression; text: string; dot: string } {
  const {
    authRequired,
    error,
    isPaused,
    loading,
    hasState,
    sending,
    busySessionId,
    hasApproval,
    failed,
    isWaiting,
    isRunning,
    t,
  } = args;
  if (authRequired) return { mood: 'resting', text: t('Sign in required'), dot: 'failed' };
  if (error) return { mood: 'concerned', text: t('Unavailable'), dot: 'failed' };
  if (isPaused) return { mood: 'resting', text: t('Paused'), dot: 'idle' };
  if (loading && !hasState) return { mood: 'working', text: t('Loading…'), dot: 'running' };
  if (sending) return { mood: 'working', text: t('Replying…'), dot: 'running' };
  if (busySessionId) return { mood: 'working', text: t('Working…'), dot: 'running' };
  if (hasApproval) return { mood: 'waiting', text: t('Waiting for approval'), dot: 'waiting' };
  if (failed) return { mood: 'concerned', text: t('Failed'), dot: 'failed' };
  if (isWaiting) return { mood: 'waiting', text: t('Waiting'), dot: 'waiting' };
  if (isRunning) return { mood: 'working', text: t('Working…'), dot: 'running' };
  return { mood: 'idle', text: t('Ready'), dot: 'connected' };
}

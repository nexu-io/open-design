/**
 * Extensible proactive brief generator ("For you" feed) with full 11-locale
 * localization across every brief kind (`approval`, `publish_ready`,
 * `draft_followup`, `creative_spark`, `schedule`), including badges,
 * timestamps, and action labels.
 */
import type {
  ManagedSessionSummary,
  PersonalAgentBriefItem,
  PersonalAgentMemoryItem,
  PersonalAgentScheduledTask,
} from '../../shared/personal-agent.ts';
import {
  formatPaTemplate,
  paBriefMessages,
  type PersonalAgentLang,
} from './i18n.ts';

export type BriefGenerationInput = {
  sessions: readonly ManagedSessionSummary[];
  memories: readonly PersonalAgentMemoryItem[];
  schedules: readonly PersonalAgentScheduledTask[];
  dismissedIds: readonly string[];
  feedbackMap: Record<string, 'up' | 'down'>;
  locale?: string;
  hasChineseContext?: boolean;
  now?: Date;
};

export type BriefLang = PersonalAgentLang;

export function resolvePersonalAgentLang(locale?: string, fallbackCjk = false): BriefLang {
  const clean = (locale ?? '').split(',')[0]?.trim().toLowerCase() ?? '';
  if (clean.startsWith('zh')) return 'zh';
  if (clean.startsWith('ja')) return 'ja';
  if (clean.startsWith('ko')) return 'ko';
  if (clean.startsWith('de')) return 'de';
  if (clean.startsWith('fr')) return 'fr';
  if (clean.startsWith('ru')) return 'ru';
  if (clean.startsWith('es')) return 'es';
  if (clean.startsWith('pt')) return 'pt';
  if (clean.startsWith('it')) return 'it';
  if (clean.startsWith('tr')) return 'tr';
  if (clean.startsWith('en')) return 'en';
  return fallbackCjk ? 'zh' : 'en';
}

export function generateProactiveBriefs(input: BriefGenerationInput): PersonalAgentBriefItem[] {
  const dismissed = new Set(input.dismissedIds);
  const items: PersonalAgentBriefItem[] = [];
  const cjkFallback = Boolean(input.hasChineseContext)
    || input.memories.some((m) => /[\u4e00-\u9fff]/.test(m.content));
  const lang = resolvePersonalAgentLang(input.locale, cjkFallback);
  const copy = paBriefMessages(lang);

  const pushIfVisible = (item: Omit<PersonalAgentBriefItem, 'feedback'>) => {
    if (dismissed.has(item.id)) return;
    items.push({
      ...item,
      feedback: input.feedbackMap[item.id] ?? null,
    });
  };

  // 1. Work Agent sessions awaiting approval take highest priority.
  for (const s of input.sessions) {
    if (s.pendingApprovalCount > 0) {
      pushIfVisible({
        id: `brief-approval-${s.chatId}`,
        kind: 'approval',
        title: formatPaTemplate(copy.approvalTitle, { title: s.title }),
        body: s.previewText
          ? formatPaTemplate(copy.approvalBodyWithPreview, {
              count: s.pendingApprovalCount,
              preview: s.previewText,
            })
          : formatPaTemplate(copy.approvalBodyDefault, { count: s.pendingApprovalCount }),
        badge: copy.approvalBadge,
        timestampLabel: copy.approvalTimestamp,
        chatId: s.chatId,
        actionLabel: copy.approvalAction,
        actionKind: 'approve',
      });
    }
  }

  // 2. Finished Work Agent projects ready to publish as a live shareable link.
  const publishable = input.sessions.filter(
    (s) => s.state === 'idle' && s.latestProjectKind && s.latestProjectId && s.pendingApprovalCount === 0,
  );
  for (const s of publishable.slice(0, 2)) {
    const projectKind = s.latestProjectKind ?? 'project';
    pushIfVisible({
      id: `brief-publish-${s.chatId}`,
      kind: 'publish_ready',
      title: formatPaTemplate(copy.publishTitle, { title: s.title }),
      body: s.previewText
        ? formatPaTemplate(copy.publishBodyWithPreview, {
            kind: projectKind,
            preview: s.previewText,
          })
        : formatPaTemplate(copy.publishBodyDefault, { kind: projectKind }),
      badge: copy.publishBadge,
      timestampLabel: copy.publishTimestamp,
      chatId: s.chatId,
      actionLabel: copy.publishAction,
      actionKind: 'deploy',
    });
  }

  // 3. Idle Work Agent draft follow-up.
  const idleDrafts = input.sessions.filter(
    (s) =>
      s.state === 'idle'
      && s.pendingApprovalCount === 0
      && !publishable.slice(0, 2).some((p) => p.chatId === s.chatId),
  );
  if (idleDrafts[0]) {
    const d = idleDrafts[0];
    pushIfVisible({
      id: `brief-draft-${d.chatId}`,
      kind: 'draft_followup',
      title: formatPaTemplate(copy.draftTitle, { title: d.title }),
      body: d.previewText || copy.draftBodyDefault,
      badge: copy.draftBadge,
      timestampLabel: copy.draftTimestamp,
      chatId: d.chatId,
      actionLabel: copy.draftAction,
      actionKind: 'open',
    });
  }

  // 4. Memory-personalized creative spark (localized so autoSend stays in the user's language).
  const focusNote = input.memories.find((m) => m.key === 'current_focus' || m.scope === 'working_memory');
  const sparkPrompt = focusNote
    ? formatPaTemplate(copy.focusPrompt, { focus: focusNote.content })
    : copy.defaultPrompt;
  pushIfVisible({
    id: focusNote ? `brief-spark-${focusNote.id}` : 'brief-spark-default',
    kind: 'creative_spark',
    title: focusNote ? copy.focusTitle : copy.defaultTitle,
    body: focusNote
      ? formatPaTemplate(copy.focusBody, { focus: focusNote.content })
      : copy.defaultBody,
    badge: copy.sparkBadge,
    timestampLabel: copy.sparkTimestamp,
    actionLabel: copy.sparkAction,
    actionKind: 'chat_prompt',
    actionPrompt: sparkPrompt,
  });

  // 5. Invite user to set up their first recurring follow-up routine.
  if (input.schedules.length === 0) {
    pushIfVisible({
      id: 'brief-schedule-intro',
      kind: 'creative_spark',
      title: copy.scheduleTitle,
      body: copy.scheduleBody,
      badge: copy.scheduleBadge,
      timestampLabel: copy.scheduleTimestamp,
      actionLabel: copy.scheduleAction,
      actionKind: 'create_schedule',
    });
  }

  return items;
}

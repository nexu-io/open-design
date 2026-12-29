import { BRAND } from '@shared/brand';
import { visibleInterval } from '@/utils/visibleInterval';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { actionBlockMessage, generationLabel, mayUseCredits } from '@shared/agent-action';
import { getTranslations } from '@/i18n';
import { AgentErrorNotice } from './AgentFeedback';
import { api } from '../../api/client';
import { trackUiClick } from '@/tracking/tracert';
import { useElementViewed } from '@/tracking/useElementViewed';
import RiBrainLine from 'open-design-ui/icons/brain-line';
import RiFileSearchLine from 'open-design-ui/icons/file-search-line';
import RiAlertLine from 'open-design-ui/icons/alert-line';
import RiArrowDownSLine from 'open-design-ui/icons/arrow-down-s-line';
import RiBookOpenLine from 'open-design-ui/icons/book-open-line';
import RiCheckLine from 'open-design-ui/icons/check-line';
import RiCheckboxCircleLine from 'open-design-ui/icons/checkbox-circle-line';
import RiCloseCircleLine from 'open-design-ui/icons/close-circle-line';
import RiCloseLine from 'open-design-ui/icons/close-line';
import RiCrosshair2Line from 'open-design-ui/icons/crosshair-2-line';
import RiFileCodeLine from 'open-design-ui/icons/file-code-line';
import RiFileCopyLine from 'open-design-ui/icons/file-copy-line';
import RiFlowChart from 'open-design-ui/icons/flow-chart';
import RiGlobeLine from 'open-design-ui/icons/globe-line';
import RiListCheck3 from 'open-design-ui/icons/list-check-3';
import RiLoader4Line from 'open-design-ui/icons/loader-4-line';
import RiLockLine from 'open-design-ui/icons/lock-line';
import RiMagicLine from 'open-design-ui/icons/magic-line';
import RiPauseLine from 'open-design-ui/icons/pause-line';
import RiPencilLine from 'open-design-ui/icons/pencil-line';
import RiPlayLine from 'open-design-ui/icons/play-line';
import RiRefreshLine from 'open-design-ui/icons/refresh-line';
import RiRepeatLine from 'open-design-ui/icons/repeat-line';
import RiShieldCheckLine from 'open-design-ui/icons/shield-check-line';
import RiSparkling2Line from 'open-design-ui/icons/sparkling-2-line';
import RiStackLine from 'open-design-ui/icons/stack-line';
import RiTerminalBoxLine from 'open-design-ui/icons/terminal-box-line';
import RiThumbDownLine from 'open-design-ui/icons/thumb-down-line';
import RiThumbUpLine from 'open-design-ui/icons/thumb-up-line';
import RiTimeLine from 'open-design-ui/icons/time-line';
import RiToolsLine from 'open-design-ui/icons/tools-line';
import RiUserLine from 'open-design-ui/icons/user-line';
import { buildAssetUrl } from '@shared/asset-urls';
import { ComposerAttachmentTray, FileKindIcon } from '@/components/common/ComposerAttachmentTray';
import type {
  AgentApproval,
  AgentFileOperation,
  AgentPlanEntry,
  AgentToolCategory,
  AgentToolEvent,
  AgentTurnActivity,
} from '@shared/agent-types';
import {
  CANVAS_EDIT_DECLINED,
  describeAgentApproval,
  formatAgentToolSummary,
  formatConsumerAgentError,
  hasStreamingChoiceCardFence,
  isReadOnlyAgentTool,
  localizeAgentToolLabel,
  stripStreamingChoiceCardFence,
} from '@shared/agent-utils';
import type { AgentMessage, AgentSession } from '@shared/types';
import { BillingNotice } from '@/components/common/BillingNotice';
import { useAppStore } from '@/store/useAppStore';
import { Button } from 'open-design-ui/button';
import { Input } from 'open-design-ui/input';
import { ChangedFilesTree } from './ChangedFilesTree';
import { ChoiceCard, type AgentChoiceCardDraft } from './ChoiceCard';
import { SimpleMarkdown } from './SimpleMarkdown';

export type { AgentChoiceCardDraft };

export type AgentAuthRecoveryInfo = {
  agentLabel: string;
  loginCommand?: string;
  loginHint?: string;
  alternatives: Array<{ id: string; label: string }>;
};

export interface ExecutionTimelineProps {
  session: AgentSession;
  isZh: boolean;
  sending?: boolean;
  hideApprovals?: boolean;
  engineLabel?: string;
  authRecovery?: AgentAuthRecoveryInfo;
  onChoiceSubmit: (
    summaryText: string,
    response: NonNullable<AgentMessage['choiceCardResponse']>,
  ) => Promise<boolean | void> | boolean | void;
  onChoiceCardDraftChange?: (draft: AgentChoiceCardDraft | null) => void;
  onContinueTurn: (promptText: string) => void;
  onApprove?: (approvalId: string, decision: 'approve' | 'deny' | 'session', alwaysAllow?: boolean) => Promise<void> | void;
  onSwitchAgent?: (agentId: string) => void;
  onSignInAgent?: () => void;
  onCopyText?: (text: string) => void;
}

type TimelineTurn = {
  id: string;
  userMessage?: AgentMessage;
  workItems: AgentMessage[];
  timelineEntries: AgentMessage[];
  assistantItems: AgentMessage[];
  changedFiles: AgentFileOperation[];
  hasRunning: boolean;
  hasStreamingChoiceCard: boolean;
  hasFailure: boolean;
  durationMs?: number;
};

function formatDurationMs(ms?: number): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return '<1s';
  if (ms < 10_000) return `${(ms / 1000).toFixed(1)}s`;
  const sec = Math.round(ms / 1000);
  if (sec < 60) return `${sec}s`;
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}m ${s}s`;
}

function formatWorkingDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return '1s';
  const totalSecs = Math.max(1, Math.floor(ms / 1000));
  if (totalSecs < 60) return `${totalSecs}s`;
  return `${Math.floor(totalSecs / 60)}m ${totalSecs % 60}s`;
}

function formatTokens(n?: number): string {
  if (!n) return '';
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

function parseTimestampMs(raw?: string | number): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim()) {
    const parsed = Date.parse(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return undefined;
}

function formatShortMessageTime(raw?: string, isZh = true): { short: string; full: string } | null {
  const ts = parseTimestampMs(raw);
  if (!ts) return null;
  const date = new Date(ts);
  const hh = String(date.getHours()).padStart(2, '0');
  const mm = String(date.getMinutes()).padStart(2, '0');
  const full = date.toLocaleString(isZh ? 'zh-CN' : 'en-US');
  return { short: `${hh}:${mm}`, full };
}

function useLiveElapsedMs(startedAt: number | undefined, active: boolean, intervalMs = 1000): number {
  const [elapsedMs, setElapsedMs] = useState(() =>
    active && typeof startedAt === 'number' ? Math.max(0, Date.now() - startedAt) : 0,
  );
  useEffect(() => {
    if (!active || typeof startedAt !== 'number') {
      setElapsedMs(0);
      return;
    }
    const tick = () => setElapsedMs(Math.max(0, Date.now() - startedAt));
    return visibleInterval(tick, intervalMs);
  }, [active, startedAt, intervalMs]);
  return elapsedMs;
}

/**
 * Isolated ticking leaf component so live elapsed timers never trigger re-renders
 * in parent WorkLogSection / ToolStepRow / ReasoningStepRow / SimpleMarkdown trees.
 */
const LiveElapsedLabel = React.memo<{
  startedAt: number | undefined;
  active: boolean;
  mode: 'working' | 'duration';
  prefix?: string;
  fallback?: string;
  intervalMs?: number;
}>(({ startedAt, active, mode, prefix = '', fallback = '', intervalMs = 1000 }) => {
  const elapsedMs = useLiveElapsedMs(startedAt, active, intervalMs);
  if (!active) return null;
  if (mode === 'working') {
    return (
      <>
        {prefix}
        {formatWorkingDuration(elapsedMs)}
      </>
    );
  }
  if (elapsedMs < 1000) {
    return fallback ? <>{fallback}</> : null;
  }
  return (
    <>
      {prefix}
      {formatDurationMs(elapsedMs)}
    </>
  );
});
LiveElapsedLabel.displayName = 'LiveElapsedLabel';

function isWorkMessage(msg: AgentMessage): boolean {
  return msg.role === 'tool' || (msg.role === 'reasoning' && Boolean(msg.content?.trim()));
}

function collectTurnFiles(workItems: AgentMessage[]): AgentFileOperation[] {
  const byPath = new Map<string, AgentFileOperation>();
  for (const item of workItems) {
    if (item.role !== 'tool' || !item.toolEvent) continue;
    const ev = item.toolEvent;
    const candidates = ev.files?.length ? ev.files : ev.fileOp ? [ev.fileOp] : [];
    for (const op of candidates) {
      if (!op.path || op.action === 'read') continue;
      const existing = byPath.get(op.path);
      if (!existing) {
        byPath.set(op.path, { ...op });
      } else {
        byPath.set(op.path, {
          ...existing,
          action: existing.action === 'create' && op.action === 'edit' ? 'create' : op.action,
          addedLines: (existing.addedLines ?? 0) + (op.addedLines ?? 0) || existing.addedLines || op.addedLines,
          removedLines:
            (existing.removedLines ?? 0) + (op.removedLines ?? 0) || existing.removedLines || op.removedLines,
          diffPreview: op.diffPreview || existing.diffPreview,
        });
      }
    }
  }
  return [...byPath.values()];
}

function groupMessagesIntoTurns(session: AgentSession, isSessionActive: boolean): TimelineTurn[] {
  const rawTurns: Array<{ user?: AgentMessage; rest: AgentMessage[] }> = [];
  for (const msg of session.messages) {
    if (msg.role === 'user') {
      rawTurns.push({ user: msg, rest: [] });
    } else {
      if (!rawTurns.length) rawTurns.push({ rest: [] });
      rawTurns[rawTurns.length - 1].rest.push(msg);
    }
  }

  return rawTurns.map((group, idx) => {
    const isCurrentRunningTurn = isSessionActive && idx === rawTurns.length - 1;
    const workItems = group.rest.filter(isWorkMessage);
    const allAssistant = group.rest.filter(
      (m) =>
        m.role === 'assistant' &&
        (Boolean(m.content?.trim()) || Boolean(m.choiceCard) || Boolean(m.choiceCardStreaming)),
    );
    const hasStreamingChoiceCard =
      isCurrentRunningTurn &&
      allAssistant.some(
        (m) =>
          !m.choiceCard &&
          (Boolean(m.choiceCardStreaming) || hasStreamingChoiceCardFence(m.content || '')),
      );

    let lastWorkIdx = -1;
    for (let i = group.rest.length - 1; i >= 0; i -= 1) {
      if (isWorkMessage(group.rest[i])) {
        lastWorkIdx = i;
        break;
      }
    }

    const explicitFinals = allAssistant.filter((m) => m.phase === 'final_answer');
    let assistantItems: AgentMessage[];
    let foldedAssistantIds: Set<string>;

    if (explicitFinals.length > 0) {
      assistantItems = explicitFinals;
      const finalIds = new Set(explicitFinals.map((m) => m.id));
      foldedAssistantIds = new Set(allAssistant.filter((m) => !finalIds.has(m.id)).map((m) => m.id));
    } else if (isCurrentRunningTurn) {
      // Keep streamed/commentary assistant messages inside timelineEntries while turn is live
      // so text notes, reasoning, and tool steps render in strict chronological order without jumping.
      assistantItems = [];
      foldedAssistantIds = new Set(allAssistant.map((m) => m.id));
    } else {
      const trailingAssistant = group.rest
        .slice(lastWorkIdx + 1)
        .filter(
          (m) =>
            m.role === 'assistant' &&
            m.phase !== 'commentary' &&
            (Boolean(m.content?.trim()) || Boolean(m.choiceCard)),
        );
      if (trailingAssistant.length > 0) {
        assistantItems = trailingAssistant;
        const trailingIds = new Set(trailingAssistant.map((m) => m.id));
        foldedAssistantIds = new Set(allAssistant.filter((m) => !trailingIds.has(m.id)).map((m) => m.id));
      } else if (allAssistant.length > 0) {
        const fallbackFinal = allAssistant[allAssistant.length - 1];
        assistantItems = [fallbackFinal];
        foldedAssistantIds = new Set(allAssistant.slice(0, -1).map((m) => m.id));
      } else {
        assistantItems = [];
        foldedAssistantIds = new Set(allAssistant.map((m) => m.id));
      }
    }

    const timelineEntries = group.rest.filter(
      (m) =>
        isWorkMessage(m) ||
        (m.role === 'assistant' &&
          foldedAssistantIds.has(m.id) &&
          Boolean(stripStreamingChoiceCardFence(m.content || '').trim())),
    );

    const turnId = group.user?.id ?? `turn-${idx}`;
    const lastAssistant = assistantItems[assistantItems.length - 1];
    const persistedFiles =
      (lastAssistant ? session.turnChangedFiles?.[lastAssistant.id] : undefined) ??
      session.turnChangedFiles?.[turnId];
    const changedFiles = persistedFiles?.length ? persistedFiles : collectTurnFiles(workItems);

    const hasRunning = workItems.some(
      (m) => m.streaming || m.status === 'streaming' || m.toolEvent?.status === 'running',
    );

    const hasFailure = workItems.some((m, wi) => {
      const ev = m.toolEvent;
      if (!ev || ev.status !== 'failed') return false;
      const key = ev.healKey || ev.tool;
      if (key) {
        const recovered = workItems.slice(wi + 1).some((later) => {
          const lev = later.toolEvent;
          return Boolean(lev && (lev.healKey || lev.tool) === key && lev.status === 'completed');
        });
        if (recovered) return false;
      }
      return true;
    });

    let durationMs: number | undefined;
    if (idx === rawTurns.length - 1 && session.lastTurnDurationMs !== undefined) {
      durationMs = session.lastTurnDurationMs;
    } else if (group.user && group.rest.length > 0) {
      const startTs = parseTimestampMs(group.user.createdAt);
      const last = group.rest[group.rest.length - 1];
      const endTs = last.toolEvent?.finishedAt ?? parseTimestampMs(last.createdAt);
      if (startTs !== undefined && endTs !== undefined && endTs >= startTs) {
        durationMs = endTs - startTs;
      }
    }

    return {
      id: turnId,
      userMessage: group.user,
      workItems,
      timelineEntries,
      assistantItems,
      changedFiles,
      hasRunning,
      hasStreamingChoiceCard,
      hasFailure,
      durationMs,
    };
  });
}

function categoryIcon(cat?: AgentToolCategory, status?: AgentToolEvent['status'], waitingApproval?: boolean) {
  if (waitingApproval) return <RiShieldCheckLine size={14} className="otv-tool-icon-waiting" />;
  if (status === 'running') return <RiLoader4Line size={14} className="otv-spin otv-tool-icon-running" />;
  if (status === 'failed') return <RiCloseCircleLine size={14} className="otv-tool-icon-failed" />;
  switch (cat) {
    case 'file_read':
    case 'search':
      return <RiFileSearchLine size={14} className="otv-tool-icon-read" />;
    case 'file_edit':
    case 'file_write':
    case 'file_delete':
      return <RiFileCodeLine size={14} className="otv-tool-icon-edit" />;
    case 'command':
      return <RiTerminalBoxLine size={14} className="otv-tool-icon-cmd" />;
    case 'web':
      return <RiGlobeLine size={14} className="otv-tool-icon-web" />;
    case 'canvas':
      return <RiStackLine size={14} className="otv-tool-icon-canvas" />;
    case 'media':
      return <RiSparkling2Line size={14} className="otv-tool-icon-media" />;
    default:
      return <RiToolsLine size={14} className="otv-tool-icon-ok" />;
  }
}

function resolveLivePhaseMeta(
  sessionState: AgentSession['state'],
  activity: AgentTurnActivity | undefined,
  hasPendingApproval: boolean,
  sending: boolean,
  isZh: boolean,
  engineLabel?: string,
): { icon: 'spin' | 'sparkle' | 'edit' | 'shield'; text: string } {
  if (sending && sessionState !== 'running' && sessionState !== 'waiting') {
    return { icon: 'spin', text: isZh ? '正在启动任务…' : 'Starting…' };
  }
  const phase = activity?.phase ?? 'thinking';
  if (phase === 'connecting') {
    const rawLabel = activity?.label?.trim();
    if (rawLabel) {
      if (
        rawLabel.startsWith('正在') ||
        rawLabel.endsWith('…') ||
        rawLabel.endsWith('...') ||
        rawLabel.includes('准备中') ||
        rawLabel.includes('思考中')
      ) {
        return { icon: 'spin', text: rawLabel };
      }
      return { icon: 'spin', text: isZh ? `正在连接 ${rawLabel}…` : `Connecting to ${rawLabel}…` };
    }
    const target = engineLabel || `${BRAND.displayName} Agent`;
    return { icon: 'spin', text: isZh ? `正在连接 ${target}…` : `Connecting to ${target}…` };
  }
  if (phase === 'waiting_approval' || hasPendingApproval) {
    return { icon: 'shield', text: isZh ? '等待你的逐步确认…' : 'Waiting for your approval…' };
  }
  if (phase === 'streaming') {
    return { icon: 'edit', text: isZh ? '正在整理回复…' : 'Writing response…' };
  }
  if (phase === 'tool') {
    const rawLabel = activity?.label || activity?.activeToolName || '';
    const localized = rawLabel ? localizeAgentToolLabel(rawLabel, isZh) : '';
    return {
      icon: 'spin',
      text: localized ? `${localized}…` : isZh ? '正在执行步骤…' : 'Running step…',
    };
  }
  return { icon: 'sparkle', text: isZh ? '正在思考规划…' : 'Thinking…' };
}

const LivePlanCard = React.memo<{ plan?: AgentPlanEntry[]; isZh: boolean }>(({ plan, isZh }) => {
  if (!plan || !plan.length) return null;
  const doneCount = plan.filter((p) => p.status === 'completed').length;
  return (
    <div className="otv-plan-card">
      <div className="otv-plan-header">
        <span className="otv-plan-title">
          <RiListCheck3 size={13} />
          <span>{isZh ? '执行步骤' : 'Plan'}</span>
        </span>
        <span className="otv-plan-count">
          {doneCount}/{plan.length}
        </span>
      </div>
      <ul className="otv-plan-list">
        {plan.map((item, idx) => (
          <li key={idx} className="otv-plan-row" data-status={item.status}>
            <span className="otv-plan-indicator" aria-hidden="true">
              {item.status === 'completed' ? (
                <RiCheckboxCircleLine size={13} />
              ) : item.status === 'in_progress' ? (
                <RiLoader4Line size={13} className="otv-spin" />
              ) : (
                <span className="otv-plan-dot" />
              )}
            </span>
            <span className="otv-plan-text">{item.content}</span>
          </li>
        ))}
      </ul>
    </div>
  );
});
LivePlanCard.displayName = 'LivePlanCard';

const ReasoningStepRow = React.memo<{
  msg: AgentMessage;
  isStreaming: boolean;
  isZh: boolean;
  onCopyText?: (text: string) => void;
}>(({ msg, isStreaming, isZh, onCopyText }) => {
  const [userExpanded, setUserExpanded] = useState<boolean | null>(null);
  const startedAt = useMemo(() => parseTimestampMs(msg.createdAt), [msg.createdAt]);
  const hasBody = Boolean(msg.content?.trim());
  const expanded = hasBody && (userExpanded ?? isStreaming);

  const staticDurationLabel =
    !isStreaming && msg.durationMs !== undefined
      ? isZh
        ? `思考用时 ${formatDurationMs(msg.durationMs)}`
        : `Thought for ${formatDurationMs(msg.durationMs)}`
      : isZh
        ? '思考过程'
        : 'Reasoning';

  const previewText = !isStreaming && msg.content ? msg.content.replace(/\s+/g, ' ').trim().slice(0, 110) : '';

  return (
    <div className="otv-reasoning-row" data-open={expanded || undefined}>
      <Button
        variant="plain"
        type="button"
        className="otv-reasoning-trigger"
        aria-expanded={expanded}
        disabled={!hasBody}
        onClick={() => hasBody && setUserExpanded((prev) => !(prev ?? isStreaming))}
      >
        <span className="otv-reasoning-icon" data-streaming={isStreaming || undefined} aria-hidden="true">
          {isStreaming ? <RiLoader4Line size={13} className="otv-spin" /> : <RiSparkling2Line size={13} />}
        </span>
        <span className={isStreaming ? 'otv-reasoning-label otv-shimmer-text' : 'otv-reasoning-label'}>
          {isStreaming ? (
            <LiveElapsedLabel
              startedAt={startedAt}
              active={isStreaming}
              mode="duration"
              prefix={isZh ? '正在思考… · ' : 'Thinking… · '}
              fallback={isZh ? '正在思考…' : 'Thinking…'}
              intervalMs={1000}
            />
          ) : (
            staticDurationLabel
          )}
        </span>
        {previewText && <span className="otv-tool-summary">{previewText}</span>}
        {hasBody && (
          <span className="otv-step-trail">
            <span className="otv-step-chevron" aria-hidden="true">
              <RiArrowDownSLine size={13} />
            </span>
          </span>
        )}
      </Button>
      {expanded && msg.content && (
        <div className="otv-reasoning-body">
          <SimpleMarkdown text={msg.content.trim()} compact isZh={isZh} onCopyCode={onCopyText} />
        </div>
      )}
    </div>
  );
});
ReasoningStepRow.displayName = 'ReasoningStepRow';

const ProgressNoteStepRow = React.memo<{
  msg: AgentMessage;
  projectId: string;
  isZh: boolean;
  onCopyText?: (text: string) => void;
}>(({ msg, projectId, isZh, onCopyText }) => {
  const cleaned = stripStreamingChoiceCardFence(msg.content || '').trim();
  if (!cleaned) return null;
  return (
    <div className="otv-progress-note-row" data-streaming={msg.streaming ? 'true' : undefined}>
      <SimpleMarkdown
        text={cleaned}
        projectId={projectId}
        compact
        collapsibleCodeBlocks
        isZh={isZh}
        onCopyCode={onCopyText}
      />
    </div>
  );
});
ProgressNoteStepRow.displayName = 'ProgressNoteStepRow';

const ToolStepRow = React.memo<{
  msg: AgentMessage;
  projectId: string;
  isZh: boolean;
  healedAttempts?: number;
}>(({ msg, projectId, isZh, healedAttempts = 0 }) => {
  const requestFocusNode = useAppStore((s) => s.requestFocusNode);
  const openFilePreview = useAppStore((s) => s.openFilePreview);
  const [expanded, setExpanded] = useState(false);

  const ev = msg.toolEvent;
  if (!ev) return null;

  const isRunning = ev.status === 'running' && !ev.waitingApproval;
  const hasDetail = Boolean(ev.command || ev.inputPreview || ev.outputPreview || ev.files?.length);
  const isOpen = hasDetail && expanded;
  const summary = msg.actionBlockReason
    ? actionBlockMessage(msg.actionBlockReason, isZh)
    : formatAgentToolSummary(ev, isZh);
  const localizedLabel = generationLabel(ev, msg.actionBlockReason, isZh) ?? localizeAgentToolLabel(ev.label || ev.tool, isZh);
  const fileOp = ev.fileOp ?? ev.files?.[0];

  const headerContent = (
    <>
      <span
        className="otv-tool-status"
        data-status={ev.waitingApproval ? 'waiting' : ev.status}
        data-category={ev.category || 'tool'}
      >
        {healedAttempts > 0 ? (
          <RiRefreshLine size={13} />
        ) : (
          categoryIcon(ev.category, ev.status, ev.waitingApproval)
        )}
      </span>
      <span className="otv-tool-label">{localizedLabel}</span>
      {ev.waitingApproval && (
        <span className="otv-tool-waiting-pill">
          {isZh ? '等待确认' : 'Awaiting approval'}
        </span>
      )}
      {ev.status !== 'failed' && !ev.waitingApproval && summary && summary !== ev.label && summary !== localizedLabel && (
        <span className="otv-tool-summary" title={summary}>
          {summary}
        </span>
      )}
      <span className="otv-step-trail">
        {healedAttempts > 0 && (
          <span className="otv-healed-badge">
            {isZh ? `已自动重试 (+${healedAttempts})` : `Self-healed (+${healedAttempts})`}
          </span>
        )}
        {fileOp && (fileOp.addedLines || fileOp.removedLines) ? (
          <span className="otv-diff-badges">
            {fileOp.addedLines ? <span className="is-add">+{fileOp.addedLines}</span> : null}
            {fileOp.removedLines ? <span className="is-del">-{fileOp.removedLines}</span> : null}
          </span>
        ) : null}
        {isRunning ? (
          <span className="otv-step-time">
            <LiveElapsedLabel startedAt={ev.startedAt} active={isRunning} mode="duration" intervalMs={1000} />
          </span>
        ) : ev.durationMs !== undefined ? (
          <span className="otv-step-time">{formatDurationMs(ev.durationMs)}</span>
        ) : null}
        {hasDetail && (
          <span className="otv-step-chevron" aria-hidden="true">
            <RiArrowDownSLine size={13} />
          </span>
        )}
      </span>
    </>
  );

  return (
    <div
      className="otv-tool-row"
      data-open={isOpen || undefined}
      data-status={ev.waitingApproval ? 'waiting' : ev.status}
      data-waiting={ev.waitingApproval ? 'true' : undefined}
    >
      <div className="otv-tool-head">
        {hasDetail ? (
          <Button
            variant="plain"
            type="button"
            className="otv-tool-trigger"
            aria-expanded={isOpen}
            onClick={() => setExpanded((v) => !v)}
          >
            {headerContent}
          </Button>
        ) : (
          <div className="otv-tool-trigger" data-static="true">
            {headerContent}
          </div>
        )}

        {ev.nodeId && (
          <Button
            variant="plain"
            type="button"
            className="otv-locate-node-btn"
            onClick={() => requestFocusNode(ev.nodeId!)}
            title={isZh ? '在画布中定位该节点' : 'Locate node on canvas'}
          >
            <RiCrosshair2Line size={12} />
            <span>{isZh ? '定位' : 'Locate'}</span>
          </Button>
        )}
      </div>

      {ev.status === 'failed' && summary && summary !== ev.label && (
        <div className="otv-tool-failure">{summary}</div>
      )}
      {isOpen && (
        <div className="otv-tool-body">
          {ev.command && (
            <div className="otv-cmd-block">
              <span className="otv-cmd-prompt" aria-hidden="true">$</span>
              <code>{ev.command}</code>
            </div>
          )}
          {ev.files?.length ? (
            <div className="otv-step-detail-block">
              <span className="otv-step-detail-title">{isZh ? '相关文件' : 'Files'}</span>
              <div className="otv-step-files-inline">
                {ev.files.map((f) => (
                  <Button
                    variant="plain"
                    key={f.path}
                    type="button"
                    className="otv-md-file-chip"
                    onClick={() => openFilePreview(projectId, f.path, f.lineStart)}
                  >
                    <RiFileCodeLine size={11} />
                    <span>{f.path}</span>
                  </Button>
                ))}
              </div>
            </div>
          ) : null}
          {(ev.inputPreview || ev.outputPreview) && (
            <details className="otv-tool-raw-details">
              <summary className="otv-tool-raw-summary">
                <span>{isZh ? '查看技术详情' : 'View technical details'}</span>
                <RiArrowDownSLine size={12} />
              </summary>
              {ev.inputPreview && (
                <div className="otv-step-detail-block">
                  <span className="otv-step-detail-title">{isZh ? '输入参数' : 'Input'}</span>
                  <pre className="otv-step-detail-pre">{ev.inputPreview}</pre>
                </div>
              )}
              {ev.outputPreview && (
                <div className="otv-step-detail-block">
                  <span className="otv-step-detail-title">{isZh ? '输出结果' : 'Output'}</span>
                  <pre className="otv-step-detail-pre">{ev.outputPreview}</pre>
                </div>
              )}
            </details>
          )}
        </div>
      )}
    </div>
  );
});
ToolStepRow.displayName = 'ToolStepRow';

const PrepStepsGroupRow = React.memo<{
  messages: AgentMessage[];
  projectId: string;
  isZh: boolean;
}>(({ messages, projectId, isZh }) => {
  const [open, setOpen] = useState(false);
  const totalMs = messages.reduce((sum, item) => sum + (item.toolEvent?.durationMs ?? 0), 0);

  return (
    <div className="otv-prep-group" data-open={open || undefined}>
      <Button
        variant="plain"
        type="button"
        className="otv-tool-trigger otv-prep-group-trigger"
        aria-expanded={open}
        onClick={() => setOpen((prev) => !prev)}
      >
        <span className="otv-tool-status" data-status="completed" data-category="search">
          <RiBookOpenLine size={13} />
        </span>
        <span className="otv-tool-label">
          {isZh ? '已检查项目与画布上下文' : 'Reviewed project & canvas context'}
        </span>
        <span className="otv-tool-summary">
          {isZh ? `${messages.length} 项` : `${messages.length} checks`}
        </span>
        <span className="otv-step-trail">
          {totalMs >= 1000 && <span className="otv-step-time">{formatDurationMs(totalMs)}</span>}
          <span className="otv-step-chevron" aria-hidden="true">
            <RiArrowDownSLine size={13} />
          </span>
        </span>
      </Button>
      {open && (
        <div className="otv-prep-group-items">
          {messages.map((m) => (
            <ToolStepRow key={m.id} msg={m} projectId={projectId} isZh={isZh} />
          ))}
        </div>
      )}
    </div>
  );
});
PrepStepsGroupRow.displayName = 'PrepStepsGroupRow';

const WorkLogSection = React.memo<{
  turn: TimelineTurn;
  projectId: string;
  sessionState: AgentSession['state'];
  isActiveTurn: boolean;
  sending: boolean;
  hasPendingApproval: boolean;
  engineLabel?: string;
  activity?: AgentTurnActivity;
  isZh: boolean;
  onCopyText?: (text: string) => void;
}>(({
  turn,
  projectId,
  sessionState,
  isActiveTurn,
  sending,
  hasPendingApproval,
  engineLabel,
  activity,
  isZh,
  onCopyText,
}) => {
  const isTurnFinished = !isActiveTurn && !turn.hasRunning && turn.assistantItems.length > 0;
  const isRunning = (isActiveTurn && !hasPendingApproval) || turn.hasRunning;
  const shouldAutoExpand = !isTurnFinished;
  const [userToggled, setUserToggled] = useState<boolean | null>(null);
  const [mountStartedAt] = useState(() => Date.now());

  const effectiveActivity = isActiveTurn ? activity : undefined;
  const liveStart =
    effectiveActivity?.startedAt ??
    parseTimestampMs(turn.workItems[0]?.createdAt) ??
    parseTimestampMs(turn.userMessage?.createdAt) ??
    mountStartedAt;

  useEffect(() => {
    if (isTurnFinished) {
      setUserToggled(null);
    }
  }, [isTurnFinished]);

  const expanded = userToggled ?? shouldAutoExpand;
  const plan = isActiveTurn ? effectiveActivity?.plan ?? [] : [];
  const planTotal = plan.length;
  const planDone = plan.filter((item) => item.status === 'completed').length;

  const { groupedItems, healedCounts } = useMemo(() => {
    const entries = turn.timelineEntries;
    const failedCounts = new Map<string, number>();
    const skippedIds = new Set<string>();
    const healed = new Map<string, number>();

    for (let i = 0; i < entries.length; i += 1) {
      const ev = entries[i].toolEvent;
      if (!ev) continue;
      const key = ev.healKey || ev.tool;
      if (!key) continue;
      if (ev.status === 'failed') {
        failedCounts.set(key, (failedCounts.get(key) ?? 0) + 1);
      } else if (ev.status === 'completed' && (failedCounts.get(key) ?? 0) > 0) {
        healed.set(entries[i].id, failedCounts.get(key)!);
        for (let j = 0; j < i; j += 1) {
          const jev = entries[j].toolEvent;
          if (jev && (jev.healKey || jev.tool) === key && jev.status === 'failed') {
            skippedIds.add(entries[j].id);
          }
        }
        failedCounts.delete(key);
      }
    }

    const visible = entries.filter((e) => !skippedIds.has(e.id));
    type RenderGroup =
      | { kind: 'entry'; msg: AgentMessage }
      | { kind: 'prep'; id: string; messages: AgentMessage[] };

    const out: RenderGroup[] = [];
    let prepBuf: AgentMessage[] = [];
    const flushPrep = () => {
      if (!prepBuf.length) return;
      if (prepBuf.length >= 2) {
        out.push({ kind: 'prep', id: `prep:${prepBuf[0].id}`, messages: prepBuf });
      } else {
        out.push({ kind: 'entry', msg: prepBuf[0] });
      }
      prepBuf = [];
    };

    for (const entry of visible) {
      if (entry.role === 'tool' && isReadOnlyAgentTool(entry.toolEvent)) {
        prepBuf.push(entry);
      } else {
        flushPrep();
        out.push({ kind: 'entry', msg: entry });
      }
    }
    flushPrep();
    return { groupedItems: out, healedCounts: healed };
  }, [turn.timelineEntries]);

  const showInlineLive = isActiveTurn && !hasPendingApproval;
  if (!turn.timelineEntries.length && !planTotal && !isActiveTurn) return null;

  const toolCount = turn.workItems.filter((m) => m.role === 'tool').length;
  const stepCount = turn.workItems.length;
  const durationStr = formatDurationMs(turn.durationMs);

  const staticSummaryTitle = durationStr
    ? isZh
      ? `已完成 · 用时 ${durationStr}${stepCount > 0 ? ` · ${stepCount} 步` : ''}`
      : `Worked for ${durationStr}${stepCount > 0 ? ` · ${stepCount} steps` : ''}`
    : toolCount > 0
      ? isZh
        ? `执行过程 (${stepCount} 步)`
        : `Execution steps (${stepCount})`
      : isZh
        ? '思考与执行记录'
        : 'Thought process';

  const stepMeta =
    isActiveTurn && planTotal > 0
      ? isZh
        ? `${planDone}/${planTotal} 步`
        : `${planDone}/${planTotal} tasks`
      : '';

  const activeReasoningId =
    isActiveTurn && (!effectiveActivity || effectiveActivity.phase === 'thinking')
      ? [...turn.workItems].reverse().find((m) => m.role === 'reasoning')?.id
      : undefined;

  const hasActiveWorkItem = turn.workItems.some(
    (item) =>
      (item.role === 'tool' && item.toolEvent?.status === 'running') ||
      (item.role === 'reasoning' && (item.streaming || item.status === 'streaming')),
  );

  const livePhase = resolveLivePhaseMeta(
    sessionState,
    effectiveActivity,
    hasPendingApproval,
    sending,
    isZh,
    engineLabel,
  );

  return (
    <div
      className="otv-work-log"
      data-active={isActiveTurn || undefined}
      data-collapsed={!expanded || undefined}
    >
      <Button
        variant="plain"
        type="button"
        className="otv-work-summary-btn"
        aria-expanded={expanded}
        onClick={() => setUserToggled((prev) => !(prev ?? shouldAutoExpand))}
      >
        <span className="otv-work-summary-main">
          <span
            className={
              isRunning
                ? 'otv-work-summary-label otv-work-summary-timer'
                : 'otv-work-summary-label'
            }
          >
            {hasPendingApproval && isActiveTurn ? (
              <LiveElapsedLabel
                startedAt={liveStart}
                active={isActiveTurn}
                mode="working"
                prefix={isZh ? '等待确认步骤 · ' : 'Awaiting confirmation · '}
                intervalMs={1000}
              />
            ) : isRunning ? (
              <LiveElapsedLabel
                startedAt={liveStart}
                active={isRunning}
                mode="working"
                prefix={isZh ? '正在执行 · ' : 'Working for '}
                intervalMs={1000}
              />
            ) : (
              staticSummaryTitle
            )}
          </span>
          <span className="otv-work-chevron" data-open={expanded || undefined} aria-hidden="true">
            <RiArrowDownSLine size={13} />
          </span>
        </span>
        <span className="otv-work-summary-right">
          {hasPendingApproval && isActiveTurn && (
            <span className="otv-work-pill" data-tone="warning">
              {isZh ? '待确认' : 'Needs approval'}
            </span>
          )}
          {stepMeta && <span className="otv-work-summary-meta">{stepMeta}</span>}
          {!isRunning && !isTurnFinished && !hasPendingApproval && turn.hasFailure && (
            <span className="otv-work-pill" data-tone="danger">
              {isZh ? '需要关注' : 'Needs attention'}
            </span>
          )}
        </span>
      </Button>

      {expanded && (
        <div className="otv-work-items">
          {planTotal > 0 && <LivePlanCard plan={plan} isZh={isZh} />}

          {groupedItems.map((item) => {
            if (item.kind === 'prep') {
              return (
                <PrepStepsGroupRow
                  key={item.id}
                  messages={item.messages}
                  projectId={projectId}
                  isZh={isZh}
                />
              );
            }
            const m = item.msg;
            if (m.role === 'reasoning') {
              return (
                <ReasoningStepRow
                  key={m.id}
                  msg={m}
                  isStreaming={Boolean(
                    m.id === activeReasoningId && (m.streaming || m.status === 'streaming'),
                  )}
                  isZh={isZh}
                  onCopyText={onCopyText}
                />
              );
            }
            if (m.role === 'tool') {
              return (
                <ToolStepRow
                  key={m.id}
                  msg={m}
                  projectId={projectId}
                  isZh={isZh}
                  healedAttempts={healedCounts.get(m.id) ?? 0}
                />
              );
            }
            return (
              <ProgressNoteStepRow
                key={m.id}
                msg={m}
                projectId={projectId}
                isZh={isZh}
                onCopyText={onCopyText}
              />
            );
          })}

          {showInlineLive && !hasActiveWorkItem && (
            <div className="otv-live-reply-phase" role="status" aria-live="polite">
              <span className="otv-live-reply-icon" aria-hidden="true">
                {livePhase.icon === 'spin' ? (
                  <RiLoader4Line size={13} className="otv-spin" />
                ) : livePhase.icon === 'edit' ? (
                  <RiPencilLine size={13} />
                ) : livePhase.icon === 'shield' ? (
                  <RiShieldCheckLine size={13} />
                ) : (
                  <RiSparkling2Line size={13} />
                )}
              </span>
              <span className="otv-live-status-label otv-shimmer-text">{livePhase.text}</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
});
WorkLogSection.displayName = 'WorkLogSection';

function isLongUserQuery(text: string): boolean {
  const trimmed = text.trim();
  if (trimmed.length > 260) return true;
  return trimmed.split(/\r?\n/).length > 4;
}

const UserMessageBubble = React.memo<{
  msg: AgentMessage;
  projectId: string;
  isZh: boolean;
  onCopyText?: (text: string) => void;
}>(({ msg, projectId, isZh, onCopyText }) => {
  const openFilePreview = useAppStore((s) => s.openFilePreview);
  const isLong = useMemo(() => isLongUserQuery(msg.content || ''), [msg.content]);
  const lineCount = useMemo(() => (msg.content || '').trim().split(/\r?\n/).length, [msg.content]);
  const [expanded, setExpanded] = useState(false);
  const [copied, setCopied] = useState(false);
  const copiedTimerRef = useRef<number | null>(null);
  const mentions = msg.mentions ?? [];
  const attachments = msg.attachments ?? [];
  const attachmentItems = useMemo(
    () =>
      attachments.map((att) => ({
        id: att.relativePath,
        name: att.name,
        kind: att.kind,
        mimeType: att.mimeType,
        sizeBytes: att.sizeBytes,
        previewUrl: buildAssetUrl(projectId, att),
      })),
    [attachments, projectId],
  );
  const timeInfo = useMemo(() => formatShortMessageTime(msg.createdAt, isZh), [msg.createdAt, isZh]);
  const copyPayload = msg.content || '';
  const canCopy = copyPayload.trim().length > 0;

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) {
        window.clearTimeout(copiedTimerRef.current);
        copiedTimerRef.current = null;
      }
    };
  }, []);

  const handleCopy = () => {
    if (!canCopy) return;
    if (onCopyText) {
      onCopyText(copyPayload);
    } else {
      void navigator.clipboard?.writeText(copyPayload);
    }
    setCopied(true);
    if (copiedTimerRef.current !== null) {
      window.clearTimeout(copiedTimerRef.current);
    }
    copiedTimerRef.current = window.setTimeout(() => {
      copiedTimerRef.current = null;
      setCopied(false);
    }, 1400);
  };

  return (
    <div className="otv-user-bubble-wrap">
      <div
        className={`otv-user-bubble ${isLong ? 'otv-user-bubble-collapsible' : ''}`}
        data-expanded={expanded ? 'true' : undefined}
      >
        {mentions.length > 0 && (
          <div className="otv-user-mentions">
            {mentions.map((m) => (
              <span key={`${m.kind}:${m.id}`} className="otv-user-mention-tag">
                {m.kind === 'node' ? (
                  <RiFlowChart size={10} aria-hidden="true" />
                ) : m.kind === 'entity' ? (
                  <RiUserLine size={10} aria-hidden="true" />
                ) : m.kind === 'model' ? (
                  <RiBrainLine size={10} aria-hidden="true" />
                ) : m.kind === 'skill' ? (
                  <RiMagicLine size={10} aria-hidden="true" />
                ) : (
                  <FileKindIcon name={m.label || m.relativePath || m.value} size={10} />
                )}
                <span>{m.label}</span>
              </span>
            ))}
          </div>
        )}
        {attachmentItems.length > 0 && (
          <div className="otv-user-attachments">
            <ComposerAttachmentTray
              readOnly
              compact
              isZh={isZh}
              items={attachmentItems}
              onPreview={(item) => openFilePreview(projectId, item.id)}
            />
          </div>
        )}
        <div
          className="otv-user-text"
          data-clamped={isLong && !expanded ? 'true' : undefined}
        >
          {msg.content}
        </div>
        {isLong && (
          <Button
            variant="plain"
            type="button"
            className="otv-user-bubble-toggle"
            aria-expanded={expanded}
            onClick={() => setExpanded((v) => !v)}
          >
            <span>
              {expanded
                ? isZh
                  ? '收起'
                  : 'Collapse'
                : isZh
                  ? `展开完整内容 (${lineCount} 行)`
                  : `Show full prompt (${lineCount} lines)`}
            </span>
            <RiArrowDownSLine
              size={12}
              className={`otv-user-toggle-chevron ${expanded ? 'is-open' : ''}`}
            />
          </Button>
        )}
      </div>
      {(timeInfo || canCopy) && (
        <div className="otv-user-meta" data-copied={copied ? 'true' : undefined}>
          {timeInfo && (
            <time className="otv-user-time" title={timeInfo.full}>
              {timeInfo.short}
            </time>
          )}
          {canCopy && (
            <Button
              variant="plain"
              className="otv-icon-action otv-user-copy-btn"
              data-copied={copied ? 'true' : undefined}
              onClick={handleCopy}
              title={copied ? (isZh ? '已复制' : 'Copied') : isZh ? '复制问题' : 'Copy prompt'}
              aria-label={copied ? (isZh ? '已复制' : 'Copied') : isZh ? '复制问题' : 'Copy prompt'}
            >
              {copied ? <RiCheckLine size={12} /> : <RiFileCopyLine size={12} />}
            </Button>
          )}
        </div>
      )}
    </div>
  );
});
UserMessageBubble.displayName = 'UserMessageBubble';

function approvalKindIcon(kind: AgentApproval['kind']) {
  switch (kind) {
    case 'command':
      return <RiTerminalBoxLine size={15} />;
    case 'file':
      return <RiFileCodeLine size={15} />;
    case 'generation':
      return <RiSparkling2Line size={15} />;
    case 'canvas':
      return <RiStackLine size={15} />;
    default:
      return <RiShieldCheckLine size={15} />;
  }
}

export interface ApprovalCardProps {
  approval: AgentApproval;
  projectId: string;
  sessionId: string;
  isZh: boolean;
  queueIndex?: number;
  queueTotal?: number;
  sending?: boolean;
  onApprove?: (approvalId: string, decision: 'approve' | 'deny' | 'session', alwaysAllow?: boolean) => Promise<void> | void;
}

export const ApprovalCard = React.memo<ApprovalCardProps>(({
  approval,
  projectId,
  sessionId,
  isZh,
  queueIndex,
  queueTotal,
  sending = false,
  onApprove,
}) => {
  const copy = useAppStore((s) => getTranslations(s.locale).agentFeedback);
  const titles = copy.toolTitles;
  const localizedToolTitle =
    (approval.kind === 'tool' || approval.kind === 'file') &&
    approval.target &&
    Object.hasOwn(titles, approval.target)
      ? titles[approval.target as keyof typeof titles]
      : undefined;
  const paid = !approval.charge?.localOnly && mayUseCredits(approval.target);
  const approveAgentAction = useAppStore((s) => s.approveAgentAction);
  const [busy, setBusy] = useState(false);
  const [openedAt] = useState(Date.now);
  const elapsed = useLiveElapsedMs(openedAt, Boolean(approval.expiresAt));
  const seconds = Math.max(0, Math.ceil(((approval.expiresAt ?? 0) - openedAt - elapsed) / 1000));
  const display = useMemo(() => describeAgentApproval(approval, isZh), [approval, isZh]);

  useElementViewed(true, `approval_card:${approval.id}`, 'agent_card', 'approval_card', {
    work_id: projectId,
    chat_id: sessionId,
    option_value: approval.kind,
  });

  const act = async (decision: 'approve' | 'deny' | 'session', alwaysAllow = false) => {
    if (busy || sending) return;
    trackUiClick('agent_card', decision === 'deny' ? 'reject_tool' : 'approve_tool', {
      option_value: alwaysAllow ? 'always_allow' : decision,
      work_id: projectId,
      chat_id: sessionId,
    });
    setBusy(true);
    try {
      if (onApprove) {
        await onApprove(approval.id, decision, alwaysAllow);
      } else {
        await approveAgentAction(projectId, sessionId, approval.id, decision, alwaysAllow);
      }
    } finally {
      setBusy(false);
    }
  };

  const stepBadge =
    approval.stepIndex && approval.stepTotal && approval.stepTotal > 1
      ? isZh
        ? `步骤 ${approval.stepIndex} / ${approval.stepTotal}`
        : `Step ${approval.stepIndex} of ${approval.stepTotal}`
      : queueTotal && queueTotal > 1 && queueIndex !== undefined
        ? isZh
          ? `待确认 ${queueIndex + 1} / ${queueTotal}`
          : `Pending ${queueIndex + 1} of ${queueTotal}`
        : null;

  return (
    <section className="otv-approval-card" aria-label={display.heading}>
      <div className="otv-approval-head">
        <span className="otv-approval-icon" data-kind={approval.kind} aria-hidden="true">
          {approvalKindIcon(approval.kind)}
        </span>
        <div className="otv-approval-copy">
          <div className="otv-approval-title-row">
            <h4 className="otv-approval-title">{localizedToolTitle || display.heading}</h4>
            {stepBadge && <span className="otv-approval-step-badge">{stepBadge}</span>}
            {display.target && (
              <span className="otv-approval-target" title={display.target}>
                {display.target}
              </span>
            )}
          </div>
          {approval.expiresAt && (
            <strong role="timer" className="otv-approval-timer">
              {isZh ? `请在 ${seconds} 秒内确认，超时将不执行` : `Confirm within ${seconds}s or this action will be skipped`}
            </strong>
          )}
          {approval.charge?.changed && <strong className="otv-approval-charge">{copy.chargeChanged}</strong>}
          {paid && <strong className="otv-approval-charge">{approval.charge?.workspace
            ? copy.chargeWorkspace + approval.charge.workspace : copy.charge}</strong>}
          <p className="otv-approval-summary">
            {display.summary}
          </p>
        </div>
      </div>

      {approval.charge && (
        <pre className="otv-approval-pre">{approval.charge.settings ?? approval.detail}
          {approval.charge.videoAudio?.map(({ id, enabled }) =>
            '\n' + id + ' · ' + (enabled ? copy.audioEnabled : copy.audioDisabled))}
        </pre>
      )}
      {display.technicalDetail && (!approval.charge || approval.charge.settings) && (
        <details className="otv-approval-details">
          <summary className="otv-approval-details-toggle">
            <span>{isZh ? '查看技术详情' : 'View details'}</span>
            <RiArrowDownSLine size={13} />
          </summary>
          <pre className="otv-approval-pre">{display.technicalDetail}</pre>
        </details>
      )}

      <div className="otv-approval-actions">
        <Button
          variant="plain"
          type="button"
          className="otv-approval-btn"
          data-primary="true"
          disabled={busy || sending}
          loading={busy}
          onClick={() => void act('approve', false)}
        >
          <RiCheckLine size={14} />
          <span>{isZh ? '确认执行' : 'Approve'}</span>
        </Button>
        {!approval.charge && (
          <Button
            variant="plain"
            type="button"
            className="otv-approval-btn"
            disabled={busy || sending}
            onClick={() => void act('approve', true)}
          >
            <span>{isZh ? '本会话始终允许' : 'Always allow'}</span>
          </Button>
        )}
        <Button
          variant="plain"
          type="button"
          className="otv-approval-btn"
          data-quiet="true"
          disabled={busy || sending}
          onClick={() => void act('deny', false)}
        >
          <span>{isZh ? '拒绝' : 'Deny'}</span>
        </Button>
        {approval.target && (
          <Button variant="secondary" size="sm" type="button" disabled={busy} onClick={() => act('session')}>
            {paid ? copy.sessionCharge : copy.session}
          </Button>
        )}
      </div>
    </section>
  );
});
ApprovalCard.displayName = 'ApprovalCard';

const FEEDBACK_TAGS = {
  positive: {
    zh: ['结果准确', '工作流清晰', '步骤拆解好', '响应迅速'],
    en: ['Accurate', 'Clean workflow', 'Clear steps', 'Fast'],
  },
  negative: {
    zh: ['偏离要求', '节点参数有误', '回复过长', '缺少中间说明'],
    en: ['Off-target', 'Wrong parameters', 'Too verbose', 'Missing detail'],
  },
} as const;

const TurnFooter = React.memo<{
  projectId: string;
  sessionId: string;
  agentId: string;
  turn: TimelineTurn;
  message: AgentMessage;
  combinedText: string;
  existingFeedback?: NonNullable<AgentSession['turnFeedback']>[string];
  tokenTotal?: number;
  lastTurnDurationMs?: number;
  isLastTurn: boolean;
  engineLabel?: string;
  isZh: boolean;
  onCopyText?: (text: string) => void;
}>(({
  projectId,
  sessionId,
  agentId,
  turn,
  message,
  combinedText,
  existingFeedback,
  tokenTotal,
  lastTurnDurationMs,
  isLastTurn,
  engineLabel,
  isZh,
  onCopyText,
}) => {
  const rateAgentTurn = useAppStore((s) => s.rateAgentTurn);
  const [copied, setCopied] = useState(false);
  const [trayRating, setTrayRating] = useState<'positive' | 'negative' | null>(null);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [saving, setSaving] = useState(false);

  const handleCopy = () => {
    const payload = combinedText || message.content || '';
    if (onCopyText) {
      onCopyText(payload);
    } else {
      void navigator.clipboard?.writeText(payload);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  const handleThumb = (rating: 'positive' | 'negative') => {
    void rateAgentTurn(projectId, sessionId, message.id, { rating });
    if (trayRating === rating) {
      setTrayRating(null);
      return;
    }
    setTrayRating(rating);
    setSelectedTags(existingFeedback?.rating === rating ? existingFeedback.reasons ?? [] : []);
    setNote(existingFeedback?.rating === rating ? existingFeedback.note ?? '' : '');
  };

  const handleToggleTag = (tag: string) => {
    setSelectedTags((prev) =>
      prev.includes(tag) ? prev.filter((item) => item !== tag) : [...prev, tag],
    );
  };

  const handleSubmitFeedback = async () => {
    if (!trayRating || saving) return;
    setSaving(true);
    try {
      await rateAgentTurn(projectId, sessionId, message.id, {
        rating: trayRating,
        ...(selectedTags.length ? { reasons: selectedTags } : {}),
        ...(note.trim() ? { note: note.trim() } : {}),
      });
      setTrayRating(null);
    } finally {
      setSaving(false);
    }
  };

  const resolvedTokenTotal = isLastTurn ? tokenTotal : undefined;
  const durMs = turn.durationMs ?? (isLastTurn ? lastTurnDurationMs : undefined);
  const metaParts = [
    engineLabel || agentId,
    turn.workItems.length > 0
      ? isZh
        ? `${turn.workItems.length} 步`
        : `${turn.workItems.length} steps`
      : '',
    durMs ? formatDurationMs(durMs) : '',
    resolvedTokenTotal ? `${formatTokens(resolvedTokenTotal)} tokens` : '',
  ].filter(Boolean);

  const tags = trayRating ? FEEDBACK_TAGS[trayRating][isZh ? 'zh' : 'en'] : [];
  const canSubmit = Boolean(!saving && (selectedTags.length > 0 || note.trim().length > 0));

  return (
    <div className="otv-turn-footer-wrap">
      <div className="otv-turn-footer">
        <div className="otv-turn-footer-meta">{metaParts.join(' · ')}</div>
        <div className="otv-turn-footer-actions" role="group" aria-label={isZh ? '回复操作' : 'Response actions'}>
          <Button
            variant="plain"
            className="otv-icon-action"
            onClick={handleCopy}
            title={isZh ? '复制回答' : 'Copy response'}
            aria-label={isZh ? '复制回答' : 'Copy response'}
          >
            {copied ? <RiCheckLine size={12} /> : <RiFileCopyLine size={12} />}
          </Button>
          <Button
            variant="plain"
            className={`otv-icon-action ${existingFeedback?.rating === 'positive' ? 'is-positive' : ''}`}
            onClick={() => handleThumb('positive')}
            title={isZh ? '有帮助' : 'Helpful'}
            aria-label={isZh ? '有帮助' : 'Helpful'}
            aria-pressed={existingFeedback?.rating === 'positive'}
          >
            <RiThumbUpLine size={12} />
          </Button>
          <Button
            variant="plain"
            className={`otv-icon-action ${existingFeedback?.rating === 'negative' ? 'is-negative' : ''}`}
            onClick={() => handleThumb('negative')}
            title={isZh ? '需改进' : 'Needs improvement'}
            aria-label={isZh ? '需改进' : 'Needs improvement'}
            aria-pressed={existingFeedback?.rating === 'negative'}
          >
            <RiThumbDownLine size={12} />
          </Button>
        </div>
      </div>

      {trayRating && (
        <div
          className="otv-turn-feedback-card"
          data-rating={trayRating}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation();
              setTrayRating(null);
            }
          }}
        >
          <div className="otv-turn-feedback-head">
            <span className="otv-turn-feedback-title">
              {trayRating === 'positive'
                ? isZh
                  ? '哪些地方做得不错？'
                  : 'What worked well?'
                : isZh
                  ? '哪里可以做得更好？'
                  : 'What could be better?'}
            </span>
            <Button
              variant="plain"
              className="otv-turn-feedback-close"
              aria-label={isZh ? '关闭' : 'Close'}
              onClick={() => setTrayRating(null)}
            >
              <RiCloseLine size={13} />
            </Button>
          </div>
          <div className="otv-feedback-tags">
            {tags.map((tag) => {
              const selected = selectedTags.includes(tag);
              return (
                <Button
                  key={tag}
                  variant="plain"
                  type="button"
                  className="otv-feedback-tag"
                  data-selected={selected ? 'true' : undefined}
                  aria-pressed={selected}
                  onClick={() => handleToggleTag(tag)}
                >
                  {tag}
                </Button>
              );
            })}
          </div>
          <div className="otv-feedback-input-row">
            <Input
              size="small"
              type="text"
              className="otv-feedback-note-input"
              value={note}
              maxLength={400}
              placeholder={isZh ? '补充说明（可选）…' : 'Add a note (optional)…'}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.nativeEvent.isComposing && canSubmit) {
                  e.preventDefault();
                  void handleSubmitFeedback();
                }
              }}
            />
            <Button
              variant="plain"
              type="button"
              className="otv-feedback-submit-btn"
              disabled={!canSubmit}
              onClick={() => void handleSubmitFeedback()}
            >
              {saving ? (isZh ? '保存中…' : 'Saving…') : isZh ? '提交' : 'Submit'}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
});
TurnFooter.displayName = 'TurnFooter';

function areMessageListsEqual(a: AgentMessage[], b: AgentMessage[]): boolean {
  if (a === b) return true;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function areTurnsEqual(a: TimelineTurn, b: TimelineTurn): boolean {
  if (a === b) return true;
  return (
    a.id === b.id &&
    a.userMessage === b.userMessage &&
    a.hasRunning === b.hasRunning &&
    a.hasStreamingChoiceCard === b.hasStreamingChoiceCard &&
    a.hasFailure === b.hasFailure &&
    a.durationMs === b.durationMs &&
    a.changedFiles.length === b.changedFiles.length &&
    areMessageListsEqual(a.timelineEntries, b.timelineEntries) &&
    areMessageListsEqual(a.assistantItems, b.assistantItems) &&
    areMessageListsEqual(a.workItems, b.workItems)
  );
}

interface TimelineTurnBlockProps {
  turn: TimelineTurn;
  projectId: string;
  sessionId: string;
  agentId: string;
  sessionState: AgentSession['state'];
  isLastTurn: boolean;
  isActiveTurn: boolean;
  isSessionActive: boolean;
  sending: boolean;
  hasPendingApproval: boolean;
  engineLabel?: string;
  activity?: AgentTurnActivity;
  tokenTotal?: number;
  lastTurnDurationMs?: number;
  existingFeedback?: NonNullable<AgentSession['turnFeedback']>[string];
  isZh: boolean;
  onChoiceSubmit: ExecutionTimelineProps['onChoiceSubmit'];
  onChoiceCardDraftChange?: ExecutionTimelineProps['onChoiceCardDraftChange'];
  onCopyText: (text: string) => void;
}

const TimelineTurnBlock = React.memo<TimelineTurnBlockProps>(
  ({
    turn,
    projectId,
    sessionId,
    agentId,
    sessionState,
    isLastTurn,
    isActiveTurn,
    isSessionActive,
    sending,
    hasPendingApproval,
    engineLabel,
    activity,
    tokenTotal,
    lastTurnDurationMs,
    existingFeedback,
    isZh,
    onChoiceSubmit,
    onChoiceCardDraftChange,
    onCopyText,
  }) => {
    const combinedAssistantText = useMemo(
      () =>
        turn.assistantItems
          .map((m) => stripStreamingChoiceCardFence(m.content || ''))
          .filter(Boolean)
          .join('\n\n'),
      [turn.assistantItems],
    );
    const primaryAssistant = turn.assistantItems[turn.assistantItems.length - 1];

    return (
      <div className="otv-turn-block" data-active={isActiveTurn || undefined}>
        {turn.userMessage && (
          <UserMessageBubble
            msg={turn.userMessage}
            projectId={projectId}
            isZh={isZh}
            onCopyText={onCopyText}
          />
        )}

        <WorkLogSection
          turn={turn}
          projectId={projectId}
          sessionState={sessionState}
          isActiveTurn={isActiveTurn}
          sending={sending}
          hasPendingApproval={isActiveTurn && hasPendingApproval}
          engineLabel={engineLabel}
          activity={isActiveTurn ? activity : undefined}
          isZh={isZh}
          onCopyText={onCopyText}
        />

        {turn.assistantItems.map((assistant) => {
          const declinedCopy = getTranslations(isZh ? 'zh-CN' : 'en-US').agentFeedback.declined;
          const cleanedText = assistant.actionBlockReason
            ? actionBlockMessage(assistant.actionBlockReason, isZh)
            : assistant.approvalDeclined ? declinedCopy : stripStreamingChoiceCardFence(assistant.content || '');
          return (
            <div key={assistant.id} className="otv-assistant-turn otv-msg-assistant">
              {cleanedText.trim() && (
                <SimpleMarkdown
                  text={cleanedText}
                  projectId={projectId}
                  collapsibleCodeBlocks
                  isZh={isZh}
                  onCopyCode={onCopyText}
                />
              )}
              {assistant.choiceCard && (
                <ChoiceCard
                  card={assistant.choiceCard}
                  chatId={sessionId}
                  turnId={turn.id}
                  isLatestTurn={isLastTurn}
                  submittedResponse={assistant.choiceCardResponse}
                  disabled={isSessionActive || hasPendingApproval}
                  isZh={isZh}
                  onSubmit={onChoiceSubmit}
                  onDraftChange={isLastTurn ? onChoiceCardDraftChange : undefined}
                />
              )}
            </div>
          );
        })}

        {isActiveTurn &&
          turn.hasStreamingChoiceCard &&
          !turn.assistantItems.some((m) => Boolean(m.choiceCard)) && (
            <div
              className="otv-choice-streaming"
              data-choice-card-streaming="true"
              role="status"
              aria-live="polite"
            >
              <RiSparkling2Line size={14} className="otv-choice-streaming-icon" aria-hidden="true" />
              <span>{isZh ? '正在整理确认选项…' : 'Preparing direction choices…'}</span>
            </div>
          )}

        {!isActiveTurn && turn.changedFiles.length > 0 && (
          <ChangedFilesTree files={turn.changedFiles} projectId={projectId} isZh={isZh} />
        )}

        {!isActiveTurn && primaryAssistant && !primaryAssistant.streaming && (
          <TurnFooter
            projectId={projectId}
            sessionId={sessionId}
            agentId={agentId}
            turn={turn}
            message={primaryAssistant}
            combinedText={combinedAssistantText}
            existingFeedback={existingFeedback}
            tokenTotal={tokenTotal}
            lastTurnDurationMs={lastTurnDurationMs}
            isLastTurn={isLastTurn}
            engineLabel={engineLabel}
            isZh={isZh}
            onCopyText={onCopyText}
          />
        )}
      </div>
    );
  },
  (prev, next) => {
    if (
      prev.projectId !== next.projectId ||
      prev.sessionId !== next.sessionId ||
      prev.agentId !== next.agentId ||
      prev.isLastTurn !== next.isLastTurn ||
      prev.isActiveTurn !== next.isActiveTurn ||
      prev.isSessionActive !== next.isSessionActive ||
      prev.hasPendingApproval !== next.hasPendingApproval ||
      prev.engineLabel !== next.engineLabel ||
      prev.existingFeedback !== next.existingFeedback ||
      prev.isZh !== next.isZh ||
      prev.onChoiceSubmit !== next.onChoiceSubmit ||
      prev.onChoiceCardDraftChange !== next.onChoiceCardDraftChange ||
      prev.onCopyText !== next.onCopyText
    ) {
      return false;
    }
    if (next.isActiveTurn) {
      if (
        prev.sessionState !== next.sessionState ||
        prev.sending !== next.sending ||
        prev.activity !== next.activity
      ) {
        return false;
      }
    }
    if (next.isLastTurn) {
      if (
        prev.tokenTotal !== next.tokenTotal ||
        prev.lastTurnDurationMs !== next.lastTurnDurationMs
      ) {
        return false;
      }
    }
    return areTurnsEqual(prev.turn, next.turn);
  },
);
TimelineTurnBlock.displayName = 'TimelineTurnBlock';

function CodexLoginNotice({ isZh, onCopy }: { isZh: boolean; onCopy: (value: string) => void }) {
  const inspect = useAppStore(s => s.inspectLocalAgent);
  const [status, setStatus] = useState<'idle' | 'checking' | 'ready' | 'missing' | 'unknown'>('idle');
  const check = async () => {
    setStatus('checking');
    const info = await inspect('codex');
    setStatus(info?.auth === 'ready' ? 'ready' : info?.auth === 'missing' ? 'missing' : 'unknown');
  };
  const ready = status === 'ready';
  return (
    <div className="otv-recovery-card is-auth" role="status">
      <div className="otv-recovery-icon" aria-hidden="true">{ready ? <RiCheckLine size={16} /> : <RiLockLine size={16} />}</div>
      <div className="otv-recovery-copy">
        <strong className="otv-recovery-title otv-recovery-header">
          {ready ? (isZh ? 'Codex 已登录' : 'Signed in to Codex')
            : status === 'unknown' ? (isZh ? '暂时无法检查 Codex' : 'Unable to check Codex')
              : (isZh ? 'Codex 需要登录' : 'Sign in to Codex')}
        </strong>
        <p className="otv-recovery-msg">
          {ready ? (isZh ? '原消息未重发。请核对后手动继续。' : 'Nothing was resent. Review your message before continuing.')
            : (isZh ? '请在终端完成登录后重新检查。手动画布仍可使用。' : 'Sign in from a terminal, then check again. You can still edit the canvas.')}
        </p>
        {!ready && <>
          <div className="otv-recovery-command">
            <code>codex login</code>
            <Button variant="plain" className="otv-icon-action"
              aria-label={isZh ? '复制登录命令' : 'Copy command'} onClick={() => onCopy('codex login')}><RiFileCopyLine size={12} /></Button>
          </div>
          <div className="otv-recovery-actions">
            <Button type="button" variant="plain" className="otv-recovery-btn"
              disabled={status === 'checking'} onClick={() => void check()}>
              <RiRefreshLine size={13} />
              {status === 'checking' ? (isZh ? '正在检查…' : 'Checking…') : (isZh ? '重新检查 Codex' : 'Check Codex again')}
            </Button>
          </div>
        </>}
      </div>
    </div>
  );
}

export const ExecutionTimeline = React.memo<ExecutionTimelineProps>(({
  session,
  isZh,
  sending = false,
  hideApprovals = false,
  engineLabel,
  authRecovery,
  onChoiceSubmit,
  onChoiceCardDraftChange,
  onContinueTurn,
  onApprove,
  onSwitchAgent,
  onSignInAgent,
  onCopyText,
}) => {
  const isSessionActive =
    session.state === 'running' || session.state === 'waiting' || sending;
  const hasPendingApproval = (session.approvals?.length ?? 0) > 0;
  const copy = useAppStore((s) => getTranslations(s.locale).agentFeedback);
  const pushToast = useAppStore((s) => s.pushToast);
  const [undoing, setUndoing] = useState(false);

  const turns = useMemo(
    () => groupMessagesIntoTurns(session, isSessionActive),
    [session, isSessionActive],
  );

  const lastTurn = turns[turns.length - 1];
  const showInterruptedCard =
    !isSessionActive &&
    !session.error &&
    (session.state === 'cancelled' ||
      (session.state === 'idle' &&
        Boolean(lastTurn) &&
        lastTurn.workItems.length > 0 &&
        lastTurn.assistantItems.length === 0));

  const copyWithFallback = useCallback(
    (text: string) => {
      if (onCopyText) {
        onCopyText(text);
      } else {
        void navigator.clipboard?.writeText(text);
      }
    },
    [onCopyText],
  );

  const formattedError = useMemo(
    () => (session.error ? formatConsumerAgentError(session.error, isZh) : null),
    [session.error, isZh],
  );

  return (
    <div className="otv-timeline">
      {turns.map((turn, turnIdx) => {
        const isLastTurn = turnIdx === turns.length - 1;
        const isActiveTurn = isSessionActive && isLastTurn;
        const primaryAssistant = turn.assistantItems[turn.assistantItems.length - 1];
        const existingFeedback = primaryAssistant
          ? session.turnFeedback?.[primaryAssistant.id]
          : undefined;

        return (
          <TimelineTurnBlock
            key={turn.id}
            turn={turn}
            projectId={session.projectId}
            sessionId={session.id}
            agentId={session.agentId}
            sessionState={session.state}
            isLastTurn={isLastTurn}
            isActiveTurn={isActiveTurn}
            isSessionActive={isSessionActive}
            sending={sending}
            hasPendingApproval={hasPendingApproval}
            engineLabel={engineLabel}
            activity={isActiveTurn ? session.turnActivity : undefined}
            tokenTotal={isLastTurn ? session.lastTurnUsage?.totalTokens : undefined}
            lastTurnDurationMs={isLastTurn ? session.lastTurnDurationMs : undefined}
            existingFeedback={existingFeedback}
            isZh={isZh}
            onChoiceSubmit={onChoiceSubmit}
            onChoiceCardDraftChange={onChoiceCardDraftChange}
            onCopyText={copyWithFallback}
          />
        );
      })}

      {session.canUndoDeletion && !session.turnActivity && (
        <Button
          variant="secondary"
          size="sm"
          type="button"
          disabled={undoing}
          onClick={async () => {
            setUndoing(true);
            try {
              await api.undoAgentDeletion(session.projectId, session.id);
            } catch {
              pushToast(copy.undoFailed, 'error');
            } finally {
              setUndoing(false);
            }
          }}
        >
          {copy.undo}
        </Button>
      )}

      {/* Inline fallback approvals when not docked above composer */}
      {!hideApprovals &&
        session.approvals?.map((apr, idx) => (
          <ApprovalCard
            key={apr.id}
            approval={apr}
            projectId={session.projectId}
            sessionId={session.id}
            isZh={isZh}
            queueIndex={idx}
            queueTotal={session.approvals?.length}
            sending={sending}
            onApprove={onApprove}
          />
        ))}

      {/* A blocked follow-up hasn't started. Continuing would replay the preceding task. */}
      {session.errorCode === 'QUEUE_BLOCKED' && (
        <div className="otv-recovery-card is-failed" role="alert">
          <div className="otv-recovery-header">
            <RiAlertLine size={14} />
            <span>{isZh ? '排队消息未发送' : 'Queued message not sent'}</span>
          </div>
          <div className="otv-recovery-msg">
            {isZh ? session.error : 'Your message is still queued. Check the canvas, targets and settings before sending again.'}
          </div>
        </div>
      )}

      {/* Structured turnError (billing / auth / aborted / etc.) */}
      {session.errorCode !== 'QUEUE_BLOCKED' &&
        (session.state === 'failed' || session.state === 'cancelled') &&
        session.turnError && (
        <div className={`otv-recovery-card is-${session.state}`} role="alert">
          <div className="otv-recovery-icon" aria-hidden="true">
            <RiAlertLine size={16} />
          </div>
          <div className="otv-recovery-copy">
            <strong className="otv-recovery-title otv-recovery-header">
              {session.turnError.code === 'insufficient_balance'
                ? copy.balanceTitle
                : session.turnError.code === 'tier_limit_exceeded'
                  ? copy.tierTitle
                  : session.turnError.code === 'not_signed_in'
                    ? copy.authTitle
                    : isZh
                      ? '执行遇到错误'
                      : 'Turn Failed'}
            </strong>
            <div className="otv-recovery-msg">
              <AgentErrorNotice error={session.turnError} />
            </div>
            <div className="otv-recovery-actions">
              <Button
                variant="plain"
                type="button"
                className="otv-recovery-btn"
                disabled={isSessionActive}
                onClick={() =>
                  onContinueTurn(isZh ? '继续完成刚才的任务' : 'Continue from where you stopped')
                }
              >
                <RiRefreshLine size={13} />
                <span>{isZh ? '重新尝试' : 'Retry'}</span>
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Auth recovery card */}
      {!session.turnError && session.error && session.errorCode === 'AUTH_ERROR' && (session.agentId === 'codex' ? (
        <CodexLoginNotice onCopy={copyWithFallback} key={session.id + session.updatedAt} isZh={isZh} />
      ) : (
        <div className="otv-recovery-card is-auth" role="alert">
          <div className="otv-recovery-icon" aria-hidden="true">
            <RiLockLine size={16} />
          </div>
          <div className="otv-recovery-copy">
            <strong className="otv-recovery-title otv-recovery-header">
              {isZh
                ? `${authRecovery?.agentLabel || engineLabel || session.agentId} 尚未登录或凭证已失效`
                : `${authRecovery?.agentLabel || engineLabel || session.agentId} is not signed in`}
            </strong>
            <p className="otv-recovery-msg" title={session.error}>
              {isZh
                ? '完成登录后即可重试，也可以一键切换至其他已就绪的 Agent 继续。'
                : 'Sign in and retry, or switch to another ready Agent to continue.'}
            </p>
            {authRecovery?.loginCommand && (
              <div className="otv-recovery-command">
                <code>{authRecovery.loginCommand}</code>
                <Button
                  variant="plain"
                  className="otv-icon-action"
                  aria-label={isZh ? '复制登录命令' : 'Copy command'}
                  title={isZh ? '复制登录命令' : 'Copy command'}
                  onClick={() => copyWithFallback(authRecovery.loginCommand!)}
                >
                  <RiFileCopyLine size={12} />
                </Button>
              </div>
            )}
            <div className="otv-recovery-actions">
              {onSignInAgent && (
                <Button
                  variant="plain"
                  type="button"
                  className="otv-recovery-btn"
                  data-primary="true"
                  onClick={onSignInAgent}
                >
                  <RiTerminalBoxLine size={13} />
                  <span>{isZh ? '去设置登录' : 'Open sign-in settings'}</span>
                </Button>
              )}
              <Button
                variant="plain"
                type="button"
                className="otv-recovery-btn"
                disabled={isSessionActive}
                onClick={() =>
                  onContinueTurn(isZh ? '继续完成刚才的任务' : 'Continue from where you stopped')
                }
              >
                <RiRefreshLine size={13} />
                <span>{isZh ? '重试' : 'Retry'}</span>
              </Button>
              {onSwitchAgent &&
                authRecovery?.alternatives.slice(0, 3).map((alt) => (
                  <Button
                    key={alt.id}
                    variant="plain"
                    type="button"
                    className="otv-recovery-btn"
                    disabled={isSessionActive}
                    onClick={() => onSwitchAgent(alt.id)}
                  >
                    <RiRepeatLine size={13} />
                    <span>{isZh ? `改用 ${alt.label}` : `Use ${alt.label}`}</span>
                  </Button>
                ))}
            </div>
          </div>
        </div>
      ))}

      {/* General failure / timeout recovery card */}
      {!session.turnError && session.error && session.errorCode !== 'AUTH_ERROR' && formattedError && (
        <div
          className={`otv-recovery-card is-${session.state === 'cancelled' ? 'cancelled' : 'failed'}`}
          role="alert"
        >
          <div className="otv-recovery-icon" aria-hidden="true">
            {session.errorCode === 'TIMEOUT' ? <RiTimeLine size={16} /> : <RiAlertLine size={16} />}
          </div>
          <div className="otv-recovery-copy">
            <strong className="otv-recovery-title otv-recovery-header">
              {session.errorCode === 'TIMEOUT'
                ? isZh
                  ? '本轮执行超时，可无缝继续'
                  : 'Turn timed out — ready to resume'
                : session.state === 'cancelled'
                  ? isZh
                    ? '已暂停执行'
                    : 'Stopped before finishing'
                  : isZh
                    ? '执行遇到问题'
                    : 'Conversation paused'}
            </strong>
            <div className="otv-recovery-msg" title={formattedError.detail}>
              {session.state === 'failed' && session.billing
                ? <BillingNotice billing={session.billing} zh={isZh} />
                : formattedError.summary}
            </div>
            <div className="otv-recovery-actions">
              <Button
                variant="plain"
                type="button"
                className="otv-recovery-btn"
                data-primary="true"
                disabled={isSessionActive}
                onClick={() =>
                  onContinueTurn(isZh ? '继续完成刚才的任务' : 'Continue from where you stopped')
                }
              >
                <RiPlayLine size={13} />
                <span>{isZh ? '继续执行' : 'Continue'}</span>
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Interrupted without explicit error */}
      {showInterruptedCard && (
        <div className="otv-recovery-card is-cancelled" role="status">
          <div className="otv-recovery-icon" aria-hidden="true">
            <RiPauseLine size={16} />
          </div>
          <div className="otv-recovery-copy">
            <strong className="otv-recovery-title otv-recovery-header">
              {session.state === 'cancelled'
                ? isZh
                  ? '已完成前序步骤并暂停'
                  : 'Stopped before finishing'
                : isZh
                  ? '尚未生成最终回复'
                  : 'No final response yet'}
            </strong>
            <p className="otv-recovery-msg">
              {isZh
                ? '可从暂停处继续执行，或在下方发送新的补充指令。'
                : 'Resume from where it stopped, or send a new instruction below.'}
            </p>
            <div className="otv-recovery-actions">
              <Button
                variant="plain"
                type="button"
                className="otv-recovery-btn"
                data-primary="true"
                disabled={isSessionActive}
                onClick={() =>
                  onContinueTurn(isZh ? '继续完成刚才的任务' : 'Continue from where you stopped')
                }
              >
                <RiPlayLine size={13} />
                <span>{isZh ? '继续执行' : 'Continue'}</span>
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
ExecutionTimeline.displayName = 'ExecutionTimeline';

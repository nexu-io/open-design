import { useCallback, useEffect, useRef, type Dispatch, type MutableRefObject, type RefObject, type SetStateAction } from 'react';
import { recordPerformanceMetric } from '../../../../packages/observability/browser';
import type {
  PersonalAgentActionButton,
  PersonalAgentBriefFeedback,
  PersonalAgentBriefItem,
  PersonalAgentCompactResult,
  PersonalAgentExportResult,
  PersonalAgentHistoryHit,
  PersonalAgentMemoryScope,
  PersonalAgentMessage,
  PersonalAgentMessageReplyRef,
  PersonalAgentMessagesAroundResult,
  PersonalAgentMessagesPage,
  PersonalAgentScheduleCreateInput,
  PersonalAgentSchedulePatchInput,
  PersonalAgentSessionAction,
  PersonalAgentStateSnapshot,
  PersonalAgentTurnResponse,
} from '../../../../shared/personal-agent';
import type { CloudApiError } from '../gatewayClient';
import { newCampaignEntryId } from '../campaignAttribution';
import { isUpstreamServiceAuthError } from '../authRecoveryStore';
import { trackV2ElementClicked } from '../trackingV2';
import type { DrawerTab } from './PersonalAgentDrawer';
import {
  copyTextToClipboard,
  navigateInternal,
  normalizeSnapshot,
  type AttachedTarget,
} from './personalAgentHelpers';

type OdiRequestFn = <T>(
  path: string,
  method: string,
  body?: unknown,
  options?: { suppressAuthRecovery?: boolean; timeoutMs?: number; signal?: AbortSignal },
) => Promise<T>;

type UsePersonalAgentActionsArgs = {
  odiRequest: OdiRequestFn;
  applySnapshot: (
    raw: PersonalAgentStateSnapshot,
    options?: { forceRefresh?: boolean; touchedChatId?: string },
  ) => PersonalAgentStateSnapshot;
  t: (key: string, params?: Record<string, string | number>) => string;
  showToast: (message: string, tone?: 'info' | 'error') => void;
  onAuthRequired?: () => void;
  state: PersonalAgentStateSnapshot | null;
  setState: Dispatch<SetStateAction<PersonalAgentStateSnapshot | null>>;
  nameDraft: string;
  setNameDraft: Dispatch<SetStateAction<string>>;
  setDrawerOpen: Dispatch<SetStateAction<boolean>>;
  openDrawerTo: (tab: DrawerTab) => void;
  composerText: string;
  setComposerText: Dispatch<SetStateAction<string>>;
  setCursorPos: Dispatch<SetStateAction<number>>;
  setPaletteDismissed: Dispatch<SetStateAction<boolean>>;
  attachedTarget: AttachedTarget | null;
  setAttachedTarget: Dispatch<SetStateAction<AttachedTarget | null>>;
  replyTarget: PersonalAgentMessageReplyRef | null;
  setReplyTarget: Dispatch<SetStateAction<PersonalAgentMessageReplyRef | null>>;
  sending: boolean;
  setSending: Dispatch<SetStateAction<boolean>>;
  setBillingNotice: Dispatch<SetStateAction<TurnBillingNotice | null>>;
  setPendingUserText: Dispatch<SetStateAction<string | null>>;
  setPendingReplyTo: Dispatch<SetStateAction<PersonalAgentMessageReplyRef | null>>;
  setPendingBaselineCount: Dispatch<SetStateAction<number>>;
  setError: Dispatch<SetStateAction<string | null>>;
  setReaction: Dispatch<SetStateAction<{ mood: 'happy' | 'concerned' } | null>>;
  setBusySessionId: Dispatch<SetStateAction<string | null>>;
  setCopiedMsgId: Dispatch<SetStateAction<string | null>>;
  setSavedMsgId: Dispatch<SetStateAction<string | null>>;
  setHighlightedMsgId: Dispatch<SetStateAction<string | null>>;
  archivedPrefix: PersonalAgentMessage[];
  setArchivedPrefix: Dispatch<SetStateAction<PersonalAgentMessage[]>>;
  setArchivedHasMore: Dispatch<SetStateAction<boolean | null>>;
  loadingOlder: boolean;
  setLoadingOlder: Dispatch<SetStateAction<boolean>>;
  compacting: boolean;
  setCompacting: Dispatch<SetStateAction<boolean>>;
  setScheduleComposerOpen: Dispatch<SetStateAction<boolean>>;
  streamRef: RefObject<HTMLDivElement | null>;
  composerRef: RefObject<HTMLTextAreaElement | null>;
  sendingRef: MutableRefObject<boolean>;
  sendEpochRef: MutableRefObject<number>;
  skipNextAutoScrollRef: MutableRefObject<boolean>;
  handleManageChannels: () => void;
};

export type TurnBillingNotice = { kind: 'balance'; entryId: string; hasDraft: boolean } | { kind: 'daily' };

function turnBillingNotice(err: unknown, hasDraft: boolean): TurnBillingNotice | null {
  const error = err as CloudApiError | null;
  if (!error || error.status === 401 || (error.status ?? 0) >= 500) return null;
  // Odi wraps both a depleted balance and a daily limit in QUOTA_EXCEEDED.
  const reason = error.details?.errorCode ?? error.errorCode ?? error.code;
  const billingCode = error.details?.billingCode;
  if (reason === 'BILLING_DAILY_LIMIT_EXCEEDED' || billingCode === 'usage_limit_exceeded') {
    return { kind: 'daily' };
  }
  if (reason === 'BILLING_INSUFFICIENT_CREDITS' || billingCode === 'insufficient_balance'
    || reason === 'insufficient_balance' || (error.status === 402 && error.code === 'QUOTA_EXCEEDED')) {
    return { kind: 'balance', entryId: newCampaignEntryId(), hasDraft };
  }
  return null;
}

export function usePersonalAgentActions({
  odiRequest,
  applySnapshot,
  t,
  showToast,
  onAuthRequired,
  state,
  setState,
  nameDraft,
  setNameDraft,
  setDrawerOpen,
  openDrawerTo,
  composerText,
  setComposerText,
  setCursorPos,
  setPaletteDismissed,
  attachedTarget,
  setAttachedTarget,
  replyTarget,
  setReplyTarget,
  sending,
  setSending,
  setBillingNotice,
  setPendingUserText,
  setPendingReplyTo,
  setPendingBaselineCount,
  setError,
  setReaction,
  setBusySessionId,
  setCopiedMsgId,
  setSavedMsgId,
  setHighlightedMsgId,
  archivedPrefix,
  setArchivedPrefix,
  setArchivedHasMore,
  loadingOlder,
  setLoadingOlder,
  compacting,
  setCompacting,
  setScheduleComposerOpen,
  streamRef,
  composerRef,
  sendingRef,
  sendEpochRef,
  skipNextAutoScrollRef,
  handleManageChannels,
}: UsePersonalAgentActionsArgs) {
  const copiedTimerRef = useRef<number | null>(null);
  const savedTimerRef = useRef<number | null>(null);
  const highlightTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
    };
  }, []);

  const handleRenameCommit = async () => {
    if (!state) return;
    const trimmed = nameDraft.trim();
    if (!trimmed || trimmed === state.profile.name) {
      setNameDraft(state.profile.name);
      return;
    }
    try {
      const next = await odiRequest<PersonalAgentStateSnapshot>('personal-agent/profile', 'PATCH', {
        name: trimmed,
      });
      const normalized = normalizeSnapshot(next, t);
      setState(normalized);
      setNameDraft(normalized.profile.name);
      showToast(t('Name updated'), 'info');
    } catch (err) {
      setNameDraft(state.profile.name);
      showToast(err instanceof Error ? err.message : t('Could not update name.'), 'error');
    }
  };

  const handleToggleProactivePush = async (proactivePushEnabled: boolean) => {
    try {
      const patch: { proactivePushEnabled: boolean; paused?: boolean } = { proactivePushEnabled };
      if (proactivePushEnabled && state?.profile.paused) {
        patch.paused = false;
      }
      const next = await odiRequest<PersonalAgentStateSnapshot>('personal-agent/profile', 'PATCH', patch);
      setState(normalizeSnapshot(next, t));
    } catch (err) {
      setReaction({ mood: 'concerned' });
      showToast(err instanceof Error ? err.message : t('Session action failed.'), 'error');
    }
  };

  const handleResumePaused = async () => {
    try {
      const next = await odiRequest<PersonalAgentStateSnapshot>('personal-agent/profile', 'PATCH', {
        paused: false,
      });
      setState(normalizeSnapshot(next, t));
    } catch (err) {
      setReaction({ mood: 'concerned' });
      showToast(err instanceof Error ? err.message : t('Session action failed.'), 'error');
    }
  };

  const handleSavePersona = async (persona: string) => {
    try {
      const next = await odiRequest<PersonalAgentStateSnapshot>('personal-agent/profile', 'PATCH', {
        persona,
      });
      setState(normalizeSnapshot(next, t));
      showToast(t('Persona saved'), 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Session action failed.'), 'error');
    }
  };

  const handleChatToAdjustPersona = () => {
    setDrawerOpen(false);
    setComposerText('/persona ');
    window.setTimeout(() => composerRef.current?.focus(), 0);
  };

  const handleClearFocus = async () => {
    try {
      const next = await odiRequest<PersonalAgentStateSnapshot>('personal-agent/profile', 'PATCH', {
        activeWorkerChatId: null,
      });
      setState(normalizeSnapshot(next, t));
      showToast(t('Cleared active task — next message starts fresh'), 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Session action failed.'), 'error');
    }
  };

  const handleSend = async (overrideText?: string) => {
    const text = (overrideText ?? composerText).trim();
    if (!text || sending || sendingRef.current) return;
    sendingRef.current = true;
    sendEpochRef.current += 1;
    const activeSendEpoch = sendEpochRef.current;
    setPendingBaselineCount(state?.messages.length ?? 0);
    const activeReply = overrideText ? null : replyTarget;
    setSending(true);
    setBillingNotice(null);
    setPendingUserText(text);
    setPendingReplyTo(activeReply);
    const previousDraft = overrideText ? null : composerText;
    if (!overrideText) {
      setComposerText('');
      setCursorPos(0);
      setPaletteDismissed(false);
      setReplyTarget(null);
    }
    const turnStartedAt = typeof performance !== 'undefined' ? performance.now() : 0;
    try {
      const res = await odiRequest<PersonalAgentTurnResponse>('personal-agent/turns', 'POST', {
        text,
        ...(attachedTarget?.chatId ? { activeWorkerChatId: attachedTarget.chatId } : {}),
        ...(activeReply ? { replyToMessageId: activeReply.messageId } : {}),
      });
      if (sendEpochRef.current !== activeSendEpoch) return;
      const dispatchedAsync = Boolean(
        (res as PersonalAgentTurnResponse & { dispatchedBackground?: boolean }).dispatchedBackground
        || res.assistantMessage?.toolCalls?.some((call) => call.name === 'sessions_dispatch'),
      );
      recordPerformanceMetric(
        'odi.turn_response_ms',
        Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - turnStartedAt)),
        {
          unit: 'millisecond',
          attributes: {
            outcome: 'ok',
            dispatched_async: dispatchedAsync,
          },
        },
      );
      applySnapshot(res.state, {
        forceRefresh: true,
        touchedChatId: res.assistantMessage?.activeWorkerChatId ?? attachedTarget?.chatId ?? undefined,
      });
      setError(null);
      if (!overrideText) {
        setAttachedTarget(null);
      }
      const hasFailedTool = Boolean(res.assistantMessage?.toolCalls?.some((call) => call.ok === false));
      setReaction({ mood: hasFailedTool ? 'concerned' : 'happy' });
    } catch (err) {
      if (sendEpochRef.current !== activeSendEpoch) return;
      recordPerformanceMetric(
        'odi.turn_response_ms',
        Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - turnStartedAt)),
        {
          unit: 'millisecond',
          attributes: {
            outcome: 'error',
            dispatched_async: false,
          },
        },
      );
      if (previousDraft !== null) {
        setComposerText(previousDraft);
        setCursorPos(previousDraft.length);
      }
      if (activeReply) setReplyTarget(activeReply);
      setReaction({ mood: 'concerned' });
      const status = (err as { status?: number } | null)?.status;
      const notice = turnBillingNotice(err, previousDraft !== null);
      if (status === 401 && !isUpstreamServiceAuthError(err)) {
        onAuthRequired?.();
      } else if (notice) {
        setBillingNotice(notice);
      } else {
        showToast(err instanceof Error ? err.message : t('Failed to send message.'), 'error');
      }
    } finally {
      if (sendEpochRef.current === activeSendEpoch) {
        sendingRef.current = false;
        sendEpochRef.current += 1;
        setPendingUserText(null);
        setPendingReplyTo(null);
        setPendingBaselineCount(0);
        setSending(false);
      }
    }
  };

  const handleSessionAction = async (
    chatId: string,
    action: PersonalAgentSessionAction,
    approvalId?: string,
    sourceArea: 'odi_chat' | 'odi_drawer' = 'odi_chat',
  ) => {
    if (action === 'approve' || action === 'reject') {
      trackV2ElementClicked(
        {
          page: 'chat',
          scene: 'odi',
          area: sourceArea,
          element: action === 'approve' ? 'odi_approval_confirm' : 'odi_approval_reject',
        },
        { studio: 'odi', workType: 'none' },
      );
    }
    setBusySessionId(chatId);
    try {
      const next = await odiRequest<PersonalAgentStateSnapshot>(
        `personal-agent/sessions/${encodeURIComponent(chatId)}/action`,
        'POST',
        { action, ...(approvalId ? { approvalId } : {}) },
      );
      applySnapshot(next, { forceRefresh: true, touchedChatId: chatId });
      const targetTitle = next.sessions.find((s) => s.chatId === chatId)?.title
        ?? state?.sessions.find((s) => s.chatId === chatId)?.title;
      if (action === 'focus') {
        showToast(
          targetTitle
            ? t('Now continuing "{title}" — your next messages will target this task', { title: targetTitle })
            : t('Task pinned — your next messages will continue this task'),
          'info',
        );
        setDrawerOpen(false);
        window.setTimeout(() => composerRef.current?.focus(), 0);
      } else if (action === 'stop') {
        showToast(t('Background task stopped'), 'info');
      } else if (action === 'approve') {
        showToast(t('Approval granted — task is continuing'), 'info');
      } else if (action === 'reject') {
        showToast(t('Request declined'), 'info');
      } else if (action === 'deploy') {
        showToast(t('Publish status updated in conversation'), 'info');
      } else if (action === 'inspect') {
        showToast(t('Loaded task summary into conversation'), 'info');
      }
    } catch (err) {
      setReaction({ mood: 'concerned' });
      showToast(err instanceof Error ? err.message : t('Session action failed.'), 'error');
    } finally {
      setBusySessionId(null);
    }
  };

  const handleActionButton = (btn: PersonalAgentActionButton) => {
    if (btn.kind === 'open') {
      navigateInternal(`/agent/${encodeURIComponent(btn.chatId)}`);
      return;
    }
    void handleSessionAction(btn.chatId, btn.kind, btn.targetId);
  };

  const handleAddMemory = async (scope: PersonalAgentMemoryScope, key: string, content: string): Promise<boolean> => {
    try {
      const next = await odiRequest<PersonalAgentStateSnapshot>('personal-agent/memories', 'PUT', {
        scope,
        key,
        content,
      });
      setState(normalizeSnapshot(next, t));
      showToast(t('Memory saved'), 'info');
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not save note.'), 'error');
      return false;
    }
  };

  const handleCopyMessage = async (msg: PersonalAgentMessage) => {
    const payload = msg.title && msg.role !== 'user' ? `${msg.title}\n\n${msg.text}` : msg.text;
    const ok = await copyTextToClipboard(payload);
    if (!ok) return;
    setCopiedMsgId(msg.id);
    if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
    copiedTimerRef.current = window.setTimeout(() => setCopiedMsgId(null), 1800);
    showToast(t('Copied to clipboard'), 'info');
  };

  const handleReuseMessage = (text: string) => {
    setComposerText(text);
    setCursorPos(text.length);
    setPaletteDismissed(true);
    composerRef.current?.focus();
  };

  const handleReplyMessage = (msg: PersonalAgentMessage) => {
    const preview = msg.text
      .replace(/```[\s\S]*?```/g, ' ')
      .replace(/[*_`~#>]+/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, 140);
    setReplyTarget({ messageId: msg.id, role: msg.role, preview });
    setDrawerOpen(false);
    setPaletteDismissed(true);
    window.setTimeout(() => composerRef.current?.focus(), 0);
  };

  const mergeArchivedMessages = useCallback((incoming: readonly PersonalAgentMessage[]) => {
    if (incoming.length === 0) return;
    setArchivedPrefix((prev) => {
      const byId = new Map<string, PersonalAgentMessage>();
      for (const m of incoming) byId.set(m.id, m);
      for (const m of prev) byId.set(m.id, m);
      const merged = [...byId.values()];
      merged.sort((a, b) => Date.parse(a.createdAt) - Date.parse(b.createdAt));
      return merged;
    });
  }, [setArchivedPrefix]);

  const highlightMessageWhenReady = (messageId: string) => {
    const focusEl = () => {
      const el = streamRef.current?.querySelector<HTMLElement>(`[data-message-id="${messageId}"]`);
      if (!el) return false;
      if (typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
      setHighlightedMsgId(messageId);
      if (highlightTimerRef.current !== null) window.clearTimeout(highlightTimerRef.current);
      highlightTimerRef.current = window.setTimeout(() => setHighlightedMsgId(null), 1600);
      return true;
    };
    if (!focusEl()) {
      window.setTimeout(() => { focusEl(); }, 60);
    }
  };

  const handleJumpToMessage = async (messageId: string) => {
    const requestEpoch = sendEpochRef.current;
    setDrawerOpen(false);
    const existingEl = streamRef.current?.querySelector<HTMLElement>(`[data-message-id="${messageId}"]`);
    if (existingEl) {
      highlightMessageWhenReady(messageId);
      return;
    }
    const startedAt = typeof performance !== 'undefined' ? performance.now() : 0;
    try {
      const around = await odiRequest<PersonalAgentMessagesAroundResult>(
        `personal-agent/messages/around/${encodeURIComponent(messageId)}?radius=6`,
        'GET',
      );
      if (requestEpoch !== sendEpochRef.current) return;
      recordPerformanceMetric(
        'odi.history_action_ms',
        Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - startedAt)),
        { unit: 'millisecond', attributes: { action: 'jump', outcome: 'ok' } },
      );
      if (around?.targetFound && Array.isArray(around.messages) && around.messages.length > 0) {
        skipNextAutoScrollRef.current = true;
        mergeArchivedMessages(around.messages);
        if (around.hasBefore !== undefined) setArchivedHasMore(around.hasBefore);
        highlightMessageWhenReady(messageId);
      }
    } catch (err) {
      if (requestEpoch !== sendEpochRef.current) return;
      recordPerformanceMetric(
        'odi.history_action_ms',
        Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - startedAt)),
        { unit: 'millisecond', attributes: { action: 'jump', outcome: 'error' } },
      );
      showToast(err instanceof Error ? err.message : t('Could not load earlier messages.'), 'error');
    }
  };

  const handleLoadOlderMessages = async () => {
    if (loadingOlder) return;
    const requestEpoch = sendEpochRef.current;
    const liveIds = new Set((state?.messages ?? []).map((m) => m.id));
    const mergedFirst = archivedPrefix.find((m) => !liveIds.has(m.id)) ?? state?.messages?.[0];
    if (!mergedFirst) return;
    const el = streamRef.current;
    const prevScrollHeight = el?.scrollHeight ?? 0;
    const prevScrollTop = el?.scrollTop ?? 0;
    const startedAt = typeof performance !== 'undefined' ? performance.now() : 0;
    setLoadingOlder(true);
    try {
      const page = await odiRequest<PersonalAgentMessagesPage>(
        `personal-agent/messages?before=${encodeURIComponent(mergedFirst.id)}&limit=40`,
        'GET',
      );
      if (requestEpoch !== sendEpochRef.current) return;
      recordPerformanceMetric(
        'odi.history_action_ms',
        Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - startedAt)),
        { unit: 'millisecond', attributes: { action: 'load_older', outcome: 'ok' } },
      );
      if (page?.messages?.length > 0) {
        skipNextAutoScrollRef.current = true;
        mergeArchivedMessages(page.messages);
        window.requestAnimationFrame(() => {
          const target = streamRef.current;
          if (target) {
            const delta = target.scrollHeight - prevScrollHeight;
            if (delta > 0) target.scrollTop = prevScrollTop + delta;
          }
        });
      }
      setArchivedHasMore(Boolean(page?.hasMore));
    } catch (err) {
      if (requestEpoch !== sendEpochRef.current) return;
      recordPerformanceMetric(
        'odi.history_action_ms',
        Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - startedAt)),
        { unit: 'millisecond', attributes: { action: 'load_older', outcome: 'error' } },
      );
      showToast(err instanceof Error ? err.message : t('Could not load earlier messages.'), 'error');
    } finally {
      setLoadingOlder(false);
    }
  };

  const handleCompactContext = async (focus?: string) => {
    if (compacting) return;
    const requestEpoch = sendEpochRef.current;
    const startedAt = typeof performance !== 'undefined' ? performance.now() : 0;
    setCompacting(true);
    try {
      const res = await odiRequest<PersonalAgentCompactResult>(
        'personal-agent/compact',
        'POST',
        focus?.trim() ? { focus: focus.trim() } : {},
      );
      if (requestEpoch !== sendEpochRef.current) return;
      recordPerformanceMetric(
        'odi.history_action_ms',
        Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - startedAt)),
        { unit: 'millisecond', attributes: { action: 'compact', outcome: 'ok' } },
      );
      if (res?.state) applySnapshot(res.state);
      if (res?.compacted) {
        showToast(t('Compacted {count} earlier messages', { count: res.coveredCount }), 'info');
      } else {
        showToast(t('Context is already compact'), 'info');
      }
    } catch (err) {
      if (requestEpoch !== sendEpochRef.current) return;
      recordPerformanceMetric(
        'odi.history_action_ms',
        Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - startedAt)),
        { unit: 'millisecond', attributes: { action: 'compact', outcome: 'error' } },
      );
      showToast(err instanceof Error ? err.message : t('Could not compact context.'), 'error');
    } finally {
      setCompacting(false);
    }
  };

  const handleSearchArchive = async (query: string, platform?: string): Promise<PersonalAgentHistoryHit[]> => {
    const q = query.trim();
    const plat = platform?.trim();
    if (!q && !plat) return [];
    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (plat && plat !== 'all') params.set('platform', plat);
    params.set('limit', '10');
    const startedAt = typeof performance !== 'undefined' ? performance.now() : 0;
    try {
      const res = await odiRequest<{ query: string; hits: PersonalAgentHistoryHit[] }>(
        `personal-agent/messages/search?${params.toString()}`,
        'GET',
      );
      recordPerformanceMetric(
        'odi.history_action_ms',
        Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - startedAt)),
        { unit: 'millisecond', attributes: { action: 'search', outcome: 'ok' } },
      );
      return Array.isArray(res?.hits) ? res.hits : [];
    } catch (err) {
      recordPerformanceMetric(
        'odi.history_action_ms',
        Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - startedAt)),
        { unit: 'millisecond', attributes: { action: 'search', outcome: 'error' } },
      );
      throw err;
    }
  };

  const handleExportArchive = async () => {
    try {
      const res = await odiRequest<PersonalAgentExportResult>(
        'personal-agent/messages/export?format=json&redactSecrets=true',
        'GET',
      );
      if (typeof document !== 'undefined' && typeof Blob !== 'undefined' && typeof URL.createObjectURL === 'function') {
        const blob = new Blob([JSON.stringify(res, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `odi-archive-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        document.body.removeChild(a);
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      showToast(t('Archive exported with secrets redacted'), 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not export archive.'), 'error');
    }
  };

  const handleDeleteArchivedMessage = async (messageId: string): Promise<boolean> => {
    try {
      const next = await odiRequest<PersonalAgentStateSnapshot>(
        `personal-agent/messages/${encodeURIComponent(messageId)}`,
        'DELETE',
      );
      applySnapshot(next);
      setArchivedPrefix((prev) => prev.filter((m) => m.id !== messageId));
      showToast(t('Message removed from archive'), 'info');
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not remove message.'), 'error');
      return false;
    }
  };

  const handleToggleReaction = async (msgId: string, emoji: string) => {
    const previous = state;
    if (!previous) return;
    let added = false;
    setState((curr) => {
      if (!curr) return curr;
      return {
        ...curr,
        messages: curr.messages.map((item) => {
          if (item.id !== msgId) return item;
          const existing = Array.isArray(item.reactions) ? [...item.reactions] : [];
          const idx = existing.findIndex((r) => r.emoji === emoji && r.by === 'user');
          if (idx >= 0) {
            existing.splice(idx, 1);
            added = false;
          } else {
            existing.push({ emoji, by: 'user', createdAt: new Date().toISOString() });
            added = true;
          }
          return { ...item, reactions: existing.length > 0 ? existing : undefined };
        }),
      };
    });
    if (added) {
      if (['❤️', '👍', '😂', '✅', '🔥', '🎉', '🙌'].includes(emoji)) setReaction({ mood: 'happy' });
      else if (emoji === '👎') setReaction({ mood: 'concerned' });
    }
    try {
      const next = await odiRequest<PersonalAgentStateSnapshot>(
        `personal-agent/messages/${encodeURIComponent(msgId)}/reactions`,
        'POST',
        { emoji },
      );
      applySnapshot(next);
    } catch (err) {
      setState(previous);
      showToast(err instanceof Error ? err.message : t('Failed to send message.'), 'error');
    }
  };

  const handleCopyCode = (code: string) => {
    void copyTextToClipboard(code).then((ok) => {
      if (ok) showToast(t('Copied to clipboard'), 'info');
    });
  };

  const handleCopyLink = (url: string) => {
    const abs = !/^https?:\/\//i.test(url) && typeof window !== 'undefined' && url.startsWith('/')
      ? `${window.location.origin}${url}`
      : url;
    void copyTextToClipboard(abs).then((ok) => {
      if (ok) showToast(t('Link copied'), 'info');
    });
  };

  const handleSaveMessageToMemory = async (msg: PersonalAgentMessage) => {
    const excerpt = msg.text.replace(/\s+/g, ' ').trim().slice(0, 220);
    if (!excerpt) return;
    const key = `note_${msg.id.replace(/[^a-zA-Z0-9]/g, '').slice(-4) || 'odi'}`;
    const ok = await handleAddMemory('working_memory', key, excerpt);
    if (!ok) return;
    setSavedMsgId(msg.id);
    if (savedTimerRef.current !== null) window.clearTimeout(savedTimerRef.current);
    savedTimerRef.current = window.setTimeout(() => setSavedMsgId(null), 1800);
    showToast(t('Saved to memory'), 'info');
  };

  const handleDeleteMemory = async (id: string) => {
    try {
      const path = `personal-agent/memories/${encodeURIComponent(id)}`;
      const next = await odiRequest<PersonalAgentStateSnapshot>(path, 'DELETE');
      setState(normalizeSnapshot(next, t));
      showToast(t('Memory removed'), 'info');
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not remove note.'), 'error');
      return false;
    }
  };

  const handleCreateSchedule = async (input: PersonalAgentScheduleCreateInput) => {
    try {
      const next = await odiRequest<PersonalAgentStateSnapshot>('personal-agent/schedules', 'POST', input);
      applySnapshot(next);
      showToast(t('Follow-up created'), 'info');
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not save follow-up.'), 'error');
      return false;
    }
  };

  const handleUpdateSchedule = async (id: string, patch: PersonalAgentSchedulePatchInput) => {
    try {
      const next = await odiRequest<PersonalAgentStateSnapshot>(
        `personal-agent/schedules/${encodeURIComponent(id)}`,
        'PATCH',
        patch,
      );
      applySnapshot(next);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not update follow-up.'), 'error');
    }
  };

  const handleRunScheduleNow = async (id: string) => {
    try {
      const next = await odiRequest<PersonalAgentStateSnapshot>(
        `personal-agent/schedules/${encodeURIComponent(id)}/run`,
        'POST',
      );
      applySnapshot(next, { forceRefresh: true });
      showToast(t('Follow-up ran — check Dialog'), 'info');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not run follow-up.'), 'error');
    }
  };

  const handleDeleteSchedule = async (id: string) => {
    try {
      const next = await odiRequest<PersonalAgentStateSnapshot>(
        `personal-agent/schedules/${encodeURIComponent(id)}`,
        'DELETE',
      );
      applySnapshot(next);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not delete follow-up.'), 'error');
    }
  };

  const handleBriefFeedback = async (briefId: string, feedback: PersonalAgentBriefFeedback) => {
    try {
      const next = await odiRequest<PersonalAgentStateSnapshot>(
        `personal-agent/briefs/${encodeURIComponent(briefId)}/feedback`,
        'POST',
        { feedback },
      );
      applySnapshot(next);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not update preference.'), 'error');
    }
  };

  const handleBriefAction = (item: PersonalAgentBriefItem) => {
    if (item.actionKind === 'open_channels') {
      handleManageChannels();
      return;
    }
    if (item.actionKind === 'create_schedule') {
      setScheduleComposerOpen(true);
      openDrawerTo('schedules');
      return;
    }
    if (item.actionKind === 'chat_prompt' && item.actionPrompt) {
      void handleSend(item.actionPrompt);
      return;
    }
    if (item.chatId) {
      if (item.actionKind === 'open') {
        navigateInternal(`/agent/${encodeURIComponent(item.chatId)}`);
        return;
      }
      if (item.actionKind === 'approve' || item.actionKind === 'deploy' || item.actionKind === 'focus') {
        void handleSessionAction(item.chatId, item.actionKind);
      }
    }
  };

  return {
    handleRenameCommit,
    handleToggleProactivePush,
    handleResumePaused,
    handleSavePersona,
    handleChatToAdjustPersona,
    handleClearFocus,
    handleSend,
    handleSessionAction,
    handleActionButton,
    handleAddMemory,
    handleCopyMessage,
    handleReuseMessage,
    handleReplyMessage,
    handleJumpToMessage,
    handleLoadOlderMessages,
    handleCompactContext,
    handleSearchArchive,
    handleExportArchive,
    handleDeleteArchivedMessage,
    handleToggleReaction,
    handleCopyCode,
    handleCopyLink,
    handleSaveMessageToMemory,
    handleDeleteMemory,
    handleCreateSchedule,
    handleUpdateSchedule,
    handleRunScheduleNow,
    handleDeleteSchedule,
    handleBriefFeedback,
    handleBriefAction,
  };
}

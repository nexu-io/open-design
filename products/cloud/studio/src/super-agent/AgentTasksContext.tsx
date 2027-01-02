import { AgentTasksContext, type AgentTasksContextValue } from '../contexts/AgentTasksContext';
export { useOptionalAgentTasks, type AgentTasksContextValue } from '../contexts/AgentTasksContext';
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type Dispatch,
  type ReactNode,
  type SetStateAction,
} from 'react';
import type {
  SuperAgentChat,
  SuperAgentChatSummary,
  SuperAgentExternalTaskSummary,
} from '../../../shared/super-agent';
import { isKnownCloudGuest, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { isDesktopLocalAgentAvailable } from '../local-agent/desktopLocalAgentClient';
import { isLocalAgentChatId } from '../local-agent/localAgentProjection';
import {
  getLocalSessionSummariesSnapshot,
  refreshLocalSessionSummaries,
  subscribeLocalSessionSummaries,
} from '../local-agent/localAgentSessionStore';
import {
  deleteSuperAgentChat,
  dismissExternalSuperAgentTask,
  getSuperAgentChat,
  listSuperAgentChats,
  peekCachedSuperAgentChatList,
  peekCachedSuperAgentExternalTasks,
  prefetchSuperAgentChat,
  subscribeSuperAgentCacheOwner,
  superAgentCacheOwner,
  updateSuperAgentChat,
} from './superAgentClient';
import { useReadTaskResults } from './useReadTaskResults';

function upsertSummaryItem(list: SuperAgentChatSummary[], summary: SuperAgentChatSummary): SuperAgentChatSummary[] {
  const next = list.filter(item => item.id !== summary.id);
  next.push(summary);
  next.sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt - a.updatedAt);
  return next;
}

const loadSummarizeSuperAgentChat = (): Promise<((chat: SuperAgentChat) => SuperAgentChatSummary) | null> =>
  import('../../../shared/super-agent')
    .then(module => module.summarizeSuperAgentChat)
    .catch((error: unknown) => {
      // fail-open: stale-tab/offline chunk load failures fall back to keeping or patching the existing sidebar summary.
      console.warn('[AgentTasksContext] failed to load summarizeSuperAgentChat chunk', error);
      return null;
    });

export function isTaskInProgress({ state }: SuperAgentChatSummary): boolean {
  return state === 'running' || state === 'waiting';
}

export function useBackgroundTasksPolling(
  conversations: SuperAgentChatSummary[],
  activeChatId: string | null,
  setConversations: Dispatch<SetStateAction<SuperAgentChatSummary[]>>,
  enabled = true,
  ownerKey = 'local',
) {
  const backgroundTasks = conversations.filter(
    item => !isLocalAgentChatId(item.id) && item.id !== activeChatId && isTaskInProgress(item),
  );
  const hasBackgroundTask = backgroundTasks.length > 0;
  const getBackgroundTaskIds = useEffectEvent(() => backgroundTasks.map(item => item.id));

  useEffect(() => {
    if (!enabled || !hasBackgroundTask) return;
    let cancelled = false;
    let timer: number | undefined;
    let inFlight = false;

    const clearTimer = () => {
      if (timer !== undefined) {
        window.clearTimeout(timer);
        timer = undefined;
      }
    };

    const scheduleNext = () => {
      if (cancelled || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
      clearTimer();
      timer = window.setTimeout(refreshBackgroundTasks, 2000);
    };

    async function refreshBackgroundTasks() {
      if (inFlight) return;
      if (cancelled || (typeof document !== 'undefined' && document.visibilityState === 'hidden')) return;
      inFlight = true;
      timer = undefined;
      try {
        const outcomes = await Promise.allSettled(
          getBackgroundTaskIds().map(id => getSuperAgentChat(id, { fresh: true })),
        );
        if (cancelled || (ownerKey !== 'local' && superAgentCacheOwner() !== ownerKey)) return;
        const latestById = new Map<string, SuperAgentChat>();
        for (const outcome of outcomes) {
          if (outcome.status === 'fulfilled' && outcome.value?.conversation) {
            const chat = outcome.value.conversation;
            latestById.set(chat.id, chat);
          }
        }
        const summarize = latestById.size > 0 ? await loadSummarizeSuperAgentChat() : null;
        if (cancelled || (ownerKey !== 'local' && superAgentCacheOwner() !== ownerKey)) return;
        if (summarize) {
          setConversations(previous => {
            const next = previous.map(item => {
              const latest = latestById.get(item.id);
              return isTaskInProgress(item) && latest && latest.updatedAt >= item.updatedAt && latest.state !== item.state
                ? summarize(latest)
                : item;
            });
            return next.some((item, index) => item !== previous[index]) ? next : previous;
          });
        }
      } finally {
        inFlight = false;
        if (!cancelled && (ownerKey === 'local' || superAgentCacheOwner() === ownerKey)) {
          scheduleNext();
        }
      }
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        clearTimer();
      } else if (!cancelled && timer === undefined && !inFlight) {
        void refreshBackgroundTasks();
      }
    };

    scheduleNext();
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    return () => {
      cancelled = true;
      clearTimer();
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
    };
  }, [activeChatId, enabled, hasBackgroundTask, ownerKey, setConversations]);
}

type TaskProviderProps = { activeChatId: string | null; children: ReactNode };

export function AgentTasksProvider({
  activeChatId,
  children,
}: TaskProviderProps) {
  // Scope task list state to the active account owner in place rather than remounting the entire
  // WorkspaceFrame subtree via a React `key`, so in-place sign-in (e.g. popup OIDC while playing a
  // game) preserves active routes, iframes, and pending replay callbacks.
  const cloudGuest = useIsKnownCloudGuest();
  const owner = useSyncExternalStore(subscribeSuperAgentCacheOwner, superAgentCacheOwner, () => 'local');
  const prevOwnerRef = useRef(owner);
  const refreshSeqRef = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const initialCached = cloudGuest ? undefined : peekCachedSuperAgentChatList();
  const [cloudConversations, setCloudConversations] = useState<SuperAgentChatSummary[]>(() => initialCached ?? []);
  const localConversations = useSyncExternalStore(
    subscribeLocalSessionSummaries,
    getLocalSessionSummariesSnapshot,
    () => [],
  );
  const conversations = useMemo(() => {
    if (localConversations.length === 0) return cloudConversations;
    const byId = new Map<string, SuperAgentChatSummary>();
    for (const item of cloudConversations) {
      if (!isLocalAgentChatId(item.id)) byId.set(item.id, item);
    }
    for (const item of localConversations) {
      byId.set(item.id, item);
    }
    return [...byId.values()].sort(
      (a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)) || b.updatedAt - a.updatedAt,
    );
  }, [cloudConversations, localConversations]);
  const [loading, setLoading] = useState(() => !cloudGuest && !initialCached);
  const [externalTasks, setExternalTasks] = useState<SuperAgentExternalTaskSummary[]>(() => cloudGuest ? [] : peekCachedSuperAgentExternalTasks() ?? []);
  const hasLoadedRef = useRef(Boolean(initialCached));
  const lastFocusRefreshRef = useRef(0);
  const [viewedChat, setViewedChatState] = useState<SuperAgentChat | null>(null);

  const setViewedChat = useCallback((next: SuperAgentChat | null) => {
    setViewedChatState(previous => (previous === next ? previous : next));
  }, []);

  const refresh = useCallback((options?: { fresh?: boolean }) => {
    if (isDesktopLocalAgentAvailable()) {
      void refreshLocalSessionSummaries().catch(() => {
        // fail-open: non-blocking local sidebar refresh keeps cached summaries on transient RPC failure
      });
    }
    if (isKnownCloudGuest()) {
      refreshSeqRef.current++;
      hasLoadedRef.current = false;
      setCloudConversations([]);
      setExternalTasks([]);
      setLoading(false);
      setViewedChatState(prev => (prev && isLocalAgentChatId(prev.id) ? prev : null));
      return;
    }
    const requestOwner = superAgentCacheOwner();
    const seq = ++refreshSeqRef.current;
    if (!hasLoadedRef.current) setLoading(true);
    void listSuperAgentChats(undefined, options)
      .then(result => {
        if (refreshSeqRef.current !== seq || superAgentCacheOwner() !== requestOwner) return;
        hasLoadedRef.current = true;
        setCloudConversations(Array.isArray(result?.conversations) ? result.conversations : []);
        setExternalTasks(Array.isArray(result?.externalTasks) ? result.externalTasks : []);
      })
      .catch(() => { /* Non-blocking sidebar refresh */ })
      .finally(() => {
        if (refreshSeqRef.current === seq && superAgentCacheOwner() === requestOwner) {
          setLoading(false);
        }
      });
  }, []);

  useEffect(() => {
    if (cloudGuest) {
      refreshSeqRef.current++;
      hasLoadedRef.current = false;
      setCloudConversations([]);
      setExternalTasks([]);
      setLoading(false);
      setViewedChatState(prev => (prev && isLocalAgentChatId(prev.id) ? prev : null));
      if (isDesktopLocalAgentAvailable()) {
        void refreshLocalSessionSummaries().catch(() => {
          // fail-open: non-blocking guest local sidebar refresh retries on next focus or event
        });
      }
      return;
    }
    if (prevOwnerRef.current !== owner) {
      prevOwnerRef.current = owner;
      const cached = peekCachedSuperAgentChatList();
      hasLoadedRef.current = Boolean(cached);
      setCloudConversations(cached ?? []);
      setExternalTasks(peekCachedSuperAgentExternalTasks() ?? []);
      setLoading(!cached);
      setViewedChatState(null);
    }
    refresh();
    const sequence = refreshSeqRef;
    return () => { sequence.current++; };
  }, [cloudGuest, owner, refresh]);

  // Refresh silently when returning to Studio so newly created external MCP games appear without a reload.
  useEffect(() => {
    const refreshOnReturn = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastFocusRefreshRef.current < 5000) return;
      lastFocusRefreshRef.current = now;
      refresh({ fresh: true });
    };
    window.addEventListener('focus', refreshOnReturn);
    document.addEventListener('visibilitychange', refreshOnReturn);
    return () => {
      window.removeEventListener('focus', refreshOnReturn);
      document.removeEventListener('visibilitychange', refreshOnReturn);
    };
  }, [refresh]);

  useBackgroundTasksPolling(cloudConversations, activeChatId, setCloudConversations, true, owner);

  const upsertConversation = useCallback((chat: SuperAgentChat, summary?: SuperAgentChatSummary) => {
    if (isLocalAgentChatId(chat.id)) return;
    hasLoadedRef.current = true;
    if (summary) {
      setCloudConversations(previous => upsertSummaryItem(previous, summary));
    } else {
      const opOwner = superAgentCacheOwner();
      void loadSummarizeSuperAgentChat().then(summarize => {
        if (summarize && mounted.current && superAgentCacheOwner() === opOwner) {
          setCloudConversations(previous => upsertSummaryItem(previous, summarize(chat)));
        }
      });
    }
    const claimedGameIds = new Set<string>();
    for (const artifact of chat.artifacts) {
      if (artifact.kind === 'game-project' && artifact.projectId) claimedGameIds.add(artifact.projectId);
    }
    if (chat.externalHandoff?.studio === 'game' && chat.externalHandoff.projectId) {
      claimedGameIds.add(chat.externalHandoff.projectId);
    }
    if (claimedGameIds.size > 0) {
      setExternalTasks(previous => previous.filter(item => !(item.studio === 'game' && claimedGameIds.has(item.projectId))));
    }
  }, []);

  const removeConversation = useCallback((id: string) => {
    if (isLocalAgentChatId(id)) return;
    setCloudConversations(previous => previous.filter(item => item.id !== id));
  }, []);

  const dismissExternalTask = useCallback(async (studio: 'game', projectId: string) => {
    const opOwner = superAgentCacheOwner();
    await dismissExternalSuperAgentTask(studio, projectId);
    if (!mounted.current || superAgentCacheOwner() !== opOwner) return;
    setExternalTasks(previous => previous.filter(item => !(item.studio === studio && item.projectId === projectId)));
  }, []);

  const togglePin = useCallback(async (id: string, pinned: boolean) => {
    if (isLocalAgentChatId(id)) {
      throw new Error('Pinning is not supported for local agent sessions.');
    }
    const opOwner = superAgentCacheOwner();
    const updated = await updateSuperAgentChat(id, { pinned });
    const summarize = await loadSummarizeSuperAgentChat();
    if (mounted.current && superAgentCacheOwner() === opOwner) {
      setCloudConversations(previous => {
        if (summarize) return upsertSummaryItem(previous, summarize(updated.conversation));
        const existing = previous.find(item => item.id === id);
        return existing
          ? upsertSummaryItem(previous, { ...existing, pinned, updatedAt: updated.conversation.updatedAt })
          : previous;
      });
    }
    return updated.conversation;
  }, []);

  const rename = useCallback(async (id: string, title: string) => {
    const opOwner = superAgentCacheOwner();
    const updated = await updateSuperAgentChat(id, { title });
    if (isLocalAgentChatId(id)) {
      return updated.conversation;
    }
    const summarize = await loadSummarizeSuperAgentChat();
    if (mounted.current && superAgentCacheOwner() === opOwner) {
      setCloudConversations(previous => {
        if (summarize) return upsertSummaryItem(previous, summarize(updated.conversation));
        const existing = previous.find(item => item.id === id);
        return existing
          ? upsertSummaryItem(previous, { ...existing, title: updated.conversation.title, updatedAt: updated.conversation.updatedAt })
          : previous;
      });
    }
    return updated.conversation;
  }, []);

  const remove = useCallback(async (id: string) => {
    const opOwner = superAgentCacheOwner();
    await deleteSuperAgentChat(id);
    if (!isLocalAgentChatId(id) && mounted.current && superAgentCacheOwner() === opOwner) {
      setCloudConversations(previous => previous.filter(item => item.id !== id));
    }
  }, []);

  const prefetch = useCallback((id: string) => {
    prefetchSuperAgentChat(id);
  }, []);

  const taskResultRead = useReadTaskResults(viewedChat);

  const value = useMemo<AgentTasksContextValue>(() => ({
    conversations,
    externalTasks,
    loading,
    refresh,
    upsertConversation,
    removeConversation,
    dismissExternalTask,
    updateConversations: setCloudConversations,
    togglePin,
    rename,
    remove,
    prefetch,
    taskResultRead,
    setViewedChat,
  }), [
    conversations,
    externalTasks,
    loading,
    refresh,
    upsertConversation,
    removeConversation,
    dismissExternalTask,
    togglePin,
    rename,
    remove,
    prefetch,
    taskResultRead,
    setViewedChat,
  ]);

  return (
    <AgentTasksContext.Provider value={value}>
      {children}
    </AgentTasksContext.Provider>
  );
}

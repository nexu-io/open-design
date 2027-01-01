import { OdiGuestLoginModal } from './personal-agent/OdiGuestLoginModal';
import { type DrawerIntent, type GuestSettings, useOdiGuestLogin } from './personal-agent/useOdiGuestLogin';
import { RouteBriefsContext, useUnsentContent, type OdiDraft, type RouteBriefs } from './unsentContent';
import { Suspense, useCallback, useContext, useLayoutEffect, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import { recordPerformanceMetric } from '../../../packages/observability/browser';
import type { ChannelPlatform, ChannelSummary } from '../../../shared/channels';
import {
  DEFAULT_PERSONAL_AGENT_NAME,
  type PersonalAgentMessage,
  type PersonalAgentMessageReplyRef,
  type PersonalAgentStateSnapshot,
} from '../../../shared/personal-agent';
import type { LauncherAgentSelection } from '../super-agent/StudioLauncherModelPicker';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { useOdiActivitySync } from './personal-agent/useOdiActivitySync';
import { useI18n } from '../i18n/I18n';
import { readCloudAuthGate, useCloudAuthGate, useSequencedLoadAbort } from './channels/cloudAuthGate';
import { gatewayRequest, type CloudApiError, type GatewayRequestOptions } from './gatewayClient';
import { isOdSilentSignInPending } from './odSilentSignIn';
import { trackV2ElementClicked } from './trackingV2';
import {
  getPrivateAccountLeaveEpoch,
  getPrivateSwrIdentity,
  isPrivateAccountSignOutDispatch,
  subscribePrivateAccountChanged,
  subscribePrivateStorageInvalidation,
  subscribePrivateSwrIdentity,
} from './swrCache';
import { OdiMaterialProvider } from './personal-agent/OdiMaterial';
import { PersonalAgentChatStream } from './personal-agent/PersonalAgentChatStream';
import { OdiIdentity, useOdiIdentityTransition, useOdiReactions } from './personal-agent/OdiIdentity';
import { PersonalAgentDock } from './personal-agent/PersonalAgentDock';
import type { DrawerTab } from './personal-agent/PersonalAgentDrawer';
import { PersonalAgentHeader } from './personal-agent/PersonalAgentHeader';

import { preloadableComponent } from '../utils/preloadableComponent';

const personalAgentDrawer = preloadableComponent(
  () => import('./personal-agent/PersonalAgentDrawer').then(module => ({ default: module.PersonalAgentDrawer })),
);
export function preloadPersonalAgentDrawer(): Promise<void> {
  return personalAgentDrawer.load().then(() => {});
}
const LazyPersonalAgentDrawer = personalAgentDrawer.Component;
import {
  navigateInternal,
  normalizeSnapshot,
  resolveAgentPresence,
  type AlertItem,
  type AttachedTarget,
} from './personal-agent/personalAgentHelpers';
import {
  publishPersonalAgentAuthRequired,
  publishPersonalAgentPresence,
} from './personal-agent/personalAgentPresence';
import { usePersonalAgentActions } from './personal-agent/usePersonalAgentActions';
import { usePersonalAgentPalette } from './personal-agent/usePersonalAgentPalette';
import './personalAgent.css';

export type PersonalAgentPanelProps = {
  channels?: ChannelSummary[];
  onOpenChannels?: () => void;
  onConnectPlatform?: (platform: ChannelPlatform) => void;
  onSignIn?: () => void;
  channelsReady?: boolean;
};

export function PersonalAgentPanel(props: PersonalAgentPanelProps = {}) {
  const ownerEpoch = useSyncExternalStore(subscribePrivateStorageInvalidation, getPrivateAccountLeaveEpoch, () => 0);
  return <OdiMaterialProvider key={ownerEpoch}><PersonalAgentContent {...props} /></OdiMaterialProvider>;
}

function PersonalAgentContent({
  channels = [],
  onOpenChannels,
  onConnectPlatform,
  onSignIn,
  channelsReady = true,
}: PersonalAgentPanelProps) {
  const { t, locale } = useI18n();
  const odiRequest = useCallback(
    <T,>(
      path: string,
      method: string,
      body?: unknown,
      options?: GatewayRequestOptions,
    ) => {
      const upper = method.toUpperCase();
      const hasQueryLocale = /[?&]locale=/.test(path);
      const requestPath = hasQueryLocale
        ? path
        : `${path}${path.includes('?') ? '&' : '?'}locale=${encodeURIComponent(locale)}`;
      if (upper === 'GET' || upper === 'HEAD') {
        return gatewayRequest<T>(requestPath, method, undefined, options);
      }
      const payload =
        body && typeof body === 'object' && !Array.isArray(body)
          ? { ...(body as Record<string, unknown>), locale }
          : { locale };
      return gatewayRequest<T>(requestPath, method, payload, options);
    },
    [locale],
  );
  const toast = useToast();
  const tRef = useRef(t);
  tRef.current = t;
  const {
    cloudDiskless,
    silentSignInPending,
    guest: cloudGuestBlocked,
    hydrating: cloudAuthHydrating,
    initialGuest,
  } = useCloudAuthGate();
  const prevSilentSignInPendingRef = useRef(silentSignInPending);
  const deferredForSilentAuthRef = useRef(false);

  const [loading, setLoading] = useState(!initialGuest);
  const [error, setError] = useState<string | null>(null);
  const [authRequired, setAuthRequired] = useState(initialGuest);
  const [reloadSeq, setReloadSeq] = useState(0);
  const [state, setState] = useState<PersonalAgentStateSnapshot | null>(null);

  const [nameDraft, setNameDraft] = useState(DEFAULT_PERSONAL_AGENT_NAME);
  const localBriefs = useRef<RouteBriefs>({ epoch: 0 });
  const briefs = useContext(RouteBriefsContext) ?? localBriefs.current;
  const [composerText, setComposerText] = useState(briefs.odi?.text ?? '');
  const [selection, setSelection] = useState<LauncherAgentSelection | null>(null);
  const [cursorPos, setCursorPos] = useState(0);
  const [paletteDismissed, setPaletteDismissed] = useState(false);
  const [paletteIndex, setPaletteIndex] = useState(0);
  const [attachedTarget, setAttachedTarget] = useState<AttachedTarget | null>(briefs.odi?.target ?? null);
  const savedBrief = useRef(briefs.odi);
  const restoreDraft = useCallback((draft: OdiDraft) => {
    savedBrief.current = draft;
    setComposerText(draft.text);
    setCursorPos(draft.text.length);
    setAttachedTarget(draft.target);
  }, []);
  useLayoutEffect(() => {
    // A turn can fail while this panel is hidden. Show its draft before this empty composer replaces it.
    if (briefs.odi && briefs.odi !== savedBrief.current) {
      restoreDraft(briefs.odi);
      return;
    }
    briefs.odi = composerText.trim() || attachedTarget ? { text: composerText, target: attachedTarget } : undefined;
    savedBrief.current = briefs.odi;
  }, [briefs, composerText, attachedTarget, restoreDraft]);
  // A failed turn can arrive while Odi is away or after a new panel has mounted.
  useLayoutEffect(() => {
    briefs.restoreOdi = restoreDraft;
    return () => { briefs.restoreOdi = undefined; };
  }, [briefs, restoreDraft]);
  useUnsentContent(() => Boolean(composerText.trim() || attachedTarget));
  const [composerFocused, setComposerFocused] = useState(false);
  const { typing, setTyping, reaction, setReaction } = useOdiReactions(composerText);
  const [sending, setSending] = useState(false);
  const [pendingUserText, setPendingUserText] = useState<string | null>(null);
  const [pendingReplyTo, setPendingReplyTo] = useState<PersonalAgentMessageReplyRef | null>(null);
  const [pendingBaselineCount, setPendingBaselineCount] = useState(0);
  const [replyTarget, setReplyTarget] = useState<PersonalAgentMessageReplyRef | null>(null);
  const [highlightedMsgId, setHighlightedMsgId] = useState<string | null>(null);
  const [copiedMsgId, setCopiedMsgId] = useState<string | null>(null);
  const [savedMsgId, setSavedMsgId] = useState<string | null>(null);
  const [busySessionId, setBusySessionId] = useState<string | null>(null);

  const [drawerDraft, setDrawerDraft] = useState<DrawerIntent | null>(null);
  const [savingSettings, setSavingSettings] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>('activity');

  const [alertsOpen, setAlertsOpen] = useState(false);
  const [scheduleComposerOpen, setScheduleComposerOpen] = useState(false);
  const [archivedPrefix, setArchivedPrefix] = useState<PersonalAgentMessage[]>([]);
  const [archivedHasMore, setArchivedHasMore] = useState<boolean | null>(null);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [compacting, setCompacting] = useState(false);

  const streamRef = useRef<HTMLDivElement | null>(null);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);
  const { abortInflightLoad, beginLoad } = useSequencedLoadAbort();
  const sendingRef = useRef(false);
  const sendEpochRef = useRef(0);
  const accountEpochRef = useRef(0);
  const lastAccountIdentityRef = useRef<string | null>(getPrivateSwrIdentity());
  const authRequiredRef = useRef(authRequired);
  authRequiredRef.current = authRequired;
  const mountStartedAtRef = useRef<number>(typeof performance !== 'undefined' ? performance.now() : 0);
  const firstRenderReportedRef = useRef(false);
  const reportFirstRenderOnce = useCallback((outcome: 'ok' | 'error', isGuest: boolean) => {
    if (firstRenderReportedRef.current) return;
    firstRenderReportedRef.current = true;
    const now = typeof performance !== 'undefined' ? performance.now() : 0;
    recordPerformanceMetric(
      'odi.first_render_ms',
      Math.max(0, Math.round(now - mountStartedAtRef.current)),
      {
        unit: 'millisecond',
        attributes: {
          outcome,
          is_guest: isGuest,
        },
      },
    );
  }, []);
  const skipNextAutoScrollRef = useRef(false);
  const previewHistoryIds = useRef<Set<string> | null>(null);

  useOdiActivitySync(state, authRequired, setReaction);

  useEffect(() => {
    if (authRequired) {
      publishPersonalAgentAuthRequired(true);
    } else if (state) {
      publishPersonalAgentPresence(state, channels);
    }
  }, [authRequired, state, channels]);

  const enabledChannels = useMemo(
    () => channels.filter((c) => c.enabled),
    [channels],
  );
  const connectedPlatforms = useMemo(() => {
    const map = new Map<ChannelPlatform, number>();
    for (const ch of enabledChannels) {
      map.set(ch.platform, (map.get(ch.platform) ?? 0) + 1);
    }
    return map;
  }, [enabledChannels]);

  const applySnapshot = useCallback((
    raw: PersonalAgentStateSnapshot,
    _options?: { forceRefresh?: boolean; touchedChatId?: string },
  ) => {
    const normalized = normalizeSnapshot(raw, tRef.current);
    // Preview the real onboarding screen without deleting history. Keep new turns visible across polls.
    if (import.meta.env.DEV && new URLSearchParams(window.location.search).get('preview') === 'odi-first-visit') {
      previewHistoryIds.current ??= new Set(normalized.messages.map(message => message.id));
      const prior = previewHistoryIds.current;
      normalized.messages = normalized.messages.filter(message => !prior.has(message.id));
      if (normalized.contextStatus?.hasMoreOlderMessages) {
        normalized.contextStatus = { ...normalized.contextStatus, hasMoreOlderMessages: false };
      }
    }
    setState(normalized);
    return normalized;
  }, []);

  const loadState = useCallback(async (
    quiet = false,
    opts?: { signal?: AbortSignal; throwOnError?: boolean },
  ) => {
    if (quiet && sendingRef.current) return;
    const authGate = readCloudAuthGate();
    if (authGate.blocked) {
      if (!isOdSilentSignInPending() && authGate.guest) {
        abortInflightLoad();
        setState(null);
        setAuthRequired(true);
        setError(null);
        setLoading(false);
      }
      return;
    }
    const attempt = beginLoad(opts?.signal);
    if (!attempt) return;
    const requestEpoch = sendEpochRef.current;
    const accountEpoch = accountEpochRef.current;
    if (!quiet) {
      setLoading(true);
      setError(null);
    }
    try {
      const data = await odiRequest<PersonalAgentStateSnapshot>('personal-agent', 'GET', undefined, {
        suppressAuthRecovery: true,
        signal: attempt.signal,
      });
      if (!attempt.isCurrent() || accountEpoch !== accountEpochRef.current) return;
      if (quiet && (sendingRef.current || requestEpoch !== sendEpochRef.current)) return;
      if (!data || !data.profile || !Array.isArray(data.messages)) {
        if (!quiet) {
          setError(tRef.current('Could not load Personal Agent.'));
          reportFirstRenderOnce('error', false);
        }
        return;
      }
      const normalized = applySnapshot(data);
      setNameDraft(normalized.profile.name);
      setAuthRequired(false);
      setError(null);
      if (!quiet) reportFirstRenderOnce('ok', false);
    } catch (err) {
      if (!attempt.isCurrent() || accountEpoch !== accountEpochRef.current) return;
      const apiErr = err as CloudApiError;
      if (apiErr.status === 401) {
        if (isOdSilentSignInPending()) {
          deferredForSilentAuthRef.current = true;
        } else {
          setAuthRequired(true);
          if (!quiet) reportFirstRenderOnce('ok', true);
        }
      } else if (!quiet) {
        setError(apiErr.message || tRef.current('Could not load Personal Agent.'));
        reportFirstRenderOnce('error', false);
      }
      if (opts?.throwOnError) throw err;
    } finally {
      attempt.release();
      if (
        attempt.isLatest()
        && accountEpoch === accountEpochRef.current
        && !quiet
        && !(deferredForSilentAuthRef.current && isOdSilentSignInPending())
      ) {
        setLoading(false);
      }
    }
  }, [abortInflightLoad, applySnapshot, beginLoad, odiRequest, reportFirstRenderOnce]);

  useEffect(() => {
    if (cloudAuthHydrating) {
      prevSilentSignInPendingRef.current = silentSignInPending;
      abortInflightLoad();
      return;
    }
    const justSettled = prevSilentSignInPendingRef.current && !silentSignInPending;
    prevSilentSignInPendingRef.current = false;
    if (justSettled) {
      deferredForSilentAuthRef.current = false;
    }
    if (cloudGuestBlocked) {
      abortInflightLoad();
      setState(null);
      setAuthRequired(true);
      setError(null);
      setLoading(false);
      reportFirstRenderOnce('ok', true);
      return;
    }
    void loadState(false);
  }, [abortInflightLoad, cloudAuthHydrating, cloudGuestBlocked, loadState, reloadSeq, reportFirstRenderOnce, silentSignInPending]);

  useEffect(() => {
    const handleAccountBoundary = () => {
      const signedOut = isPrivateAccountSignOutDispatch();
      const authGate = readCloudAuthGate();
      const nextIdentity = getPrivateSwrIdentity();
      const identityChanged = nextIdentity !== lastAccountIdentityRef.current;
      lastAccountIdentityRef.current = nextIdentity;

      if (!signedOut && !identityChanged) {
        // Same-account balance/plan updates fire bare account-changed events; preserve
        // archived history and composer reply/attachment context unless recovering from 401.
        if (authRequiredRef.current && !authGate.blocked) {
          accountEpochRef.current += 1;
          sendEpochRef.current += 1;
          deferredForSilentAuthRef.current = false;
          setAuthRequired(false);
          setReloadSeq((seq) => seq + 1);
        }
        return;
      }

      abortInflightLoad();
      accountEpochRef.current += 1;
      sendEpochRef.current += 1;
      sendingRef.current = false;
      deferredForSilentAuthRef.current = false;
      setSending(false);
      setSelection(null);
      setPendingUserText(null);
      setPendingReplyTo(null);
      setPendingBaselineCount(0);
      previewHistoryIds.current = null;
      setArchivedPrefix([]);
      setArchivedHasMore(null);
      setReplyTarget(null);
      setAttachedTarget(null);
      setError(null);
      setDrawerOpen(false);
      setDrawerDraft(null);
      setSavingSettings(false);
      setAlertsOpen(false);
      setScheduleComposerOpen(false);
      setBusySessionId(null);
      setNameDraft(DEFAULT_PERSONAL_AGENT_NAME);
      if (signedOut || authGate.guest) {
        setState(null);
        setAuthRequired(true);
        setLoading(false);
        return;
      }
      setState(null);
      setAuthRequired(false);
      if (!authGate.blocked) {
        setLoading(true);
        setReloadSeq((seq) => seq + 1);
      }
    };

    const unsubAccount = subscribePrivateAccountChanged(handleAccountBoundary);
    const unsubIdentity = subscribePrivateSwrIdentity(handleAccountBoundary);
    return () => {
      unsubAccount();
      unsubIdentity();
    };
  }, [abortInflightLoad]);

  const hasActiveBackgroundWork = useMemo(
    () => Boolean(
      state?.sessions.some((s) => s.state === 'running' || s.state === 'waiting')
      || state?.activities.some((a) => a.status === 'in_progress' || a.status === 'waiting'),
    ),
    [state?.sessions, state?.activities],
  );

  const pollState = useCallback(
    (signal: AbortSignal) => loadState(true, { signal, throwOnError: true }),
    [loadState],
  );
  useVisibilityPolling(pollState, {
    intervalMs: hasActiveBackgroundWork ? 2_500 : 6_000,
    enabled: !authRequired && !cloudGuestBlocked && !cloudAuthHydrating && !loading && !sending && (Boolean(state) || Boolean(error)),
    immediate: false,
  });

  useEffect(() => {
    if (skipNextAutoScrollRef.current) {
      skipNextAutoScrollRef.current = false;
      return;
    }
    const el = streamRef.current;
    if (!el) return;
    if ((state?.messages?.length ?? 0) === 0 && !pendingUserText) {
      el.scrollTop = 0;
      return;
    }
    el.scrollTop = el.scrollHeight;
  }, [state?.messages?.length, pendingUserText, sending]);

  const openDrawerTo = (tab: DrawerTab) => {
    if (authRequired) {
      handleSignIn();
      return;
    }
    setDrawerTab(tab);
    setDrawerOpen(true);
  };

  const openChannelsFromArea = (area: 'odi_chat' | 'odi_drawer', platform?: ChannelPlatform) => {
    if (authRequired || cloudGuestBlocked) {
      handleSignIn(platform ?? 'channels');
      return;
    }
    trackV2ElementClicked(
      {
        page: 'chat',
        scene: 'odi',
        area,
        element: 'odi_open_channels',
        option_value: platform ?? 'channels',
      },
      { studio: 'odi', workType: 'none' },
    );
    if (platform && onConnectPlatform) onConnectPlatform(platform);
    else onOpenChannels?.();
  };

  const handlePickPlatform = (platform: ChannelPlatform) => openChannelsFromArea('odi_chat', platform);
  const handleManageChannels = () => openChannelsFromArea('odi_chat');

  const actions = usePersonalAgentActions({
    odiRequest,
    applySnapshot,
    t,
    showToast: toast.showToast,
    onAuthRequired: () => setAuthRequired(true),
    state,
    setState,
    nameDraft,
    setNameDraft,
    setDrawerOpen,
    openDrawerTo,
    model: selection?.model,
    composerText,
    setComposerText,
    setCursorPos,
    setPaletteDismissed,
    attachedTarget,
    setAttachedTarget,
    briefs,
    replyTarget,
    setReplyTarget,
    sending,
    setSending,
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
  });

  const guestDrawer = authRequired || cloudGuestBlocked;
  const restoreDrawer = (intent: DrawerIntent) => {
    setDrawerDraft(intent);
    setDrawerTab(intent.tab);
    setScheduleComposerOpen(false);
    setDrawerOpen(true);
  };

  const resumeDrawer = async (intent: DrawerIntent) => {
    if (!intent.input) {
      openDrawerTo(intent.tab);
      return;
    }
    const epoch = accountEpochRef.current;
    setSavingSettings(true);
    try {
      const next = await odiRequest<PersonalAgentStateSnapshot>('personal-agent/profile', 'PATCH', intent.input);
      if (epoch !== accountEpochRef.current) return;
      setNameDraft(applySnapshot(next).profile.name);
      setDrawerDraft(null);
      setScheduleComposerOpen(false);
      setDrawerTab(intent.tab);
      setDrawerOpen(true);
      toast.showToast(t('Settings saved'), 'info');
    } catch (err) {
      if (epoch !== accountEpochRef.current) return;
      restoreDrawer(intent);
      toast.showToast(err instanceof Error ? err.message : t('Session action failed.'), 'error');
    } finally {
      if (epoch === accountEpochRef.current) setSavingSettings(false);
    }
  };

  const { signIn: handleSignIn, cancel: cancelGuestAction, prompt, dismiss, confirm } = useOdiGuestLogin({
    resumeDrawer,
    restoreDrawer,
    draft: composerText,
    restore: setComposerText,
    onSignIn,
    ready: !authRequired && !cloudGuestBlocked && !cloudAuthHydrating && !loading && Boolean(state),
    guest: cloudGuestBlocked && !cloudAuthHydrating,
    channelsReady,
    send: () => void actions.handleSend(),
    connect: handlePickPlatform,
    manage: handleManageChannels,
  });

  const handleGatedSend = async (overrideText?: string) => {
    if (authRequired || cloudGuestBlocked) {
      if (!overrideText && composerText.trim()) handleSignIn('send');
      else handleSignIn();
      return;
    }
    if (cloudAuthHydrating || !state) return;
    await actions.handleSend(overrideText);
  };

  const { activeTrigger, paletteResult, openTriggerButton } = usePersonalAgentPalette({
    composerText,
    cursorPos,
    paletteDismissed: paletteDismissed || authRequired,
    composerRef,
    state,
    connectedPlatforms,
    t,
    setComposerText,
    setCursorPos,
    setPaletteDismissed,
    setPaletteIndex,
    setAttachedTarget,
    setAlertsOpen,
    setScheduleComposerOpen,
    handleSend: handleGatedSend,
    handlePickPlatform,
    handleManageChannels,
    openDrawerTo,
  });

  const activities = state?.activities ?? [];
  const schedules = state?.schedules ?? [];
  const pendingActivities = activities.filter((a) => a.status === 'in_progress' || a.status === 'waiting');
  const alertItems = useMemo<AlertItem[]>(() => {
    const items: AlertItem[] = [];
    for (const s of state?.sessions ?? []) {
      if (s.pendingApprovalCount > 0) {
        items.push({
          id: `appr-${s.chatId}`,
          title: s.title,
          summary: `${s.pendingApprovalCount} ${t('approval')}`,
          chatId: s.chatId,
          isWaiting: true,
        });
      }
    }
    for (const m of (state?.messages ?? []).filter((msg) => msg.proactive).slice(-5).reverse()) {
      items.push({
        id: m.id,
        title: m.title || t('Proactive update'),
        summary: m.text.replace(/\s+/g, ' ').slice(0, 96),
        chatId: m.source.workerChatId,
      });
    }
    return items;
  }, [state?.sessions, state?.messages, t]);

  const activeSession = useMemo(() => {
    if (!state?.profile.activeWorkerChatId) return null;
    return state.sessions.find((s) => s.chatId === state.profile.activeWorkerChatId) ?? null;
  }, [state]);

  const isPaused = Boolean(state?.profile.paused);
  const showProactiveUpdatesToggle = !cloudDiskless;
  const sessions = state?.sessions ?? [];
  const hasApproval = sessions.some((s) => s.pendingApprovalCount > 0);
  const isWaiting = sessions.some((s) => s.state === 'waiting') || pendingActivities.some((a) => a.status === 'waiting');
  const isRunning = sessions.some((s) => s.state === 'running') || pendingActivities.some((a) => a.status === 'in_progress');
  const hasDrawerAttention = hasApproval || isWaiting || isRunning;
  const uniqueActivePlatforms = [...connectedPlatforms.keys()].slice(0, 3);
  const messages = useMemo(() => {
    const live = state?.messages ?? [];
    if (archivedPrefix.length === 0) return live;
    const liveIds = new Set(live.map((m) => m.id));
    const older = archivedPrefix.filter((m) => !liveIds.has(m.id));
    if (older.length === 0) return live;
    return [...older, ...live];
  }, [archivedPrefix, state?.messages]);
  const hasMoreOlder = archivedHasMore ?? Boolean(state?.contextStatus?.hasMoreOlderMessages);
  const olderRemainingCount = Math.max(0, (state?.contextStatus?.totalMessages ?? messages.length) - messages.length);
  const displayName = state?.profile.name || DEFAULT_PERSONAL_AGENT_NAME;
  const pendingApprovalTotal = state?.workspaceSummary.pendingApprovals ?? 0;
  const isEmptyThread = messages.length === 0 && !pendingUserText;
  const isEmptyChannelOnboarding = isEmptyThread && enabledChannels.length === 0;

  const { mood, text: statusText, dot } = resolveAgentPresence({
    authRequired: authRequired && Boolean(state),
    error,
    isPaused,
    loading,
    hasState: Boolean(state),
    sending,
    busySessionId,
    hasApproval: hasApproval || pendingApprovalTotal > 0,
    failed: activeSession?.state === 'failed',
    isWaiting,
    isRunning: isRunning || (state?.workspaceSummary.runningSessions ?? 0) > 0,
    t,
  });
  const avatarExpression = mood !== 'idle' ? mood : reaction?.mood
    ?? (composerFocused ? (typing ? 'typing' : 'listening') : 'idle');

  const identityRef = useOdiIdentityTransition();
  const identity = (
    <OdiIdentity
      identityRef={identityRef}
      isEmptyThread={isEmptyThread}
      displayName={displayName}
      avatarExpression={avatarExpression}
      statusText={statusText}
      dot={dot}
    />
  );

  const closeDrawer = () => {
    setDrawerOpen(false);
    setDrawerDraft(null);
    setScheduleComposerOpen(false);
  };

  return (
    <div className="om-pa-canvas">
      {guestDrawer && prompt && (
        <OdiGuestLoginModal action={prompt.action} confirm={confirm} dismiss={dismiss} />
      )}
      <div className="om-pa-stage">
        <PersonalAgentHeader
          displayName={displayName}
          identity={isEmptyThread ? null : identity}
          drawerOpen={drawerOpen}
          hasDrawerAttention={hasDrawerAttention}
          enabledChannelCount={enabledChannels.length}
          uniqueActivePlatforms={uniqueActivePlatforms}
          hideConnectChannel={isEmptyChannelOnboarding}
          alertsOpen={alertsOpen}
          alertItems={alertItems}
          pendingApprovalTotal={pendingApprovalTotal}
          error={error}
          onToggleDrawer={() => {
            if (authRequired || cloudGuestBlocked) setDrawerTab('customize');
            setDrawerOpen((prev) => !prev);
          }}
          onManageChannels={handleManageChannels}
          onAlertsOpenChange={setAlertsOpen}
          onRefresh={() => void loadState(false)}
        />

        <PersonalAgentChatStream
          streamRef={streamRef}
          loading={loading}
          hasState={Boolean(state)}
          messages={messages}
          pendingUserText={pendingUserText}
          pendingReplyTo={pendingReplyTo}
          pendingBaselineCount={pendingBaselineCount}
          hasMoreOlder={hasMoreOlder}
          loadingOlder={loadingOlder}
          olderRemainingCount={olderRemainingCount}
          displayName={displayName}
          emptyIdentity={identity}
          highlightedMsgId={highlightedMsgId}
          copiedMsgId={copiedMsgId}
          savedMsgId={savedMsgId}
          activeWorkerChatId={state?.profile.activeWorkerChatId ?? null}
          busySessionId={busySessionId}
          sending={sending}
          enabledChannelCount={enabledChannels.length}
          uniqueActivePlatforms={uniqueActivePlatforms}
          onPickPlatform={handlePickPlatform}
          onManageChannels={handleManageChannels}
          onLoadOlderMessages={() => void actions.handleLoadOlderMessages()}
          onCopyMessage={(item) => void actions.handleCopyMessage(item)}
          onCopyCode={actions.handleCopyCode}
          onToggleReaction={(id, emoji) => void actions.handleToggleReaction(id, emoji)}
          onReplyMessage={actions.handleReplyMessage}
          onJumpToMessage={(id) => void actions.handleJumpToMessage(id)}
          onReuseMessage={actions.handleReuseMessage}
          onResendMessage={(text) => void handleGatedSend(text)}
          onSaveMessageToMemory={(item) => void actions.handleSaveMessageToMemory(item)}
          onActionButton={actions.handleActionButton}
          onCopyLink={actions.handleCopyLink}
        />

        <PersonalAgentDock
            composerRef={composerRef}
            onSelectionChange={setSelection}
            onGuestModelPick={() => handleSignIn()}
            authRequired={authRequired}
            authPending={!authRequired && (cloudAuthHydrating || (loading && !state))}
            isEmpty={isEmptyThread}
            composerFocused={composerFocused}
            showChannelBanner={false}
            onDismissBanner={() => {}}
            activeWorkerChatId={state?.profile.activeWorkerChatId ?? null}
            activeSession={activeSession}
            onClearFocus={() => void actions.handleClearFocus()}
            activeTrigger={activeTrigger}
            paletteResult={paletteResult}
            paletteIndex={paletteIndex}
            setPaletteIndex={setPaletteIndex}
            setPaletteDismissed={setPaletteDismissed}
            replyTarget={replyTarget}
            onClearReply={() => setReplyTarget(null)}
            displayName={displayName}
            attachedTarget={attachedTarget}
            onClearAttached={() => setAttachedTarget(null)}
            composerText={composerText}
            onComposerChange={(nextText, cursor) => {
              cancelGuestAction();
              setComposerText(nextText);
              setCursorPos(cursor);
              setPaletteDismissed(false);
              setPaletteIndex(0);
              setTyping(Boolean(nextText));
              if (reaction?.mood === 'happy') setReaction(null);
            }}
            onComposerCursor={setCursorPos}
            onComposerFocus={() => setComposerFocused(true)}
            onComposerBlur={() => {
              setComposerFocused(false);
              setTyping(false);
            }}
            onOpenTriggerButton={openTriggerButton}
            onPickPlatform={handlePickPlatform}
            onManageChannels={handleManageChannels}
            sending={sending}
            onSend={() => void handleGatedSend()}
          />
      </div>

      {drawerOpen && (
        <div
          className="om-pa-drawer-backdrop"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeDrawer();
          }}
        >
          <Suspense fallback={null}>
            <LazyPersonalAgentDrawer
              key={guestDrawer ? 'guest' : drawerDraft ? 'retry' : 'account'}
            drawerDraft={drawerDraft}
            savingSettings={savingSettings}
            onGuestView={guestDrawer ? tab => handleSignIn({ tab }) : undefined}
            onSaveSettings={guestDrawer || drawerDraft?.tab === 'customize'
              ? (input: GuestSettings) => (guestDrawer ? handleSignIn : resumeDrawer)({ tab: 'customize', input })
              : undefined}
            displayName={displayName}
            isPaused={isPaused}
            proactivePushEnabled={!isPaused && state?.profile.proactivePushEnabled !== false}
            showProactiveUpdates={showProactiveUpdatesToggle}
            drawerTab={drawerTab}
            onChangeTab={setDrawerTab}
            onClose={closeDrawer}
            state={state}
            connectedPlatforms={connectedPlatforms}
            busySessionId={busySessionId}
            nameDraft={nameDraft}
            onNameDraftChange={setNameDraft}
            onRenameCommit={() => void actions.handleRenameCommit()}
            onToggleProactivePush={(enabled) => void actions.handleToggleProactivePush(enabled)}
            onResumePaused={() => void actions.handleResumePaused()}
            onSavePersona={actions.handleSavePersona}
            onChatToAdjustPersona={actions.handleChatToAdjustPersona}
            onSessionAction={(chatId, action) => void actions.handleSessionAction(chatId, action, undefined, 'odi_drawer')}
            onOpenChat={(chatId) => navigateInternal(`/agent/${encodeURIComponent(chatId)}`)}
            onAddMemory={actions.handleAddMemory}
            onDeleteMemory={actions.handleDeleteMemory}
            onPickPlatform={(platform) => openChannelsFromArea('odi_drawer', platform)}
            onManageChannels={() => openChannelsFromArea('odi_drawer')}
            onCopyLink={actions.handleCopyLink}
            onOpenInternal={navigateInternal}
            compacting={compacting}
            onCompactContext={(focus) => actions.handleCompactContext(focus)}
            onSearchArchive={actions.handleSearchArchive}
            onExportArchive={actions.handleExportArchive}
            onDeleteArchivedMessage={actions.handleDeleteArchivedMessage}
            onJumpToMessage={(id) => void actions.handleJumpToMessage(id)}
            schedules={schedules}
            scheduleComposerOpen={scheduleComposerOpen}
            onToggleScheduleComposer={setScheduleComposerOpen}
            onCreateSchedule={actions.handleCreateSchedule}
            onUpdateSchedule={actions.handleUpdateSchedule}
              onRunScheduleNow={actions.handleRunScheduleNow}
              onDeleteSchedule={actions.handleDeleteSchedule}
            />
          </Suspense>
        </div>
      )}
      <StudioToastViewport {...toast} />
    </div>
  );
}

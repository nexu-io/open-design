import { useChannelEditorScroll } from './channels/useChannelEditorScroll';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { recordPerformanceMetric } from '../../../packages/observability/browser';
import type {
  ChannelCreateInput,
  ChannelCredentialsInput,
  ChannelPairingRecord,
  ChannelPlatform,
  ChannelSummary,
  ChannelTestResult,
  ChannelUpdateInput,
} from '../../../shared/channels';
import { generateRandomUuid } from '../../../tracking/v2/contract.ts';
import { gatewayRequest, type CloudApiError } from './gatewayClient';
import { isOdSilentSignInPending } from './odSilentSignIn';
import { useAccountSummary } from './AccountSettings';
import { trackV2ElementClicked, trackV2ElementViewedWithEntryId } from './trackingV2';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useI18n } from '../i18n/I18n';
import { useDialogBehavior } from '../components/ui/useDialogBehavior';
import { useToast } from '../hooks/useToast';
import { useVisibilityPolling } from '../hooks/useVisibilityPolling';
import { ChannelSettingsLayout } from './ChannelSettingsLayout';
import { ChannelEditorForm } from './channels/ChannelEditorForm';
import { ChannelSavedCard } from './channels/ChannelSavedCard';
import { ChannelPairingHandoffBanner, ChannelPlatformCatalogGrid } from './channels/ChannelSettingsExtras';
import { useCloudAuthGate, useSequencedLoadAbort } from './channels/cloudAuthGate';
import { useChannelPairingDeepLink } from './channels/useChannelPairingDeepLink';
import { useChannelWorkspaceSync } from './channels/useChannelWorkspaceSync';
import {
  CLOUD_PLATFORM_BY_ID,
  createEmptyForm,
  extractChannelErrorMeta,
  formatChannelErrorToastMessage,
  formatChannelTestSuccessMessage,
  formFromChannel,
  isChannelAuthRequiredError,
  isSupportedPlatform,
  pruneRecoveredSavedTestErrors,
  startChannelSignIn,
  type ChannelErrorMeta,
  type ChannelFormState,
  type ChannelsListResponse,
  type PairingsResponse,
  type SavedTestErrorEntry,
} from './channels/channelSettingsConfig';
import './channelSettings.css';
import './channelSettings-overflow.css';
import './channels/channelSettingsExtras.css';
export type ChannelSettingsProps = {
  view?: 'channels' | 'personal-agent';
  onNavigateView?: (nextView: 'channels' | 'personal-agent') => void;
  onSignIn?: () => void;
};
export function ChannelSettings({ view = 'channels', onSignIn }: ChannelSettingsProps = {}) {
  const { t, locale } = useI18n();
  const tRef = useRef(t);
  tRef.current = t;
  const toast = useToast();
  const {
    cloudDiskless,
    silentSignInPending,
    guest: cloudGuestBlocked,
    hydrating: cloudAuthHydrating,
    initialGuest,
  } = useCloudAuthGate();
  const { account: hostedAccount, refresh: refreshHostedAccount } = useAccountSummary({ eager: false });
  const activeWorkspaceId = hostedAccount?.state === 'signed-in' ? (hostedAccount.activeWorkspace?.id ?? null) : null;
  const activeWorkspaceName = hostedAccount?.state === 'signed-in'
    ? (hostedAccount.activeWorkspace?.name?.trim() || null)
    : null;
  const [channelsModalOpen, setChannelsModalOpen] = useState(false);
  const [selectedPlatform, setSelectedPlatform] = useState<ChannelPlatform>('feishu');
  const channelsModalRef = useRef<HTMLDivElement | null>(null);
  const [guideChannelId, setGuideChannelId] = useState<string | null>(null);
  const [channels, setChannels] = useState<ChannelSummary[]>([]);
  const [loading, setLoading] = useState(!initialGuest);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [authRequired, setAuthRequired] = useState(initialGuest);
  const [reloadSeq, setReloadSeq] = useState(0);
  const [formOpen, setFormOpen] = useState(false);
  const { editorContainerRef, setEditorScrollSeq } = useChannelEditorScroll(view === 'channels' && formOpen);
  const [form, setForm] = useState<ChannelFormState>(() => createEmptyForm('feishu'));
  const [revealedSecrets, setRevealedSecrets] = useState<Record<string, boolean>>({});
  const [testingDraft, setTestingDraft] = useState(false);
  const [testResult, setTestResult] = useState<ChannelTestResult | null>(null);
  const [testErrorMeta, setTestErrorMeta] = useState<ChannelErrorMeta | null>(null);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [formErrorMeta, setFormErrorMeta] = useState<ChannelErrorMeta | null>(null);
  const [savedTestErrors, setSavedTestErrors] = useState<Record<string, SavedTestErrorEntry>>({});
  const [busyChannelId, setBusyChannelId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [pairingsChannelId, setPairingsChannelId] = useState<string | null>(null);
  const [pairings, setPairings] = useState<ChannelPairingRecord[]>([]);
  const [pairingsLoading, setPairingsLoading] = useState(false);
  const [pairingsError, setPairingsError] = useState<string | null>(null);
  const [decidingPairingId, setDecidingPairingId] = useState<string | null>(null);
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [lastInviteCode, setLastInviteCode] = useState<string | null>(null);
  const { mountedRef, abortInflightLoad, beginLoad } = useSequencedLoadAbort();
  const editingIdRef = useRef<string | null>(form.editingId);
  editingIdRef.current = form.editingId;
  const signInEntryIdRef = useRef<string | undefined>(undefined);
  const trackingCtx = useMemo(
    () =>
      view === 'personal-agent'
        ? {
            page: 'chat' as const,
            scene: 'odi' as const,
            studio: 'odi' as const,
            hookId: 'odi_signin' as const,
          }
        : {
            page: 'settings' as const,
            scene: 'channels' as const,
            studio: 'none' as const,
            hookId: 'channels_signin' as const,
          },
    [view],
  );
  const authGateVisible = authRequired && !(loading && channels.length === 0) && (view === 'channels' || channelsModalOpen);
  useEffect(() => {
    if (!authGateVisible) return;
    const { entryId } = trackV2ElementViewedWithEntryId(
      {
        page: trackingCtx.page,
        scene: trackingCtx.scene,
        area: 'channels_setup',
        element: 'sign_in',
        hook_id: trackingCtx.hookId,
      },
      { studio: trackingCtx.studio, workType: 'none', viewKey: `${trackingCtx.hookId}_${view}` },
    );
    if (entryId) signInEntryIdRef.current = entryId;
  }, [authGateVisible, trackingCtx, view]);
  const pairingsSeqRef = useRef(0);
  const resetFormState = useCallback(() => {
    setFormOpen(false);
    setForm(createEmptyForm('feishu'));
    setRevealedSecrets({});
  }, []);
  const handleWorkspaceSignedOut = useCallback(() => {
    setLoading(false);
  }, []);
  const handleWorkspaceReset = useCallback((blocked: boolean) => {
    if (!blocked) {
      setAuthRequired(false);
      setLoading(true);
    }
  }, []);
  const handleWorkspaceReload = useCallback(() => {
    setReloadSeq((seq) => seq + 1);
  }, []);
  const resetWorkspaceScopedState = useCallback(() => {
    pairingsSeqRef.current += 1;
    setChannels([]);
    setGuideChannelId(null);
    setLoadError(null);
    setFormError(null);
    setFormErrorMeta(null);
    setTestResult(null);
    setTestErrorMeta(null);
    setSavedTestErrors({});
    setBusyChannelId(null);
    setConfirmDeleteId(null);
    setPairingsChannelId(null);
    setPairings([]);
    setPairingsError(null);
    setDecidingPairingId(null);
    setCreatingInvite(false);
    setLastInviteCode(null);
  }, []);
  const clearSavedTestError = useCallback((channelId: string) => {
    setSavedTestErrors((prev) => {
      if (!prev[channelId]) return prev;
      const next = { ...prev };
      delete next[channelId];
      return next;
    });
  }, []);
  const reportSavedTestFailure = useCallback(
    (channel: ChannelSummary, message: string, meta?: ChannelErrorMeta | null) => {
      setSavedTestErrors((prev) => ({
        ...prev,
        [channel.id]: { message, ...meta, channelStatus: channel.status, channelUpdatedAt: channel.updatedAt, channelLastConnectedAt: channel.lastConnectedAt },
      }));
      toast.showToast(
        formatChannelErrorToastMessage({ platform: channel.platform, locale, rawMessage: message, code: meta?.code, httpStatus: meta?.httpStatus, fallback: t('Connection test failed.') }),
        'error',
        'feedback',
      );
    },
    [locale, t, toast],
  );
  const handleSignIn = useCallback(() => {
    const entryId = signInEntryIdRef.current ?? generateRandomUuid();
    signInEntryIdRef.current = entryId;
    trackV2ElementClicked(
      {
        page: trackingCtx.page,
        scene: trackingCtx.scene,
        area: 'channels_setup',
        element: 'sign_in',
        hook_id: trackingCtx.hookId,
        entry_id: entryId,
      },
      { studio: trackingCtx.studio, workType: 'none' },
    );
    startChannelSignIn(onSignIn, {
      hookId: trackingCtx.hookId,
      entryId,
      studio: trackingCtx.studio,
    });
  }, [onSignIn, trackingCtx]);
  const handleAuthRequired = useCallback(() => {
    setAuthRequired(true);
    resetWorkspaceScopedState();
  }, [resetWorkspaceScopedState]);
  const loadChannels = useCallback(
    async (opts?: { silent?: boolean; signal?: AbortSignal; throwOnError?: boolean }) => {
      const attempt = beginLoad(opts?.signal);
      if (!attempt) return;
      let deferredForSilentAuth = false;
      if (!opts?.silent) {
        setLoading(true);
        setLoadError(null);
      }
      try {
        const data = await gatewayRequest<ChannelsListResponse>(
          'channels',
          'GET',
          undefined,
          { signal: attempt.signal, suppressAuthRecovery: true },
        );
        if (!attempt.isCurrent()) return;
        const list = Array.isArray(data?.channels)
          ? data.channels.filter((item) => isSupportedPlatform(item.platform))
          : [];
        setChannels(list);
        setSavedTestErrors((prev) => pruneRecoveredSavedTestErrors(prev, list));
        setAuthRequired(false);
        setLoadError(null);
      } catch (err) {
        if (!attempt.isCurrent()) return;
        const rawStatus = (err as CloudApiError)?.status;
        const status = typeof rawStatus === 'number' ? rawStatus : null;
        // Hold off surfacing a 401 error while silent sign-in is still in flight on cold start.
        if (status === 401 && isOdSilentSignInPending()) {
          deferredForSilentAuth = true;
          if (!opts?.silent) setLoadError(null);
          return;
        }
        if (isChannelAuthRequiredError(err)) {
          handleAuthRequired();
        } else if (!opts?.silent) {
          setAuthRequired(false);
          setLoadError(err instanceof Error ? err.message : tRef.current('Could not load channels.'));
        }
        if (opts?.throwOnError) {
          throw err;
        }
      } finally {
        attempt.release();
        if (attempt.isLatest() && !opts?.silent && !deferredForSilentAuth) {
          setLoading(false);
        }
      }
    },
    [beginLoad, handleAuthRequired],
  );
  useEffect(() => {
    if (cloudAuthHydrating) {
      abortInflightLoad();
      return;
    }
    if (cloudGuestBlocked) {
      abortInflightLoad();
      handleAuthRequired();
      setLoading(false);
      return;
    }
    void loadChannels();
  }, [abortInflightLoad, cloudAuthHydrating, cloudGuestBlocked, handleAuthRequired, loadChannels, reloadSeq]);
  useChannelWorkspaceSync({
    mountedRef,
    editingIdRef,
    activeWorkspaceId,
    cloudDiskless,
    authRequired,
    cloudGuestBlocked,
    cloudAuthHydrating,
    abortInflightLoad,
    handleAuthRequired,
    resetWorkspaceScopedState,
    resetFormState,
    onSignedOut: handleWorkspaceSignedOut,
    onWorkspaceReset: handleWorkspaceReset,
    onTriggerReload: handleWorkspaceReload,
    refreshHostedAccount,
  });
  const hasEnabledChannel = useMemo(() => channels.some((item) => item.enabled), [channels]);
  const initialAuthPending = (loading && channels.length === 0 && !authRequired) || cloudAuthHydrating;
  const pollChannels = useCallback(
    (signal: AbortSignal) => loadChannels({ silent: true, signal, throwOnError: true }),
    [loadChannels],
  );
  useVisibilityPolling(pollChannels, {
    intervalMs: 15_000,
    enabled: !authRequired && !cloudGuestBlocked && !cloudAuthHydrating && hasEnabledChannel && view === 'channels',
    immediate: false,
  });
  const loadPairings = useCallback(async (channelId: string): Promise<ChannelPairingRecord[]> => {
    const reqSeq = ++pairingsSeqRef.current;
    setPairingsLoading(true);
    setPairingsError(null);
    try {
      const res = await gatewayRequest<PairingsResponse>(
        `channels/${encodeURIComponent(channelId)}/pairings`,
        'GET',
        undefined,
        { suppressAuthRecovery: true },
      );
      if (!mountedRef.current || reqSeq !== pairingsSeqRef.current) return [];
      const next = Array.isArray(res?.pairings) ? res.pairings : [];
      setPairings(next);
      return next;
    } catch (err) {
      if (!mountedRef.current || reqSeq !== pairingsSeqRef.current) return [];
      if (isChannelAuthRequiredError(err)) {
        handleAuthRequired();
        return [];
      }
      setPairingsError(err instanceof Error ? err.message : t('Could not load pairing requests.'));
      return [];
    } finally {
      if (mountedRef.current && reqSeq === pairingsSeqRef.current) setPairingsLoading(false);
    }
  }, [handleAuthRequired, mountedRef, t]);
  const openCreateForm = useCallback((platform: ChannelPlatform, options?: { trackConnectCta?: boolean }): boolean => {
    if (silentSignInPending) return false;
    if (authRequired) {
      handleSignIn();
      return false;
    }
    if (options?.trackConnectCta) {
      trackV2ElementClicked(
        {
          page: trackingCtx.page,
          scene: trackingCtx.scene,
          area: 'channels_setup',
          element: 'channel_connect_cta',
          option_value: platform,
        },
        { studio: trackingCtx.studio, workType: 'none' },
      );
    }
    setSelectedPlatform(platform);
    setForm(createEmptyForm(platform));
    setRevealedSecrets({});
    setTestResult(null);
    setTestErrorMeta(null);
    setFormError(null);
    setFormErrorMeta(null);
    setFormOpen(true);
    setEditorScrollSeq((prev) => prev + 1);
    return true;
  }, [authRequired, handleSignIn, setEditorScrollSeq, silentSignInPending, trackingCtx]);
  const openEditForm = useCallback((channel: ChannelSummary) => {
    setSelectedPlatform(channel.platform);
    setForm(formFromChannel(channel));
    setRevealedSecrets({});
    setTestResult(null);
    setTestErrorMeta(null);
    setFormError(null);
    setFormErrorMeta(null);
    setFormOpen(true);
    setEditorScrollSeq((prev) => prev + 1);
  }, [setEditorScrollSeq]);
  const closeForm = useCallback(() => {
    setFormOpen(false);
    setFormError(null);
    setFormErrorMeta(null);
    setTestResult(null);
    setTestErrorMeta(null);
  }, []);
  const activeSpec = CLOUD_PLATFORM_BY_ID[form.platform];
  const editingChannel = useMemo(
    () => (form.editingId ? channels.find((item) => item.id === form.editingId) ?? null : null),
    [channels, form.editingId],
  );
  const buildCleanedCredentials = useCallback((): ChannelCredentialsInput => {
    const out: ChannelCredentialsInput = {};
    for (const field of activeSpec.fields) {
      const value = (form.credentials[field.key] ?? '').trim();
      if (value) out[field.key] = value;
    }
    return out;
  }, [activeSpec.fields, form.credentials]);
  const buildConfigPayload = useCallback(() => ({
    ...(form.platform === 'feishu' ? { domain: form.feishuDomain } : {}),
    accessPolicy: form.accessPolicy,
    groupRequireMention: form.groupRequireMention,
    allowWebDeploy: form.allowWebDeploy,
  }), [form.platform, form.feishuDomain, form.accessPolicy, form.groupRequireMention, form.allowWebDeploy]);
  const handleTestDraft = async () => {
    if (authRequired) {
      handleSignIn();
      return;
    }
    trackV2ElementClicked(
      {
        page: trackingCtx.page,
        scene: trackingCtx.scene,
        area: 'channels_setup',
        element: 'channel_bot_test',
        option_value: form.platform,
      },
      { studio: trackingCtx.studio, workType: 'none' },
    );
    const startedAt = typeof performance !== 'undefined' ? performance.now() : 0;
    setTestingDraft(true);
    setTestResult(null);
    setTestErrorMeta(null);
    setFormError(null);
    setFormErrorMeta(null);
    try {
      const result = await gatewayRequest<ChannelTestResult>('channels/test', 'POST', {
        platform: form.platform,
        name: form.name.trim() || activeSpec.name,
        transport: activeSpec.transport,
        config: buildConfigPayload(),
        credentials: buildCleanedCredentials(),
        ...(form.editingId ? { channelId: form.editingId } : {}),
      }, { suppressAuthRecovery: true });
      if (!mountedRef.current) return;
      recordPerformanceMetric(
        'channels.test_connection_ms',
        Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - startedAt)),
        {
          unit: 'millisecond',
          attributes: {
            platform: form.platform,
            outcome: result.ok ? 'ok' : 'error',
            mode: 'draft',
          },
        },
      );
      setTestResult(result);
      if (result.ok) {
        toast.showToast(formatChannelTestSuccessMessage(result, t), 'info');
      } else if (result.errorCode) {
        setTestErrorMeta({ code: result.errorCode });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      if (isChannelAuthRequiredError(err)) {
        handleAuthRequired();
        return;
      }
      recordPerformanceMetric(
        'channels.test_connection_ms',
        Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - startedAt)),
        {
          unit: 'millisecond',
          attributes: {
            platform: form.platform,
            outcome: 'error',
            mode: 'draft',
          },
        },
      );
      setTestErrorMeta(extractChannelErrorMeta(err));
      setTestResult({
        ok: false,
        error: err instanceof Error ? err.message : t('Connection test failed.'),
      });
    } finally {
      if (mountedRef.current) setTestingDraft(false);
    }
  };
  const handleSave = async (event: React.FormEvent) => {
    event.preventDefault();
    if (authRequired) {
      handleSignIn();
      return;
    }
    trackV2ElementClicked(
      {
        page: trackingCtx.page,
        scene: trackingCtx.scene,
        area: 'channels_setup',
        element: 'channel_bot_save',
        option_value: form.platform,
      },
      { studio: trackingCtx.studio, workType: 'none' },
    );
    setSaving(true);
    setFormError(null);
    setFormErrorMeta(null);
    try {
      const credentials = buildCleanedCredentials();
      const config = buildConfigPayload();
      if (form.editingId) {
        const patch: ChannelUpdateInput = {
          name: form.name.trim() || activeSpec.name,
          enabled: form.enabled,
          transport: activeSpec.transport,
          ...(Object.keys(credentials).length > 0 ? { credentials } : {}),
          config,
        };
        await gatewayRequest<{ channel?: ChannelSummary }>(
          `channels/${encodeURIComponent(form.editingId)}`,
          'PATCH',
          patch,
          { suppressAuthRecovery: true },
        );
      } else {
        const missing = activeSpec.fields.filter((field) => !credentials[field.key]);
        if (missing.length > 0) {
          setFormError(t('Please enter all required credentials.'));
          setSaving(false);
          return;
        }
        const payload: ChannelCreateInput = {
          platform: form.platform,
          name: form.name.trim() || activeSpec.name,
          enabled: form.enabled,
          transport: activeSpec.transport,
          credentials,
          config,
        };
        await gatewayRequest<{ channel?: ChannelSummary }>('channels', 'POST', payload, {
          suppressAuthRecovery: true,
        });
      }
      if (!mountedRef.current) return;
      if (form.editingId) {
        clearSavedTestError(form.editingId);
      }
      toast.showToast(t('Channel saved'), 'info');
      setFormOpen(false);
      await loadChannels({ silent: true });
    } catch (err) {
      if (!mountedRef.current) return;
      if (isChannelAuthRequiredError(err)) {
        handleAuthRequired();
        return;
      }
      setFormErrorMeta(extractChannelErrorMeta(err));
      setFormError(err instanceof Error ? err.message : t('Could not save channel.'));
    } finally {
      if (mountedRef.current) setSaving(false);
    }
  };
  const handleOwnerClaim = async (channel: ChannelSummary, recovery?: ChannelPairingRecord) => {
    if (!window.confirm(recovery
      ? t('Confirm that {account} is your Feishu account. The old code will expire. Only this account can redeem the new code.', {
          account: [recovery.externalSenderName, recovery.externalSenderId].filter(Boolean).join(' · '),
        })
      : channel.ownerClaimCode
      ? t('Revoke this code and issue a new one?')
      : t('Disconnect the current owner and issue a new private code?'))) return;
    setBusyChannelId(channel.id);
    try {
      await gatewayRequest(`channels/${encodeURIComponent(channel.id)}/owner-claim`, 'POST', {
        ownerSenderId: channel.config.ownerSenderId ?? null,
        ownerBindingId: channel.config.ownerBindingId ?? null,
        ...(recovery ? { recoveryPairingId: recovery.id } : {}),
      });
      await loadChannels({ silent: true });
      if (pairingsChannelId === channel.id) await loadPairings(channel.id);
      if (recovery) toast.showToast(t('Send the new code to Odi privately from the confirmed account.'), 'info');
    } catch (err) {
      toast.showToast(err instanceof Error ? err.message : t('Could not update channel.'), 'error');
    } finally {
      if (mountedRef.current) setBusyChannelId(null);
    }
  };

  const handleToggleEnabled = async (channel: ChannelSummary, enabled: boolean) => {
    setBusyChannelId(channel.id);
    try {
      const res = await gatewayRequest<{ channel?: ChannelSummary } | ChannelSummary>(
        `channels/${encodeURIComponent(channel.id)}`,
        'PATCH',
        { enabled },
        { suppressAuthRecovery: true },
      );
      if (!mountedRef.current) return;
      const updated = 'channel' in res && res.channel ? res.channel : (res as ChannelSummary);
      if (!enabled || !(updated && typeof updated.id === 'string' && updated.lastError)) {
        clearSavedTestError(channel.id);
      }
      if (updated && typeof updated.id === 'string') {
        setChannels((prev) => prev.map((item) => (item.id === channel.id ? updated : item)));
      } else {
        await loadChannels({ silent: true });
      }
    } catch (err) {
      if (!mountedRef.current) return;
      if (isChannelAuthRequiredError(err)) {
        handleAuthRequired();
        toast.showToast(t('Sign in to configure messaging channels.'), 'error');
        return;
      }
      toast.showToast(err instanceof Error ? err.message : t('Could not update channel.'), 'error');
    } finally {
      if (mountedRef.current) setBusyChannelId(null);
    }
  };
  const handleTestSaved = async (channel: ChannelSummary) => {
    trackV2ElementClicked(
      {
        page: trackingCtx.page,
        scene: trackingCtx.scene,
        area: 'channels_list',
        element: 'channel_bot_test',
        option_value: channel.platform,
      },
      { studio: trackingCtx.studio, workType: 'none' },
    );
    const startedAt = typeof performance !== 'undefined' ? performance.now() : 0;
    setBusyChannelId(channel.id);
    try {
      const result = await gatewayRequest<ChannelTestResult>(
        `channels/${encodeURIComponent(channel.id)}/test`,
        'POST',
        {},
        { suppressAuthRecovery: true },
      );
      if (!mountedRef.current) return;
      recordPerformanceMetric(
        'channels.test_connection_ms',
        Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - startedAt)),
        {
          unit: 'millisecond',
          attributes: {
            platform: channel.platform,
            outcome: result.ok ? 'ok' : 'error',
            mode: 'saved',
          },
        },
      );
      if (result.ok) {
        clearSavedTestError(channel.id);
        toast.showToast(formatChannelTestSuccessMessage(result, t), 'info');
      } else {
        reportSavedTestFailure(
          channel,
          result.error || result.message || t('Connection test failed.'),
          result.errorCode ? { code: result.errorCode } : null,
        );
      }
      await loadChannels({ silent: true });
    } catch (err) {
      if (!mountedRef.current) return;
      if (isChannelAuthRequiredError(err)) {
        handleAuthRequired();
        toast.showToast(t('Sign in to configure messaging channels.'), 'error');
        return;
      }
      recordPerformanceMetric(
        'channels.test_connection_ms',
        Math.max(0, Math.round((typeof performance !== 'undefined' ? performance.now() : 0) - startedAt)),
        {
          unit: 'millisecond',
          attributes: {
            platform: channel.platform,
            outcome: 'error',
            mode: 'saved',
          },
        },
      );
      reportSavedTestFailure(channel, err instanceof Error ? err.message : t('Connection test failed.'), extractChannelErrorMeta(err));
    } finally {
      if (mountedRef.current) setBusyChannelId(null);
    }
  };
  const handleConfirmDelete = async (channel: ChannelSummary) => {
    trackV2ElementClicked(
      {
        page: trackingCtx.page,
        scene: trackingCtx.scene,
        area: 'channels_list',
        element: 'channel_unbind',
        option_value: channel.platform,
      },
      { studio: trackingCtx.studio, workType: 'none' },
    );
    setBusyChannelId(channel.id);
    try {
      await gatewayRequest(`channels/${encodeURIComponent(channel.id)}`, 'DELETE', undefined, {
        suppressAuthRecovery: true,
      });
      if (!mountedRef.current) return;
      setChannels((prev) => prev.filter((item) => item.id !== channel.id));
      clearSavedTestError(channel.id);
      setConfirmDeleteId(null);
      if (pairingsChannelId === channel.id) {
        setPairingsChannelId(null);
        setPairings([]);
      }
      if (form.editingId === channel.id) {
        setFormOpen(false);
      }
      toast.showToast(t('Channel removed'), 'info');
    } catch (err) {
      if (!mountedRef.current) return;
      if (isChannelAuthRequiredError(err)) {
        handleAuthRequired();
        toast.showToast(t('Sign in to configure messaging channels.'), 'error');
        return;
      }
      toast.showToast(err instanceof Error ? err.message : t('Could not remove channel.'), 'error');
    } finally {
      if (mountedRef.current) setBusyChannelId(null);
    }
  };
  const openPairingsForChannel = useCallback((channelId: string) => {
    setPairingsChannelId(channelId);
    setLastInviteCode(null);
    void loadPairings(channelId);
  }, [loadPairings]);
  const {
    deepLink: pairingDeepLink,
    hasDeepLink: hasPairingDeepLink,
    matchedChannel: matchedDeepLinkChannel,
    dismissDeepLink,
    clearIfMatched: clearMatchedPairingDeepLink,
  } = useChannelPairingDeepLink({
    channels,
    loading,
    authRequired,
    view,
    activeWorkspaceId,
    onAutoOpenPairings: openPairingsForChannel,
  });
  const handleTogglePairings = async (channelId: string) => {
    if (pairingsChannelId === channelId) {
      setPairingsChannelId(null);
      setPairings([]);
      setLastInviteCode(null);
      return;
    }
    setPairingsChannelId(channelId);
    setLastInviteCode(null);
    await loadPairings(channelId);
  };
  const handleCreateInvite = async (channelId: string) => {
    setCreatingInvite(true);
    try {
      const created = await gatewayRequest<{ pairing?: ChannelPairingRecord; joinCommand?: string; code?: string }>(
        `channels/${encodeURIComponent(channelId)}/pairings/invite`,
        'POST',
        {},
        { suppressAuthRecovery: true },
      );
      if (!mountedRef.current) return;
      // Prefer the bare pairing/invite code so users can paste it directly into DM (including Slack without `/` interception).
      const inviteToken = created.pairing?.code || created.code || created.joinCommand || null;
      setLastInviteCode(inviteToken);
      toast.showToast(t('Invite code created'), 'info');
      const loaded = await loadPairings(channelId);
      if (
        mountedRef.current
        && created.pairing
        && !loaded.some((item) => item.id === created.pairing!.id || item.code === created.pairing!.code)
      ) {
        setPairings([created.pairing, ...loaded]);
      }
    } catch (err) {
      if (!mountedRef.current) return;
      if (isChannelAuthRequiredError(err)) {
        handleAuthRequired();
        toast.showToast(t('Sign in to configure messaging channels.'), 'error');
        return;
      }
      toast.showToast(err instanceof Error ? err.message : t('Could not create invite code.'), 'error');
    } finally {
      if (mountedRef.current) setCreatingInvite(false);
    }
  };
  const handleDecidePairing = async (channelId: string, pairingId: string, approved: boolean) => {
    if (approved) {
      const targetChannel = channels.find((item) => item.id === channelId);
      trackV2ElementClicked(
        {
          page: trackingCtx.page,
          scene: trackingCtx.scene,
          area: 'channels_list',
          element: 'channel_pair_confirm',
          ...(targetChannel ? { option_value: targetChannel.platform } : {}),
        },
        { studio: trackingCtx.studio, workType: 'none' },
      );
    }
    setDecidingPairingId(pairingId);
    try {
      await gatewayRequest<ChannelPairingRecord>(
        `channels/${encodeURIComponent(channelId)}/pairings/${encodeURIComponent(pairingId)}/decide`,
        'POST',
        { approved },
        { suppressAuthRecovery: true },
      );
      if (!mountedRef.current) return;
      const decidedCode = pairings.find((item) => item.id === pairingId)?.code ?? null;
      toast.showToast(approved ? t('Pairing approved') : t('Pairing rejected'), 'info');
      clearMatchedPairingDeepLink(channelId, decidedCode);
      await Promise.all([loadPairings(channelId), loadChannels({ silent: true })]);
    } catch (err) {
      if (!mountedRef.current) return;
      if (isChannelAuthRequiredError(err)) {
        handleAuthRequired();
        toast.showToast(t('Sign in to configure messaging channels.'), 'error');
        return;
      }
      toast.showToast(err instanceof Error ? err.message : t('Could not update request.'), 'error');
    } finally {
      if (mountedRef.current) setDecidingPairingId(null);
    }
  };
  const handleFeishuQuickConnected = useCallback(
    (created: ChannelSummary, autoBoundOwner: boolean) => {
      setGuideChannelId(autoBoundOwner ? created.id : null);
      setChannels((prev) => [created, ...prev.filter((item) => item.id !== created.id)]);
      setFormOpen(false);
      setFormError(null);
      setFormErrorMeta(null);
      setTestResult(null);
      setTestErrorMeta(null);
      toast.showToast(
        autoBoundOwner
          ? (created.config.domain === 'lark'
              ? t('Lark connected and linked to your account')
              : t('Feishu connected and linked to your account'))
          : t('Channel saved'),
        'info',
      );
      void loadChannels({ silent: true });
    },
    [loadChannels, t, toast],
  );
  const handleCopyText = async (text: string, feedback: string) => {
    try {
      await navigator.clipboard.writeText(text);
      toast.showToast(feedback, 'info');
    } catch {
      toast.showToast(t('Copy failed'), 'error');
    }
  };
  const closeChannelsModal = useCallback(() => {
    setChannelsModalOpen(false);
    setConfirmDeleteId(null);
  }, []);
  useDialogBehavior({
    open: view === 'personal-agent' && channelsModalOpen,
    onClose: closeChannelsModal,
    containerRef: channelsModalRef,
  });
  const selectModalPlatform = (platform: ChannelPlatform, options?: { trackConnectCta?: boolean }) => {
    setSelectedPlatform(platform);
    if (channels.some((item) => item.platform === platform)) {
      closeForm();
    } else {
      openCreateForm(platform, options);
    }
  };
  const openChannelsModal = (platform?: ChannelPlatform) => {
    if (platform && silentSignInPending) return;
    if (platform && authRequired) {
      handleSignIn();
      return;
    }
    const target = platform ?? channels[0]?.platform ?? 'feishu';
    selectModalPlatform(target);
    setChannelsModalOpen(true);
    void loadChannels({ silent: channels.length > 0 });
  };
  const selectedPlatformChannels = useMemo(
    () => channels.filter((item) => item.platform === selectedPlatform),
    [channels, selectedPlatform],
  );
  const renderPlatformTiles = (mode: 'modal' | 'page') => (
    <ChannelPlatformCatalogGrid
      t={t}
      mode={mode}
      channels={channels}
      selectedPlatform={selectedPlatform}
      formOpen={formOpen}
      editingId={form.editingId}
      formPlatform={form.platform}
      disabled={initialAuthPending}
      onSelectPlatform={(platform) =>
        mode === 'modal'
          ? selectModalPlatform(platform, { trackConnectCta: true })
          : openCreateForm(platform, { trackConnectCta: true })
      }
    />
  );
  const renderSavedCard = (channel: ChannelSummary) => (
    <ChannelSavedCard
      key={channel.id}
      channel={channel}
      onDismissGuide={guideChannelId === channel.id ? () => setGuideChannelId(null) : undefined}
      workspaceName={channel.workspaceName || activeWorkspaceName}
      busy={busyChannelId === channel.id}
      savedTestError={savedTestErrors[channel.id] ?? null}
      pairingsOpen={pairingsChannelId === channel.id}
      highlightedPairingCode={pairingsChannelId === channel.id ? pairingDeepLink.pairingCode : null}
      confirmingDelete={confirmDeleteId === channel.id}
      pairings={pairings}
      pairingsLoading={pairingsLoading}
      pairingsError={pairingsError}
      decidingPairingId={decidingPairingId}
      creatingInvite={creatingInvite}
      lastInviteCode={lastInviteCode}
      onOwnerClaim={handleOwnerClaim}
      onToggleEnabled={handleToggleEnabled}
      onTestSaved={handleTestSaved}
      onTogglePairings={handleTogglePairings}
      onOpenEdit={openEditForm}
      onRequestDelete={setConfirmDeleteId}
      onCancelDelete={() => setConfirmDeleteId(null)}
      onConfirmDelete={handleConfirmDelete}
      onCreateInvite={handleCreateInvite}
      onDecidePairing={handleDecidePairing}
      onCopyText={handleCopyText}
    />
  );
  const editorElement = formOpen && (
    <div ref={editorContainerRef}>
      <ChannelEditorForm
        form={form}
        setForm={setForm}
        activeSpec={activeSpec}
        editingChannel={editingChannel}
        revealedSecrets={revealedSecrets}
        setRevealedSecrets={setRevealedSecrets}
        testingDraft={testingDraft}
        testResult={testResult}
        setTestResult={setTestResult}
        saving={saving}
        formError={formError}
        formErrorMeta={formErrorMeta}
        testErrorMeta={testErrorMeta}
        setFormError={setFormError}
        authRequired={authRequired}
        onSignIn={handleSignIn}
        onAuthRequired={handleAuthRequired}
        onClose={closeForm}
        onSave={handleSave}
        onTestDraft={handleTestDraft}
        onCopyText={handleCopyText}
        onFeishuQuickConnected={handleFeishuQuickConnected}
        trackingContext={trackingCtx}
      />
    </div>
  );
  const pairingHandoffBanner = hasPairingDeepLink && !authRequired && !loading && (
    <ChannelPairingHandoffBanner
      t={t}
      deepLink={pairingDeepLink}
      matchedChannel={matchedDeepLinkChannel}
      onDismiss={dismissDeepLink}
    />
  );
  return <ChannelSettingsLayout
    t={t}
    view={view}
    channels={channels}
    selectedPlatform={selectedPlatform}
    selectedPlatformChannels={selectedPlatformChannels}
    channelsModalOpen={channelsModalOpen}
    channelsModalRef={channelsModalRef}
    loading={loading}
    authRequired={authRequired}
    loadError={loadError}
    formOpen={formOpen}
    activeWorkspaceName={activeWorkspaceName}
    pairingHandoffBanner={pairingHandoffBanner}
    toastViewport={<StudioToastViewport {...toast} />}
    renderPlatformTiles={renderPlatformTiles}
    renderSavedCard={renderSavedCard}
    editorElement={editorElement}
    openChannelsModal={openChannelsModal}
    closeChannelsModal={closeChannelsModal}
    loadChannels={() => void loadChannels()}
    handleSignIn={handleSignIn}
    openCreateForm={(platform) => openCreateForm(platform, { trackConnectCta: true })}
  />;
}

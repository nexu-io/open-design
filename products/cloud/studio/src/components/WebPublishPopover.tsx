import { Button } from 'open-design-ui/button';
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { currentProductId } from '../../../shared/product-identity';
import type { AccountSummary } from '../../../shared/provider-directory';
import type { WebPublicationRecord, WebPublishMode, WebPublishStatusResponse, WebPublishTargetKind } from '../../../shared/web-publish';
import { useI18n, type Translate } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { notifyAccountChanged, startPublishSignIn, usePublishSession } from '../gameHostBoundary/account';
import { useAccountSummary } from '../motion/AccountSettings';
import { WebPublishCollabRow } from './WebPublishCollabRow';
import { gatewayRequest } from '../motion/gatewayClient';
import { notifyProvidersChanged } from '../motion/useProviderDirectory';
import { publishAccountAttribution } from '../motion/pageTracking';
import { newTrackingId, send } from '../motion/reporting';
import { normalizeHookId, sanitizeV2EntityId } from '../../../tracking/v2/contract.ts';
import { trackV2ElementClicked, trackV2ElementViewed } from '../motion/trackingV2';
import { resolveRemixOutputRevision, useCopySyncedVersion } from '../motion/game/gameSkins';
import { Popover } from './ui/Popover';
import { supportsHostedWebPublish, WebPublishApiError, webPublishClient, webPublishErrorKind, type WebPublishErrorKind } from './webPublishClient';
import { buildShareQrDataUrl } from './webPublishQr';
import { WebPublishStatsStrip } from './WebPublishStatsStrip';
import { normalizeWebPublishStats } from './webPublishStats';
import { webPublishActionLabel, webPublishLinkAccessDescription, webPublishNotifyMessage, webPublishSignedOutDescription } from './webPublishMotionCopy';
import { WebPublishCommunityAction } from './WebPublishCommunityAction';
import './webPublishPopover.css';
import { RiCheckLine, RiCheckboxCircleLine, RiCloseLine, RiErrorWarningLine, RiExternalLinkLine, RiLink, RiLoader4Line, RiRefreshLine, RiShareForwardLine, RiSparklingLine, RiUploadLine } from 'open-design-ui/icons';

export interface WebPublishPopoverProps {
  targetKind: WebPublishTargetKind;
  targetId: string;
  filePath?: string;
  sourcePath?: string;
  embedUrl?: string;
  title?: string;
  revisionKey?: string;
  revision?: string;
  /** Freeze the explicitly pinned historical revision even if the game has a newer HEAD. */
  pinRevision?: boolean;
  compact?: boolean;
  lazy?: boolean;
  disabled?: boolean;
  triggerLabel?: string;
  triggerIcon?: string | null;
  triggerClassName?: string;
  showTriggerTitle?: boolean;
  iconOnly?: boolean;
  autoOpen?: boolean;
  onAutoOpenConsumed?: () => void;
  side?: 'top' | 'bottom' | 'left' | 'right';
  align?: 'start' | 'center' | 'end';
  onNotify?: (message: string, variant?: 'info' | 'error') => void;
  onCopyUrl?: (url: string) => void | Promise<void>;
  onOpenAccount?: () => void;
  /** Optional external status observer so sibling surfaces (e.g. sidebar stats card) stay synced. */
  onStatusChange?: (status: WebPublishStatusResponse | null) => void;
  /** Optional observer of the popover opening and closing, so a parent can avoid covering it. */
  onOpenChange?: (open: boolean) => void;
  /** Optional play count provided by a parent surface so the Share trigger can display a live badge before opening. */
  triggerPlaysCount?: number;
}

type ActiveOp = WebPublishMode | 'stop' | null;
type PublishNoticeState = 'ready_to_copy' | 'copied' | null;

export function buildShareOnXUrl(
  url: string,
  options: { title?: string; targetKind: WebPublishTargetKind },
): string {
  const cleanTitle = options.title?.trim();
  const hashtag = options.targetKind === 'game' || currentProductId() === 'opengame' ? '#OpenGame' : '#OpenMotion';
  const text = options.targetKind === 'game'
    ? cleanTitle
      ? `Play "${cleanTitle}" — made with ${hashtag}`
      : `Play my new game — made with ${hashtag}`
    : cleanTitle
      ? `Check out "${cleanTitle}" — made with ${hashtag}`
      : `Check out what I made with ${hashtag}`;
  const intent = new URL('https://x.com/intent/tweet');
  intent.searchParams.set('text', text);
  intent.searchParams.set('url', url);
  return intent.toString();
}

export function buildSharePitchText(
  url: string,
  options: { title?: string; targetKind: WebPublishTargetKind; t?: Translate },
): string {
  const cleanTitle = options.title?.trim();
  const format: Translate = options.t ?? ((message, values) =>
    message.replace(/\{(\w+)\}/g, (_match, key: string) => String(values?.[key] ?? '')));
  if (options.targetKind === 'game') {
    return cleanTitle
      ? format('Play "{title}" — I made this playable game with OpenDesign: {url}', { title: cleanTitle, url })
      : format('Play my new game made with OpenDesign: {url}', { url });
  }
  return cleanTitle
    ? format('Check out "{title}" made with OpenDesign: {url}', { title: cleanTitle, url })
    : format('Check out what I made with OpenDesign: {url}', { url });
}

function formatPublishError(err: unknown, fallback: string, t: (key: string) => string, hosted: boolean): string {
  if (err instanceof WebPublishApiError && err.code === 'NETWORK_ERROR') {
    return t(
      hosted
        ? 'Could not reach the cloud service. Check your connection and try again.'
        : 'Could not reach the local OpenMotion service. Make sure the server is running and refresh the page.',
    );
  }
  if (err instanceof WebPublishApiError && (err.status === 403 || err.code === 'FORBIDDEN')) {
    return t('Only the project owner or workspace admin can manage sharing for this project.');
  }
  return err instanceof Error ? err.message : fallback;
}

const formatCompactBytes = (bytes: number): string =>
  bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

function mergePublicationStatus(
  prev: WebPublishStatusResponse | null,
  targetKind: WebPublishTargetKind,
  targetId: string,
  publication: WebPublicationRecord,
  freshness: WebPublishStatusResponse['freshness'],
): WebPublishStatusResponse {
  const previousList = prev?.publications ?? [];
  const nextList = [publication, ...previousList.filter(item => item.filePath !== publication.filePath)];
  const optimization = publication.optimization ?? prev?.optimization;
  return {
    ...(prev ?? {}),
    targetKind: prev?.targetKind ?? targetKind,
    targetId: prev?.targetId ?? targetId,
    projectId: prev?.projectId ?? targetId,
    accountSignedIn: true,
    accountState: 'signed-in',
    freshness,
    fileCount: publication.fileCount,
    totalBytes: publication.totalBytes,
    bundledAssetCount: publication.bundledAssetCount ?? prev?.bundledAssetCount ?? 0,
    ...(optimization ? { optimization } : {}),
    publications: nextList,
    deployments: nextList,
    active: publication,
  };
}

/**
 * Unified cloud-publishing popover used across Design Studio, Game Studio,
 * and Super Agent's Artifact Browser Pane. Handles all four publish target
 * kinds (`design`, `game`, `motion`, `html`), automatic local media bundling,
 * SHA-256 freshness detection, in-popover OpenDesign sign-in, and link access
 * lifecycle (`publish`, `resume`, `new_link`, `unpublish`).
 */
export function WebPublishPopover({
  targetKind, targetId, filePath, sourcePath, embedUrl, title,
  revisionKey, revision, pinRevision = false,
  compact = false, lazy = false, disabled = false,
  triggerLabel, triggerIcon = 'share-forward-line', triggerClassName,
  showTriggerTitle = true, iconOnly = false,
  autoOpen = false, onAutoOpenConsumed,
  side = 'bottom', align = 'end',
  onNotify, onCopyUrl, onOpenAccount, onStatusChange, onOpenChange, triggerPlaysCount,
}: WebPublishPopoverProps) {
  const { t, locale } = useI18n();
  const SubmitToExploreButton = useContext(WebPublishCommunityAction);
  const sharePlayStatsEnabled = useCloudFeatureEnabled('sharePlayStats');
  const isMotion = targetKind === 'motion';
  const showPlayStats = targetKind === 'game' && sharePlayStatsEnabled;
  const [open, setOpenState] = useState(false);
  const onOpenChangeRef = useRef(onOpenChange);
  onOpenChangeRef.current = onOpenChange;
  useEffect(() => {
    onOpenChangeRef.current?.(open);
  }, [open]);
  // Opening the popover is the share intent; the operations below report their observed results.
  const openRef = useRef(false);
  const setOpen = useCallback((next: boolean) => {
    if (next && !openRef.current) send('ui_click', { page_name: 'creative_studio', area: 'web_publish', element: 'open_publish', publish_target: targetKind });
    openRef.current = next;
    setOpenState(next);
  }, [targetKind]);
  const hosted = useCloudDisklessMode();
  const remixVersion = useCopySyncedVersion(targetKind === 'game' ? targetId : null);
  const usesWebSession = hosted && supportsHostedWebPublish(targetKind);
  const publishSession = usePublishSession(usesWebSession);
  const [sessionExpired, setSessionExpired] = useState(false);
  const { account, refresh: refreshAccount, setAccount } = useAccountSummary({ eager: !lazy, enabled: !usesWebSession });
  const publishHookId = targetKind === 'game' ? 'game_publish_signin' as const : 'cloud_share_signin' as const;
  const [status, setStatus] = useState<WebPublishStatusResponse | null>(null);
  const resolvedAccountState: AccountSummary['state'] | undefined =
    usesWebSession ? (sessionExpired ? 'signed-out' : 'signed-in') : account?.state ?? status?.accountState ?? (status ? (status.accountSignedIn ? 'signed-in' : 'signed-out') : undefined);
  const accountStateRef = useRef<AccountSummary['state'] | undefined>(resolvedAccountState);
  accountStateRef.current = resolvedAccountState;
  const reportPublish = useCallback((action: 'publish' | 'resume' | 'new_link' | 'stop' | 'copy_link' | 'sign_in', outcome: 'success' | 'failure' | 'cancelled',
    extra: { copied?: boolean; error_kind?: WebPublishErrorKind; hook_id?: typeof publishHookId; entry_id?: string; accountState?: AccountSummary['state'] } = {}) => {
    const { accountState: explicitAccountState, ...rest } = extra;
    send('web_publish_result', {
      publish_target: targetKind,
      action,
      outcome,
      publish_attempt_id: newTrackingId(),
      ...publishAccountAttribution(explicitAccountState ?? accountStateRef.current),
      ...rest,
    });
  }, [targetKind]);
  const [loading, setLoading] = useState(false);
  const [activeOp, setActiveOp] = useState<ActiveOp>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [publishNotice, setPublishNotice] = useState<PublishNoticeState>(null);
  const [prepublishEnabled, setPrepublishEnabled] = useState(true);
  const currentTargetKey = `${targetKind}:${targetId}:${filePath ?? ''}:${revision ?? ''}`;
  const deployAfterSignInTargetRef = useRef<string | null>(null);
  const prevAccountStateRef = useRef<AccountSummary['state'] | undefined>(undefined);
  const copiedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const autoRefreshedKeyRef = useRef<string | null>(null);
  const statusGenerationRef = useRef(0);
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  useEffect(() => {
    setOpen(false);
  }, [targetKind, targetId, filePath, revision]);

  useEffect(() => {
    statusGenerationRef.current += 1;
    deployAfterSignInTargetRef.current = null;
    if (publishSession) setActiveOp(null);
    setStatus(null);
    setSessionExpired(false);
    setError(null);
    setPrepublishEnabled(true);
    setCopied(false);
    setPublishNotice(null);
    signInEntryIdRef.current = newTrackingId();
  }, [targetKind, targetId, filePath, revision, publishSession]);

  useEffect(() => {
    if (!autoOpen) return;
    setOpen(true);
    onAutoOpenConsumed?.();
  }, [autoOpen, onAutoOpenConsumed]);

  useEffect(() => () => {
    if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
  }, []);

  const refreshStatus = useCallback(async (refreshRemote = false, options: { silent?: boolean } = {}) => {
    if (!targetId || publishSession?.aborted) return;
    if (!options.silent) {
      statusGenerationRef.current += 1;
      setLoading(true);
      setError(null);
    }
    const requestGeneration = statusGenerationRef.current;
    try {
      if (targetKind === 'game') await resolveRemixOutputRevision(targetId, revision);
      if (publishSession?.aborted) return;
      const next = await webPublishClient.getStatus(targetKind, targetId, {
        filePath,
        sourcePath,
        embedUrl,
        title,
        ...(pinRevision && revision ? { revision } : {}),
        refresh: refreshRemote,
      });
      if (publishSession?.aborted || requestGeneration !== statusGenerationRef.current) return;
      setSessionExpired(false);
      setStatus(next);
      if (refreshRemote && !options.silent && next.refreshFailed) {
        onNotifyRef.current?.(t(showPlayStats
          ? 'Could not refresh play stats. Showing last known data.'
          : 'Could not check share status'), 'error');
      }
    } catch (err) {
      if (publishSession?.aborted || requestGeneration !== statusGenerationRef.current) return;
      setSessionExpired(err instanceof WebPublishApiError && err.status === 401);
      if (!options.silent) {
        const msg = formatPublishError(err, t('Could not check share status'), t, hosted);
        if (refreshRemote) onNotifyRef.current?.(msg, 'error');
        else setError(msg);
      }
    } finally {
      if (!publishSession?.aborted && !options.silent && requestGeneration === statusGenerationRef.current) {
        setLoading(false);
      }
    }
  }, [publishSession, embedUrl, filePath, hosted, pinRevision, revision, showPlayStats, sourcePath, t, targetId, targetKind, title]);

  useEffect(() => {
    if (!open) {
      setPublishNotice(null);
      autoRefreshedKeyRef.current = null;
      return;
    }
    if (!usesWebSession) void refreshAccount();
    void refreshStatus(false);
  }, [usesWebSession, open, targetId, filePath, revisionKey, remixVersion, refreshAccount, refreshStatus]);

  const copyUrl = useCallback(async (url: string, notifyUser = true) => {
    let copiedLink = false;
    try {
      if (notifyUser && onCopyUrl) {
        await onCopyUrl(url);
        copiedLink = true;
      } else {
        if (!navigator.clipboard?.writeText) {
          throw new Error('Clipboard API unavailable');
        }
        const shareText = buildSharePitchText(url, {
          title: title || status?.title || status?.active?.name,
          targetKind,
          t,
        });
        await navigator.clipboard.writeText(shareText);
        copiedLink = true;
        if (!publishSession?.aborted && notifyUser) onNotify?.(t('Share link copied'), 'info');
      }
    } catch {
      copiedLink = false;
    }

    if (publishSession?.aborted) return false;
    if (copiedLink) {
      setCopied(true);
      setPublishNotice(prev => (prev === 'ready_to_copy' ? 'copied' : prev));
      if (copiedTimerRef.current) clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = setTimeout(() => setCopied(false), 2000);
      // A copy that follows a publish is part of that publish result.
      if (notifyUser) reportPublish('copy_link', 'success', { copied: true });
      return true;
    }

    setCopied(false);
    if (notifyUser) {
      reportPublish('copy_link', 'failure', { copied: false });
      onNotify?.(t('Could not copy share link'), 'error');
    }
    return false;
  }, [publishSession, onCopyUrl, onNotify, reportPublish, status?.active?.name, status?.title, t, targetKind, title]);

  const runMutation = useCallback(async (op: Exclude<ActiveOp, null>, copyOnSuccess = false) => {
    if (activeOp || publishSession?.aborted) return;
    statusGenerationRef.current += 1;
    setActiveOp(op);
    setError(null);
    setPublishNotice(null);
    try {
      if (op === 'stop') {
        const stopped = await webPublishClient.unpublish(targetKind, targetId, { filePath, sourcePath, embedUrl });
        if (publishSession?.aborted) return;
        statusGenerationRef.current += 1;
        setStatus(prev => mergePublicationStatus(prev, targetKind, targetId, stopped.publication, prev?.freshness ?? 'unknown'));
        reportPublish('stop', 'success');
        onNotify?.(webPublishNotifyMessage('stop', isMotion, t), 'info');
        return;
      }

      const outputRevision = targetKind === 'game' ? await resolveRemixOutputRevision(targetId, revision) : undefined;
      if (publishSession?.aborted) return;
      const shouldPinRevision = Boolean(pinRevision && revision && outputRevision === revision);
      const published = await webPublishClient.publish(targetKind, targetId, {
        filePath,
        sourcePath,
        embedUrl,
        deployMode: op,
        ...(usesWebSession && outputRevision ? { revision: outputRevision, ...(shouldPinRevision ? { pinRevision: true } : {}) } : {}),
        name: title,
      });
      if (publishSession?.aborted) return;
      statusGenerationRef.current += 1;
      if (op === 'new_link' || op === 'publish') {
        autoRefreshedKeyRef.current = `${currentTargetKey}:${published.publication.slug}`;
      }
      setStatus(prev =>
        mergePublicationStatus(
          prev,
          targetKind,
          targetId,
          published.publication,
          usesWebSession && op !== 'resume' ? 'current' : published.publication.contentFingerprint ? 'fresh' : (prev?.freshness ?? 'unknown'),
        ),
      );

      const copiedLink = Boolean(published.url && copyOnSuccess) && await copyUrl(published.url!, false);
      if (publishSession?.aborted) return;
      reportPublish(op, 'success', { copied: copiedLink });
      if (copiedLink) {
        setPublishNotice('copied');
        onNotify?.(webPublishNotifyMessage('copied', isMotion, t), 'info');
      } else if (published.url && copyOnSuccess) {
        setPublishNotice('ready_to_copy');
        onNotify?.(webPublishNotifyMessage('ready_to_copy', isMotion, t), 'info');
      } else if (op === 'resume') {
        onNotify?.(webPublishNotifyMessage('resume', isMotion, t), 'info');
      } else {
        onNotify?.(webPublishNotifyMessage('update', isMotion, t), 'info');
      }
    } catch (err) {
      if (publishSession?.aborted) return;
      const msg = formatPublishError(err, t('Cloud share operation failed'), t, hosted);
      setError(msg);
      const errorKind = webPublishErrorKind(err);
      reportPublish(op, 'failure', { error_kind: errorKind });
      if (errorKind === 'auth_required') {
        if (usesWebSession) setSessionExpired(true);
        else void refreshAccount();
      }
      if (errorKind === 'conflict') {
        void refreshStatus(false);
      }
    } finally {
      if (!publishSession?.aborted) setActiveOp(null);
    }
  }, [isMotion, publishSession, hosted, usesWebSession, revision, pinRevision, activeOp, copyUrl, currentTargetKey, embedUrl, filePath, onNotify, refreshAccount, refreshStatus, reportPublish, sourcePath, t, targetId, targetKind, title]);

  // Automatically continue deploying as soon as an in-popover OpenDesign sign-in completes for this exact target.
  useEffect(() => {
    if (usesWebSession) return;
    const nextState = account?.state;
    const prevState = prevAccountStateRef.current;
    prevAccountStateRef.current = nextState;
    if (nextState === 'signed-in' && prevState && prevState !== 'signed-in') {
      notifyProvidersChanged();
      notifyAccountChanged();
      if (deployAfterSignInTargetRef.current === currentTargetKey) {
        deployAfterSignInTargetRef.current = null;
        void runMutation('publish', true);
      } else if (open) {
        void refreshStatus(false);
      }
    }
  }, [usesWebSession, account?.state, currentTargetKey, open, refreshStatus, runMutation]);

  const publishStudio = targetKind === 'game' ? 'game' : targetKind === 'motion' ? 'motion' : targetKind === 'design' ? 'design' : 'super_agent';
  const publishWorkType = targetKind === 'game' ? 'game' : targetKind === 'motion' ? 'motion' : targetKind === 'design' ? 'design' : 'prototype';
  const canonicalPublishHookId = normalizeHookId(publishHookId) ?? 'other_hook';
  const validWorkId = sanitizeV2EntityId(targetId);
  const signInEntryIdRef = useRef<string>(newTrackingId());

  const handleAccountAction = async (action: 'login' | 'cancel') => {
    if (usesWebSession) {
      if (action !== 'login') return;
      const clickedEntryId = signInEntryIdRef.current;
      signInEntryIdRef.current = newTrackingId();
      trackV2ElementClicked(
        {
          page: 'studio',
          area: 'publish_popover',
          element: 'sign_in',
          hook_id: canonicalPublishHookId,
          entry_id: clickedEntryId,
          ...(validWorkId ? { work_id: validWorkId } : {}),
        },
        { studio: publishStudio, workType: publishWorkType },
      );
      startPublishSignIn({ hookId: canonicalPublishHookId, entryId: clickedEntryId, studio: publishStudio, workType: publishWorkType });
      return;
    }
    setAuthBusy(true);
    setError(null);
    const targetAtSignIn = currentTargetKey;
    deployAfterSignInTargetRef.current = action === 'login' ? targetAtSignIn : null;
    const entryId = action === 'login' ? signInEntryIdRef.current : undefined;
    if (action === 'login' && entryId) {
      signInEntryIdRef.current = newTrackingId();
      send('ui_click', { page_name: 'creative_studio', area: 'web_publish', element: 'sign_in', publish_target: targetKind, hook_id: publishHookId, entry_id: entryId });
      trackV2ElementClicked(
        {
          page: 'studio',
          area: 'publish_popover',
          element: 'sign_in',
          hook_id: canonicalPublishHookId,
          entry_id: entryId,
          ...(validWorkId ? { work_id: validWorkId } : {}),
        },
        { studio: publishStudio, workType: publishWorkType },
      );
    }
    try {
      const payload = action === 'login' && entryId ? { hookId: publishHookId, entryId } : {};
      const next = await gatewayRequest<AccountSummary>(`settings/account/${action}`, 'POST', payload);
      accountStateRef.current = next.state;
      setAccount(next);
      // The sign-in itself is reported by the connector (account_sign_in_result); this records that it started from sharing.
      reportPublish('sign_in', action === 'cancel' ? 'cancelled' : 'success', {
        accountState: next.state,
        ...(entryId ? { hook_id: publishHookId, entry_id: entryId } : {}),
      });
      notifyProvidersChanged();
      notifyAccountChanged();
      if (action === 'login' && next.state === 'signed-in' && deployAfterSignInTargetRef.current === targetAtSignIn) {
        deployAfterSignInTargetRef.current = null;
        void runMutation('publish', true);
      }
    } catch (err) {
      if (deployAfterSignInTargetRef.current === targetAtSignIn) deployAfterSignInTargetRef.current = null;
      if (action === 'login') reportPublish('sign_in', 'failure', { error_kind: 'other', ...(entryId ? { hook_id: publishHookId, entry_id: entryId } : {}) });
      setError(err instanceof Error ? err.message : t('Could not connect OpenDesign account'));
    } finally {
      setAuthBusy(false);
    }
  };

  const accountResolved = account !== null || status !== null || (usesWebSession && sessionExpired);
  const accountState = resolvedAccountState ?? 'signed-out';
  const signedIn = accountState === 'signed-in';
  const authorizing = accountState === 'authorizing';
  const signInGateReportedRef = useRef(false);
  useEffect(() => {
    if (!open || signedIn) { signInGateReportedRef.current = false; return; }
    if (accountResolved && !authorizing && !signInGateReportedRef.current) {
      signInGateReportedRef.current = true;
      send('surface_view', { page_name: 'creative_studio', area: 'entitlement_gate', element: 'gate_card', hook_id: publishHookId, publish_target: targetKind });
      trackV2ElementViewed(
        {
          page: 'studio',
          area: 'publish_popover',
          element: 'gate',
          hook_id: canonicalPublishHookId,
          entry_id: signInEntryIdRef.current,
          ...(validWorkId ? { work_id: validWorkId } : {}),
        },
        { studio: publishStudio, workType: publishWorkType },
      );
    }
  }, [open, accountResolved, signedIn, authorizing, publishHookId, canonicalPublishHookId, targetKind, validWorkId, publishStudio, publishWorkType]);
  const mutating = activeOp !== null;
  const pub = status?.active ?? null;
  const linkStatus = pub?.status ?? 'none';
  const isPublished = linkStatus === 'published';
  const isStopped = linkStatus === 'stopped';
  const linkAccessOn = isPublished || (linkStatus === 'none' && prepublishEnabled);

  // Stale-while-revalidate remote stats once per open when the cached snapshot is older than 60s.
  useEffect(() => {
    if (!showPlayStats || !open || !signedIn || !isPublished || !pub || mutating) return;
    const refreshKey = `${currentTargetKey}:${pub.slug}`;
    if (autoRefreshedKeyRef.current === refreshKey) return;
    const stale = !pub.statsFetchedAt || Date.now() - pub.statsFetchedAt > 60_000;
    if (!stale) return;
    autoRefreshedKeyRef.current = refreshKey;
    void refreshStatus(true, { silent: true });
  }, [showPlayStats, open, signedIn, isPublished, pub, mutating, currentTargetKey, refreshStatus]);

  const handleToggleLinkAccess = () => {
    if (!signedIn || mutating) return;
    if (isPublished) void runMutation('stop');
    else if (isStopped) void runMutation('resume');
    else setPrepublishEnabled(v => !v);
  };

  const onStatusChangeRef = useRef(onStatusChange);
  onStatusChangeRef.current = onStatusChange;

  useEffect(() => {
    if (!status) return;
    onStatusChangeRef.current?.(status);
  }, [status]);

  const fileCount =
    (typeof status?.fileCount === 'number' && status.fileCount > 0 ? status.fileCount : undefined)
    ?? (typeof pub?.fileCount === 'number' && pub.fileCount > 0 ? pub.fileCount : undefined)
    ?? status?.fileCount
    ?? pub?.fileCount
    ?? 0;
  const bundledAssetCount = status?.bundledAssetCount ?? pub?.bundledAssetCount ?? 0;
  const optimization = status?.optimization ?? pub?.optimization ?? null;
  const showOptimizationSummary = Boolean(
    optimization && (optimization.originalFileCount > fileCount || optimization.savedBytes >= 1024),
  );
  const triggerPlays = isPublished
    ? (normalizeWebPublishStats(pub?.stats)?.plays ?? triggerPlaysCount ?? 0)
    : !status && typeof triggerPlaysCount === 'number'
      ? triggerPlaysCount
      : 0;
  const triggerLive = isPublished || (!status && typeof triggerPlaysCount === 'number');
  const heading = isMotion ? t('Publish project preview') : t('Share');
  const shareLabel = triggerLabel ?? heading;
  const shareQrUrl = useMemo(() => (isPublished && pub?.url ? buildShareQrDataUrl(pub.url) : null), [isPublished, pub?.url]);

  return (
    <Popover
      open={open}
      onOpenChange={setOpen}
      side={side}
      align={align}
      initialFocus={false}
      aria-label={isMotion ? heading : t('Cloud share')}
      className={isMotion ? 'om-web-publish-popover om-web-publish-motion' : 'om-web-publish-popover'}
      tooltip={iconOnly ? shareLabel : undefined}
      trigger={iconOnly ? (
        <Button
          variant="plain"
          type="button"
          disabled={disabled}
          className={triggerClassName}
          data-active={open || undefined}
          aria-label={shareLabel}
          aria-expanded={open}
        >
          <RemixIcon name={triggerIcon ?? 'share-forward-line'} size={17} />
        </Button>
      ) : (
        <Button size="sm"
          variant={compact ? 'plain' : 'ghost'}
          type="button"
          disabled={disabled}
          className={
            triggerClassName
              ? triggerClassName
              : compact
                ? 'om-web-publish-trigger om-web-publish-trigger--compact'
                : 'om-button om-web-publish-trigger'
          }
          data-primary={compact || triggerClassName ? undefined : true}
          data-active={open || undefined}
          data-live={triggerLive || undefined}
          aria-label={shareLabel}
          title={showTriggerTitle ? shareLabel : undefined}
          aria-expanded={open}
        >
          {triggerIcon && <RemixIcon name={triggerIcon} size={14} />}
          <span className="om-web-publish-trigger-label">{shareLabel}</span>
          {showPlayStats && triggerPlays > 0 ? (
            <span className="om-web-publish-trigger-count" data-testid="web-publish-trigger-count">
              {triggerPlays.toLocaleString(locale)}
            </span>
          ) : triggerLive ? (
            <span className="om-web-publish-dot" aria-hidden="true" />
          ) : null}
        </Button>
      )}
    >
      <div className="om-web-publish-head">
        <div className="om-web-publish-head-title">
          <strong>{heading}</strong>
          {isPublished && status?.freshness === 'outdated' && (
            <span className="om-web-publish-freshness" data-state="outdated">
              {t('Changes pending')}
            </span>
          )}
          {isPublished && (status?.freshness === 'fresh' || status?.freshness === 'current') && (
            <span className="om-web-publish-freshness" data-state="fresh">
              {t('Up to date')}
            </span>
          )}
        </div>
        <div className="om-web-publish-head-actions">
          <Button
            variant="plain"
            className="om-web-publish-head-btn"
            aria-label={t('Refresh status')}
            title={t('Refresh status')}
            disabled={loading || mutating}
            onClick={() => void refreshStatus(true)}
          >
            <RiRefreshLine size={15} className={loading ? 'om-web-publish-spin' : undefined} />
          </Button>
          <Button
            variant="plain"
            className="om-web-publish-head-btn"
            aria-label={t('Close')}
            title={t('Close')}
            onClick={() => setOpen(false)}
          >
            <RiCloseLine size={15} />
          </Button>
        </div>
      </div>

      {signedIn ? (
        <>
          {isStopped && !isMotion && (
            <p className="om-web-publish-banner" role="status">
              {t('The link is disabled. Turn Link access back on to reopen this preview.')}
            </p>
          )}

          <div className="om-web-publish-row">
            <div className="om-web-publish-row-text">
              <strong>{t('Link access')}</strong>
              <span>{webPublishLinkAccessDescription(isMotion, isStopped, isPublished, t)}</span>
            </div>
            <Button
              variant="plain"
              type="button"
              role="switch"
              aria-checked={linkAccessOn}
              aria-label={t('Link access')}
              disabled={mutating || (loading && !status)}
              className="om-web-publish-switch"
              onClick={handleToggleLinkAccess}
            >
              <span className="om-web-publish-switch-thumb" aria-hidden="true" />
            </Button>
          </div>

          {!isMotion && isPublished && pub?.url && publishNotice && (
            <div className="om-web-publish-confirm" role="status" data-state={publishNotice}>
              <RiCheckboxCircleLine size={14} />
              <span>
                {publishNotice === 'ready_to_copy'
                  ? t('Published! Click below to copy your share link.')
                  : t('Published and share link copied.')}
              </span>
            </div>
          )}

          {isPublished && pub?.url && (
            <div className="om-web-publish-url-row">
              <RiLink size={13} />
              <span className="om-web-publish-url-text" title={pub.url}>{pub.url}</span>
              <a
                className="om-web-publish-url-open"
                href={pub.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={t('Open in new window')}
              >
                <RiExternalLinkLine size={13} />
              </a>
            </div>
          )}

          {showPlayStats && isPublished && pub?.url && (
            <WebPublishStatsStrip stats={pub.stats} isLive />
          )}

          {shareQrUrl && (
            <div className="om-web-publish-qr-card">
              <img
                className="om-web-publish-qr-img"
                src={shareQrUrl}
                alt={t(targetKind === 'game' ? 'Scan to play on phone' : 'Scan to preview on phone')}
                width={76}
                height={76}
              />
              <div className="om-web-publish-qr-copy">
                <strong>{t(targetKind === 'game' ? 'Scan to play on phone' : 'Scan to preview on phone')}</strong>
                <span>{t(targetKind === 'game' ? 'Scan with your phone camera to open directly' : 'Scan with your phone camera to preview directly')}</span>
              </div>
            </div>
          )}

          {error && (
            <div className="om-web-publish-error" role="alert">
              <RiErrorWarningLine size={14} />
              <span>{error}</span>
            </div>
          )}

          <div className="om-web-publish-actions">
            {isPublished && pub?.url ? (
              <>
                <Button size="sm"
                  variant="ghost"
                  type="button"
                  className="om-button om-web-publish-full"
                  data-primary
                  disabled={mutating}
                  onClick={() => {
                    trackV2ElementClicked(
                      {
                        page: 'studio',
                        area: 'publish_popover',
                        element: 'copy_link',
                        ...(validWorkId ? { work_id: validWorkId } : {}),
                        ...(pub.slug ? { share_id: pub.slug } : {}),
                      },
                      { studio: publishStudio, workType: publishWorkType },
                    );
                    void copyUrl(pub.url!);
                  }}
                >
                  {copied ? <RiCheckLine size={15} /> : <RiLink size={15} />}
                  <span>{t(copied ? 'Share link copied' : 'Copy share link')}</span>
                </Button>
                <a
                  className="om-web-publish-full om-web-publish-x-link"
                  href={buildShareOnXUrl(pub.url, { title: title || status?.title || pub.name, targetKind })}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => {
                    trackV2ElementClicked(
                      {
                        page: 'studio',
                        area: 'publish_popover',
                        element: 'share',
                        ...(validWorkId ? { work_id: validWorkId } : {}),
                        ...(pub.slug ? { share_id: pub.slug } : {}),
                      },
                      { studio: publishStudio, workType: publishWorkType },
                    );
                  }}
                >
                  <RiShareForwardLine size={15} />
                  <span>{t('Share on X')}</span>
                </a>
                {isMotion && status?.freshness === 'outdated' && (
                  <div className="om-web-publish-row-text"><span>{t('Updates this link with your current saved project.')}</span></div>
                )}
                {SubmitToExploreButton && <SubmitToExploreButton targetKind={targetKind} targetId={targetId} filePath={filePath || pub.entryPath} slug={pub.slug} shareUrl={pub.url ?? undefined} title={title || status?.title || pub.name} onNotify={onNotify} />}
                {status?.freshness === 'outdated' && (
                  <Button size="sm"
                    variant="ghost"
                    type="button"
                    className="om-button om-web-publish-full"
                    disabled={mutating}
                    onClick={() => void runMutation('publish')}
                  >
                    {activeOp === 'publish' ? <RiLoader4Line size={15} className="om-web-publish-spin" /> : <RiRefreshLine size={15} />}
                    <span>{activeOp === 'publish' ? t('Deploying update…') : webPublishActionLabel('update', isMotion, t)}</span>
                  </Button>
                )}
              </>
            ) : isStopped ? (
              <>
                <Button size="sm"
                  variant="ghost"
                  type="button"
                  className="om-button om-web-publish-full"
                  data-primary
                  disabled={mutating}
                  onClick={() => void runMutation('resume')}
                >
                  {activeOp === 'resume' ? <RiLoader4Line size={15} className="om-web-publish-spin" /> : <RiRefreshLine size={15} />}
                  <span>{activeOp === 'resume' ? t('Reopening link…') : webPublishActionLabel('resume', isMotion, t)}</span>
                </Button>
                <Button size="sm"
                  variant="ghost"
                  type="button"
                  className="om-button om-web-publish-full"
                  disabled={mutating}
                  onClick={() => {
                    trackV2ElementClicked(
                      {
                        page: 'studio',
                        area: 'publish_popover',
                        element: 'regenerate_link',
                        ...(validWorkId ? { work_id: validWorkId } : {}),
                      },
                      { studio: publishStudio, workType: publishWorkType },
                    );
                    void runMutation('new_link', true);
                  }}
                >
                  {activeOp === 'new_link' ? <RiLoader4Line size={15} className="om-web-publish-spin" /> : <RiUploadLine size={15} />}
                  <span>{t('Publish new link')}</span>
                </Button>
              </>
            ) : (
              <Button size="sm"
                variant="ghost"
                type="button"
                className="om-button om-web-publish-full"
                data-primary
                disabled={mutating || loading || !prepublishEnabled || (usesWebSession && !status)}
                onClick={() => void runMutation('publish', true)}
              >
                {activeOp === 'publish' ? <RiLoader4Line size={15} className="om-web-publish-spin" /> : <RiUploadLine size={15} />}
                <span>{activeOp === 'publish' ? t('Deploying to OpenDesign Cloud…') : webPublishActionLabel('publish', isMotion, t)}</span>
              </Button>
            )}
          </div>
          <WebPublishCollabRow
            account={account}
            workId={validWorkId}
            studio={publishStudio}
            workType={publishWorkType}
            copied={copied}
          />
        </>
      ) : (
        <>
          <div className="om-web-publish-row-text">
            <strong>{t('Link access')}</strong>
            <span>{webPublishSignedOutDescription(isMotion, t)}</span>
          </div>

          {isPublished && pub?.url && (
            <>
              <div className="om-web-publish-url-row">
                <RiLink size={13} />
                <span className="om-web-publish-url-text" title={pub.url}>{pub.url}</span>
                <a
                  className="om-web-publish-url-open"
                  href={pub.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  aria-label={t('Open in new window')}
                >
                  <RiExternalLinkLine size={13} />
                </a>
              </div>
              <Button size="sm"
                variant="ghost"
                type="button"
                className="om-button om-web-publish-full"
                onClick={() => void copyUrl(pub.url!)}
              >
                {copied ? <RiCheckLine size={15} /> : <RiLink size={15} />}
                <span>{t(copied ? 'Share link copied' : 'Copy share link')}</span>
              </Button>
              <a
                className="om-web-publish-full om-web-publish-x-link"
                href={buildShareOnXUrl(pub.url, { title: title || status?.title || pub.name, targetKind })}
                target="_blank"
                rel="noopener noreferrer"
              >
                <RiShareForwardLine size={15} />
                <span>{t('Share on X')}</span>
              </a>
            </>
          )}

          {authorizing && (
            <div className="om-web-publish-auth-box" role="status">
              <div className="om-web-publish-auth-row">
                <RiLoader4Line size={14} className="om-web-publish-spin" />
                <span>{t('Complete OpenDesign sign-in in your browser…')}</span>
              </div>
              {account?.userCode && (
                <code className="om-web-publish-auth-code">{account.userCode}</code>
              )}
              {account?.authorizationUrl && (
                <a
                  className="om-web-publish-auth-link"
                  href={account.authorizationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span>{t('Open sign-in page')}</span>
                  <RiExternalLinkLine size={13} />
                </a>
              )}
            </div>
          )}

          {error && (
            <div className="om-web-publish-error" role="alert">
              <RiErrorWarningLine size={14} />
              <span>{error}</span>
            </div>
          )}

          <div className="om-web-publish-actions">
            {authorizing ? (
              <Button size="sm"
                variant="ghost"
                type="button"
                className="om-button om-web-publish-full"
                disabled={authBusy}
                onClick={() => void handleAccountAction('cancel')}
              >
                <span>{t('Cancel sign-in')}</span>
              </Button>
            ) : (
              <>
                <Button size="sm"
                  variant="ghost"
                  type="button"
                  className="om-button om-web-publish-full"
                  data-primary={!(isPublished && pub?.url) || undefined}
                  disabled={authBusy}
                  onClick={() => void handleAccountAction('login')}
                >
                  <span className="om-opendesign-mark" aria-hidden="true" />
                  <span>
                    {t(accountState === 'reauth-required' ? 'Sign in again with OpenDesign' : 'Sign in with OpenDesign')}
                  </span>
                </Button>
                {onOpenAccount && (
                  <Button
                    variant="plain"
                    type="button"
                    className="om-button om-web-publish-full"
                    onClick={() => {
                      send('ui_click', {
                        page_name: 'creative_studio',
                        area: 'web_publish',
                        element: 'open_account_settings',
                        publish_target: targetKind,
                        hook_id: publishHookId,
                      });
                      setOpen(false);
                      onOpenAccount();
                    }}
                  >
                    <span>{t('Open account settings')}</span>
                  </Button>
                )}
              </>
            )}
          </div>
        </>
      )}

      {showOptimizationSummary && optimization && (
        <div className="om-web-publish-opt-summary">
          <RiSparklingLine size={13} />
          <span>
            {t('Optimized · {from} → {to} files', {
              from: optimization.originalFileCount.toLocaleString(locale),
              to: fileCount.toLocaleString(locale),
            })}
            {optimization.savedBytes >= 1024
              ? ` · ${t('Saved {size}', { size: formatCompactBytes(optimization.savedBytes) })}`
              : ''}
          </span>
        </div>
      )}

      {status && (
        <div className="om-web-publish-meta">
          <span>
            {pub?.workspaceName || status.accountEmail || account?.user?.email || t('OpenDesign Cloud')}
            {pub?.version ? ` · v${pub.version}` : ''}
          </span>
          {fileCount > 0 && (
            <span>
              {t('{count} files', { count: fileCount })}
              {bundledAssetCount > 0 ? ` · +${bundledAssetCount}` : ''}
            </span>
          )}
        </div>
      )}
    </Popover>
  );
}

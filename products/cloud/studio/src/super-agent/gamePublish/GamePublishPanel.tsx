import { usePublishMarket } from './usePublishMarket';
import { getCachedCloudDisklessMode } from '../../utils/cloudRuntime';
import { getGameFetch } from '../../gameHostBoundary/api';
import { useCloudFeatureEnabled } from '../../utils/cloudFeatures';
import { downloadPackage } from './gamePackage';
import { Button } from 'open-design-ui/button';
import { Checkbox } from 'open-design-ui/checkbox';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useI18n } from '../../i18n/I18n';
import { useAccountSummary } from '../../motion/AccountSettings';
import { gamePublishActions, useGamePublishSession, type GamePublishSession } from './gamePublishStore';
import { GAME_PUBLISH_PLATFORMS, sessionPublishPlatform, type GamePublishPlatformId } from './platforms';
import { PLAYABLE_NETWORKS, type PlayableNetworkId } from './playableNetworks';
import { chinaPublishPlatformIds, visiblePublishPlatformIds } from './publishAudience';
import { ChoiceTiles } from '../../components/ui/ChoiceTiles';
import { PlatformIcon } from '../../../../packages/design-system/react/PlatformIcon';
import { CompactLink, OpenDesignProgress, WechatProgress } from './WechatProgress';
import { PlatformStepFlow } from './PlatformStepControls';
import { useOpenDesignPublishSignIn } from './useOpenDesignPublishSignIn';
import { reportGamePublishClick } from './gamePublishTracking';
import { GameShareStatsCard } from '../../components/GameShareStatsCard';
import { FirstExportUpsellBar } from '../../motion/monetization/FirstExportUpsellBar';
import { webPublishClient } from '../../components/webPublishClient';
import type { WebPublishStatusResponse } from '../../../../shared/web-publish';
import type { GameComplianceAuditSummary } from '../../../../shared/game-contract';
import {
  complianceReasonLabelKeys,
  complianceSummaryMessageKey,
  isChinaStoreComplianceReason,
} from '../../../../shared/game-audit-summary';
import './gamePublish.css';
import { RiAlertFill, RiArrowLeftSLine, RiCheckLine, RiCheckboxCircleFill, RiCloseLine, RiErrorWarningLine, RiGamepadLine, RiLoader4Line, RiLoginBoxLine, RiRefreshLine, RiShieldCheckLine, RiSparklingLine } from 'open-design-ui/icons';

type Notify = (message: string, tone?: 'info' | 'error') => void;

/**
 * Right-hand publish panel, docked inside the Artifact viewer next to the game preview.
 * Fixed position and height; all platforms (including WeChat Mini Game) run end-to-end inside this panel
 * without polluting the conversation stream.
 */
export function GamePublishPanel({
  artifactId,
  coverUrl,
  presentation = 'drawer',
  shareStatus,
  onShareStatusChange,
  onOpenShare,
  onNotify,
}: {
  artifactId: string;
  coverUrl?: string;
  presentation?: 'drawer' | 'studio';
  shareStatus?: WebPublishStatusResponse | null;
  onShareStatusChange?: (next: WebPublishStatusResponse | null) => void;
  onOpenShare?: () => void;
  onNotify?: Notify;
}) {
  const { t, locale, localeExplicit } = useI18n();
  const market = usePublishMarket(locale, localeExplicit);
  const { account, error: accountError } = useAccountSummary();
  const sharePlayStatsEnabled = useCloudFeatureEnabled('sharePlayStats');
  const session = useGamePublishSession(artifactId);
  const [localShareStatus, setLocalShareStatus] = useState<WebPublishStatusResponse | null>(null);
  const [coverFailed, setCoverFailed] = useState(false);
  const [showChinaPlatforms, setShowChinaPlatforms] = useState(false);
  const initialShareFetchKeyRef = useRef<string | null>(null);

  const effectiveShareStatus = shareStatus !== undefined ? shareStatus : localShareStatus;
  const cardNeedsSignIn = effectiveShareStatus
    ? !effectiveShareStatus.accountSignedIn
    : Boolean(account && account.state !== 'signed-in');
  const { startSignIn: startCardSignIn } = useOpenDesignPublishSignIn(
    artifactId, onNotify, 'game_publish_panel_signin', Boolean(sharePlayStatsEnabled && session?.link && !onOpenShare && cardNeedsSignIn &&
      (effectiveShareStatus?.active?.status !== 'published' || !effectiveShareStatus.active.url)),
  );
  const onShareStatusChangeRef = useRef(onShareStatusChange);
  onShareStatusChangeRef.current = onShareStatusChange;
  const handleShareStatusChange = (next: WebPublishStatusResponse | null) => {
    if (onShareStatusChangeRef.current) {
      onShareStatusChangeRef.current(next);
    } else {
      setLocalShareStatus(next);
    }
  };

  useEffect(() => {
    setLocalShareStatus(null);
    initialShareFetchKeyRef.current = null;
  }, [session?.gameId]);

  useEffect(() => {
    if (!session?.open) initialShareFetchKeyRef.current = null;
  }, [session?.open]);

  useEffect(() => {
    if (!session?.link || !session.linkUrl || effectiveShareStatus?.active?.status === 'published') return;
    if (typeof webPublishClient.getStatus !== 'function') return;
    let cancelled = false;
    void webPublishClient.getStatus('game', session.gameId, {
      title: session.gameTitle,
      ...(session.revision ? { revision: session.revision } : {}),
      refresh: false,
    }).then(next => {
      if (!cancelled) {
        if (onShareStatusChangeRef.current) onShareStatusChangeRef.current(next);
        else setLocalShareStatus(next);
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [effectiveShareStatus?.active?.status, session?.gameId, session?.gameTitle, session?.link, session?.linkUrl, session?.revision]);

  // When GameShareStatsCard is hidden (e.g. Cloud mode), hydrate cached share status once
  // on panel open so OpenDesignChoice still reflects already-published or stopped links.
  const hasShareStatus = effectiveShareStatus !== null;
  useEffect(() => {
    if (sharePlayStatsEnabled || !session?.open || !session?.link || session.linkUrl || hasShareStatus) return;
    if (typeof webPublishClient.getStatus !== 'function') return;
    const fetchKey = `${session.gameId}:${session.revision ?? ''}`;
    if (initialShareFetchKeyRef.current === fetchKey) return;
    initialShareFetchKeyRef.current = fetchKey;
    let cancelled = false;
    void webPublishClient.getStatus('game', session.gameId, {
      title: session.gameTitle,
      ...(session.revision ? { revision: session.revision } : {}),
      refresh: false,
    }).then(next => {
      if (!cancelled) {
        if (onShareStatusChangeRef.current) onShareStatusChangeRef.current(next);
        else setLocalShareStatus(next);
      }
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [hasShareStatus, session?.gameId, session?.gameTitle, session?.link, session?.linkUrl, session?.open, session?.revision, sharePlayStatsEnabled]);

  useEffect(() => {
    setCoverFailed(false);
  }, [coverUrl]);

  // Resolve any deferred OpenDesign link decision once the account summary resolves or fails, even after panel reopen.
  useEffect(() => {
    if (!session?.linkDeferred || (!account && !accountError)) return;
    gamePublishActions.resolveDeferredLink(artifactId, account?.state === 'signed-in');
  }, [account, accountError, artifactId, session?.linkDeferred]);

  if (!session?.open) return null;
  const resolvedAccountState = effectiveShareStatus?.accountState ?? account?.state;
  const platform = sessionPublishPlatform(session);
  const platformTitle = platform && session.network ? t('{name} playable ad', { name: platform.name }) : platform ? t(platform.name) : '';
  const close = () => gamePublishActions.close(artifactId);

  const header = (title: string, back?: { label: string; onClick: () => void }) => (
    <header className="om-gp-head">
      {back && (
        <Button variant="plain" type="button" className="om-gp-back" onClick={back.onClick}>
          <RiArrowLeftSLine size={15} />
          <span>{back.label}</span>
        </Button>
      )}
      <h2 className="om-gp-title">{title}</h2>
      <Button variant="plain" type="button" className="om-gp-close" aria-label={t('Close')} onClick={close}>
        <RiCloseLine size={16} />
      </Button>
    </header>
  );

  const choose = (id: GamePublishPlatformId, network?: PlayableNetworkId) => {
    reportGamePublishClick('choose_platform', id);
    const options = !account && !accountError ? { deferLink: true, network } : { signedIn: account?.state === 'signed-in', network };
    gamePublishActions.choose(artifactId, id, options);
  };

  // Same tiles as the video export panel: one square per platform with its mark. OpenDesign is not a tile: it is the
  // checked-by-default line under them (OpenDesignChoice), and every platform picked above also gets its link.
  // Playable ads are one tile per ad network, so each network's package rules are reached in one click.
  type Tile = { value: string; label: string; icon: ReactNode };
  const tileIcon = (item: { icon?: Parameters<typeof PlatformIcon>[0]['platform']; badge: string }) => item.icon
    ? <PlatformIcon platform={item.icon} />
    : <span className="om-platform-icon om-gp-badge" aria-hidden="true">{item.badge}</span>;
  const tileGroup = (title: string, options: Tile[], onPick: (value: string) => void) => (
    <section className="om-gp-platform-group" aria-label={title}>
      <h3 className="om-gp-platform-group-title">{title}</h3>
      <ChoiceTiles<string>
        label={title}
        value=''
        className="om-gp-platforms"
        options={options}
        onChange={value => { if (value) onPick(value); }}
      />
    </section>
  );

  const visibleIds = new Set(visiblePublishPlatformIds(market));
  const enabled = GAME_PUBLISH_PLATFORMS.filter(item => visibleIds.has(item.id));
  const chinaIds = market === 'global' ? new Set(chinaPublishPlatformIds()) : null;
  const hiddenChinaPlatforms = chinaIds ? GAME_PUBLISH_PLATFORMS.filter(item => chinaIds.has(item.id)) : [];
  const tiles = (
    <>
      {tileGroup(t('Game platforms'), enabled.map(item => ({ value: item.id, label: t(item.name), icon: tileIcon(item) })), value => choose(value as GamePublishPlatformId))}
      {tileGroup(t('Playable ad networks'), PLAYABLE_NETWORKS.map(network => ({ value: network.id, label: network.short ?? network.name, icon: tileIcon(network) })), value => choose('playable-ad', value as PlayableNetworkId))}
      {hiddenChinaPlatforms.length > 0 && (
        <div className="om-gp-china-disclosure">
          <Button
            variant="plain"
            type="button"
            className="om-gp-china-toggle"
            aria-expanded={showChinaPlatforms}
            onClick={() => setShowChinaPlatforms(prev => !prev)}
          >
            {showChinaPlatforms
              ? t('Hide China platforms')
              : t('Show China platforms ({count})', { count: hiddenChinaPlatforms.length })}
          </Button>
          {showChinaPlatforms && tileGroup(
            t('China platforms'),
            hiddenChinaPlatforms.map(item => ({ value: item.id, label: t(item.name), icon: tileIcon(item) })),
            value => choose(value as GamePublishPlatformId),
          )}
        </div>
      )}
    </>
  );

  let body: ReactNode;
  let foot: ReactNode;
  let head: ReactNode;

  const isChinaStorePlatform = Boolean(
    platform && ['wechat', 'douyin-minigame', 'taptap', 'qq', 'xiaohongshu', 'douyin'].includes(platform.id),
  );

  if (platform?.id === 'wechat' && session.view !== 'list') {
    // WeChat Mini Game runs end-to-end inside the right-hand publish panel (3-step stepper).
    head = header(platformTitle, { label: t('Platforms'), onClick: () => gamePublishActions.showList(artifactId) });
    body = (
      <>
        <GameComplianceBanner artifactId={session.artifactId} gameId={session.gameId} onNotify={onNotify} revision={session.revision} chinaStore />
        <WechatProgress session={session} accountState={resolvedAccountState} onNotify={onNotify} />
      </>
    );
    foot = (
      <>
        <Button variant="plain" type="button" className="om-gp-secondary" onClick={close}>{t('Hide for now')}</Button>
        <span className="om-gp-spacer" />
      </>
    );
  } else if (getCachedCloudDisklessMode() && platform?.id === 'taptap' && session.view !== 'list') {
    head = header(platform.name, { label: t('Platforms'), onClick: () => gamePublishActions.showList(artifactId) });
    const download = async (target: 'taptap' | 'taptap-store') => {
      const result = await gamePublishActions.buildPackage(artifactId, target);
      if (result) downloadPackage(result);
    };
    body = (
      <>
        <div className="om-gp-inline-row">
          <Button variant="plain" type="button" className="om-gp-secondary" disabled={session.package?.state === 'building'} onClick={() => void download('taptap')}>{t('Download H5 package')}</Button>
          <Button variant="plain" type="button" className="om-gp-secondary" disabled={session.package?.state === 'building'} onClick={() => void download('taptap-store')}>{t('Download store art')}</Button>
        </div>
        {session.package?.state === 'building' && <p role="status">{t('Building the package')}</p>}
        {session.package?.error && <p role="alert" className="om-gp-error">{session.package.error}</p>}
        <OpenDesignProgress session={session} onNotify={onNotify} />
      </>
    );
  } else if (session.view === 'list' || !platform) {
    head = header(t('Choose a platform'));
    body = (
      <>
        <div className="om-gp-hero">
          {coverUrl && !coverFailed ? (
            <img src={coverUrl} alt="" onError={() => setCoverFailed(true)} />
          ) : (
            <span className="om-gp-hero-placeholder"><RiGamepadLine size={22} /></span>
          )}
          <div>
            <strong>{session.gameTitle}</strong>
            <p>{t('Pick one to start. Steps are shown one at a time.')}</p>
          </div>
        </div>
        <GameComplianceBanner artifactId={session.artifactId} gameId={session.gameId} onNotify={onNotify} revision={session.revision} />
        {sharePlayStatsEnabled && session.link && (
          <GameShareStatsCard
            gameId={session.gameId}
            gameTitle={session.gameTitle}
            status={effectiveShareStatus}
            onStatusChange={handleShareStatusChange}
            onOpenShare={() => {
              if (onOpenShare) {
                onOpenShare();
                return;
              }
              if (cardNeedsSignIn) {
                void startCardSignIn();
                return;
              }
              const deployMode = effectiveShareStatus?.active?.status === 'stopped' ? 'resume' : 'publish';
              const accountState = effectiveShareStatus?.accountState ?? account?.state;
              void gamePublishActions.publishLink(session.artifactId, deployMode, { accountState });
            }}
            onNotify={onNotify}
          />
        )}
        {tiles}
        <OpenDesignChoice
          session={session}
          shareStatus={effectiveShareStatus}
          onOpenShare={onOpenShare}
          onNotify={onNotify}
        />
      </>
    );
  } else {
    // All 7 non-WeChat platforms run end-to-end inside the right-hand publish panel.
    head = header(platformTitle, { label: t('Platforms'), onClick: () => gamePublishActions.showList(artifactId) });
    body = (
      <>
        {isChinaStorePlatform && (
          <GameComplianceBanner artifactId={session.artifactId} gameId={session.gameId} onNotify={onNotify} revision={session.revision} chinaStore />
        )}
        <PlatformStepFlow session={session} accountState={resolvedAccountState} onNotify={onNotify} />
      </>
    );
    foot = session.view === 'result' ? (
      <>
        <Button variant="plain" type="button" className="om-gp-secondary" onClick={() => gamePublishActions.showList(artifactId)}>{t('Publish to another platform')}</Button>
        <span className="om-gp-spacer" />
        <Button variant="plain" type="button" className="om-gp-secondary" onClick={close}>{t('Close')}</Button>
      </>
    ) : (
      <>
        <Button variant="plain" type="button" className="om-gp-secondary" onClick={close}>{t('Hide for now')}</Button>
        <span className="om-gp-spacer" />
      </>
    );
  }

  return (
    <aside className="om-gp-panel" data-presentation={presentation} aria-label={t('Publish panel')}>
      {head}
      <div className="om-gp-body">{body}</div>
      {foot && <footer className="om-gp-foot">{foot}</footer>}
    </aside>
  );
}

/**
 * Publish-time copyright & compliance check strip:
 * 1) Runs general copyright/template/font/technical checks on the platform list, and adds China store compliance
 *    only when targeting China store channels (`chinaStore=true`);
 * 2) Surfaces exact failing issue chips from backend `audit.reasons`, clearly distinguishes overview vs China-store scope,
 *    and supports refresh/retry;
 * 3) Stays 100% non-blocking so all platform tiles and publish steps remain usable in parallel.
 */
function GameComplianceBanner({
  artifactId,
  gameId,
  revision,
  onNotify,
  chinaStore = false,
}: {
  artifactId: string;
  gameId: string;
  revision?: string;
  onNotify?: Notify;
  chinaStore?: boolean;
}) {
  const { t } = useI18n();
  const [phase, setPhase] = useState<'idle' | 'scanning' | 'done' | 'error'>('idle');
  const [audit, setAudit] = useState<GameComplianceAuditSummary | null>(null);
  const [sent, setSent] = useState(false);
  const [runSeq, setRunSeq] = useState(0);
  const sentResetRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (sentResetRef.current !== null) {
        window.clearTimeout(sentResetRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setAudit(null);
    setSent(false);
    if (sentResetRef.current !== null) {
      window.clearTimeout(sentResetRef.current);
      sentResetRef.current = null;
    }
    const fetchImpl = getGameFetch();
    if (!gameId || !fetchImpl) {
      setPhase('idle');
      return;
    }
    const controller = new AbortController();
    setPhase('scanning');

    const params = new URLSearchParams();
    if (revision) params.set('revision', revision);
    if (chinaStore) params.set('chinaStore', '1');
    if (runSeq > 0) params.set('refresh', '1');
    const query = params.toString();
    const url = `/motion-api/games/${encodeURIComponent(gameId)}/compliance-audit${query ? `?${query}` : ''}`;

    void fetchImpl(url, { signal: controller.signal })
      .then(async res => {
        if (!res.ok) return null;
        try {
          return (await res.json()) as GameComplianceAuditSummary | null;
        } catch {
          return null;
        }
      })
      .then((data: GameComplianceAuditSummary | null) => {
        if (cancelled) return;
        if (!data || typeof data.status !== 'string') {
          setPhase('error');
          return;
        }
        setAudit(data);
        setPhase('done');
      })
      .catch(() => {
        if (!cancelled) setPhase('error');
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [gameId, revision, chinaStore, runSeq]);

  if (phase === 'idle') return null;

  if (phase === 'scanning') {
    return (
      <div
        className="om-gp-compliance om-gp-compliance-scanning"
        data-tone="scanning"
        data-testid="game-publish-compliance-banner"
        role="status"
      >
        <RiLoader4Line size={15} className="om-gp-compliance-spin" />
        <div className="om-gp-compliance-copy">
          <strong>{t(chinaStore ? 'Checking copyright and China store compliance…' : 'Checking base copyright & technical readiness…')}</strong>
        </div>
      </div>
    );
  }

  if (phase === 'error') {
    return (
      <div
        className="om-gp-compliance om-gp-compliance-error"
        data-tone="error"
        data-testid="game-publish-compliance-banner"
        role="status"
      >
        <RiErrorWarningLine size={15} className="om-gp-compliance-icon" />
        <span className="om-gp-compliance-clean-text">{t('Compliance check unavailable')}</span>
        <Button
          variant="plain"
          type="button"
          className="om-gp-compliance-recheck"
          aria-label={t('Re-check')}
          title={t('Re-check')}
          onClick={() => setRunSeq(n => n + 1)}
        >
          <RiRefreshLine size={13} />
        </Button>
      </div>
    );
  }

  if (!audit) return null;

  if (audit.status === 'clean') {
    return (
      <div
        className="om-gp-compliance om-gp-compliance-clean"
        data-tone="success"
        data-testid="game-publish-compliance-banner"
      >
        <RiShieldCheckLine size={15} className="om-gp-compliance-icon" />
        <div className="om-gp-compliance-clean-copy">
          <span className="om-gp-compliance-clean-text">
            {t(chinaStore ? 'Passed copyright & China store compliance check' : 'Base copyright & technical check passed')}
          </span>
          {!chinaStore && (
            <span className="om-gp-compliance-clean-sub">
              {t('China channels also check splash notice & age rating')}
            </span>
          )}
        </div>
        <Button
          variant="plain"
          type="button"
          className="om-gp-compliance-recheck"
          aria-label={t('Re-check')}
          title={t('Re-check')}
          onClick={() => setRunSeq(n => n + 1)}
        >
          <RiRefreshLine size={13} />
        </Button>
      </div>
    );
  }

  const isTemplateRisk = audit.status === 'template-risk';
  const reasons = Array.isArray(audit.reasons) ? audit.reasons : [];
  const hasChinaReason = reasons.some(isChinaStoreComplianceReason);
  const reasonLabelKeys = complianceReasonLabelKeys(reasons, 4);
  const messageKey = complianceSummaryMessageKey(audit);
  const badgeKey = isTemplateRisk
    ? 'Copyright Risk Alert'
    : chinaStore && hasChinaReason
      ? 'China Store Compliance'
      : 'Store Compliance Warning';
  const actionLabelKey = isTemplateRisk
    ? 'Upgrade to original version'
    : hasChinaReason
      ? 'Auto-fix compliance items'
      : 'Auto-fix technical issues';
  return (
    <div
      className="om-gp-compliance om-gp-compliance-alarm"
      data-tone={isTemplateRisk ? 'danger' : 'warning'}
      data-testid="game-publish-compliance-banner"
      role="alert"
    >
      <div className="om-gp-compliance-top">
        <div className="om-gp-compliance-headline">
          <span className="om-gp-compliance-badge">
            <span className="om-gp-compliance-beacon" aria-hidden="true" />
            <RiAlertFill size={12} />
            <span>{t(badgeKey)}</span>
          </span>
          <strong className="om-gp-compliance-msg">{t(messageKey)}</strong>
        </div>
        <Button
          variant="plain"
          type="button"
          className="om-gp-compliance-recheck"
          aria-label={t('Re-check')}
          title={t('Re-check')}
          onClick={() => setRunSeq(n => n + 1)}
        >
          <RiRefreshLine size={13} />
        </Button>
      </div>
      {reasonLabelKeys.length > 0 && (
        <ul className="om-gp-compliance-reasons" data-testid="game-publish-compliance-reasons">
          {reasonLabelKeys.map(key => (
            <li key={key} className="om-gp-compliance-reason-chip">{t(key)}</li>
          ))}
        </ul>
      )}
      <Button
        variant="plain"
        type="button"
        className="om-gp-compliance-btn"
        data-tone={isTemplateRisk ? 'danger' : 'warning'}
        disabled={sent}
        onClick={async () => {
          setSent(true);
          try {
            await gamePublishActions.requestComplianceUpgrade(artifactId,
              isTemplateRisk ? 'template-risk' : 'needs-compliance', {
                chinaStore,
                reasons,
                ...(audit.revision ?? revision ? { revision: audit.revision ?? revision } : {}),
              });
            if (sentResetRef.current !== null) window.clearTimeout(sentResetRef.current);
            sentResetRef.current = window.setTimeout(() => { sentResetRef.current = null; setSent(false); }, 4000);
          } catch (error) {
            setSent(false);
            onNotify?.(error instanceof Error ? error.message : t('Could not start the game task'), 'error');
          }
        }}
      >
        {sent ? (
          <>
            <RiCheckLine size={14} />
            <span>{t('Sent to Agent')}</span>
          </>
        ) : (
          <>
            {isTemplateRisk ? <RiAlertFill size={14} /> : <RiSparklingLine size={14} />}
            <span>{t(actionLabelKey)}</span>
          </>
        )}
      </Button>
    </div>
  );
}

/**
 * OpenDesign, one small line under the platform tiles, checked by default: every platform picked above also
 * publishes the OpenDesign play link. "Only OpenDesign" publishes the link on its own.
 * Adds direct sign-in hook for guests and Unlisted (Go+) upgrade hook for Free users with full attribution.
 */
function OpenDesignChoice({
  session,
  shareStatus,
  onOpenShare,
  onNotify,
}: {
  session: GamePublishSession;
  shareStatus?: WebPublishStatusResponse | null;
  onOpenShare?: () => void;
  onNotify?: Notify;
}) {
  const { t } = useI18n();
  const { account: panelAccount } = useAccountSummary();

  const isStopped = shareStatus?.active?.status === 'stopped';
  const liveUrl = isStopped
    ? undefined
    : shareStatus?.active?.status === 'published' && shareStatus.active.url
      ? shareStatus.active.url
      : session.linkUrl;
  const needsSignIn = Boolean(panelAccount && panelAccount.state !== 'signed-in' && (session.linkToo || session.linkError?.authRequired));
  const { account, authorizing, signingIn, startSignIn: startPanelSignIn } = useOpenDesignPublishSignIn(
    session.artifactId, onNotify, 'game_publish_panel_signin', needsSignIn && !liveUrl,
  );

  return (
    <div className="om-gp-od-block">
      {liveUrl ? (
        <>
          <div className="om-gp-od-line" data-done>
            <RiCheckboxCircleFill size={14} />
            <span className="om-gp-od-line-text">{t('Live on OpenDesign')}</span>
            <CompactLink url={liveUrl} accountState={shareStatus?.accountState ?? account?.state} onNotify={onNotify} />
          </div>
          <FirstExportUpsellBar studioId="game" pageName="creative_studio" />
        </>
      ) : (
        <div className="om-gp-od-line" data-failed={session.linkError ? true : undefined}>
          <Checkbox
            className="om-gp-od-line-text"
            checked={session.linkToo}
            disabled={session.linkPublishing}
            onChange={event => gamePublishActions.setLinkToo(session.artifactId, event.target.checked)}
          >
            <span>
              {session.linkPublishing ? t('Publishing on OpenDesign…')
                : session.linkError ? (session.linkError.authRequired ? t('Sign in to OpenDesign to publish your play link.') : t('Publishing failed: {message}', { message: session.linkError.message }))
                  : t('Also publish on OpenDesign')}
            </span>
          </Checkbox>
          {!session.linkPublishing && !needsSignIn && (
            <Button
              variant="plain"
              type="button"
              className="om-gp-text-btn"
              onClick={() => {
                const accountState = shareStatus?.accountState ?? account?.state;
                if (isStopped) {
                  if (onOpenShare) onOpenShare();
                  else void gamePublishActions.publishLink(session.artifactId, 'resume', { accountState });
                  return;
                }
                void gamePublishActions.publishLink(session.artifactId, 'publish', { accountState });
              }}
            >
              {session.linkError ? t('Try again') : isStopped ? t('Resume existing link') : t('Only OpenDesign')}
            </Button>
          )}
        </div>
      )}

      {needsSignIn && !liveUrl && (
        <div className="om-gp-monetization-card" data-testid="game-publish-signin-hook">
          <div className="om-gp-monetization-copy">
            <strong>{t('Sign in to publish a live play link')}</strong>
            <span>{t('Get an instant OpenDesign play URL you can share for playtesting.')}</span>
          </div>
          <Button
            variant="plain"
            type="button"
            className="om-gp-primary om-gp-monetization-btn"
            disabled={signingIn || authorizing}
            onClick={() => void startPanelSignIn()}
          >
            {authorizing ? <RiLoader4Line size={14} className={authorizing ? 'animate-spin motion-reduce:animate-none' : undefined} /> : <RiLoginBoxLine size={14} />}
            <span>{authorizing ? t('Waiting for sign-in…') : t('Sign in with OpenDesign')}</span>
          </Button>
        </div>
      )}
    </div>
  );
}

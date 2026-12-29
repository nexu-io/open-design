// "Play while you wait": a game build takes minutes, so the building stage offers community games
// and, once the player leaves for one, a banner keeps the build in view and brings them back when it ends.
import { Button } from 'open-design-ui/button';
import { useEffect, useLayoutEffect, useState, type MouseEvent } from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n/I18n';
import { readBuildWait } from './buildWaitStore';
import { gamePortalRoot, gameStageAnchor, notifyGameBuild } from '../gameHostBoundary/chrome';
import { useAccountSummary } from '../motion/AccountSettings';
import { campaignPricingHref, campaignPricingUrl, newCampaignEntryId, pricingLinkTargetProps, productCampaignSource, useBlackFridayActive } from '../motion/campaignAttribution';
import { markExternalCheckoutPending, useCloudWebMode } from '../motion/entitlementModalBus';
import { resolveWorkspaceBillingNotice } from '../motion/monetization/monetizationGateBus';
import { routeUpgradeClick } from '../motion/upgradeRouting';
import { isUltraPlanTier } from '../motion/yearEndFlagships';
import { interactionMethod, reportYearEndClick, reportYearEndClickV2, reportYearEndView, reportYearEndViewV2, useYearEndExposure, yearEndExposureKey, yearEndFields } from '../motion/yearEndTracking';
import { isDesktopApp } from '../utils/platformHost';
import './gameBuildWait.css';
import { RiCheckLine, RiCloseLine, RiErrorWarningLine, RiFlashlightFill, RiGamepadLine } from 'open-design-ui/icons';

/** After this long the build is described as slower than usual instead of showing an estimate. */
export const BUILD_TAKING_LONG_MS = 10 * 60 * 1000;

export type GameBuildWaitPhase = 'building' | 'ready' | 'stopped';

export function formatBuildElapsed(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000));
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;
  const mm = String(minutes).padStart(2, '0');
  const ss = String(seconds).padStart(2, '0');
  return hours > 0 ? `${hours}:${mm}:${ss}` : `${mm}:${ss}`;
}

/** Smooth asymptotic left-anchored build progress (12% -> 92%) derived from elapsed time. */
export function estimateBuildProgress(elapsedMs: number | null): number {
  if (elapsedMs === null) return 18;
  const sec = Math.max(0, elapsedMs / 1000);
  return Math.min(92, Math.max(12, Math.round(12 + 80 * (1 - Math.exp(-sec / 90)))));
}

function useNow(enabled: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) return;
    setNow(Date.now());
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [enabled]);
  return now;
}

/** Where the app-wide strip goes: the top of the main stage, right of the sidebar and under any campaign banner. */
const STRIP_GAP = 4;

type StripPlacement = { top: number; left: number; right: number };

function useStripPlacement(): StripPlacement | null {
  const [placement, setPlacement] = useState<StripPlacement | null>(null);
  useLayoutEffect(() => {
    const anchor = gameStageAnchor();
    if (!anchor) return;
    const measure = () => {
      const rect = anchor.getBoundingClientRect();
      setPlacement({
        top: Math.round(rect.top) + STRIP_GAP,
        left: Math.round(rect.left) + STRIP_GAP,
        right: Math.round(window.innerWidth - rect.right) + STRIP_GAP,
      });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    observer?.observe(anchor);
    if (anchor.parentElement) observer?.observe(anchor.parentElement);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);
  return placement;
}

export function notifyBuildFinishedInBackground(title: string, body: string): void {
  notifyGameBuild(title, body, () => readBuildWait()?.chatId ?? null, 'opengame-build-finished');
}

export function GameBuildWaitStage({
  startedAt,
  followKey,
  onPlayWhileWaiting,
  onEnableNotifications,
  onCheckout,
}: {
  startedAt: number | null;
  /** This build; once the player went to play from it, coming back shows the button without the tap hint. */
  followKey?: { chatId: string | null; artifactId: string };
  /** Absent when there is no community game to offer (outside Game mode). */
  onPlayWhileWaiting?: () => void;
  onEnableNotifications?: () => void;
  /** Arms the checkout-return refresh in a parent that outlives the build (this stage unmounts when it finishes). */
  onCheckout?: (entryId: string) => void;
}) {
  const { locale, t } = useI18n();
  const campaign = useBlackFridayActive();
  const { account } = useAccountSummary();
  const cloudWeb = useCloudWebMode();
  const [campaignEntryId, setCampaignEntryId] = useState(newCampaignEntryId);
  const isTeamNonOwner = resolveWorkspaceBillingNotice(account).isTeamNonOwner;
  const showYearEndStrip = campaign && !isTeamNonOwner && !(account?.state === 'signed-in' && isUltraPlanTier(account.plan));
  const yearEndSource = productCampaignSource('header_pricing');
  const yearEndHandoff = cloudWeb && !isDesktopApp() && account?.authMode !== 'dev';
  const yearEndBinding = account?.state === 'signed-in' ? { requireAuth: true, expectedAppUserId: account.appUserId, expectedExternalWorkspaceId: account.activeWorkspace?.externalWorkspaceId } : undefined;
  const yearEndHref = yearEndHandoff
    ? campaignPricingHref(locale, yearEndSource, campaignEntryId, true, yearEndBinding)
    : campaignPricingUrl(locale, yearEndSource, campaignEntryId, { studioId: 'game', modality: 'all', account });
  // Touchpoint 09: the speed-up strip while a game builds. "Play games while you wait" keeps its own game_build_wait click.
  const yearEnd = yearEndFields('ye_09', { account, campaign, targetInterval: 'year' });
  const v2Context = { studio: 'game', workType: 'game' } as const;
  // One exposure per build and entry: the entry a click rotates in stays on screen, so it is reported too.
  useYearEndExposure(showYearEndStrip, yearEndExposureKey(yearEnd, `${String(followKey?.artifactId ?? '')}|${campaignEntryId}`), () => {
    reportYearEndView('creative_studio', 'game_build_wait', 'upgrade', { ...yearEnd, hook_id: 'header_pricing', entry_id: campaignEntryId, studio_id: 'game' });
    reportYearEndViewV2('build_wait_strip', 'studio', campaignEntryId, v2Context);
  });
  const openYearEnd = (event: MouseEvent<HTMLAnchorElement>) => {
    const clickedId = campaignEntryId;
    const method = interactionMethod(event);
    event.currentTarget.href = yearEndHandoff
      ? campaignPricingHref(locale, yearEndSource, clickedId, true, { ...yearEndBinding, persistAuthContext: true })
      : campaignPricingUrl(locale, yearEndSource, clickedId, { studioId: 'game', modality: 'all', account, ...(cloudWeb ? { persistAuthContext: true } : {}) });
    // Cloud Web has no local account refresh: the hosted checkout return is followed through markExternalCheckoutPending.
    if (cloudWeb) markExternalCheckoutPending('header_pricing', clickedId, { studioId: 'game' });
    else onCheckout?.(clickedId);
    reportYearEndClickV2('build_wait_strip', 'studio', clickedId, v2Context);
    const report = (destination: 'amr_plans' | 'landing_pricing' | 'sign_in') => reportYearEndClick('creative_studio', 'game_build_wait', 'open_pricing', {
      ...yearEnd, hook_id: 'header_pricing', entry_id: clickedId, destination, interaction_method: method, studio_id: 'game',
    });
    // Cloud Web opens Pricing in a new tab from the link itself, so the build keeps running here.
    if (cloudWeb) report('landing_pricing');
    else routeUpgradeClick(event, yearEndSource, clickedId, { context: { studioId: 'game', modality: 'all' }, report });
    window.setTimeout(() => setCampaignEntryId(newCampaignEntryId()), 0);
  };
  const now = useNow(startedAt !== null);
  const elapsed = startedAt === null ? null : now - startedAt;
  const progressPercent = estimateBuildProgress(elapsed);
  const takingLong = elapsed !== null && elapsed >= BUILD_TAKING_LONG_MS;
  void followKey;
  void onEnableNotifications;

  return (
    <div className="om-sa-game-draft-stage om-sa-build-wait" data-taking-long={takingLong ? 'true' : 'false'}>
      <div className="om-sa-build-wait-head">
        <strong>{t('Building your game')}</strong>
        {elapsed !== null && (
          <span className="om-sa-build-wait-elapsed" aria-live="off">
            {t('Waited {time}', { time: formatBuildElapsed(elapsed) })}
          </span>
        )}
      </div>
      <div
        className="om-sa-build-wait-track"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progressPercent}
      >
        <span style={{ width: `${progressPercent}%` }} />
      </div>
      {(takingLong || !onPlayWhileWaiting) && (
        <p className="om-muted om-sa-build-wait-note">
          {takingLong
            ? t('Taking longer than usual. Still building.')
            : t('The game will load here when it is ready.')}
        </p>
      )}
      {showYearEndStrip && (
        <a
          className="om-sa-build-wait-yearend"
          href={yearEndHref}
          {...(cloudWeb ? { target: '_blank', rel: 'noopener noreferrer' } : pricingLinkTargetProps())}
          onClick={openYearEnd}
          onAuxClick={event => { if (event.button === 1) openYearEnd(event); }}
        >
          <RiFlashlightFill size={13} className="om-sa-build-wait-yearend-icon" />
          <span className="om-sa-build-wait-yearend-copy">
            {t('Upgrade to speed up builds')}
          </span>
          <span className="om-sa-build-wait-yearend-badge">
            {t('Annual up to 60% off')}
          </span>
        </a>
      )}
      {onPlayWhileWaiting && (
        <div className="om-sa-game-draft-actions om-sa-build-wait-actions" data-secondary-row={showYearEndStrip ? 'true' : undefined}>
          <div className="om-sa-build-wait-play-wrap">
            <Button size="sm"
              variant="ghost"
              className="om-button h-auto om-sa-build-wait-play"
              data-primary={!showYearEndStrip || undefined}
              data-secondary={showYearEndStrip ? 'true' : undefined}
              onClick={onPlayWhileWaiting}
            >
              <RiGamepadLine size={14} />
              <span>{t('Play games while you wait')}</span>
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** Stands in for the game name while translating the banner label; never shown. */
const TITLE_SLOT = '\uE000';

export function GameBuildWaitBanner({
  phase,
  title,
  startedAt,
  onBack,
  onDismiss,
}: {
  phase: GameBuildWaitPhase;
  title: string;
  startedAt: number | null;
  onBack: () => void;
  onDismiss: () => void;
}) {
  const { t } = useI18n();
  const now = useNow(phase === 'building' && startedAt !== null);
  const placement = useStripPlacement();
  // Translate with a placeholder for the title and split around it, so a long game name can truncate on
  // its own while the timer and the surrounding words stay visible.
  const template = phase === 'ready'
    ? t('{title} is ready', { title: TITLE_SLOT })
    : phase === 'stopped'
      ? t('{title} stopped building', { title: TITLE_SLOT })
      : startedAt === null
        ? t('{title} is building', { title: TITLE_SLOT })
        : t('{title} is building · {time}', { title: TITLE_SLOT, time: formatBuildElapsed(now - startedAt) });
  const slot = template.indexOf(TITLE_SLOT);
  const label = slot < 0
    ? template
    : (
      <>
        {template.slice(0, slot)}
        <span className="om-sa-build-wait-banner-title" title={title}>{title}</span>
        {template.slice(slot + TITLE_SLOT.length)}
      </>
    );
  // Announce phase changes only; the visible label carries a timer that changes every second.
  const announcement = phase === 'ready'
    ? t('{title} is ready', { title })
    : phase === 'stopped'
      ? t('{title} stopped building', { title })
      : t('{title} is building', { title });
  const banner = (
    <div className="om-sa-build-wait-banner" data-phase={phase} style={placement ?? undefined}>
      <span className="sr-only" role="status" aria-live="polite">{announcement}</span>
      <span className="om-sa-build-wait-banner-icon" aria-hidden>
        {phase === 'building'
          ? <span className="om-sa-build-wait-banner-spinner" />
          : (phase === 'ready' ? <RiCheckLine size={14} /> : <RiErrorWarningLine size={14} />)}
      </span>
      <span className="om-sa-build-wait-banner-label" aria-hidden="true">{label}</span>
      <Button variant="plain" type="button" className="om-sa-build-wait-banner-action" onClick={onBack}>
        {phase === 'ready' ? t('Play now', undefined, 'finished game') : phase === 'stopped' ? t('Take a look') : t('Back to my game')}
      </Button>
      {phase !== 'building' && (
        <Button variant="plain" type="button" className="om-sa-build-wait-banner-close" aria-label={t('Dismiss notice')} onClick={onDismiss}>
          <RiCloseLine size={14} />
        </Button>
      )}
    </div>
  );
  return typeof document !== 'undefined' ? createPortal(banner, gamePortalRoot()) : banner;
}

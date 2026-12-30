import { upgradeReadiness } from './upgradeReadiness';
import { useCloudWebMode } from './entitlementModalBus';
import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { Button } from 'open-design-ui/button';
import { isDesktopApp, openBillingAndRefreshOnFocus } from '../utils/platformHost';
import { useI18n } from '../i18n/I18n';
import styles from './BlackFridayTopBanner.module.css';
import { useAccountSummary } from './AccountSettings';
import { getHostedSubscriptionAccount } from './accountOffer';
import { resolveWorkspaceBillingNotice } from './monetization/monetizationGateBus';
import { COUNTDOWN_CYCLE_SECONDS, blackFridayActive, campaignPricingUrl, newCampaignEntryId, pricingLinkTargetProps, productCampaignSource, readBlackFridayCountdown } from './campaignAttribution';
import { useCheckoutReturnRefresh } from './entitlementAttribution';
import type { CreativePage } from './exploreTracking';
import { trackMotion } from './tracking';
import {
  isTrackingV2Active,
  isTrackingV2Protocol,
  onTrackingV2Activated,
  trackV2ElementClicked,
  trackV2ElementViewedWithEntryId,
} from './trackingV2';
import { yearEndFields } from './yearEndTracking';
import { mapCreativePageToV2Page } from '../router/routeRegistry';
import { useV2RouteContext } from '../router/V2RouteContext';
import { routeUpgradeClick, type UpgradeDestination } from './upgradeRouting';
import { isUltraPlanTier } from './yearEndFlagships';
import {
  filterActivePlacementItems,
  mergeAttributedPlacementHref,
  resolveOverrideContent,
  resolvePlacementCta,
  resolvePlacementSpm,
  useGlobalPlacementsState,
} from './globalPlacementsClient';
import { PlacementShadowHtml } from './PlacementShadowHtml';

export { COUNTDOWN_CYCLE_SECONDS, readBlackFridayCountdown };

/** Legacy Happywan rollout timestamp export preserved for compatibility. */
export const HAPPYWAN_BANNER_STARTS_AT = Date.parse('2026-12-08T00:10:00+08:00');
export const happywanBannerActive = (now = Date.now()) => now >= HAPPYWAN_BANNER_STARTS_AT;

// One impression per page load: the banner remounts when the workspace frame does, which is not a new view.
let impressionReported = false;
/** Stage-level CSS variable carrying the visible campaign banner's height (unset when no banner is shown). */
export const CAMPAIGN_BANNER_HEIGHT_VAR = '--om-campaign-banner-height';

/** Test hook: start a fresh page load. */
export function resetBlackFridayImpression() { impressionReported = false; }

function useCampaignCountdown(active: boolean, onExpire?: () => void) {
  const [time, setTime] = useState(() => readBlackFridayCountdown());
  useEffect(() => {
    if (!active) return;
    let timer: number | undefined;
    const stopTimer = () => {
      if (timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };
    const tick = () => {
      if (document.hidden) {
        stopTimer();
        return;
      }
      if (!blackFridayActive()) {
        stopTimer();
        onExpire?.();
        return;
      }
      setTime(readBlackFridayCountdown());
      if (timer === undefined) {
        timer = window.setInterval(tick, 1000);
      }
    };
    if (!document.hidden) {
      timer = window.setInterval(tick, 1000);
    }
    document.addEventListener('visibilitychange', tick);
    return () => {
      stopTimer();
      document.removeEventListener('visibilitychange', tick);
    };
  }, [active, onExpire]);
  return time;
}

function BannerCountdown({ label, onExpire }: { label: string; onExpire?: () => void }) {
  const time = useCampaignCountdown(true, onExpire);
  return (
    <div className={styles.countdown} role="timer" aria-live="off">
      <span className={styles.timerLabel}>{label}</span>
      <time className={styles.timer} dateTime={time.datetime}>
        <span className={styles.timerSeg}>{time.hours}</span>
        <span className={styles.timerSep} aria-hidden="true">:</span>
        <span className={styles.timerSeg}>{time.minutes}</span>
        <span className={styles.timerSep} aria-hidden="true">:</span>
        <span className={styles.timerSeg}>{time.seconds}</span>
      </time>
    </div>
  );
}

/** `onClose` is the visitor's dismissal; `onExpire` hides the banner when the campaign window ends while the page is open. */
export function BlackFridayTopBanner({ onClose, onExpire, trackingPage }: { onClose: () => void; onExpire?: () => void; trackingPage: CreativePage }) {
  const cloudWeb = useCloudWebMode();
  const { locale, t } = useI18n();
  const { account } = useAccountSummary();
  const readiness = upgradeReadiness(account, cloudWeb && !isDesktopApp(), { annualOffer: true });
  const isUltra = account?.state === 'signed-in' && !account.billingUnavailable && isUltraPlanTier(account.plan);
  const isTeamNonOwner = account?.state === 'signed-in' && resolveWorkspaceBillingNotice(account).isTeamNonOwner;
  const bannerRef = useRef<HTMLElement>(null);
  const pointerRafRef = useRef<number | null>(null);
  const pendingPointerXRef = useRef<number | null>(null);
  const { content: placements, status: cmsStatus } = useGlobalPlacementsState(locale);
  const startedColdRef = useRef(cmsStatus === 'loading');
  const cmsNotices = filterActivePlacementItems(placements?.topNotices?.items, 'opengame');
  const cmsPending = cmsStatus === 'loading';
  // Hide during initial cold fetch and when CMS explicitly returns 0 active notices;
  // fall back to native campaign rendering if Prism is unreachable (`error`).
  const cmsEmpty = cmsStatus === 'ready' && cmsNotices.length === 0;
  const cmsHidden = cmsPending || cmsEmpty;
  const bannerHidden = isUltra || isTeamNonOwner || cmsHidden || readiness !== 'ready';
  const [slideIndex, setSlideIndex] = useState(0);
  const [slidePhase, setSlidePhase] = useState<'idle' | 'leaving' | 'entering'>('idle');
  const [rotationPaused, setRotationPaused] = useState(false);
  const activeCmsNotice = cmsNotices.length > 0 ? cmsNotices[slideIndex % cmsNotices.length] : null;
  const rotationMs = Math.max(1000, placements?.topNotices?.rotationMs ?? 5000);

  useEffect(() => {
    if (cmsEmpty) {
      onExpire?.();
    }
  }, [cmsEmpty, onExpire]);

  useEffect(() => {
    if (bannerHidden || cmsNotices.length < 2 || rotationPaused) return;
    let swapTimer: number | undefined;
    let settleTimer: number | undefined;
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      if (reducedMotion) {
        setSlideIndex((idx) => (idx + 1) % cmsNotices.length);
        return;
      }
      setSlidePhase('leaving');
      swapTimer = window.setTimeout(() => {
        setSlideIndex((idx) => (idx + 1) % cmsNotices.length);
        setSlidePhase('entering');
        settleTimer = window.setTimeout(() => {
          setSlidePhase('idle');
        }, 380);
      }, 190);
    }, rotationMs);
    return () => {
      window.clearInterval(timer);
      if (swapTimer !== undefined) window.clearTimeout(swapTimer);
      if (settleTimer !== undefined) window.clearTimeout(settleTimer);
      setSlidePhase('idle');
    };
  }, [bannerHidden, cmsNotices.length, rotationMs, rotationPaused]);

  // Publish the banner's rendered height on its host container so first-screen layouts below it
  // can subtract it instead of overflowing the viewport. Removed again when the banner unmounts or CMS hides it.
  useEffect(() => {
    if (bannerHidden) return;
    const banner = bannerRef.current;
    const stage = banner?.parentElement;
    if (!banner || !stage) return;
    const publish = () => stage.style.setProperty(CAMPAIGN_BANNER_HEIGHT_VAR, `${banner.offsetHeight}px`);
    publish();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(publish);
    observer?.observe(banner);
    return () => {
      observer?.disconnect();
      stage.style.removeProperty(CAMPAIGN_BANNER_HEIGHT_VAR);
    };
  }, [bannerHidden]);

  // The link's entry id is reported with the click and replaced afterwards under v1 so each click is its own Pricing entry.
  const [entryId, setEntryId] = useState<string>(newCampaignEntryId);
  const entryIdRef = useRef(entryId);
  entryIdRef.current = entryId;
  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(trackingPage) });
  const routeCtxRef = useRef(routeCtx);
  routeCtxRef.current = routeCtx;
  const v2ImpressionReportedRef = useRef(false);
  const yearEnd = yearEndFields('ye_03', { account, campaign: true });
  const markCheckoutReturn = useCheckoutReturnRefresh(trackingPage, 'bf_banner');
  useEffect(() => {
    if (bannerHidden || impressionReported) return;
    impressionReported = true;
    void trackMotion('surface_view', { page_name: trackingPage, area: 'campaign_banner', element: 'banner', ...yearEnd, hook_id: 'bf_banner', entry_id: entryIdRef.current });
  }, [bannerHidden, trackingPage]);

  // Decouple v2 banner exposure from v1 `impressionReported` so pre-activation mounts and
  // redirecting routes never permanently drop the banner `element_viewed`, and duplicate
  // remounts adopt the previously emitted `entry_id`.
  useEffect(() => {
    if (bannerHidden || routeCtx.suppressed || v2ImpressionReportedRef.current) return;
    const emitV2View = () => {
      const currentRoute = routeCtxRef.current;
      if (v2ImpressionReportedRef.current || currentRoute.suppressed || !isTrackingV2Active()) return;
      const result = trackV2ElementViewedWithEntryId({
        page: currentRoute.page,
        ...(currentRoute.scene ? { scene: currentRoute.scene } : {}),
        area: 'campaign_banner',
        element: 'banner',
        hook_id: 'campaign_cta',
        entry_id: entryIdRef.current,
      });
      if (result.status === 'queued' || result.status === 'duplicate') {
        v2ImpressionReportedRef.current = true;
        if (result.status === 'duplicate' && result.entryId && result.entryId !== entryIdRef.current) {
          entryIdRef.current = result.entryId;
          setEntryId(result.entryId);
        }
      }
    };
    if (isTrackingV2Active()) {
      emitV2View();
      return;
    }
    return onTrackingV2Activated(emitV2View);
  }, [bannerHidden, routeCtx.suppressed, routeCtx.page, routeCtx.scene]);

  const cmsOverride = resolveOverrideContent(activeCmsNotice?.overrideContent, 'opengame');
  const shadowNeedsCountdown = Boolean(
    cmsOverride?.html?.includes('data-placement-countdown')
    || activeCmsNotice?.contentHtml?.includes('data-placement-countdown'),
  );
  const showCountdown = activeCmsNotice ? activeCmsNotice.countdown?.enabled !== false : true;
  // Only tick parent state every second when a Shadow DOM placement embeds a countdown
  // or when the native leaf countdown is hidden (so campaign expiration still triggers).
  const parentCountdown = useCampaignCountdown(!bannerHidden && (shadowNeedsCountdown || Boolean(cmsOverride) || !showCountdown), onExpire);

  useEffect(() => () => {
    if (pointerRafRef.current !== null) {
      window.cancelAnimationFrame(pointerRafRef.current);
      pointerRafRef.current = null;
    }
  }, []);

  if (bannerHidden) return null;

  const cmsSpm = resolvePlacementSpm(activeCmsNotice?.tracking);
  const spmC = cmsSpm.spmC || 'top_notice';
  const spmFull = cmsSpm.fullSpm || 'top_notice.year_end_2026';
  const cmsCta = resolvePlacementCta(activeCmsNotice?.cta, 'opengame');

  // Hosted web builds open Pricing through this deployment's upgrade handoff (bound to the account and workspace).
  const bannerHref = (id: string, persistAuthContext?: boolean) => {
    const liveAccount = account ?? getHostedSubscriptionAccount();
    const basePricing = campaignPricingUrl(locale, productCampaignSource('bf_banner'), id, {
      studioId: 'header',
      modality: 'all',
      account: liveAccount,
      ...(persistAuthContext ? { persistAuthContext } : {}),
    });
    if (!cmsCta?.href) return basePricing;
    return mergeAttributedPlacementHref(cmsCta.href, {
      defaultQuery: cmsCta.defaultQuery,
      fallbackAttributedUrl: basePricing,
    });
  };
  const pricingHref = bannerHref(entryId);
  const countdownText = shadowNeedsCountdown
    ? `${parentCountdown.hours}:${parentCountdown.minutes}:${parentCountdown.seconds}`
    : undefined;
  const method = (event: MouseEvent) => event.detail === 0 ? 'keyboard' as const : 'pointer' as const;
  function claimOffer(event: MouseEvent<HTMLAnchorElement>) {
    const clickedEntryId = entryIdRef.current;
    markCheckoutReturn(clickedEntryId);
    const interactionMethod = method(event);
    trackV2ElementClicked({
      page: routeCtx.page,
      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
      area: 'campaign_banner',
      element: 'cta_primary',
      hook_id: 'campaign_cta',
      entry_id: clickedEntryId,
    });
    // Stamp the click time on the address the browser is about to open, then replace the id for the next click under v1.
    event.currentTarget.href = bannerHref(clickedEntryId, true);
    const report = (destination: UpgradeDestination) => void trackMotion('ui_click', { page_name: trackingPage, area: 'campaign_banner', element: 'claim_offer', ...yearEnd, hook_id: 'bf_banner', entry_id: clickedEntryId, destination, interaction_method: interactionMethod });
    if (cloudWeb) report('landing_pricing');
    else routeUpgradeClick(event, productCampaignSource('bf_banner'), clickedEntryId, { context: { studioId: 'header', modality: 'all' }, report });
    // Preserve the emitted impression's entry_id under v2 so subsequent dismiss or repeat clicks never orphan.
    if (!isTrackingV2Protocol()) {
      window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
    }
    if (!event.defaultPrevented && isDesktopApp() && (event.button === 0 || event.button === 1)) {
      event.preventDefault();
      void openBillingAndRefreshOnFocus(event.currentTarget.href);
    }
  }
  function trackShadowLinkClick() {
    const clickedEntryId = entryIdRef.current;
    markCheckoutReturn(clickedEntryId);
    trackV2ElementClicked({
      page: routeCtx.page,
      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
      area: 'campaign_banner',
      element: 'cta_primary',
      hook_id: 'campaign_cta',
      entry_id: clickedEntryId,
    });
    void trackMotion('ui_click', {
      page_name: trackingPage,
      area: 'campaign_banner',
      element: 'claim_offer',
      ...yearEnd,
      hook_id: 'bf_banner',
      entry_id: clickedEntryId,
      destination: 'landing_pricing',
      interaction_method: 'pointer',
    });
  }
  function closeBanner(interactionMethod: 'keyboard' | 'pointer') {
    void trackMotion('ui_click', { page_name: trackingPage, area: 'campaign_banner', element: 'close_banner', ...yearEnd, hook_id: 'bf_banner', interaction_method: interactionMethod });
    trackV2ElementClicked({
      page: routeCtx.page,
      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
      area: 'campaign_banner',
      element: 'dismiss',
      option_value: 'close_button',
      hook_id: 'campaign_cta',
      entry_id: entryIdRef.current,
    });
    onClose();
  }
  function close(event: MouseEvent) {
    closeBanner(method(event));
  }

  const copy = {
    aria: activeCmsNotice?.ariaLabel || t('Year-End campaign banner'),
    timerLabel: activeCmsNotice?.countdown?.label || t('Ends in'),
    offerBefore: t('Year-End Sale up to 60% off! '),
    offerHighlight: t('10 flagships incl. Nano3, Magi-2 & HappyWan — up to 365d unlimited'),
    offerAfter: '',
    bfCta: cmsCta?.label || t('Claim now'),
    closeLabel: activeCmsNotice?.closeLabel || t('Close campaign banner'),
  };
  const dismissible = activeCmsNotice?.dismissible !== false;
  const ctaTargetProps = cmsCta?.openInNewTab ? { target: '_blank', rel: 'noopener noreferrer' } : pricingLinkTargetProps();
  const offerClassName = cmsNotices.length > 1 ? `${styles.offer} ${styles.offerRotating}` : styles.offer;
  const isCustomTheme = activeCmsNotice?.theme?.preset === 'custom';
  const showSlateHalo = !cmsOverride && !isCustomTheme;

  return (
    <aside
      ref={bannerRef}
      className={startedColdRef.current ? `${styles.banner} ${styles.bannerColdReveal}` : styles.banner}
      data-bf-top-banner="true"
      data-custom-theme={isCustomTheme ? 'true' : undefined}
      data-tracert-expo=""
      data-tracert-spm-c={spmC}
      aria-label={copy.aria}
      style={
        isCustomTheme
          ? {
              ...(activeCmsNotice?.theme?.backgroundColor ? { background: activeCmsNotice.theme.backgroundColor } : {}),
              ...(activeCmsNotice?.theme?.textColor ? { color: activeCmsNotice.theme.textColor } : {}),
            }
          : undefined
      }
      onMouseMove={showSlateHalo ? (event => {
        pendingPointerXRef.current = event.clientX;
        if (pointerRafRef.current !== null) return;
        pointerRafRef.current = window.requestAnimationFrame(() => {
          pointerRafRef.current = null;
          const el = bannerRef.current;
          const clientX = pendingPointerXRef.current;
          if (!el || clientX === null) return;
          const rect = el.getBoundingClientRect();
          if (rect.width > 0) {
            el.style.setProperty('--bf-mx', `${(((clientX - rect.left) / rect.width) * 100).toFixed(1)}%`);
          }
        });
      }) : undefined}
      onMouseEnter={() => setRotationPaused(true)}
      onMouseLeave={() => setRotationPaused(false)}
      onFocus={() => setRotationPaused(true)}
      onBlur={() => setRotationPaused(false)}
    >
      {showSlateHalo && (
        <>
          <span className={styles.haloRim} aria-hidden="true" />
          <span className={styles.haloFlowA} aria-hidden="true" />
          <span className={styles.haloFlowB} aria-hidden="true" />
          <span className={styles.haloCore} aria-hidden="true" />
          <span className={styles.haloCursor} aria-hidden="true" />
          <span className={styles.haloGlint} aria-hidden="true" />
          <span className={styles.haloInnerShadow} aria-hidden="true" />
        </>
      )}
      {cmsOverride ? (
        <PlacementShadowHtml
          html={cmsOverride.html}
          links={cmsOverride.links}
          tracking={activeCmsNotice?.tracking}
          fallbackAttributedUrl={pricingHref}
          countdownText={countdownText}
          onLinkClick={trackShadowLinkClick}
          onClose={() => closeBanner('pointer')}
        />
      ) : (
        <div
          key={activeCmsNotice?.id ?? 'default'}
          className={styles.content}
          data-slide-phase={slidePhase}
        >
          {activeCmsNotice?.contentHtml ? (
            <PlacementShadowHtml
              className={offerClassName}
              html={activeCmsNotice.contentHtml}
              tracking={activeCmsNotice.tracking}
              fallbackAttributedUrl={pricingHref}
              countdownText={countdownText}
              extraCss={
                isCustomTheme
                  ? ':host{display:inline-flex;align-items:center;justify-content:center;max-width:100%;text-wrap:balance;color:inherit;}span,b,strong{word-break:keep-all;overflow-wrap:break-word;}'
                  : ":host{display:inline-flex;align-items:center;justify-content:center;max-width:100%;text-wrap:balance;color:var(--motion-promo-slate-text);}p,span,div{color:var(--motion-promo-slate-text)!important;}span,b,strong{word-break:keep-all;overflow-wrap:break-word;}b,strong{color:var(--motion-promo-slate-white)!important;font-weight:700!important;}span > span > b,span > span > strong{color:var(--motion-promo-slate-accent)!important;font-weight:750!important;}span[style*='background'],[class*='badge'],[class*='tag'],[class*='pill']{background:none!important;border:0!important;padding:0!important;border-radius:0!important;font-size:inherit!important;font-weight:600!important;color:var(--motion-promo-slate-text)!important;}"
              }
              onLinkClick={trackShadowLinkClick}
            />
          ) : (
            <p className={offerClassName}>
              {copy.offerBefore}
              <b>{copy.offerHighlight}</b>
              {copy.offerAfter}
            </p>
          )}
          {showCountdown && (
            <BannerCountdown label={copy.timerLabel} onExpire={onExpire} />
          )}
          <a
            className={styles.cta}
            href={pricingHref}
            data-tracert-spm={spmFull}
            {...ctaTargetProps}
            onClick={claimOffer}
            onAuxClick={event => { if (event.button === 1) claimOffer(event); }}
          >
            {copy.bfCta}
          </a>
        </div>
      )}

      {dismissible && (
        <Button
          variant="plain"
          className={styles.close}
          type="button"
          data-tracert-spm={`${spmC}.close`}
          aria-label={copy.closeLabel}
          onClick={close}
        >
          <svg width="18" height="18" viewBox="0 0 20 20" fill="none" aria-hidden="true">
            <path d="m5 5 10 10M15 5 5 15" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        </Button>
      )}
    </aside>
  );
}

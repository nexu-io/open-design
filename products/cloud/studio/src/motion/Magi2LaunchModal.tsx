import { Fragment, useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { Button } from 'open-design-ui/button';
import { Modal } from 'open-design-ui/modal';
import { useI18n } from '../i18n/I18n';
import { mapCreativePageToV2Page } from '../router/routeRegistry';
import { useV2RouteContext } from '../router/V2RouteContext';
import { isDesktopApp, openBillingAndRefreshOnFocus } from '../utils/platformHost';
import { useAccountSummary, type CloudAccountSummary } from './AccountSettings';
import { resolveWorkspaceBillingNotice } from './monetization/monetizationGateBus';
import yearendPosterUrl from './black-friday-modal/yearend-hero.webp';
import {
  CAMPAIGN_MODAL_STUDIO,
  YEAR_END_CAMPAIGN,
  blackFridayActive,
  campaignPricingUrl,
  isYearEndCampaignPreview,
  newCampaignEntryId,
  pricingLinkTargetProps,
  productCampaignSource,
} from './campaignAttribution';
import { useCheckoutReturnRefresh } from './entitlementAttribution';
import { useCloudWebMode } from './entitlementModalBus';
import type { CreativePage } from './exploreTracking';
import {
  MAGI2_MODAL_HOOK_ID,
  MAGI2_MODAL_VIDEO_URL,
  isMagi2PreviewForced,
  isMagi2SuppressedByFatigue,
  markMagi2ModalSeen,
  readMagi2CountdownParts,
  resolveMagi2ModalArm,
  resolveMagi2ModalCopy,
  setMagi2ModalOpenSignal,
} from './magi2LaunchModalConfig';
import styles from './Magi2LaunchModal.module.css';
import { trackMotion } from './tracking';
import { isTrackingV2Protocol, trackV2ElementClicked, trackV2ElementViewed } from './trackingV2';
import { routeUpgradeClick, type UpgradeDestination } from './upgradeRouting';
import { isUltraPlanTier } from './yearEndFlagships';
import {
  filterActivePlacementItems,
  mergeAttributedPlacementHref,
  resolveOverrideContent,
  resolvePlacementCta,
  resolvePlacementSpm,
  sanitizePlacementHtml,
  useGlobalPlacementsState,
} from './globalPlacementsClient';
import { PlacementShadowHtml } from './PlacementShadowHtml';

/** Active Year-End 60% off / 10 Flagships 365 Days Unlimited launch modal. */
export const MAGI2_LAUNCH_MODAL_RETIRED = false;

type CloseOption = 'close_button' | 'backdrop' | 'esc';

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

function extractNormalizedClause(node: Element): string {
  let row = '';
  const appendPart = (rawText: string, asSpecBadge = false) => {
    const text = rawText.replace(/\s+/g, ' ').trim();
    if (!text) return;
    if (!row) {
      row = text;
    } else if (asSpecBadge) {
      row = `${row} · ${text}`;
    } else if (/^[,.;:!?，。；：！？)]/.test(text)) {
      row = `${row}${text}`;
    } else {
      row = `${row} ${text}`;
    }
  };

  const walk = (current: Node) => {
    if (current.nodeType === 3) {
      appendPart(current.textContent ?? '');
      return;
    }
    if (current.nodeType !== 1) return;
    const el = current as Element;
    if (el.tagName === 'BR') return;
    const isSpecBadge = el.tagName === 'SPAN' && (el.getAttribute('style') ?? '').includes('rgba');
    if (isSpecBadge && !el.querySelector('br')) {
      appendPart(el.textContent ?? '', true);
      return;
    }
    if (el.childNodes.length === 0) return;
    for (const child of Array.from(el.childNodes)) {
      walk(child);
    }
  };

  for (const child of Array.from(node.childNodes)) {
    walk(child);
  }
  return row;
}

/**
 * Normalizes multi-row CMS launch modal HTML into a clean two-part hierarchy:
 * one headline (`<h2>`) followed by one continuous flowing subtitle paragraph (`<p>`)
 * without forced per-clause line breaks. Interactive, media, or nested-heading bodies
 * pass through untouched so CMS qualifiers and controls are never lost or duplicated.
 */
export function normalizeLaunchBodyHtml(html: string): string {
  if (typeof document === 'undefined' || !html.includes('<h2')) return html;
  const safeHtml = sanitizePlacementHtml(html);
  const root = document.createElement('div');
  root.innerHTML = safeHtml;
  let container: Element = root;
  while (
    container.childElementCount === 1 &&
    container.firstElementChild?.tagName === 'DIV' &&
    Array.from(container.childNodes).every(node => node.nodeType === 1 || !(node.textContent ?? '').trim())
  ) {
    container = container.firstElementChild;
  }
  if (container.querySelector('a, button, img, svg, video, [data-placement-close], [data-placement-countdown]')) {
    return html;
  }
  const headings = Array.from(container.querySelectorAll('h2'));
  if (headings.length !== 1) return html;
  const heading = headings[0]!;
  if (heading.parentElement !== container) return html;
  const headingText = extractNormalizedClause(heading);
  if (!headingText) return html;

  const clauses: string[] = [];
  for (const child of Array.from(container.childNodes)) {
    if (child === heading) continue;
    if (child.nodeType === 3) {
      const text = (child.textContent ?? '').replace(/\s+/g, ' ').trim();
      if (text) clauses.push(text);
      continue;
    }
    if (child.nodeType !== 1) continue;
    const clause = extractNormalizedClause(child as Element);
    if (clause) clauses.push(clause);
  }
  if (clauses.length === 0) return html;

  const combinedText = clauses.join('');
  const isCjk = /[\u4e00-\u9fff\u3040-\u30ff]/.test(combinedText);
  const separator = isCjk ? '，' : ' · ';
  const prose = clauses
    .map(clause => clause.replace(/[，。,;；·\s]+$/g, ''))
    .filter(Boolean)
    .join(separator);

  const out = document.createElement('div');
  const h2 = document.createElement('h2');
  h2.textContent = headingText;
  const p = document.createElement('p');
  p.textContent = prose;
  out.append(h2, p);
  return out.outerHTML;
}

function shouldSkipAutoplayVideo(): boolean {
  if (typeof navigator === 'undefined') return false;
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return Boolean(
    connection?.saveData ||
    connection?.effectiveType === 'slow-2g' ||
    connection?.effectiveType === '2g',
  );
}

export function Magi2LaunchModal({
  trackingPage,
  suppressed = false,
}: {
  trackingPage: CreativePage;
  suppressed?: boolean;
}) {
  const cloudWeb = useCloudWebMode();
  const { locale, t } = useI18n();
  const { account } = useAccountSummary();
  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(trackingPage) });
  const isUltra = account?.state === 'signed-in' && !account.billingUnavailable && isUltraPlanTier(account.plan);
  const isTeamNonOwner = resolveWorkspaceBillingNotice(account as CloudAccountSummary | null).isTeamNonOwner;
  const forcePreview = isMagi2PreviewForced();
  const skipTracking = forcePreview || isYearEndCampaignPreview();

  const [initiallySuppressed] = useState(() => (forcePreview ? false : isMagi2SuppressedByFatigue()));
  const [dismissed, setDismissed] = useState(initiallySuppressed);
  const [mounted, setMounted] = useState(false);
  const [open, setOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [videoReady, setVideoReady] = useState(false);
  const [entryId, setEntryId] = useState(newCampaignEntryId);
  const [arm] = useState(() => resolveMagi2ModalArm());
  const { content: placements, status: cmsStatus } = useGlobalPlacementsState(locale);
  const cmsModals = filterActivePlacementItems(placements?.modals?.items, 'opengame');
  const activeCmsModal = cmsModals[0] ?? null;
  const cmsBlocksModal =
    cmsStatus === 'loading' ||
    (cmsStatus === 'ready' && cmsModals.length === 0);

  const externallySuppressed = suppressed || isUltra || isTeamNonOwner || cmsBlocksModal || (!forcePreview && !blackFridayActive());
  const canOpen = !dismissed && !externallySuppressed;
  const markCheckoutReturn = useCheckoutReturnRefresh(trackingPage, MAGI2_MODAL_HOOK_ID);

  const popupRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hrsRef = useRef<HTMLSpanElement | null>(null);
  const minRef = useRef<HTMLSpanElement | null>(null);
  const secRef = useRef<HTMLSpanElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const closingRef = useRef(false);
  const escapeDismissRef = useRef(false);
  const settledRef = useRef(false);
  const initialCountdownRef = useRef<readonly [number, number, number, number] | null>(null);

  const unmountImmediately = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    closingRef.current = false;
    setOpen(false);
    setPlaying(false);
    setVideoReady(false);
    try { videoRef.current?.pause(); } catch { /* ignore */ }
    setMounted(false);
  }, []);

  const closeModal = useCallback(
    (trackClose = false, method: 'pointer' | 'keyboard' = 'pointer', closeOption: CloseOption = 'close_button') => {
      if (closingRef.current) return;
      closingRef.current = true;
      setDismissed(true);
      if (!forcePreview) markMagi2ModalSeen();
      setOpen(false);
      setPlaying(false);
      try { videoRef.current?.pause(); } catch { /* ignore */ }
      if (trackClose && !skipTracking) {
        void trackMotion('ui_click', {
          page_name: trackingPage,
          area: 'campaign_modal',
          element: 'close_banner',
          campaign_id: YEAR_END_CAMPAIGN,
          hook_id: MAGI2_MODAL_HOOK_ID,
          interaction_method: method,
        });
        trackV2ElementClicked({
          page: routeCtx.page,
          ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
          area: 'modal',
          element: 'dismiss',
          option_value: closeOption,
          hook_id: 'campaign_cta',
          entry_id: entryId,
        });
      }
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = window.setTimeout(
        () => {
          closeTimerRef.current = null;
          closingRef.current = false;
          setMounted(false);
        },
        prefersReducedMotion() ? 0 : 280,
      );
    },
    [entryId, forcePreview, routeCtx.page, routeCtx.scene, skipTracking, trackingPage],
  );

  useEffect(() => {
    return () => {
      if (closeTimerRef.current !== null) window.clearTimeout(closeTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (externallySuppressed && mounted) {
      unmountImmediately();
    }
  }, [externallySuppressed, mounted, unmountImmediately]);

  // Open on homepage for all non-Ultra users when the Year-End campaign is active and not yet dismissed today.
  useEffect(() => {
    if (!canOpen) return;

    if (forcePreview) {
      if (mounted) return;
      const timer = window.setTimeout(() => {
        settledRef.current = true;
        closingRef.current = false;
        setMounted(true);
      }, 120);
      return () => window.clearTimeout(timer);
    }

    if (!settledRef.current) {
      // Clearing a studio mode returns to Create with a live draft. Preserve composer focus.
      if (document.querySelector('.om-sa-home [data-has-draft]')) return;
      settledRef.current = true;
      closingRef.current = false;
      setMounted(true);
      if (!skipTracking) {
        void trackMotion('surface_view', {
          page_name: trackingPage,
          area: 'campaign_modal',
          element: 'modal',
          campaign_id: YEAR_END_CAMPAIGN,
          hook_id: MAGI2_MODAL_HOOK_ID,
        });
        if (!routeCtx.suppressed) {
          trackV2ElementViewed({
            page: routeCtx.page,
            ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
            area: 'modal',
            element: 'modal',
            hook_id: 'campaign_cta',
            entry_id: entryId,
          });
        }
      }
    }
  }, [canOpen, entryId, forcePreview, mounted, routeCtx.page, routeCtx.scene, routeCtx.suppressed, skipTracking, trackingPage]);

  useEffect(() => {
    setMagi2ModalOpenSignal(mounted);
    return () => setMagi2ModalOpenSignal(false);
  }, [mounted]);

  useEffect(() => {
    if (!mounted) return;

    const initial = initialCountdownRef.current;
    let prevH = initial ? String(initial[0]).padStart(2, '0') : '';
    let prevM = initial ? String(initial[1]).padStart(2, '0') : '';
    let prevS = initial ? String(initial[2]).padStart(2, '0') : '';

    const renderCountdown = () => {
      const [h, m, s] = readMagi2CountdownParts(Date.now(), forcePreview);
      const nextH = String(h).padStart(2, '0');
      const nextM = String(m).padStart(2, '0');
      const nextS = String(s).padStart(2, '0');
      if (hrsRef.current && nextH !== prevH) {
        prevH = nextH;
        hrsRef.current.textContent = nextH;
      }
      if (minRef.current && nextM !== prevM) {
        prevM = nextM;
        minRef.current.textContent = nextM;
      }
      if (secRef.current && nextS !== prevS) {
        prevS = nextS;
        secRef.current.textContent = nextS;
      }
    };

    const playVideoIfAllowed = () => {
      const video = videoRef.current;
      if (!video || !video.getAttribute('src') || prefersReducedMotion() || document.hidden) return;
      try {
        const result = video.play();
        if (result && typeof result.catch === 'function') result.catch(() => {});
      } catch { /* ignore */ }
    };

    renderCountdown();

    let cancelVideoIdle = () => {};
    let videoLoadHandler: (() => void) | null = null;
    const scheduleVideoAttach = () => {
      if (closingRef.current || prefersReducedMotion() || shouldSkipAutoplayVideo()) return;
      const enable = () => {
        if (!closingRef.current) setVideoReady(true);
      };
      if (typeof window.requestIdleCallback === 'function') {
        const id = window.requestIdleCallback(enable, { timeout: 1500 });
        cancelVideoIdle = () => window.cancelIdleCallback(id);
      } else {
        const id = window.setTimeout(enable, 400);
        cancelVideoIdle = () => window.clearTimeout(id);
      }
    };

    const rafId = window.requestAnimationFrame(() => {
      if (closingRef.current) return;
      const reduced = prefersReducedMotion();
      setOpen(true);
      setPlaying(!reduced && !document.hidden);
      // Defer attaching the multi-MB MP4 until after page load + idle so it never
      // races against the modal poster or above-the-fold LCP assets on cold visits.
      if (document.readyState === 'complete') {
        scheduleVideoAttach();
      } else {
        videoLoadHandler = () => {
          videoLoadHandler = null;
          scheduleVideoAttach();
        };
        window.addEventListener('load', videoLoadHandler, { once: true });
      }
    });

    const clockTimer = window.setInterval(() => {
      if (document.hidden) return;
      if (!forcePreview && !blackFridayActive()) {
        unmountImmediately();
        return;
      }
      renderCountdown();
    }, 1000);

    const onVisibilityChange = () => {
      const video = videoRef.current;
      if (document.hidden) {
        setPlaying(false);
        try { video?.pause(); } catch { /* ignore */ }
      } else if (!closingRef.current) {
        setPlaying(!prefersReducedMotion());
        playVideoIfAllowed();
        renderCountdown();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      window.cancelAnimationFrame(rafId);
      if (videoLoadHandler) window.removeEventListener('load', videoLoadHandler);
      cancelVideoIdle();
      window.clearInterval(clockTimer);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      try { videoRef.current?.pause(); } catch { /* ignore */ }
    };
  }, [mounted, forcePreview, unmountImmediately]);

  useEffect(() => {
    if (!mounted) return;
    popupRef.current?.focus();
    let escapeResetTimer: number | null = null;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        escapeDismissRef.current = true;
        if (escapeResetTimer !== null) window.clearTimeout(escapeResetTimer);
        escapeResetTimer = window.setTimeout(() => {
          escapeDismissRef.current = false;
          escapeResetTimer = null;
        }, 0);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      if (escapeResetTimer !== null) window.clearTimeout(escapeResetTimer);
    };
  }, [mounted]);

  useEffect(() => {
    if (!mounted || !videoReady || closingRef.current || prefersReducedMotion() || document.hidden) return;
    const video = videoRef.current;
    if (!video) return;
    try {
      const result = video.play();
      if (result && typeof result.catch === 'function') {
        result.catch(error => { console.debug('Magi2LaunchModal video play skipped', error); });
      }
    } catch (error) {
      console.debug('Magi2LaunchModal video play threw', error);
    }
  }, [mounted, videoReady]);

  if (!mounted || isUltra || typeof document === 'undefined') {
    initialCountdownRef.current = null;
    return null;
  }

  const copy = resolveMagi2ModalCopy(locale, t, arm);
  const source = productCampaignSource('yearend_modal');
  const cmsSpm = resolvePlacementSpm(activeCmsModal?.tracking);
  const spmC = cmsSpm.spmC || 'campaign_modal';
  const spmFull = cmsSpm.fullSpm || 'campaign_modal.claim_offer';
  const cmsCta = resolvePlacementCta(activeCmsModal?.cta, 'opengame');
  const cmsOverride = resolveOverrideContent(activeCmsModal?.overrideContent, 'opengame');
  const resolveModalHref = (id: string, persistAuthContext?: boolean) => {
    const baseHref = campaignPricingUrl(locale, source, id, {
      studioId: CAMPAIGN_MODAL_STUDIO,
      modality: 'all',
      ...(persistAuthContext ? { persistAuthContext } : {}),
    });
    if (!cmsCta?.href) return baseHref;
    return mergeAttributedPlacementHref(cmsCta.href, {
      defaultQuery: cmsCta.defaultQuery,
      fallbackAttributedUrl: baseHref,
    });
  };
  const ctaHref = resolveModalHref(entryId);
  if (!initialCountdownRef.current) {
    initialCountdownRef.current = readMagi2CountdownParts(Date.now(), forcePreview);
  }
  const [initH, initM, initS] = initialCountdownRef.current;

  const handleCtaClick = (event: MouseEvent<HTMLAnchorElement>) => {
    const clickedEntryId = entryId;
    const interactionMethod = event.detail === 0 ? ('keyboard' as const) : ('pointer' as const);
    markCheckoutReturn(clickedEntryId);
    if (!skipTracking) {
      trackV2ElementClicked({
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'modal',
        element: 'cta_primary',
        hook_id: 'campaign_cta',
        entry_id: clickedEntryId,
      });
    }
    event.currentTarget.href = resolveModalHref(clickedEntryId, true);
    const report = (destination: UpgradeDestination) => {
      if (skipTracking) return;
      void trackMotion('ui_click', {
        page_name: trackingPage,
        area: 'campaign_modal',
        element: 'claim_offer',
        campaign_id: YEAR_END_CAMPAIGN,
        hook_id: MAGI2_MODAL_HOOK_ID,
        entry_id: clickedEntryId,
        destination,
        interaction_method: interactionMethod,
      });
    };
    if (cloudWeb) report('landing_pricing');
    else routeUpgradeClick(event, source, clickedEntryId, { context: { studioId: CAMPAIGN_MODAL_STUDIO, modality: 'all' }, report });
    if (!isTrackingV2Protocol()) {
      window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
    }
    if (!event.defaultPrevented && isDesktopApp() && (event.button === 0 || event.button === 1)) {
      event.preventDefault();
      void openBillingAndRefreshOnFocus(event.currentTarget.href);
    }
    closeModal(false);
  };

  return (
    <Modal
      open={mounted}
      title={activeCmsModal?.dialogLabel || copy.dialogLabel}
      labels={{ close: t('Dismiss') }}
      footer={null}
      className="om-od-modal-shell"
      onOpenChange={(nextOpen) => {
        if (!nextOpen) {
          const viaEscape = escapeDismissRef.current;
          escapeDismissRef.current = false;
          const method = viaEscape ? 'keyboard' : 'pointer';
          const closeOption: CloseOption = viaEscape ? 'esc' : 'backdrop';
          closeModal(true, method, closeOption);
        }
      }}
    >
      <div
        ref={popupRef}
        tabIndex={-1}
        className={styles.modal}
        data-visible={open ? 'true' : 'false'}
        data-script={copy.script}
        data-playing={playing ? 'true' : 'false'}
        data-testid="magi2-launch-modal"
        data-modal-arm={arm}
        data-tracert-expo=""
        data-tracert-spm-c={spmC}
        aria-label={activeCmsModal?.dialogLabel || copy.dialogLabel}
      >
            {cmsOverride ? (
              <PlacementShadowHtml
                html={cmsOverride.html}
                links={cmsOverride.links}
                tracking={activeCmsModal?.tracking}
                fallbackAttributedUrl={ctaHref}
                countdownText={`${String(initH).padStart(2, '0')}:${String(initM).padStart(2, '0')}:${String(initS).padStart(2, '0')}`}
                style={{ gridColumn: '1 / -1', width: '100%' }}
                extraCss=":host{grid-column:1 / -1;width:100%;}"
                onLinkClick={() => {
                  const clickedEntryId = entryId;
                  markCheckoutReturn(clickedEntryId);
                  if (!skipTracking) {
                    trackV2ElementClicked({
                      page: routeCtx.page,
                      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
                      area: 'modal',
                      element: 'cta_primary',
                      hook_id: 'campaign_cta',
                      entry_id: clickedEntryId,
                    });
                    void trackMotion('ui_click', {
                      page_name: trackingPage,
                      area: 'campaign_modal',
                      element: 'claim_offer',
                      campaign_id: YEAR_END_CAMPAIGN,
                      hook_id: MAGI2_MODAL_HOOK_ID,
                      entry_id: clickedEntryId,
                      destination: 'landing_pricing',
                      interaction_method: 'pointer',
                    });
                  }
                  closeModal(false);
                }}
                onClose={() => closeModal(true, 'pointer', 'close_button')}
              />
            ) : (
              <>
            <div className={styles.mediaPane}>
              <div className={styles.videoStage}>
                <video
                  ref={videoRef}
                  className={styles.video}
                  data-testid="magi2-launch-modal-video"
                  src={videoReady ? (activeCmsModal?.media?.videoUrl || MAGI2_MODAL_VIDEO_URL) : undefined}
                  poster={activeCmsModal?.media?.posterUrl || yearendPosterUrl}
                  muted
                  loop
                  playsInline
                  preload="none"
                  tabIndex={-1}
                />
                <div className={styles.videoScrim} aria-hidden="true" />
              </div>
            </div>

            <div className={styles.contentPane}>
              <Button
                variant="plain"
                type="button"
                className={styles.close}
                aria-label={activeCmsModal?.closeLabel || copy.closeLabel}
                data-testid="magi2-launch-modal-close"
                data-tracert-spm={`${spmC}.close`}
                onClick={event => closeModal(true, event.detail === 0 ? 'keyboard' : 'pointer', 'close_button')}
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                  <path d="M18 6 6 18M6 6l12 12" />
                </svg>
              </Button>

              {activeCmsModal?.countdown?.enabled !== false && (
                <time
                  className={styles.countdown}
                  data-testid="magi2-launch-modal-clock"
                  role="timer"
                  aria-live="off"
                >
                  <span className={styles.countdownLabel}>{activeCmsModal?.countdown?.label || copy.countdownPrefix}</span>
                  <span className={styles.countdownTime}>
                    <span className={styles.digitSeg} ref={hrsRef}>{String(initH).padStart(2, '0')}</span>
                    <span className={styles.colon} aria-hidden="true">:</span>
                    <span className={styles.digitSeg} ref={minRef}>{String(initM).padStart(2, '0')}</span>
                    <span className={styles.colon} aria-hidden="true">:</span>
                    <span className={styles.digitSeg} ref={secRef}>{String(initS).padStart(2, '0')}</span>
                  </span>
                </time>
              )}

              <div className={styles.heroCopy}>
                {activeCmsModal?.bodyHtml ? (
                  <PlacementShadowHtml
                    html={normalizeLaunchBodyHtml(activeCmsModal.bodyHtml)}
                    tracking={activeCmsModal.tracking}
                    fallbackAttributedUrl={ctaHref}
                    extraCss="h2{text-wrap:balance;}"
                    themeCss={
                      "h2,h2[style*='linear-gradient']{margin:0!important;font-family:var(--motion-promo-font-display)!important;background:linear-gradient(96deg,var(--motion-promo-slate-white) 0%,var(--motion-promo-slate-white) 56%,var(--motion-promo-slate-sub) 100%)!important;-webkit-background-clip:text!important;background-clip:text!important;-webkit-text-fill-color:transparent!important;color:var(--motion-promo-slate-white)!important;font-size:clamp(23px,2.3vw,26px)!important;font-weight:600!important;line-height:1.22!important;letter-spacing:-0.025em!important;}" +
                      "p{margin:14px 0 0!important;font-size:13px!important;font-weight:400!important;line-height:1.68!important;letter-spacing:0!important;color:color-mix(in srgb,var(--motion-promo-slate-sub) 76%,transparent)!important;text-wrap:pretty;}" +
                      "div[style*='gap:8px']{margin:14px 0 0!important;gap:5px!important;font-size:13px!important;font-weight:400!important;line-height:1.65!important;color:color-mix(in srgb,var(--motion-promo-slate-sub) 76%,transparent)!important;}" +
                      "span[style*='linear-gradient'],span[style*='rgba']{background:none!important;border:0!important;padding:0!important;border-radius:0!important;font-size:inherit!important;font-weight:inherit!important;color:inherit!important;}" +
                      "div[style*='linear-gradient']{background:none!important;-webkit-background-clip:border-box!important;background-clip:border-box!important;-webkit-text-fill-color:color-mix(in srgb,var(--motion-promo-slate-sub) 76%,transparent)!important;color:color-mix(in srgb,var(--motion-promo-slate-sub) 76%,transparent)!important;font-size:13px!important;font-weight:400!important;}"
                    }
                    onClose={() => closeModal(true, 'pointer', 'close_button')}
                  />
                ) : (
                  <>
                    <h2 className={styles.headline} data-testid="magi2-launch-modal-headline">
                      {copy.headline}
                    </h2>
                    <p className={styles.desc} data-testid="magi2-launch-modal-desc">
                      <span className={styles.eyebrow} data-testid="magi2-launch-modal-eyebrow">
                        {copy.eyebrow}
                      </span>
                      {' · '}
                      {copy.description.map((segment, index) =>
                        segment.strong ? (
                          <strong key={`${index}-${segment.text}`}>{segment.text}</strong>
                        ) : (
                          <Fragment key={`${index}-${segment.text}`}>{segment.text}</Fragment>
                        ),
                      )}
                    </p>
                  </>
                )}
              </div>

              <div className={styles.actionGroup}>
                <div className={styles.ctaStack}>
                  <a
                    className={styles.cta}
                    href={ctaHref}
                    data-testid="magi2-launch-modal-cta"
                    data-tracert-spm={spmFull}
                    {...(cmsCta?.openInNewTab ? { target: '_blank', rel: 'noopener noreferrer' } : pricingLinkTargetProps())}
                    onClick={handleCtaClick}
                    onAuxClick={event => {
                      if (event.button === 1) handleCtaClick(event);
                    }}
                  >
                    <span className={styles.ctaText}>{cmsCta?.label || copy.cta}</span>
                    <svg
                      className={styles.ctaArrow}
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2.2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      aria-hidden="true"
                    >
                      <path d="M5 12h14m-6-6 6 6-6 6" />
                    </svg>
                  </a>
                </div>
              </div>
            </div>
              </>
            )}
      </div>
    </Modal>
  );
}

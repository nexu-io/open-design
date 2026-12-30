import { upgradeReadiness } from './upgradeReadiness';
import { LEGACY_STORAGE_NAMESPACE } from '../../../shared/product-identity';
import { safeLocalStorage } from '../utils/safeStorage';
import { Button } from 'open-design-ui/button';
import { Fragment, useEffect, useRef, useState, type MouseEvent } from 'react';
import { useI18n } from '../i18n/I18n';
import { isDesktopApp } from '../utils/platformHost';
import { defaultSignupGrantImageModel } from '../../../shared/signup-grant';
import { useIsActiveSignupGrantCardVisible } from './SidebarLoginBonusCard';
import { useSignupGrantOffer } from './useSignupGrantOffer';
import { useAccountSummary } from './AccountSettings';
import {
  campaignPricingHref,
  hostedPricingBinding,
  campaignPricingUrl,
  newCampaignEntryId,
  pricingLinkTargetProps,
  productCampaignSource,
  useBlackFridayActive,
} from './campaignAttribution';
import { readActiveTemplateAttribution, templateTrackingIds, useCheckoutReturnRefresh } from './entitlementAttribution';
import { useCloudWebMode } from './entitlementModalBus';
import { resolveWorkspaceBillingNotice } from './monetization/monetizationGateBus';
import type { CreativePage } from './exploreTracking';
import { mapCreativePageToV2Page } from '../router/routeRegistry';
import { useV2RouteContext } from '../router/V2RouteContext';
import { trackV2ElementClicked } from './trackingV2';
import { routeUpgradeClick, type UpgradeDestination } from './upgradeRouting';
import {
  isGoOrPlusPlanTier,
  isMaxPlanTier,
  isProPlanTier,
  isUltraPlanTier,
  normalizePlanTier,
  resolveBillingInterval,
} from './yearEndFlagships';
import { interactionMethod, reportYearEndClick, reportYearEndView, reportYearEndViewV2, useYearEndExposure, yearEndExposureKey, yearEndFields, type YearEndTargetTier } from './yearEndTracking';
import styles from './SidebarUpgradeCard.module.css';
import { RiArrowDownSLine, RiFlashlightFill } from 'open-design-ui/icons';

const STRATEGY_VARIANT = {
  'non-annual-free': 'non_annual_free',
  'non-annual-paid': 'non_annual_paid',
  'annual-low': 'annual_low',
  'annual-pro': 'annual_pro',
  'annual-max': 'annual_max',
} as const;

const COLLAPSED_STORAGE_KEY = `${LEGACY_STORAGE_NAMESPACE}.sidebar-upgrade.collapsed`;

function readCollapsed(): boolean {
  try {
    const raw = safeLocalStorage()?.getItem(COLLAPSED_STORAGE_KEY);
    return raw === '1' || raw === 'true';
  } catch {
    console.warn('Unable to read the sidebar collapse preference.');
    return false;
  }
}

function saveCollapsed(collapsed: boolean) {
  try {
    safeLocalStorage()?.setItem(COLLAPSED_STORAGE_KEY, collapsed ? '1' : '0');
  } catch {
    console.warn('Unable to save the sidebar collapse preference.');
  }
}

function renderEmphasis(text: string) {
  return text.split(/(\*\*[^*]+\*\*)/g).map((segment, index) => {
    if (segment.startsWith('**') && segment.endsWith('**')) {
      return <strong key={index}>{segment.slice(2, -2)}</strong>;
    }
    return <Fragment key={index}>{segment}</Fragment>;
  });
}

export function SidebarUpgradeCard({
  trackingPage,
  onCheckout,
  visible = true,
}: {
  trackingPage: CreativePage;
  onCheckout?: (entryId: string) => void;
  /** False while the docked sidebar holding the card is collapsed (still mounted, but not shown). */
  visible?: boolean;
}) {
  const { locale, t } = useI18n();
  const [entryId, setEntryId] = useState(newCampaignEntryId);
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const [bodyMounted, setBodyMounted] = useState(() => !readCollapsed());
  const [bodyOpen, setBodyOpen] = useState(() => !readCollapsed());
  const cardRef = useRef<HTMLElement | null>(null);
  const unmountTimerRef = useRef<number | null>(null);
  const openRafRef = useRef<number | null>(null);
  const markCheckoutReturn = useCheckoutReturnRefresh(trackingPage, 'header_pricing', undefined, { enabled: !onCheckout });
  const campaign = useBlackFridayActive();
  const { account } = useAccountSummary();
  const cloudWeb = useCloudWebMode();
  const handoff = cloudWeb && !isDesktopApp() && account?.authMode !== 'dev';
  const source = productCampaignSource('header_pricing');

  const signedIn = account?.state === 'signed-in';
  const billingAvailable = signedIn && !account?.billingUnavailable;
  const rawPlan = billingAvailable ? account.plan?.trim().toLowerCase() : undefined;
  const normalizedPlan = normalizePlanTier(rawPlan);
  const billingInterval = billingAvailable ? resolveBillingInterval(account) : undefined;
  const readiness = upgradeReadiness(account, handoff, { annualOffer: true });
  const isAnnual = billingInterval === 'year';
  const isUltraPlan = isUltraPlanTier(rawPlan);
  const isMaxPlan = isMaxPlanTier(rawPlan);
  const isProPlan = isProPlanTier(rawPlan);
  const isGoOrPlusPlan = isGoOrPlusPlanTier(rawPlan);
  const isPaidPlan = isGoOrPlusPlan || isProPlan || isMaxPlan || isUltraPlan;

  const guestOffer = useSignupGrantOffer(cloudWeb && account?.state === 'signed-out');
  const isTeamNonOwner = signedIn && resolveWorkspaceBillingNotice(account).isTeamNonOwner;
  const activeGrantCardVisible = useIsActiveSignupGrantCardVisible(account, !cloudWeb);
  const hidden = readiness === 'pending' || isTeamNonOwner || Boolean(defaultSignupGrantImageModel(guestOffer)) || activeGrantCardVisible || (isUltraPlan && billingInterval !== 'month');
  const ready = readiness === 'ready';
  const isYearEndActive = campaign && ready;

  const pricingHref = (persistAuthContext = false) => {
    const context = { studioId: 'sidebar', campaign: isYearEndActive, neutral: !ready, persistAuthContext };
    return handoff
      ? campaignPricingHref(locale, source, entryId, true, { ...hostedPricingBinding(account), ...context })
      : campaignPricingUrl(locale, source, entryId, { ...context, modality: 'all', account });
  };

  // Annual-first strategy:
  // 1) Non-annual users (Guest/Free or monthly paid plans) -> unified upgrade/switch to Annual.
  // 2) Existing annual lower-tier subscribers -> upgrade to the next higher Annual tier.
  type StrategyKey = 'non-annual-free' | 'non-annual-paid' | 'annual-low' | 'annual-pro' | 'annual-max';
  const strategy: StrategyKey = isAnnual
    ? (isMaxPlan ? 'annual-max' : isProPlan ? 'annual-pro' : isGoOrPlusPlan ? 'annual-low' : 'non-annual-free')
    : (isPaidPlan ? 'non-annual-paid' : 'non-annual-free');
  const routeCtx = useV2RouteContext({ page: mapCreativePageToV2Page(trackingPage) });
  // Touchpoint 04: the offer each strategy recommends — the next annual tier, or annual on the current/entry tier.
  const targetTier: YearEndTargetTier | undefined = strategy === 'annual-max' ? 'ultra' : strategy === 'annual-pro' ? 'max' : strategy === 'annual-low' ? 'pro' : undefined;
  const yearEnd = ready
    ? { ...yearEndFields('ye_04', { account, campaign, targetTier, targetInterval: 'year' }), offer_variant: STRATEGY_VARIANT[strategy] }
    : yearEndFields('ye_04', { account, campaign: false });
  // A collapsed card is still an exposure of the same offer; a collapsed sidebar or suppressed/redirecting route is not.
  // Each entry (a new one after every click) is one exposure; v1 and v2 share the entry_id the next click reuses.
  const afterExposure = useYearEndExposure(visible && !hidden && !routeCtx.suppressed, yearEndExposureKey(yearEnd, `${ready ? strategy : 'generic'}|${entryId}`), () => {
    reportYearEndView(trackingPage, 'sidebar', 'upgrade', { ...yearEnd, hook_id: 'header_pricing', entry_id: entryId });
    reportYearEndViewV2('sidebar_card', routeCtx.page, entryId, {}, templateTrackingIds());
  });

  useEffect(() => () => {
    if (unmountTimerRef.current !== null) window.clearTimeout(unmountTimerRef.current);
    if (openRafRef.current !== null) window.cancelAnimationFrame(openRafRef.current);
  }, []);

  if (hidden) return null;
  const href = pricingHref();
  const neutralLabel = readiness === 'reauth' ? t('Sign in again') : t('View plans');
  const heading = !ready ? t('Upgrade plan') : (() => {
    switch (strategy) {
      case 'annual-max':
        return t('Upgrade to Annual Ultra');
      case 'annual-pro':
        return t('Upgrade to Annual Max');
      case 'annual-low':
        return t('Upgrade to Annual Pro');
      case 'non-annual-paid':
        return t('Switch to Annual');
      case 'non-annual-free':
      default:
        return t('Upgrade Plan');
    }
  })();

  const perks = !ready ? [] : (() => {
    switch (strategy) {
      case 'annual-max':
        return isYearEndActive
          ? [
              t('**From $200/mo** · up to $8,000/mo pool'),
              t('**Nano Banana 3 4K & HappyWan** unlimited'),
              t('**High-speed queue** & max concurrency'),
            ]
          : [
              t('**Nano Banana 3 4K & HappyWan** unlimited'),
              t('**High-speed queue** & max concurrency'),
              t('**Up to $8,000/mo** flagship quota pool'),
            ];
      case 'annual-pro':
        return isYearEndActive
          ? [
              t('**Nano Banana 3 2K & HappyWan** unlimited'),
              t('**High-speed queue** & larger monthly pool'),
              t('**Prorated upgrade** · pay only the difference'),
            ]
          : [
              t('**Nano Banana 3 2K & HappyWan** unlimited'),
              t('**High-speed queue** & larger monthly pool'),
              t('**Higher concurrency** for parallel cloud builds'),
            ];
      case 'annual-low':
        return isYearEndActive
          ? [
              t('**10 flagships unlimited** up to 365 days'),
              t('**Unlock high-speed queue** & HD output'),
              t('**Prorated upgrade** · pay only the difference'),
            ]
          : [
              t('**10 flagships unlimited** up to 365 days'),
              t('**Unlock high-speed queue** & HD output'),
              t('**Images, video, SFX & 3D** accelerated'),
            ];
      case 'non-annual-paid':
        return [
          t('**Lock in annual pricing** · prorated credit'),
          t('**Nano Banana 3 & HappyWan** up to 365d unlimited'),
          t('**High-speed queue** on Pro & above'),
        ];
      case 'non-annual-free':
      default:
        return isYearEndActive
          ? [
              t('**Nano Banana 3 & HappyWan** unlimited'),
              t('**10 flagships unlimited** up to 365 days'),
              t('**Go from $7/mo** · all studios'),
            ]
          : [
              t('**Images, video, SFX & 3D** in one plan'),
              t('**High-speed queue** on Pro & above'),
              t('**Go from $7/mo** · save more annually'),
            ];
    }
  })();

  const ctaLabel = !ready ? neutralLabel : (() => {
    switch (strategy) {
      case 'annual-max':
        return t('Upgrade to Annual Ultra');
      case 'annual-pro':
        return t('Upgrade to Annual Max');
      case 'annual-low':
        return t('Upgrade to Annual Pro');
      case 'non-annual-paid':
        return t('Switch to Annual');
      case 'non-annual-free':
      default:
        return isYearEndActive ? t('Upgrade Now') : t('View Plans');
    }
  })();

  const badgeText = (() => {
    if (!isYearEndActive) return null;
    if (strategy === 'annual-max') return t('60% off');
    if (strategy === 'annual-pro') return t('50% off');
    if (strategy === 'annual-low') return t('40% off');
    return t('Up to 60% off');
  })();

  const ariaLabel = !ready ? neutralLabel : `${heading} · ${ctaLabel}`;

  function open(event: MouseEvent<HTMLAnchorElement>) {
    const clickedEntryId = entryId;
    (onCheckout ?? markCheckoutReturn)(clickedEntryId);
    const method = interactionMethod(event);
    trackV2ElementClicked({
      page: routeCtx.page,
      ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
      area: 'sidebar',
      element: 'pricing_entry',
      nav_target: 'pricing',
      hook_id: 'pricing_cta',
      entry_id: clickedEntryId,
      ...templateTrackingIds(),
    });
    event.currentTarget.href = pricingHref(cloudWeb);
    const report = (destination: UpgradeDestination) =>
      reportYearEndClick(trackingPage, 'sidebar', 'open_pricing', {
        ...yearEnd,
        hook_id: 'header_pricing',
        entry_id: clickedEntryId,
        destination,
        interaction_method: method,
      });
    if (cloudWeb) report('landing_pricing');
    else routeUpgradeClick(event, source, clickedEntryId, {
      signedIn: readiness === 'reauth' ? false : undefined,
      context: { studioId: 'sidebar', modality: 'all', ...readActiveTemplateAttribution() },
      report,
    });
    // The next visible entry receives its own exposure and click id.
    window.setTimeout(() => afterExposure(() => setEntryId(newCampaignEntryId())), 0);
  }

  // Collapsing is a layout preference outside the upgrade funnel, so it is not tracked.
  function toggleCollapsed() {
    if (unmountTimerRef.current !== null) {
      window.clearTimeout(unmountTimerRef.current);
      unmountTimerRef.current = null;
    }
    if (openRafRef.current !== null) {
      window.cancelAnimationFrame(openRafRef.current);
      openRafRef.current = null;
    }
    const next = !collapsed;
    const reducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const canAnimate = !reducedMotion && (cardRef.current?.getBoundingClientRect().height ?? 0) > 0;

    setCollapsed(next);
    saveCollapsed(next);

    if (next) {
      setBodyOpen(false);
      if (canAnimate) {
        unmountTimerRef.current = window.setTimeout(() => {
          unmountTimerRef.current = null;
          setBodyMounted(false);
        }, 280);
      } else {
        setBodyMounted(false);
      }
    } else {
      setBodyMounted(true);
      if (canAnimate) {
        setBodyOpen(false);
        openRafRef.current = window.requestAnimationFrame(() => {
          openRafRef.current = window.requestAnimationFrame(() => {
            openRafRef.current = null;
            setBodyOpen(true);
          });
        });
      } else {
        setBodyOpen(true);
      }
    }
  }

  const metaBadge = !ready ? null : badgeText ? (
    <span className={styles.discountBadge}>{badgeText}</span>
  ) : !signedIn || normalizedPlan === 'free' ? (
    <span className={styles.price}>{t('From $7/mo')}</span>
  ) : null;

  const ctaClassName = isYearEndActive
    ? `${styles.cta} ${styles.ctaYearEnd}`
    : styles.cta;

  const cardData = ready
    ? { 'data-plan': normalizedPlan ?? (signedIn ? 'signed-in' : 'guest'), 'data-strategy': strategy }
    : { 'data-upgrade-state': 'generic' };

  const chevronClassName = collapsed
    ? `${styles.toggleChevron} ${styles.toggleChevronUp}`
    : styles.toggleChevron;
  const cardClassName = collapsed
    ? `${styles.card} ${styles.cardCollapsed}`
    : styles.card;
  const collapsedAttr = String(collapsed);

  const toggleButton = (
    <Button
      variant="plain"
      type="button"
      className={styles.toggleBtn}
      data-sidebar-upgrade-control="true"
      aria-label={collapsed ? t('Expand') : t('Collapse')}
      aria-expanded={!collapsed}
      title={collapsed ? t('Expand') : t('Collapse')}
      onClick={toggleCollapsed}
    >
      <RiArrowDownSLine size={13} className={chevronClassName} />
    </Button>
  );

  return (
    <section
      ref={cardRef}
      className={cardClassName}
      data-campaign={isYearEndActive ? 'year-end' : 'standard'}
      {...cardData}
      data-collapsed={collapsedAttr}
      aria-label={t('Upgrade plan')}
    >
      <div className={styles.header}>
        {collapsed ? (
          <a
            className={styles.compactLink}
            data-layout="sidebar"
            href={href}
            {...(cloudWeb ? { target: '_blank', rel: 'noopener noreferrer' } : pricingLinkTargetProps())}
            aria-label={ariaLabel}
            onClick={open}
            onAuxClick={event => {
              if (event.button === 1) open(event);
            }}
          >
            <span className={styles.icon} aria-hidden="true">
              <RiFlashlightFill size={12} />
            </span>
            <span className={styles.title}>{ready ? heading : neutralLabel}</span>
            {metaBadge}
          </a>
        ) : (
          <div className={styles.headerLead}>
            <div className={styles.titleGroup}>
              <span className={styles.icon} aria-hidden="true">
                <RiFlashlightFill size={12} />
              </span>
              <h3 className={styles.title}>{heading}</h3>
            </div>
            {metaBadge}
          </div>
        )}
        {toggleButton}
      </div>

      {bodyMounted && (
        <div
          className={styles.collapseGrid}
          data-open={bodyOpen ? 'true' : 'false'}
          aria-hidden={!bodyOpen}
        >
          <div className={styles.collapseInner}>
            <div className={styles.collapseContent}>
              {ready && (
                <ul className={styles.perks}>
                  {perks.map((perk, index) => (
                    <li key={index} className={styles.perk}>
                      <span className={styles.dot} aria-hidden="true" />
                      <span className={styles.perkText} title={perk.replaceAll('**', '')}>
                        {renderEmphasis(perk)}
                      </span>
                    </li>
                  ))}
                </ul>
              )}

              <a
                className={ctaClassName}
                data-layout="sidebar"
                data-sidebar-upgrade-control="true"
                href={href}
                {...(cloudWeb ? { target: '_blank', rel: 'noopener noreferrer' } : pricingLinkTargetProps())}
                aria-label={ariaLabel}
                tabIndex={bodyOpen ? undefined : -1}
                onClick={open}
                onAuxClick={event => {
                  if (event.button === 1) open(event);
                }}
              >
                <span>{ctaLabel}</span>
              </a>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

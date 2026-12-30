import { Button } from 'open-design-ui/button';
import { IconButton } from 'open-design-ui/icon-button';
import { RiCheckLine, RiCloseLine, RiFlashlightFill, RiLockLine, RiSearchLine } from 'open-design-ui/icons';
import { useCallback, useEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react';
import { planMediaEntitlement } from '../../../shared/account-plan';
import { isModelRunnableOnProvider, type Modality, type Model, type ProviderState } from '../../../shared/gateway';
import { isUnifiedCloudGateway } from '../../../shared/monetization-gate';
import type { AccountSummary } from '../../../shared/provider-directory';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import type { V2Studio } from '../../../tracking/v2/enums';
import { cn } from '../components/ui/cn';
import { useI18n } from '../i18n/I18n';
import { useV2RouteContext } from '../router/V2RouteContext';
import { getCachedCloudDisklessMode, useIsKnownCloudGuest } from '../utils/cloudRuntime';
import { isDesktopApp, openExternalUrl } from '../utils/platformHost';
import { publicUrl } from '../utils/publicBase';
import { readStorage, writeStorage } from '../gameHostBoundary/storage';
import { buildCloudSubscriptionUrl, getHostedSubscriptionAccount, openResolutionGate, requiredPlanForResolution, resolveWorkspaceBillingNotice } from './monetization/monetizationGateBus';
import type { HostedSubscriptionAccount } from './accountOffer';
import { useAccountSummary, type CloudAccountSummary } from './AccountSettings';
import { campaignPricingHref, campaignPricingUrl, newCampaignEntryId, pricingLinkTargetProps, productCampaignSource, useBlackFridayActive } from './campaignAttribution';
import { useCheckoutReturnRefresh } from './entitlementAttribution';
import { markExternalCheckoutPending, openEntitlementModal, useCloudWebMode } from './entitlementModalBus';
import { isModelFreeEntitled, isOpenDesignProvider, openDesignImageModelTier, scopedImageAccess } from './imageMenuModels';
import { isResolutionLockedForComposer } from '../../../shared/image-resolution-cap';
import { reportEntitlementGateClick } from './pageTracking';
import { isTrackingV2Protocol, trackV2ElementClicked, trackV2ElementViewedWithEntryId } from './trackingV2';
import { openPlansDialogWith, routeUpgradeClick } from './upgradeRouting';
import { isUltraPlanTier, normalizePlanTier } from './yearEndFlagships';
import { YearEndExposure, interactionMethod, reportYearEndClick, reportYearEndClickV2, reportYearEndView, reportYearEndViewV2, yearEndExposureKey, yearEndFields } from './yearEndTracking';
import './modelPickerMenu.css';

export function ModelPickerSearch({
  value,
  onChange,
  placeholder,
  ariaLabel,
  inputRef,
}: {
  value: string;
  onChange: (next: string) => void;
  placeholder?: string;
  ariaLabel?: string;
  inputRef?: RefObject<HTMLInputElement | null>;
}) {
  const { t } = useI18n();
  const labelText = ariaLabel ?? placeholder ?? t('Search models…');
  const searchRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const search = searchRef.current;
    if (!search) return;
    // React wheel handlers are passive. Keep trackpad motion over search from scrolling
    // the page behind the picker and dismissing it, without swallowing pinch zoom.
    const containWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && event.deltaY) event.preventDefault();
    };
    search.addEventListener('wheel', containWheel, { passive: false });
    return () => search.removeEventListener('wheel', containWheel);
  }, []);
  return (
    <div ref={searchRef} className="om-sa-model-search">
      <RiSearchLine size={14} aria-hidden="true" />
      <input
        ref={inputRef}
        type="text"
        value={value}
        aria-label={labelText}
        placeholder={placeholder ?? t('Search models…')}
        onChange={event => onChange(event.target.value)}
      />
      {value && (
        <IconButton
          variant="plain"
          type="button"
          className="om-sa-model-search-clear"
          aria-label={t('Clear search')}
          onClick={() => onChange('')}
          icon={<RiCloseLine size={13} />}
        />
      )}
    </div>
  );
}

export function ModelPickerTierTag({
  tone,
  label,
  tier,
  testId,
  className,
}: {
  tone: 'free' | 'locked';
  label: string;
  tier?: 'go' | 'plus' | 'pro' | 'max';
  testId?: string;
  className?: string;
}) {
  return (
    <span
      className={cn('om-sa-model-tag', className)}
      data-tone={tone}
      data-tier={tier}
      data-testid={testId}
    >
      {tone === 'locked' && <RiLockLine size={11} aria-hidden="true" />}
      <span>{label}</span>
    </span>
  );
}

export function ModelPickerRow({
  avatar,
  label,
  active = false,
  locked = false,
  disabled = false,
  selected = active,
  className,
  mainClassName,
  title,
  ariaLabel,
  trailing,
  endActions,
  showCheck = true,
  onSelect,
}: {
  avatar?: ReactNode;
  label: ReactNode;
  active?: boolean;
  locked?: boolean;
  disabled?: boolean;
  selected?: boolean;
  className?: string;
  mainClassName?: string;
  title?: string;
  ariaLabel?: string;
  trailing?: ReactNode;
  endActions?: ReactNode;
  showCheck?: boolean;
  onSelect: () => void;
}) {
  return (
    <div
      className={cn('om-sa-model-row', className)}
      data-active={active || undefined}
      data-locked={locked || undefined}
    >
      <Button
        variant="plain"
        type="button"
        role="option"
        disabled={disabled}
        aria-selected={selected}
        aria-label={ariaLabel}
        data-active={active || undefined}
        data-locked={locked || undefined}
        className={cn('om-sa-model-row-main', mainClassName)}
        title={title}
        onClick={onSelect}
      >
        {avatar !== undefined && avatar !== null && (
          <span className="om-sa-model-avatar" aria-hidden="true">
            {avatar}
          </span>
        )}
        <span className="om-sa-model-copy">
          <strong>{label}</strong>
        </span>
        {trailing}
        {showCheck && active && !locked && (
          <RiCheckLine size={14} className="om-sa-model-check" aria-hidden="true" />
        )}
      </Button>
      {endActions && <div className="om-sa-model-row-end">{endActions}</div>}
    </div>
  );
}

const YEAR_END_BAR_DISMISSED_KEY = 'om.modelPicker.yearendDismissed.v1';
const yearEndBarDismissListeners = new Set<() => void>();

function readYearEndBarDismissed(): boolean {
  try {
    return readStorage('session', YEAR_END_BAR_DISMISSED_KEY) === '1';
  } catch {
    // fail-open: private browsing or restricted sessionStorage defaults to undismissed
    return false;
  }
}

function writeYearEndBarDismissed(): void {
  try {
    writeStorage('session', YEAR_END_BAR_DISMISSED_KEY, '1');
  } catch {
    // fail-open: storage quota or private mode failures do not block dismissal
  }
  for (const listener of yearEndBarDismissListeners) listener();
}

function subscribeYearEndBarDismissed(listener: () => void): () => void {
  yearEndBarDismissListeners.add(listener);
  return () => { yearEndBarDismissListeners.delete(listener); };
}

/**
 * Shared direct-to-AMR-console-plans handler when a signed-in user clicks a locked model row in any
 * model picker (A1 AgentModelPicker, A2 MediaModelPopover, Image/Video/Audio studio pickers).
 * Always targets AMR Console's plans dialog (`/dashboard?billing=plan`), never the public marketing pricing page.
 */
export function openModelPickerPricing({
  entryId,
  studioId = 'model_picker',
  modality = 'all',
  recommendedPlan,
  account,
  cloudWeb,
}: {
  locale?: string;
  entryId: string;
  studioId?: string;
  modality?: Modality | 'all';
  recommendedPlan?: 'plus' | 'pro' | 'max' | 'ultra';
  account?: AccountSummary | null;
  cloudWeb?: boolean;
}): string {
  const pickerModality: 'image' | 'video' | 'audio' | 'all' =
    modality === 'image' || modality === 'video' || modality === 'audio' ? modality : 'all';
  const resolvedAccount = account ?? getHostedSubscriptionAccount();
  const isCloud = cloudWeb ?? getCachedCloudDisklessMode();
  const attribution = {
    hookId: 'model_picker_upgrade' as const,
    entryId,
    studioId,
    modality: pickerModality,
  };
  const cloudAccount = (resolvedAccount ?? null) as HostedSubscriptionAccount | null;
  const amrPlansHref = buildCloudSubscriptionUrl(attribution, cloudAccount, {
    requireAuth: true,
    billing: 'plan',
    ...(recommendedPlan ? { recommendedPlan } : {}),
    persistAuthContext: true,
  });

  reportEntitlementGateClick('creative_studio', 'open_pricing', 'model_picker_upgrade', {
    studio_id: studioId,
    modality: pickerModality,
    entry_id: entryId,
  });

  if (isCloud) {
    markExternalCheckoutPending('model_picker_upgrade', entryId, {
      studioId,
      ...(pickerModality !== 'all' ? { modality: pickerModality } : {}),
    });
    if (isDesktopApp()) {
      // fail-open: desktop shell external URL open is best-effort
      void openExternalUrl(amrPlansHref).catch(() => {});
      return amrPlansHref;
    }
    const page = window.open(amrPlansHref, '_blank');
    if (page) {
      try {
        page.opener = null;
      } catch {
        // fail-open: cross-origin opener clearing can throw in restricted browsers
      }
      return amrPlansHref;
    }
    try {
      window.location.assign(publicUrl(amrPlansHref));
    } catch {
      // fail-open: non-browser test environments may disallow location.assign
    }
    return amrPlansHref;
  }

  // fail-open: fallback to external browser if in-app plans dialog fails to open
  void openPlansDialogWith(attribution).catch(() => openExternalUrl(amrPlansHref)).catch(() => {});
  return amrPlansHref;
}

/** Shared purple Year-End upgrade bar reused across AgentModelPicker (A1) and all Media pickers (A2/A3). Hover reveals dismiss × button. */
export function ModelPickerYearEndBar({
  open,
  surface = 'media',
  modality = 'all',
  studioId = 'model_picker',
  account: accountProp,
  fallbackPlan,
  previewHover = false,
  onClose,
}: {
  open: boolean;
  surface?: 'agent' | 'media';
  modality?: Modality | 'all';
  studioId?: string;
  account?: AccountSummary | null;
  fallbackPlan?: string;
  previewHover?: boolean;
  onClose?: () => void;
}) {
  const { locale, t } = useI18n();
  const route = useV2RouteContext({ page: 'chat' });
  const campaign = useBlackFridayActive();
  const { account: liveAccount } = useAccountSummary({ eager: surface === 'agent' ? open : false });
  const account = accountProp !== undefined ? accountProp : liveAccount;
  const cloudWeb = useCloudWebMode();
  const cloudAccount = account as HostedSubscriptionAccount | null;
  const isUltra = account?.state === 'signed-in' && !account.billingUnavailable && isUltraPlanTier(account.plan);
  const isTeamNonOwner = resolveWorkspaceBillingNotice(cloudAccount).isTeamNonOwner;
  const [entryId, setEntryId] = useState(newCampaignEntryId);
  const [dismissed, setDismissed] = useState<boolean>(readYearEndBarDismissed);
  const wasOpen = useRef(false);
  useEffect(() => subscribeYearEndBarDismissed(() => setDismissed(readYearEndBarDismissed())), []);

  useEffect(() => {
    if (open) {
      wasOpen.current = true;
      return;
    }
    if (!wasOpen.current) return;
    wasOpen.current = false;
    setEntryId(newCampaignEntryId());
  }, [open]);

  const pickerModality: 'image' | 'video' | 'audio' | 'all' =
    modality === 'image' || modality === 'video' || modality === 'audio' ? modality : 'all';
  const markCheckoutReturn = useCheckoutReturnRefresh(
    'creative_studio',
    'header_pricing',
    surface === 'agent' ? { studioId, modality: 'all' } : { modality: pickerModality },
    { enabled: campaign && !isUltra && !isTeamNonOwner && !cloudWeb },
  );

  if (!campaign || isUltra || isTeamNonOwner || dismissed || !open) return null;

  const yearEndSource = productCampaignSource('header_pricing');
  const yearEndHandoff = cloudWeb && !isDesktopApp() && cloudAccount?.authMode !== 'dev';
  const yearEndBinding = account?.state === 'signed-in'
    ? {
        requireAuth: true,
        expectedAppUserId: cloudAccount?.appUserId,
        expectedExternalWorkspaceId: cloudAccount?.activeWorkspace?.externalWorkspaceId,
      }
    : undefined;
  const resolveHref = (id: string, persistAuthContext = false) => {
    try {
      if (surface === 'agent') {
        const href = yearEndHandoff
          ? campaignPricingHref(locale, yearEndSource, id, true, { ...yearEndBinding, studioId, persistAuthContext })
          : campaignPricingUrl(locale, yearEndSource, id, {
              studioId,
              modality: 'all',
              account: (account as CloudAccountSummary | null) ?? null,
              persistAuthContext,
            });
        const url = new URL(href);
        url.searchParams.set('studio_id', studioId);
        return url.href;
      }
      return yearEndHandoff
        ? campaignPricingHref(locale, yearEndSource, id, true, { ...yearEndBinding, ...(persistAuthContext ? { persistAuthContext: true } : {}) })
        : campaignPricingUrl(locale, yearEndSource, id, {
            studioId,
            modality: pickerModality,
            account: (account as CloudAccountSummary | null) ?? null,
            ...(persistAuthContext ? { persistAuthContext: true } : {}),
          });
    } catch {
      // fail-open: invalid base origin falls back to inert pricing anchor
      return '#pricing';
    }
  };
  const yearEnd = yearEndFields('ye_05', { account, ...(fallbackPlan ? { fallbackPlan } : {}), campaign });
  const attribution = surface === 'agent'
    ? { studioId }
    : { studioId, ...(pickerModality !== 'all' ? { modality: pickerModality } : {}) };

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    const clickedId = entryId;
    const method = interactionMethod(event);
    event.currentTarget.href = resolveHref(clickedId, cloudWeb);
    if (cloudWeb) markExternalCheckoutPending('header_pricing', clickedId, attribution);
    else markCheckoutReturn(clickedId);
    if (surface === 'agent') {
      reportYearEndClickV2('agent_picker_bar', route.page, clickedId, { studio: studioId as 'super_agent' | 'game' | 'motion' | 'design' });
    } else {
      reportYearEndClickV2('media_picker_footer', 'studio', clickedId);
    }
    const report = (destination: 'amr_plans' | 'landing_pricing' | 'sign_in') => reportYearEndClick(
      'creative_studio',
      'model_picker',
      'open_pricing',
      {
        ...yearEnd,
        hook_id: 'header_pricing',
        entry_id: clickedId,
        destination,
        interaction_method: method,
        ...(surface === 'agent' ? { studio_id: studioId } : { modality: pickerModality }),
      },
    );
    if (cloudWeb) report('landing_pricing');
    else routeUpgradeClick(event, yearEndSource, clickedId, { context: { studioId, modality: surface === 'agent' ? 'all' : pickerModality }, report });
    onClose?.();
    window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
  };

  return (
    <div className="om-sa-model-yearend-wrap" data-preview-hover={previewHover || undefined}>
      <a
        className="om-sa-model-yearend-bar"
        href={resolveHref(entryId)}
        {...(cloudWeb ? { target: '_blank', rel: 'noopener noreferrer' } : pricingLinkTargetProps())}
        onClick={handleClick}
        onAuxClick={event => {
          if (event.button === 1) handleClick(event);
        }}
      >
        <RiFlashlightFill size={12} aria-hidden="true" />
        <span className="om-sa-model-yearend-copy">{t('10 flagships up to 365 days unlimited · 60% off')}</span>
        <span className="om-sa-model-yearend-cta">{t('Upgrade')}</span>
        <YearEndExposure
          exposureKey={yearEndExposureKey(
            yearEnd,
            `${surface === 'agent' ? 'agent_picker' : 'media_picker'}|${entryId}`,
          )}
          report={() => {
            if (surface === 'agent') {
              reportYearEndViewV2('agent_picker_bar', route.page, entryId, { studio: studioId as 'super_agent' | 'game' | 'motion' | 'design' });
            } else {
              reportYearEndViewV2('media_picker_footer', 'studio', entryId);
            }
            reportYearEndView('creative_studio', 'model_picker', 'upgrade', {
              ...yearEnd,
              hook_id: 'header_pricing',
              entry_id: entryId,
              ...(surface === 'agent' ? { studio_id: studioId } : { modality: pickerModality }),
            });
          }}
        />
      </a>
      <Button
        variant="plain"
        type="button"
        className="om-sa-model-yearend-dismiss"
        aria-label={t('Dismiss promotion')}
        title={t('Dismiss')}
        onClick={event => {
          event.preventDefault();
          event.stopPropagation();
          writeYearEndBarDismissed();
          setDismissed(true);
        }}
      >
        <RiCloseLine size={12} aria-hidden="true" />
      </Button>
    </div>
  );
}

/**
 * Shared purple upgrade bar for non-model locked parameter popovers (e.g. 2K / 4K resolution unlock).
 * Shares the exact same hover-dismissible visual recipe & session dismissal state as ModelPickerYearEndBar.
 */
export function ModelPickerUpgradeBar({
  copy,
  ctaLabel,
  exposure,
  onClick,
  account: accountProp,
  previewHover = false,
  className,
  buttonClassName,
}: {
  copy: string;
  ctaLabel?: string;
  exposure?: ReactNode;
  onClick: (event: MouseEvent<HTMLButtonElement>) => void;
  account?: AccountSummary | null;
  previewHover?: boolean;
  className?: string;
  buttonClassName?: string;
}) {
  const { t } = useI18n();
  const { account: liveAccount } = useAccountSummary({ eager: false });
  const account = accountProp !== undefined ? accountProp : liveAccount;
  const cloudAccount = account as HostedSubscriptionAccount | null;
  const isUltra = account?.state === 'signed-in' && !account.billingUnavailable && isUltraPlanTier(account.plan);
  const isTeamNonOwner = resolveWorkspaceBillingNotice(cloudAccount).isTeamNonOwner;
  const [dismissed, setDismissed] = useState<boolean>(readYearEndBarDismissed);

  useEffect(() => subscribeYearEndBarDismissed(() => setDismissed(readYearEndBarDismissed())), []);

  if (dismissed || isTeamNonOwner || isUltra) return null;

  return (
    <div className={cn('om-sa-model-yearend-wrap', className)} data-preview-hover={previewHover || undefined}>
      <Button
        variant="plain"
        type="button"
        className={cn('om-sa-model-yearend-bar', buttonClassName)}
        onClick={event => {
          if (isTeamNonOwner || isUltra) return;
          onClick(event);
        }}
      >
        {exposure}
        <RiFlashlightFill size={12} aria-hidden="true" />
        <span className="om-sa-model-yearend-copy">{copy}</span>
        <span className="om-sa-model-yearend-cta">{ctaLabel ?? t('Upgrade')}</span>
      </Button>
      <Button
        variant="plain"
        type="button"
        className="om-sa-model-yearend-dismiss"
        aria-label={t('Dismiss promotion')}
        title={t('Dismiss')}
        onClick={event => {
          event.preventDefault();
          event.stopPropagation();
          writeYearEndBarDismissed();
          setDismissed(true);
        }}
      >
        <RiCloseLine size={12} aria-hidden="true" />
      </Button>
    </div>
  );
}

export type MediaModelTierState =
  | { kind: 'free'; label: string; locked: false }
  | { kind: 'plus' | 'pro'; label: string; locked: true }
  | { kind: 'none'; locked: false };

/** Returns true when a parameter field controls output resolution (including Seedream `size` fields). */
export function isResolutionParameterField(field: { key?: string; standardKey?: string }): boolean {
  return field.standardKey === 'resolution'
    || field.key === 'resolution'
    || field.standardKey === 'size'
    || field.key === 'size';
}

/** Display plan name for resolution upgrade copy (e.g. "Pro", "Max", "Ultra"). */
function resolutionUpgradePlanLabel(plan: 'pro' | 'max' | 'ultra'): string {
  if (plan === 'ultra') return 'Ultra';
  if (plan === 'max') return 'Max';
  return 'Pro';
}

/** Canonical tier badge for a locked high-resolution choice (aligned with shared/image-resolution-cap.ts). */
export function resolutionLockedTier(value: string): { tier: 'pro' | 'max'; label: string } {
  const required = requiredPlanForResolution(value);
  if (required === 'ultra') return { tier: 'max', label: 'Ultra' };
  if (required === 'max') return { tier: 'max', label: 'Max' };
  return { tier: 'pro', label: 'Pro' };
}

/**
 * Picks the next upgrade tier for a locked-resolution banner and lists only the
 * resolutions that tier actually unlocks so bar copy, badges, and modal recovery agree.
 */
export function resolveLockedResolutionUpgradeTarget(
  lockedOptions: ReadonlyArray<{ value: string; label: string }>,
): { targetPlan: 'pro' | 'max' | 'ultra'; planLabel: string; primaryValue: string; unlockLabel: string } | null {
  if (lockedOptions.length === 0) return null;
  const withPlans = lockedOptions.map(option => ({
    ...option,
    plan: requiredPlanForResolution(option.value || option.label),
  }));
  const targetPlan: 'pro' | 'max' | 'ultra' = withPlans.some(item => item.plan === 'pro')
    ? 'pro'
    : withPlans.some(item => item.plan === 'max')
      ? 'max'
      : 'ultra';
  const matching = withPlans.filter(item => item.plan === targetPlan);
  const unlockLabel = [...new Set(matching.map(item => item.label))].join(' / ');
  return {
    targetPlan,
    planLabel: resolutionUpgradePlanLabel(targetPlan),
    primaryValue: matching[0].value,
    unlockLabel,
  };
}

/**
 * Shared media model tier badge + locked click-to-AMR-plans + 2K/4K resolution lock hook.
 * Used across Marketing Studio (MediaStep / StepCapabilityBar), Motion Studio (MediaGenerator),
 * and any other surface mounting MediaModelPopover so every studio shares one gating source of truth.
 */
export function useMediaModelTierGate({
  providers,
  studioId,
  modality,
  open = false,
}: {
  providers: readonly ProviderState[];
  studioId: string;
  modality: Modality;
  open?: boolean;
}) {
  const { locale } = useI18n();
  const { account } = useAccountSummary({ eager: false });
  const cloudGuest = useIsKnownCloudGuest();
  const v2Studio: V2Studio = studioId === 'game' || studioId === 'design' || studioId === 'super_agent' || studioId === 'motion'
    ? studioId
    : 'motion';
  const routeCtx = useV2RouteContext({ page: 'studio', studio: v2Studio });
  const [entryId, setEntryId] = useState(newCampaignEntryId);
  const [resGateEntryId, setResGateEntryId] = useState<string>(newCampaignEntryId);
  const resGateEntryIdRef = useRef(resGateEntryId);
  resGateEntryIdRef.current = resGateEntryId;
  const prevOpenRef = useRef(false);

  useEffect(() => {
    if (open) {
      prevOpenRef.current = true;
      return;
    }
    if (!prevOpenRef.current) return;
    prevOpenRef.current = false;
    if (!isTrackingV2Protocol()) {
      setEntryId(newCampaignEntryId());
      setResGateEntryId(newCampaignEntryId());
    }
  }, [open]);

  const accountProviderPlan = providers.find(provider => isOpenDesignProvider(provider.id) && provider.plan)?.plan;
  const resolvedPlan = account?.plan ?? accountProviderPlan;
  const normalizedTier = normalizePlanTier(resolvedPlan);
  const unifiedCloud = isUnifiedCloudGateway(providers);
  const signedInAccount = !cloudGuest && Boolean(
    account?.state === 'signed-in'
    || providers.some(provider => provider.id === 'account' && provider.available)
    || (unifiedCloud && providers.some(provider => provider.available && Boolean(provider.plan))),
  );
  const isFreePlanUser = signedInAccount && (normalizedTier === 'free' || normalizedTier === 'go' || planMediaEntitlement(resolvedPlan) === 'not-included');
  const isPlusPlanUser = signedInAccount && normalizedTier === 'plus';
  const isProOrAbove = signedInAccount && (normalizedTier === 'pro' || normalizedTier === 'max' || normalizedTier === 'ultra');
  const rawBalance = account?.balance != null ? Number(account.balance) : null;
  const freeTrialActive = isFreePlanUser && (rawBalance == null || !Number.isFinite(rawBalance) || rawBalance > 0);
  const pickerModality = modality === 'image' || modality === 'video' || modality === 'audio' ? modality : 'all';

  const resolveTierState = (model?: Model): MediaModelTierState => {
    if (!model) return { kind: 'none', locked: false };
    const accountBilled = model.provider === 'account' || (model.provider === 'opendesign' && unifiedCloud);
    const imageTier = accountBilled ? openDesignImageModelTier(model) : null;
    if (cloudGuest && accountBilled) {
      if (imageTier === 'free') return { kind: 'free', label: 'Free', locked: false };
      if (imageTier === 'pro') return { kind: 'pro', label: 'Pro / Max', locked: true };
      return { kind: 'plus', label: 'Plus', locked: true };
    }
    const access = unifiedCloud ? scopedImageAccess(model, providers) : undefined;
    if (access === true) return { kind: 'none', locked: false };
    if (access === false) return imageTier === 'pro'
      ? { kind: 'pro', label: 'Pro / Max', locked: true }
      : { kind: 'plus', label: 'Plus', locked: true };
    if (signedInAccount && imageTier) {
      if (isProOrAbove) return { kind: 'none', locked: false };
      if (isPlusPlanUser) {
        return imageTier === 'pro' ? { kind: 'pro', label: 'Pro / Max', locked: true } : { kind: 'none', locked: false };
      }
      if (isFreePlanUser) {
        const freeEntitled = isModelFreeEntitled(model, providers);
        if (imageTier === 'free' && freeTrialActive && freeEntitled) return { kind: 'free', label: 'Free', locked: false };
        if (freeEntitled) return { kind: 'none', locked: false };
        return imageTier === 'pro'
          ? { kind: 'pro', label: 'Pro / Max', locked: true }
          : { kind: 'plus', label: 'Plus', locked: true };
      }
    }
    if (signedInAccount && isFreePlanUser && accountBilled && !isModelRunnableOnProvider(model, providers)) {
      return { kind: 'plus', label: 'Plus', locked: true };
    }
    return { kind: 'none', locked: false };
  };

  const resolveTier = (model: Model): { locked: boolean; badge: ReactNode } => {
    const state = resolveTierState(model);
    if (state.kind === 'free') {
      return {
        locked: false,
        badge: <ModelPickerTierTag tone="free" label={state.label} className="om-picker-free-badge" />,
      };
    }
    if (state.kind === 'plus' || state.kind === 'pro') {
      return {
        locked: true,
        badge: (
          <ModelPickerTierTag
            tone="locked"
            tier={state.kind}
            label={state.label}
            className="om-picker-lock-badge"
          />
        ),
      };
    }
    return { locked: false, badge: null };
  };

  const handleSelectModel = (
    id: string,
    nextModel: Model | undefined,
    list: readonly Model[],
    onChoose: (id: string, model?: Model) => void,
    onClose?: () => void,
  ) => {
    const targetModel = id === 'auto' ? undefined : (nextModel ?? list.find(item => item.id === id));
    const tier = resolveTierState(targetModel);
    if (targetModel && tier.locked) {
      const clickedEntryId = entryId;
      onClose?.();
      window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
      if (cloudGuest) {
        openEntitlementModal({
          mode: 'guest',
          hookId: 'model_picker_upgrade',
          entryId: clickedEntryId,
          attribution: {
            studioId,
            modelId: targetModel.modelId,
            modelProvider: targetModel.provider,
            modality: pickerModality === 'all' ? undefined : pickerModality,
            gateReason: 'guest_signin',
          },
        });
        return;
      }
      reportYearEndClickV2('media_picker_locked', 'studio', clickedEntryId);
      openModelPickerPricing({
        locale,
        entryId: clickedEntryId,
        studioId,
        modality: pickerModality,
        recommendedPlan: tier.kind === 'pro' ? 'pro' : 'plus',
        account,
      });
      return;
    }
    onChoose(id, nextModel);
  };

  const isLockedResolution = (model: Model | undefined, value: string): boolean => {
    if (!model || !isOpenDesignProvider(model.provider)) return false;
    const highResLockedForPlan = cloudGuest
      || (signedInAccount && !isProOrAbove && (isFreePlanUser || isPlusPlanUser));
    return isResolutionLockedForComposer(
      value,
      modality,
      account ?? null,
      model.modelId || model.id,
      resolvedPlan,
      isFreePlanUser,
      highResLockedForPlan,
    );
  };

  const notifyLockedResolutionViewed = useCallback(() => {
    if (routeCtx.suppressed) return;
    const result = trackV2ElementViewedWithEntryId(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'composer',
        element: 'upgrade',
        hook_id: 'plan_tier_gate',
        entry_id: resGateEntryIdRef.current,
      },
      { studio: v2Studio, viewKey: `media_res_gate:${studioId}:${modality}` },
    );
    if (result.status === 'duplicate' && result.entryId && result.entryId !== resGateEntryIdRef.current) {
      resGateEntryIdRef.current = result.entryId;
      setResGateEntryId(result.entryId);
    }
  }, [modality, routeCtx.page, routeCtx.scene, routeCtx.suppressed, studioId, v2Studio]);

  const handleLockedResolutionClick = (value: string, labelText: string, overrideEntryId?: string) => {
    const clickedEntryId = overrideEntryId ?? resGateEntryIdRef.current;
    const optionValue = sanitizeSnakeEnum(labelText) ?? sanitizeSnakeEnum(value);
    trackV2ElementClicked(
      {
        page: routeCtx.page,
        ...(routeCtx.scene ? { scene: routeCtx.scene } : {}),
        area: 'composer',
        element: cloudGuest ? 'sign_in' : 'upgrade',
        ...(optionValue ? { option_value: optionValue } : {}),
        hook_id: 'plan_tier_gate',
        entry_id: clickedEntryId,
      },
      { studio: v2Studio },
    );
    if (!isTrackingV2Protocol()) {
      window.setTimeout(() => setResGateEntryId(newCampaignEntryId()), 0);
    }
    if (cloudGuest) {
      openEntitlementModal({
        mode: 'guest',
        hookId: 'studio_res_gate',
        entryId: clickedEntryId,
        signInClickTracked: true,
        attribution: {
          studioId,
          modality: pickerModality === 'all' ? 'image' : pickerModality,
          gateReason: 'resolution_locked',
        },
      });
      return;
    }
    const requiredPlan = requiredPlanForResolution([value, labelText].filter(Boolean).join(' / '));
    openResolutionGate({
      resolutionLabel: labelText,
      requiredPlan,
      pageName: 'creative_studio',
      studioId,
      modality: pickerModality,
      entryId: clickedEntryId,
    });
  };

  return {
    resolveTier,
    handleSelectModel,
    isLockedResolution,
    notifyLockedResolutionViewed,
    handleLockedResolutionClick,
  };
}

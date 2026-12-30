import { activeSignupGrant, signupGrantImageModel, type SignupGrantOffer, type SignupGrantUsage } from '../../../shared/signup-grant';
import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import { isModelRunnableOnProvider, type Model, type ProviderState } from '../../../shared/gateway';
import { isUnifiedCloudGateway } from '../../../shared/monetization-gate';
import type { AccountSummary } from '../../../shared/provider-directory';
import { rankSearchResults } from '../../../shared/fuzzy-search';
import { cn } from '../components/ui/cn';
import { FieldInput, FieldTrigger } from '../components/ui/FormField';
import { MenuPanel } from '../components/ui/MenuPanel';
import { Popover } from '../components/ui/Popover';
import { MediaModelPopover, type ImageDockSettings } from './MediaModelPopover';
import { ModelPickerRow, ModelPickerSearch, ModelPickerTierTag, ModelPickerYearEndBar } from './ModelPickerMenu';
import { SelectArrow } from '../components/ui/SelectArrow';
import { useI18n } from '../i18n/I18n';
import { useAccountSummary } from './AccountSettings';
import { AccountOfferBadge } from './AccountOfferBadge';
import { campaignPricingHref, campaignPricingUrl, newCampaignEntryId, pricingLinkTargetProps, productCampaignSource, useBlackFridayActive } from './campaignAttribution';
import { markExternalCheckoutPending, useCloudWebMode } from './entitlementModalBus';
import { useCheckoutReturnRefresh } from './entitlementAttribution';
import { isDesktopApp, openExternalUrl } from '../utils/platformHost';
import { openPlansDialogWith, routeUpgradeClick } from './upgradeRouting';
import { normalizePlanTier } from './yearEndFlagships';
import { YearEndExposure, interactionMethod, reportYearEndClick, reportYearEndClickV2, reportYearEndView, reportYearEndViewV2, yearEndExposureKey, yearEndFields } from './yearEndTracking';
import { ModelAvatar, ProviderAvatar } from './settingsPrimitives';
import './generationModelPickers.css';
import { imageModelBadge, isOpenDesignProvider, modelFamilyKey, modelFamilyLabel, providerDisplayName, providerRank, providerReady } from './imageMenuModels';
import videoVfxBullet from './scene-art/video-vfx-bullet.webp';
import videoVfxBulletClip from './scene-art/video-vfx-bullet.mp4?url';
import videoVfxLiquid from './scene-art/video-vfx-liquid.webp';
import videoVfxLiquidClip from './scene-art/video-vfx-liquid.mp4?url';
import videoVfxFpv from './scene-art/video-vfx-fpv.webp';
import videoVfxFpvClip from './scene-art/video-vfx-fpv.mp4?url';
import { publicUrl } from '../utils/publicBase';
import { RiArrowDownSLine, RiArrowRightSLine, RiCheckLine, RiFlashlightFill, RiLockLine, RiSearchLine, RiSettings3Line } from 'open-design-ui/icons';

interface HeroVisualSpec {
  poster: string;
  clip: string;
  position: string;
  tag: string;
}

function videoHeroVisual(model?: Model): HeroVisualSpec {
  const token = `${model?.modelId ?? ''} ${model?.label ?? ''}`.toLowerCase();
  if (/wan|hailuo|minimax|luma/.test(token)) {
    return { poster: videoVfxLiquid, clip: videoVfxLiquidClip, position: 'center center', tag: 'ZERO-G PHYSICS' };
  }
  if (/magi|kling|veo|flash/.test(token)) {
    return { poster: videoVfxFpv, clip: videoVfxFpvClip, position: 'center 52%', tag: 'IMAX FPV ACTION' };
  }
  return { poster: videoVfxBullet, clip: videoVfxBulletClip, position: 'center 26%', tag: '360° BULLET TIME' };
}

function HeroStageMedia({ visual, active }: { visual: HeroVisualSpec; active: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => { setFailed(false); }, [visual.clip]);

  useEffect(() => {
    const element = stage.current;
    const player = video.current;
    if (!element || !player || !visual.clip || failed) return;
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let inView = typeof IntersectionObserver === 'undefined';
    const sync = () => {
      player.defaultMuted = true;
      player.muted = true;
      const visible = active && inView && !document.hidden && !motion?.matches;
      if (visible) void player.play?.()?.catch?.(() => {});
      else player.pause?.();
    };
    const observer = typeof IntersectionObserver !== 'undefined'
      ? new IntersectionObserver(([entry]) => {
          inView = Boolean(entry?.isIntersecting);
          sync();
        })
      : undefined;
    observer?.observe(element);
    document.addEventListener('visibilitychange', sync);
    motion?.addEventListener?.('change', sync);
    player.addEventListener('loadeddata', sync);
    sync();
    return () => {
      observer?.disconnect();
      document.removeEventListener('visibilitychange', sync);
      motion?.removeEventListener?.('change', sync);
      player.removeEventListener('loadeddata', sync);
      player.pause?.();
    };
  }, [active, visual.clip, failed]);

  const mediaStyle = { objectPosition: visual.position };
  return <div ref={stage} className="om-hero-model-media">
    {visual.clip && !failed ? (
      <video
        key={visual.clip}
        ref={video}
        className="om-hero-model-art"
        style={mediaStyle}
        poster={visual.poster}
        src={visual.clip}
        muted
        loop
        playsInline
        preload="metadata"
        onError={() => setFailed(true)}
      />
    ) : (
      <img src={visual.poster} alt="" className="om-hero-model-art" style={mediaStyle} />
    )}
  </div>;
}

function grantBadgeLabel(model: Model | undefined, offer: SignupGrantOffer | undefined) {
  if (!offer || model?.modality !== 'image' || model.provider !== 'opendesign') return;
  if ('status' in offer && (model.source !== 'live' || !activeSignupGrant(offer as SignupGrantUsage))) return;
  return signupGrantImageModel(offer, model.modelId);
}

function GrantBadge() {
  const { t } = useI18n();
  return <span className="om-image-menu-badge" data-tone="free" data-testid="picker-free-badge">{t('Free', undefined, 'signup grant')}</span>;
}

/** Library creation outside a Studio: one model list across ready providers (unified with MediaModelPopover). */
export function GenerationModelPickers({ models, providers = [], preferred, modelHeading, disabled, onChoose, signupOffer, guestLocked = false, onLockedModelClick }: {
  models: Model[]; providers?: ProviderState[]; preferred?: Model; modelHeading: ReactNode; disabled: boolean; onChoose: (id: string) => void; signupOffer?: SignupGrantOffer; guestLocked?: boolean; onLockedModelClick?: (model: Model) => void;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  const modality = preferred?.modality ?? models[0]?.modality ?? 'image';
  const resolveTier = (model: Model) => {
    if (grantBadgeLabel(model, signupOffer)) {
      return { locked: false, badge: <GrantBadge /> };
    }
    if (guestLocked && isOpenDesignProvider(model.provider)) {
      if (model.modality === 'image') {
        return {
          locked: true,
          badge: <ModelPickerTierTag tone="locked" label={t('Upgrade')} className="om-picker-lock-badge" testId="picker-option-lock-upgrade" />,
        };
      }
      return {
        locked: true,
        badge: <ModelPickerTierTag tone="locked" tier="plus" label="Plus" className="om-picker-lock-badge" testId="picker-option-lock-plus" />,
      };
    }
    return { locked: false, badge: null };
  };
  const trigger = (
    <Button
      variant="plain"
      type="button"
      className="om-picker-trigger om-generation-picker-trigger"
      disabled={disabled}
      aria-label={t('Generation model')}
      data-open={open || undefined}
    >
      {preferred ? (
        <>
          <span className="om-sa-model-avatar" aria-hidden="true">
            <ModelAvatar name={preferred.label} modelId={preferred.modelId} provider={{ id: preferred.provider, custom: preferred.source === 'custom' }} preferMark />
          </span>
          <span className="om-picker-trigger-label">{preferred.label}</span>
          {grantBadgeLabel(preferred, signupOffer) && <GrantBadge />}
        </>
      ) : (
        <span className="om-picker-trigger-label" data-placeholder>{t('Choose model')}</span>
      )}
      <RiArrowDownSLine size={14} className="om-sa-pill-chevron" />
    </Button>
  );
  return <div className="om-generation-pickers">
    <div className="om-generation-picker">
      {modelHeading}
      <MediaModelPopover
        open={open}
        onOpenChange={setOpen}
        title={t('Generation model')}
        modality={modality}
        list={models}
        providers={providers}
        selectedModel={preferred}
        showAuto={false}
        disabled={disabled}
        side="bottom"
        trigger={trigger}
        dock={{
          label: model => model.label,
          total: models.length,
          filtering: false,
          tier: resolveTier,
        }}
        onSelect={(id, model) => {
          if (model && resolveTier(model).locked && onLockedModelClick) {
            setOpen(false);
            onLockedModelClick(model);
            return;
          }
          if (id !== preferred?.id) onChoose(id);
        }}
      />
    </div>
  </div>;
}

/**
 * Studio creation: choose the provider, then one of its models. Providers needing setup keep their configuration action.
 */
export function CreationModelPicker({ runnableModels, signupOffer, models, providers, selected, imageDock, providerHeading, providerNotice, modelHeading, disabled, onChoose, onLockedModelClick, onManageProviders, onConfigureProvider, accountPrompt, account: accountProp, hideProvider = false, suppressCampaign = false, appearance = 'standard', layout = 'default', active = true, popupClassName }: {
  runnableModels?: readonly Model[];
  imageDock?: ImageDockSettings & {
    automatic?: Model;
    autoSelected: boolean;
    preview?: boolean;
  };
  models: Model[]; providers: ProviderState[]; selected?: Model; providerHeading?: ReactNode; providerNotice?: ReactNode; modelHeading: ReactNode; disabled: boolean;
  accountPrompt?: 'sign-in' | 'upgrade'; signupOffer?: SignupGrantOffer; account?: AccountSummary | null; hideProvider?: boolean; suppressCampaign?: boolean; onChoose: (id: string) => void; onLockedModelClick?: (model: Model) => void; onManageProviders?: () => void; onConfigureProvider?: (providerId: string) => void; appearance?: 'standard' | 'boxed'; layout?: 'default' | 'video-hero' | 'dock'; active?: boolean; popupClassName?: string;
}) {
  const { locale, t } = useI18n();
  const campaign = useBlackFridayActive() && !suppressCampaign;
  const { account: liveAccount } = useAccountSummary({ eager: false });
  const account = accountProp !== undefined ? accountProp : liveAccount;
  const [campaignEntryId, setCampaignEntryId] = useState(newCampaignEntryId);
  const boxed = appearance === 'boxed';
  const isVideoHero = layout === 'video-hero';
  const isDock = layout === 'dock';
  const monochrome = isVideoHero || isDock;
  const popoverSide = isVideoHero ? 'right' : isDock ? 'top' : 'bottom';
  const SearchInput = boxed ? FieldInput : 'input';
  const popupClass = cn('om-picker-popover', !boxed && 'om-selection-panel', monochrome && 'om-mono-popup', popupClassName);
  const menuPanel = boxed ? <MenuPanel data-form-surface="subtle" className={isDock ? 'hf-od-floating-surface' : undefined} /> : undefined;
  const [open, setOpen] = useState<'model' | 'provider' | null>(null);
  const [query, setQuery] = useState('');
  const providerIds = useMemo(() => {
    const tier = (id: string) => isOpenDesignProvider(id) ? (providerReady(providers, id) ? 0 : 1) : 2;
    const rank = (id: string) => accountPrompt && id === 'account' ? -1 : providerRank(id);
    return [...new Set(models.map(model => model.provider))].sort((a, b) => (tier(a) - tier(b)) || (rank(a) - rank(b)));
  }, [models, providers, accountPrompt]);
  const currentProvider = selected?.provider ?? providerIds[0];
  const signedInAccount = Boolean(
    account?.state === 'signed-in'
    || accountPrompt === 'upgrade'
    || providers.some(provider => provider.id === 'account' && provider.available)
    || (isUnifiedCloudGateway(providers) && providers.some(provider => provider.available && Boolean(provider.plan))),
  );
  const accountProviderPlan = providers.find(provider => isOpenDesignProvider(provider.id) && provider.plan)?.plan;
  const normalizedTier = normalizePlanTier(account?.plan ?? accountProviderPlan);
  const isFreePlanUser = signedInAccount && (normalizedTier === 'free' || normalizedTier === 'go' || (!normalizedTier && accountPrompt === 'upgrade'));
  const isUltraPlanUser = signedInAccount && normalizedTier === 'ultra';

  type TierBadgeState =
    | { kind: 'upgrade' | 'plus' | 'legacy-locked'; label: string; locked: true }
    | { kind: 'none'; locked: false };

  const imagePrompt = accountPrompt === 'sign-in' ? t('Sign in') : t('Upgrade');
  const lockedLabel = !accountPrompt ? undefined : (selected ?? models[0])?.modality === 'image'
    ? imagePrompt : t(accountPrompt === 'sign-in' ? 'Plus and above' : 'Requires upgrade to Plus');
  const modelTierState = (model?: Model): TierBadgeState => {
    if (!model) return { kind: 'none', locked: false };
    const isCloudHostedModel = model.provider === 'opendesign' && isUnifiedCloudGateway(providers);
    const accountBilled = model.provider === 'account' || isCloudHostedModel;
    const excluded = runnableModels && !runnableModels.some(candidate => candidate.id === model.id);
    if (model.modality === 'image') {
      if (excluded) return { kind: 'upgrade', label: t('Upgrade'), locked: true };
      if (!accountBilled) return { kind: 'none', locked: false };
      if (accountPrompt === 'sign-in' && model.provider === 'account') {
        return { kind: 'legacy-locked', label: imagePrompt, locked: true };
      }
      const provider = providers.find(item => item.id === model.provider);
      // Public rows are selectable previews. The composer requires sign-in before generation.
      if (isCloudHostedModel && accountPrompt === 'sign-in' && provider?.mediaEntitlement === 'unknown') {
        return { kind: 'none', locked: false };
      }
      // Only the composer can supplement older status responses with a verified live grant.
      const legacyGrant = runnableModels && provider?.mediaEntitlement === 'not-included' && !provider.entitledModelIds
        && !provider.signupGrantOnlyModelIds && provider.signupGrantState === undefined
        && !model.imageAccess && grantBadgeLabel(model, signupOffer);
      if (!legacyGrant && (provider?.available || provider?.mediaEntitlement === 'not-included')
        && !isModelRunnableOnProvider(model, providers)) {
        return { kind: 'upgrade', label: t('Upgrade'), locked: true };
      }
      return { kind: 'none', locked: false };
    }
    if (excluded) return { kind: 'plus', label: 'Plus', locked: true };
    if (signedInAccount && isFreePlanUser && isCloudHostedModel && !isModelRunnableOnProvider(model, providers)) {
      return { kind: 'plus', label: 'Plus', locked: true };
    }
    if (accountPrompt && accountBilled && !isModelRunnableOnProvider(model, providers) && lockedLabel) {
      return { kind: 'legacy-locked', label: lockedLabel, locked: true };
    }
    return { kind: 'none', locked: false };
  };

  const renderTierBadge = (state: TierBadgeState, testIdPrefix: string) => {
    if (state.kind === 'plus' || state.kind === 'upgrade') {
      return (
        <span className="om-picker-lock-badge" data-tier={state.kind} data-testid={`${testIdPrefix}-lock-${state.kind}`}>
          <RiLockLine size={11} />
          <span>{state.label}</span>
        </span>
      );
    }
    if (state.kind === 'legacy-locked') {
      return <AccountOfferBadge label={state.label} appearance="compact" />;
    }
    return undefined;
  };

  const selectedTierState = modelTierState(selected);
  const accountLabel = selectedTierState.kind === 'none'
    ? (Boolean(!selected && accountPrompt && currentProvider === 'account') ? lockedLabel : undefined)
    : selectedTierState.label;
  const signInStatus = accountPrompt === 'sign-in' && currentProvider === 'account' ? t('Signed out') : undefined;
  const hasGrantBadge = (model: Model | undefined, state?: TierBadgeState) =>
    !state?.locked && (!providers.length || (isUnifiedCloudGateway(providers) && providers[0]?.mediaEntitlement !== undefined))
    && grantBadgeLabel(model, signupOffer);
  const accountBadge = hasGrantBadge(selected, selectedTierState) ? <GrantBadge /> : renderTierBadge(selectedTierState, 'picker')
    ?? (!selected && accountPrompt && currentProvider === 'account' && lockedLabel
      ? <AccountOfferBadge label={lockedLabel} appearance="compact" />
      : undefined);
  const providerModels = imageDock?.preview ? models : models.filter(model => model.provider === currentProvider);
  const needle = query.trim();
  const close = () => { setOpen(null); setQuery(''); };
  const openChange = (which: 'model' | 'provider') => (next: boolean) => {
    if (next && imageDock?.open) imageDock.onOpenChange(false);
    setOpen(next ? which : null);
    if (!next || imageDock) setQuery('');
  };
  const providerName = (id: string) => providerDisplayName(id, providers);
  const search = (placeholder: string, label: string) => <label className="om-field om-picker-search">
    <RiSearchLine size={14} />
    <SearchInput {...(boxed ? { appearance: 'embedded' as const } : {})} type="search" value={query}
      onChange={event => setQuery(event.target.value)} placeholder={placeholder} aria-label={label} />
  </label>;
  const unifiedCloudOnly = isUnifiedCloudGateway(providers);
  const footer = onManageProviders && <footer className="om-picker-footer">
    <Button variant="plain" className="om-nav-item" onClick={() => { close(); onManageProviders(); }}>
      <RiSettings3Line size={15} /><span>{t(unifiedCloudOnly ? 'Model settings' : 'Manage providers & API keys')}</span>
    </Button>
  </footer>;
  const trigger = (label: string, content: ReactNode, description?: string, kind: 'model' | 'provider' = 'model') => {
    const props = {
      className: cn(
        'om-picker-trigger',
        isVideoHero && kind === 'provider' && 'om-hero-provider-trigger',
        isDock && (kind === 'model' ? 'om-dock-pill om-dock-model-pill' : 'om-dock-pill om-dock-provider-pill'),
      ),
      disabled,
      'aria-label': label,
      'aria-description': description,
      'data-form-control': boxed && !isDock ? 'boxed' : undefined,
    };
    if (isVideoHero || isDock) {
      return <Button variant="plain" {...props}>
        {content}
        {kind === 'model' ? <RiArrowRightSLine size={14} /> : <RiArrowDownSLine size={14} />}
      </Button>;
    }
    return boxed ? <FieldTrigger {...props}>{content}<SelectArrow /></FieldTrigger>
      : <Button variant="plain" {...props}>{content}<RiArrowDownSLine size={15} /></Button>;
  };

  /** Switching provider keeps the same model when the new provider serves it. */
  const chooseProvider = (providerId: string) => {
    const candidates = models.filter(model => model.provider === providerId);
    const same = selected && candidates.find(model => modelFamilyKey(model) === modelFamilyKey(selected));
    const next = same ?? candidates.find(model => isModelRunnableOnProvider(model, providers)) ?? candidates[0];
    if (next && next.id !== selected?.id) onChoose(next.id);
  };
  const visibleProviders = open === 'provider' && needle
    ? rankSearchResults(providerIds, needle, id => ({ id, title: providerName(id) })).map(r => r.item)
    : providerIds;
  const currentReady = Boolean(currentProvider && providerReady(providers, currentProvider));
  const providerPicker = currentProvider && <Popover side={popoverSide} align="start" open={open === 'provider'} onOpenChange={openChange('provider')}
    aria-label={t('Provider')} tooltip={providerName(currentProvider)} className={popupClass} renderPanel={menuPanel}
    trigger={trigger(t('Provider'), <>
      <span className={monochrome ? 'om-mono-avatar' : 'contents'}>
        <ProviderAvatar name={providerName(currentProvider)} provider={{ id: currentProvider, custom: selected?.source === 'custom' }} />
      </span>
      <span className="om-picker-trigger-label" data-placeholder={!currentReady || undefined}>{providerName(currentProvider)}</span>
      {layout === 'dock' && currentReady && <span className="om-hero-ready-dot" aria-hidden="true" />}
      {signInStatus && <span className="om-badge">{signInStatus}</span>}
    </>, signInStatus, 'provider')}>
    {providerIds.length > 5 && search(t('Filter providers…'), t('Filter providers'))}
    <div className="om-picker-list" role="listbox" aria-label={t('Provider')}>
      {visibleProviders.length === 0 && <p className="om-muted om-picker-empty">{t('No matching providers')}</p>}
      {visibleProviders.map(id => {
        const providerState = providers.find(item => item.id === id);
        const ready = providerReady(providers, id), chosen = id === currentProvider;
        const unavailableReason = id === 'account'
          ? 'Sign-in required'
          : providerState?.credentialSource === 'environment'
            ? 'Unavailable'
            : 'API key required';
        return <div key={id} className="om-picker-provider-row" data-ready={ready || undefined}>
          <Button variant="plain" role="option" aria-selected={chosen} disabled={!ready && !(accountPrompt && isOpenDesignProvider(id))} className="om-nav-item om-picker-option"
            onClick={() => { close(); chooseProvider(id); }}>
            <ProviderAvatar name={providerName(id)} provider={{ id, custom: models.some(model => model.provider === id && model.source === 'custom') }} />
            <span className="om-picker-option-copy">
              <strong>{providerName(id)}</strong>
              {!ready && <small>{t(unavailableReason)}</small>}
            </span>
            {chosen && <RiCheckLine size={15} />}
          </Button>
          {!ready && onConfigureProvider && <Button variant="plain" className="om-picker-setup" onClick={() => { close(); onConfigureProvider(id); }}>
            {t(id === 'account' ? 'Sign in' : providerState?.credentialSource === 'environment' ? 'Model settings' : 'Setup')}
          </Button>}
        </div>;
      })}
    </div>
    {footer}
  </Popover>;

  const label = (model: Model) => modelFamilyLabel(model);
  const cloudWeb = useCloudWebMode();
  const pickerModality = selected?.modality === 'image' || selected?.modality === 'video' || selected?.modality === 'audio' ? selected.modality : 'all';
  const yearEndSource = productCampaignSource('header_pricing');
  const cloudAccount = account as typeof liveAccount;
  const yearEndHandoff = cloudWeb && !isDesktopApp() && cloudAccount?.authMode !== 'dev';
  const yearEndBinding = account?.state === 'signed-in' ? { requireAuth: true, expectedAppUserId: cloudAccount?.appUserId, expectedExternalWorkspaceId: cloudAccount?.activeWorkspace?.externalWorkspaceId } : undefined;
  const yearEndPricingHref = yearEndHandoff
    ? campaignPricingHref(locale, yearEndSource, campaignEntryId, true, yearEndBinding)
    : campaignPricingUrl(locale, yearEndSource, campaignEntryId, { studioId: 'model_picker', modality: pickerModality, account: cloudAccount });
  // Touchpoint 05 (media pickers): the Year-End footer and locked model badges.
  // Before the account summary loads, fall back to the provider plan for campaign attribution.
  const yearEnd = yearEndFields('ye_05', { account, fallbackPlan: accountProviderPlan, campaign });
  // Cloud Web has no local account refresh: the hosted checkout return is followed through markExternalCheckoutPending.
  const markYearEndCheckoutReturn = useCheckoutReturnRefresh('creative_studio', 'header_pricing', { modality: pickerModality }, { enabled: campaign && !cloudWeb });
  const pickerAttribution = { studioId: 'model_picker', ...(pickerModality !== 'all' ? { modality: pickerModality } : {}) };
  // Locked rows: one entry per picker opening, shared by the badge exposure, the click and its checkout return.
  const [tierEntryId, setTierEntryId] = useState(newCampaignEntryId);
  const markTierCheckoutReturn = useCheckoutReturnRefresh('creative_studio', 'studio_generate', { modality: pickerModality }, { enabled: campaign && !cloudWeb });
  // Each picker opening is one exposure: closing it retires both Year-End entries, so reopening reports fresh ones.
  const pickerWasOpen = useRef(false);
  const modelMenuOpen = imageDock?.open ?? (open === 'model');
  useEffect(() => {
    if (modelMenuOpen) { pickerWasOpen.current = true; return; }
    if (!pickerWasOpen.current) return;
    pickerWasOpen.current = false;
    setCampaignEntryId(newCampaignEntryId());
    setTierEntryId(newCampaignEntryId());
  }, [modelMenuOpen]);
  const openYearEndPricing = (event: MouseEvent<HTMLAnchorElement>) => {
    const clickedId = campaignEntryId;
    const method = interactionMethod(event);
    event.currentTarget.href = yearEndHandoff
      ? campaignPricingHref(locale, yearEndSource, clickedId, true, { ...yearEndBinding, persistAuthContext: true })
      : campaignPricingUrl(locale, yearEndSource, clickedId, { studioId: 'model_picker', modality: pickerModality, account: cloudAccount, ...(cloudWeb ? { persistAuthContext: true } : {}) });
    if (cloudWeb) markExternalCheckoutPending('header_pricing', clickedId, pickerAttribution);
    else markYearEndCheckoutReturn(clickedId);
    reportYearEndClickV2('media_picker_footer', 'studio', clickedId);
    const report = (destination: 'amr_plans' | 'landing_pricing' | 'sign_in') => reportYearEndClick('creative_studio', 'model_picker', 'open_pricing', {
      ...yearEnd, hook_id: 'header_pricing', entry_id: clickedId, destination, interaction_method: method, modality: pickerModality,
    });
    // Cloud Web opens Pricing in a new tab from the link itself.
    if (cloudWeb) report('landing_pricing');
    else routeUpgradeClick(event, yearEndSource, clickedId, { context: { studioId: 'model_picker', modality: pickerModality }, report });
    close();
    window.setTimeout(() => setCampaignEntryId(newCampaignEntryId()), 0);
  };
  const yearEndFooter = campaign && !isUltraPlanUser ? (
    <footer className="om-picker-footer om-picker-yearend-footer">
      {modelMenuOpen && <YearEndExposure exposureKey={yearEndExposureKey(yearEnd, `footer|${campaignEntryId}`)} report={() => {
        reportYearEndView('creative_studio', 'model_picker', 'upgrade', { ...yearEnd, hook_id: 'header_pricing', entry_id: campaignEntryId, modality: pickerModality });
        reportYearEndViewV2('media_picker_footer', 'studio', campaignEntryId);
      }} />}
      <a
        className="om-picker-yearend-link"
        href={yearEndPricingHref}
        {...(cloudWeb ? { target: '_blank', rel: 'noopener noreferrer' } : pricingLinkTargetProps())}
        onClick={openYearEndPricing}
        onAuxClick={event => { if (event.button === 1) openYearEndPricing(event); }}
      >
        <RiFlashlightFill size={11} />
        <span className="om-picker-yearend-copy">{t('Year-End: 10 flagships up to 365d unlimited · Up to 60% off')}</span>
        <span className="om-picker-yearend-cta">{t('Upgrade')}</span>
      </a>
    </footer>
  ) : null;
  const visibleModels = modelMenuOpen && needle
    ? rankSearchResults(providerModels, needle, model => ({ id: model.modelId, title: label(model), aliases: [model.id, model.provider] })).map(r => r.item)
    : providerModels;

  const renderModelListBody = () => (
    <div>
      <div className="om-sa-model-col">
        {providerModels.length > 0 && <ModelPickerSearch ariaLabel={t('Search models')} value={query} onChange={setQuery} />}
        <div className="om-sa-model-list om-picker-list" role="listbox" aria-label={t('Generation model')}>
          {visibleModels.length === 0 && <p className="om-muted om-picker-empty">{t('No matching models')}</p>}
          {visibleModels.map(model => {
            const chosen = model.id === selected?.id;
            const badge = model.modality === 'image' && isOpenDesignProvider(model.provider) && signedInAccount ? undefined : imageModelBadge(model);
            const tierState = modelTierState(model);
            const rowBadge = tierState.locked
              ? <ModelPickerTierTag tone="locked" tier={tierState.kind === 'plus' ? 'plus' : undefined} label={tierState.label} testId={`picker-option-lock-${tierState.kind}`} className="om-picker-lock-badge" />
              : null;
            return (
              <ModelPickerRow
                key={model.id}
                avatar={<ModelAvatar name={label(model)} modelId={model.modelId} provider={{ id: model.provider, custom: model.source === 'custom' }} preferMark />}
                label={label(model)}
                active={chosen && !tierState.locked}
                locked={tierState.locked}
                mainClassName="om-picker-option"
                trailing={hasGrantBadge(model, tierState) ? <GrantBadge /> : rowBadge || (badge ? <span className="om-image-menu-badge" data-tone={badge === 'New' ? 'new' : 'top'}>{t(badge)}</span> : undefined)}
                onSelect={() => {
                  close();
                  if (tierState.locked && onLockedModelClick) {
                    onLockedModelClick(model);
                    return;
                  }
                  if (tierState.locked && (tierState.kind === 'plus' || tierState.kind === 'upgrade')) {
                    const entryId = tierEntryId;
                    if (cloudWeb) markExternalCheckoutPending('studio_generate', entryId, pickerAttribution);
                    else markTierCheckoutReturn(entryId);
                    window.setTimeout(() => setTierEntryId(newCampaignEntryId()), 0);
                    const targetTier = tierState.kind === 'plus' ? 'plus' : undefined;
                    reportYearEndClickV2('media_picker_locked', 'studio', entryId);
                    const reportTierClick = (destination: 'amr_plans' | 'landing_pricing') => reportYearEndClick('creative_studio', 'model_picker', 'open_upgrade', {
                      ...yearEnd, plan_tier_target: targetTier, hook_id: 'studio_generate', entry_id: entryId, destination,
                      ...(model.modality === 'image' || model.modality === 'video' || model.modality === 'audio' ? { modality: model.modality } : {}),
                    });
                    const fallbackUrl = campaignPricingUrl(locale, 'opengame_studio_free_gate', entryId, { studioId: 'model_picker', modality: model.modality });
                    void openPlansDialogWith({ hookId: 'studio_generate', entryId, studioId: 'model_picker', modality: model.modality }).then(() => reportTierClick('amr_plans'), () => {
                      reportTierClick('landing_pricing');
                      if (pricingLinkTargetProps().target) {
                        void openExternalUrl(fallbackUrl);
                      } else {
                        window.location.assign(publicUrl(fallbackUrl));
                      }
                    });
                    return;
                  }
                  if (!chosen) onChoose(model.id);
                }}
              />
            );
          })}
        </div>
      </div>
      {/* Only rows this picker routes itself; a parent's onLockedModelClick opens its own gate with its own entry. */}
      {modelMenuOpen && !onLockedModelClick && visibleModels.some(model => modelTierState(model).locked) && <YearEndExposure exposureKey={yearEndExposureKey(yearEnd, `tier_badge|${tierEntryId}`)} report={() => {
        reportYearEndView('creative_studio', 'model_picker', 'tier_badge', { ...yearEnd, hook_id: 'studio_generate', entry_id: tierEntryId, modality: pickerModality });
        reportYearEndViewV2('media_picker_locked', 'studio', tierEntryId);
      }} />}
      {campaign && !isUltraPlanUser && (
        <ModelPickerYearEndBar
          open={modelMenuOpen}
          surface="media"
          modality={pickerModality}
          account={account}
          fallbackPlan={accountProviderPlan}
          onClose={close}
        />
      )}
    </div>
  );

  const modelPicker = <Popover side={popoverSide} align="start" open={open === 'model'} onOpenChange={openChange('model')}
    aria-label={t('Generation model')} tooltip={selected ? label(selected) : undefined} className={popupClass} renderPanel={menuPanel}
    trigger={trigger(t('Generation model'), selected ? <>
      <span className={monochrome ? 'om-mono-avatar' : 'contents'}>
        <ModelAvatar name={label(selected)} modelId={selected.modelId} provider={{ id: selected.provider, custom: selected.source === 'custom' }} />
      </span>
      <span className="om-picker-trigger-label">{label(selected)}</span>{accountBadge}
    </> : <span className="om-picker-trigger-label" data-placeholder>{t('Choose model')}</span>, accountLabel, 'model')}>
    {renderModelListBody()}
  </Popover>;

  if (isVideoHero) {
    const heroModelTrigger = <Button variant="plain" className="om-picker-trigger" disabled={disabled}
      aria-label={t('Generation model')} aria-description={accountLabel}>
      {selected ? <>
        <span className="om-mono-avatar">
          <ModelAvatar name={label(selected)} modelId={selected.modelId} provider={{ id: selected.provider, custom: selected.source === 'custom' }} />
        </span>
        <span className="om-hero-row-copy" data-eyebrow={t('Model')}>
          <span className="om-hero-row-main">
            <span className="om-picker-trigger-label">{label(selected)}</span>
            {accountBadge}
          </span>
        </span>
      </> : <span className="om-picker-trigger-label" data-placeholder>{t('Choose model')}</span>}
      <RiArrowRightSLine size={15} />
    </Button>;

    const heroProviderTrigger = currentProvider && <Button variant="plain" className="om-picker-trigger om-hero-provider-trigger" disabled={disabled}
      aria-label={t('Provider')} aria-description={signInStatus}>
      <span className="om-mono-avatar">
        <ProviderAvatar name={providerName(currentProvider)} provider={{ id: currentProvider, custom: selected?.source === 'custom' }} />
      </span>
      <span className="om-hero-row-copy" data-eyebrow={t('Provider')}>
        <span className="om-hero-row-main">
          <span className="om-picker-trigger-label" data-placeholder={!currentReady || undefined}>{providerName(currentProvider)}</span>
          {currentReady && <span className="om-hero-ready-dot" aria-hidden="true" />}
          {signInStatus && <span className="om-badge">{signInStatus}</span>}
        </span>
      </span>
      <RiArrowRightSLine size={14} />
    </Button>;

    const heroVisual = videoHeroVisual(selected);
    return <div className="om-hero-model-wrap" data-account-guide={accountLabel ? true : undefined}>
      <div className="om-hero-model-card">
        <div className="om-hero-model-stage" aria-hidden="true">
          <HeroStageMedia visual={heroVisual} active={active} />
          <div className="om-hero-model-scrim" />
          <div className="om-hero-model-caption">
            <div className="om-hero-model-headline">
              {runnableModels && selectedTierState.locked ? <RiLockLine size={13} /> : <span className="om-hero-model-dot" />}
              <span className="om-hero-model-title">{selected ? label(selected) : t('Choose model')}</span>
            </div>
          </div>
          <div className="om-hero-model-glow" />
        </div>
        <div className="om-hero-model-controls">
          <Popover side="right" align="start" open={open === 'model'} onOpenChange={openChange('model')}
            aria-label={t('Generation model')} tooltip={selected ? label(selected) : undefined} className={popupClass} renderPanel={menuPanel}
            trigger={heroModelTrigger}>
            {renderModelListBody()}
          </Popover>
          {!hideProvider && currentProvider && heroProviderTrigger && (
            <div className="om-hero-provider-row">
              <Popover side="right" align="start" open={open === 'provider'} onOpenChange={openChange('provider')}
                aria-label={t('Provider')} tooltip={providerName(currentProvider)} className={popupClass} renderPanel={menuPanel}
                trigger={heroProviderTrigger}>
                {providerIds.length > 5 && search(t('Filter providers…'), t('Filter providers'))}
                <div className="om-picker-list" role="listbox" aria-label={t('Provider')}>
                  {visibleProviders.length === 0 && <p className="om-muted om-picker-empty">{t('No matching providers')}</p>}
                  {visibleProviders.map(id => {
                    const providerState = providers.find(item => item.id === id);
                    const ready = providerReady(providers, id), chosen = id === currentProvider;
                    const unavailableReason = id === 'account'
                      ? 'Sign-in required'
                      : providerState?.credentialSource === 'environment'
                        ? 'Unavailable'
                        : 'API key required';
                    return <div key={id} className="om-picker-provider-row" data-ready={ready || undefined}>
                      <Button variant="plain" role="option" aria-selected={chosen} disabled={!ready && !(accountPrompt && isOpenDesignProvider(id))} className="om-nav-item om-picker-option"
                        onClick={() => { close(); chooseProvider(id); }}>
                        <ProviderAvatar name={providerName(id)} provider={{ id, custom: models.some(model => model.provider === id && model.source === 'custom') }} />
                        <span className="om-picker-option-copy">
                          <strong>{providerName(id)}</strong>
                          {!ready && <small>{t(unavailableReason)}</small>}
                        </span>
                        {chosen && <RiCheckLine size={15} />}
                      </Button>
                      {!ready && onConfigureProvider && <Button variant="plain" className="om-picker-setup" onClick={() => { close(); onConfigureProvider(id); }}>
                        {t(id === 'account' ? 'Sign in' : providerState?.credentialSource === 'environment' ? 'Model settings' : 'Setup')}
                      </Button>}
                    </div>;
                  })}
                </div>
                {footer}
              </Popover>
            </div>
          )}
        </div>
      </div>
      {providerNotice}
    </div>;
  }

  if (isDock && imageDock) {
    const modality = (selected ?? models[0])?.modality ?? 'image';
    const tierFor = (model: Model) => imageDock.preview ? undefined : modelTierState(model);
    // Automatic selection must not silently change the active provider or bypass its plan gate.
    const automatic = providerModels.find(model => model.id === imageDock.automatic?.id && !tierFor(model)?.locked);
    const autoSelected = Boolean(automatic && imageDock.autoSelected);
    const setMenuOpen = (next: boolean) => {
      if (next) close();
      imageDock.onOpenChange(next);
      if (!next) setQuery('');
    };
    return <div className="om-dock-model-pickers om-sa-design-footer-controls" data-account-guide={accountLabel ? true : undefined}>
      <MediaModelPopover
        open={imageDock.open}
        onOpenChange={setMenuOpen}
        title={t(modality === 'audio' ? 'Audio models' : modality === 'video' ? 'Video model' : 'Image model')}
        modality={modality}
        list={visibleModels}
        providers={providers}
        defaultRouteModel={automatic}
        selectedModel={autoSelected ? undefined : selected}
        imageSettings={imageDock}
        disabled={disabled}
        dock={{
          total: providerModels.length,
          label: imageDock.preview ? model => model.label : label,
          filtering: Boolean(needle),
          search: !imageDock.compact && providerModels.length > 6 && search(t('Search models…'), t('Search models')),
          badge: (!imageDock.preview || hasGrantBadge(selected, selectedTierState)) && accountBadge,
          description: imageDock.preview ? undefined : accountLabel,
          tier: model => {
            const tier = tierFor(model);
            return { locked: Boolean(tier?.locked), badge: hasGrantBadge(model, tier) ? <GrantBadge /> : tier && renderTierBadge(tier, 'picker-option') };
          },
        }}
        onSelect={(id, model) => {
          if (model && tierFor(model)?.locked && onLockedModelClick) {
            setMenuOpen(false);
            onLockedModelClick(model);
            return;
          }
          setQuery('');
          if (id !== (autoSelected ? 'auto' : selected?.id)) onChoose(id);
        }}
        onOpenModelSettings={imageDock.preview ? undefined : onManageProviders}
      />
      {!imageDock.preview && !hideProvider && providerPicker}
    </div>;
  }

  if (isDock) {
    return <div className="om-dock-model-pickers" data-account-guide={accountLabel ? true : undefined}>
      {modelPicker}
      {!hideProvider && providerPicker}
    </div>;
  }

  return <div className="om-generation-pickers" data-paired={!hideProvider || undefined} data-account-guide={accountLabel ? true : undefined}>
    {!hideProvider && <div className="om-generation-picker">{providerHeading ?? <span className="om-eyebrow">{t('Provider')}</span>}{providerPicker}</div>}
    {providerNotice}
    <div className="om-generation-picker">{modelHeading}{modelPicker}</div>
  </div>;
}

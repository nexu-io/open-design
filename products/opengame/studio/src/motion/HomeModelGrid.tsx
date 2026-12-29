import { Button } from 'open-design-ui/button';
import { useCallback, useEffect, useRef, useState, type MouseEvent } from 'react';
import { isModelRunnableOnProvider, type Model } from '../../../shared/gateway';
import { openDesignModels } from '../../../shared/opendesign-models';
import { currentProductId } from '../../../shared/product-identity';
import { useI18n, type Translate } from '../i18n/I18n';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { useAccountSummary, type CloudAccountSummary } from './AccountSettings';
import { resolveWorkspaceBillingNotice } from './monetization/monetizationGateBus';
import { ModelAvatar } from './settingsPrimitives';
import { mediaEditorDestination, modelDestination, type StudioDestination } from './creativeStudios';
import { useMediaCatalog } from './useMediaCatalog';
import { modelFamilyLabel, providerReady } from './imageMenuModels';
import { modelFields, send } from './reporting';
import {
  COUNTDOWN_CYCLE_ANCHOR_AT,
  YEAR_END_CAMPAIGN,
  campaignPricingUrl,
  newCampaignEntryId,
  pricingLinkTargetProps,
  readRollingCountdown,
  readYearEndCountdown,
  yearEndHeroActive,
} from './campaignAttribution';
import { useCheckoutReturnRefresh } from './entitlementAttribution';
import { trackMotion } from './tracking';
import { trackV2ElementClicked, trackV2ElementViewed } from './trackingV2';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import { routeUpgradeClick, type UpgradeDestination } from './upgradeRouting';
import {
  isExploreSectionActive,
  type ExploreModelGridItem,
  type ExplorePageContent,
  type ExplorePromoCardConfig,
} from './explorePageClient';

/**
 * Six OpenDesign Cloud media models, in grid order. Each line comes from the Cloud catalogue's own description, so a
 * tile never promises more than the model does; a badge only states a fact (a new model, its top resolution).
 */
const GRID_MODELS: { modelId: string; medium: 'image' | 'video'; label?: string; note: string; badge?: { label: string; tone: 'new' | 'spec' } }[] = [
  { modelId: 'magi-2', medium: 'video', note: 'Native 1080p video with references', badge: { label: 'New', tone: 'new' } },
  { modelId: 'doubao-seedance-2-5-260628', medium: 'video', note: 'Up to 1080p video, 4–30s', badge: { label: '1080P', tone: 'spec' } },
  { modelId: 'gpt-image-2.6-sunburst', medium: 'image', note: 'High-fidelity images, up to 16 references' },
  { modelId: 'doubao-seedance-2-5-flash-261115', medium: 'video', note: 'Fast, budget-friendly 720p video' },
  { modelId: 'seedream-5.5', medium: 'image', note: 'Latest Seedream, low-cost 1K/2K images' },
  // Offline fallback label used only before the live catalogue loads.
  { modelId: 'nano-banana-2', medium: 'image', label: 'Nano Banana 2', note: 'High-detail 1K/2K images and edits, up to 5 references' },
];

const officialLabel = (entry: { modelId: string; label?: string }) => entry.label ?? openDesignModels.find(model => model.modelId === entry.modelId)?.label ?? entry.modelId;

/** The account-billed catalogue entry for a Cloud model, else the same model served by an OpenDesign API key. */
function cloudModel(models: readonly Model[] | undefined, modelId: string) {
  return models?.find(model => model.provider === 'account' && model.modelId === modelId)
    ?? models?.find(model => model.provider === 'opendesign' && model.modelId === modelId);
}

function resolveYearEndGridCopy(t: Translate) {
  const isOpenGame = currentProductId() === 'opengame';
  return {
    sectionLabel: t('Up to 60% Off'),
    titleLead: 'YEAR-END',
    titleHighlight: 'UP TO 60% OFF',
    headline: isOpenGame
      ? t('8 flagships unlimited up to 365 days for game art, trailers & code')
      : t('Unlimited GPT Image 2.0, Nano Banana 2 & Seedream 5.5'),
    primaryCta: t('Claim Up to 60% Off'),
  };
}

/** Compact Year-End campaign card beside the model tiles, with its own entry id. */
function CampaignCard({ active, promoConfig, onExpire, onMarkCheckoutReturn }: {
  active: boolean;
  promoConfig?: ExplorePromoCardConfig;
  onExpire: () => void;
  onMarkCheckoutReturn?: (entryId: string) => void;
}) {
  const { t, locale } = useI18n();
  const cloud = useCloudDisklessMode();
  const baseCopy = resolveYearEndGridCopy(t);
  const yearEndCopy = promoConfig
    ? {
      sectionLabel: promoConfig.sectionLabel || baseCopy.sectionLabel,
      titleLead: promoConfig.titleLead || baseCopy.titleLead,
      titleHighlight: promoConfig.titleHighlight || baseCopy.titleHighlight,
      headline: promoConfig.headline || baseCopy.headline,
      primaryCta: promoConfig.primaryCta || baseCopy.primaryCta,
    }
    : baseCopy;
  const campaignId = promoConfig?.campaignId || YEAR_END_CAMPAIGN;
  const trackedCampaignId =
    campaignId === 'black_friday_2026' || campaignId === YEAR_END_CAMPAIGN ? campaignId : undefined;
  const startsAtMs = promoConfig?.startsAt && Number.isFinite(Date.parse(promoConfig.startsAt))
    ? Date.parse(promoConfig.startsAt)
    : undefined;
  const endsAtMs = promoConfig?.endsAt && Number.isFinite(Date.parse(promoConfig.endsAt))
    ? Date.parse(promoConfig.endsAt)
    : undefined;
  const hasCountdown = promoConfig ? endsAtMs !== undefined : true;
  const [time, setTime] = useState(() =>
    endsAtMs !== undefined
      ? readRollingCountdown(endsAtMs, Date.now(), startsAtMs ?? COUNTDOWN_CYCLE_ANCHOR_AT)
      : readYearEndCountdown(),
  );
  const [entryId, setEntryId] = useState(newCampaignEntryId);
  const viewReportedRef = useRef(false);
  // The route viewport owns the listener so it outlives Explore; the local one is only a fallback when rendered alone.
  const localMarkCheckoutReturn = useCheckoutReturnRefresh('explore', 'explore_bf_grid', undefined, { enabled: !onMarkCheckoutReturn });
  const markCheckoutReturn = onMarkCheckoutReturn ?? localMarkCheckoutReturn;
  useEffect(() => {
    if (!active || viewReportedRef.current) return;
    viewReportedRef.current = true;
    trackV2ElementViewed({
      page: 'explore',
      area: 'card',
      element: 'banner',
      hook_id: 'campaign_cta',
      entry_id: entryId,
    });
  }, [active, entryId]);
  const onExpireRef = useRef(onExpire);
  onExpireRef.current = onExpire;
  useEffect(() => {
    if (!active || !hasCountdown) return;
    let fired = false;
    let timer = 0;
    const tick = () => {
      const expired = endsAtMs !== undefined ? Date.now() >= endsAtMs : !yearEndHeroActive();
      if (expired) {
        if (timer) {
          window.clearInterval(timer);
          timer = 0;
        }
        if (!fired) {
          fired = true;
          onExpireRef.current();
        }
        return;
      }
      setTime(
        endsAtMs !== undefined
          ? readRollingCountdown(endsAtMs, Date.now(), startsAtMs ?? COUNTDOWN_CYCLE_ANCHOR_AT)
          : readYearEndCountdown(),
      );
    };
    timer = window.setInterval(tick, 1000);
    tick();
    return () => {
      if (timer) window.clearInterval(timer);
    };
  }, [active, startsAtMs, endsAtMs, hasCountdown]);
  const pricingContext = trackedCampaignId
    ? { campaign: true, campaignId: trackedCampaignId }
    : { campaign: false };
  const claim = (event: MouseEvent<HTMLAnchorElement>) => {
    const clickedId = entryId;
    markCheckoutReturn(clickedId);
    const interactionMethod = event.detail === 0 ? 'keyboard' as const : 'pointer' as const;
    trackV2ElementClicked({
      page: 'explore',
      area: 'card',
      element: 'cta_primary',
      hook_id: 'campaign_cta',
      entry_id: clickedId,
    });
    event.currentTarget.href = campaignPricingUrl(locale, 'opengame_explore_bf_grid', clickedId, {
      ...pricingContext,
      persistAuthContext: true,
    });
    const report = (destination: UpgradeDestination) => void trackMotion('ui_click', {
      page_name: 'explore', area: 'campaign_banner', element: 'claim_offer', hook_id: 'explore_bf_grid',
      ...(trackedCampaignId ? { campaign_id: trackedCampaignId } : {}),
      entry_id: clickedId, destination, interaction_method: interactionMethod,
    });
    if (cloud) report('landing_pricing');
    else routeUpgradeClick(event, 'opengame_explore_bf_grid', clickedId, { report });
    window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
  };
  return (
    <div className="om-home-card om-home-grid-campaign" data-campaign-theme="year-end" data-prism-scope="promoCard" role="group" aria-label={yearEndCopy.sectionLabel}>
      {hasCountdown && (
        <time className="om-home-grid-countdown" dateTime={time.datetime}>
          <span><b>{time.hours}</b>h</span><span><b>{time.minutes}</b>m</span><span><b>{time.seconds}</b>s</span>
        </time>
      )}
      <strong className="om-home-grid-campaign-title" lang="en">
        <span data-prism-field="titleLead">{yearEndCopy.titleLead}</span><span className="om-home-grid-campaign-title-accent" data-prism-field="titleHighlight">{yearEndCopy.titleHighlight}</span>
      </strong>
      <p data-prism-field="headline">{yearEndCopy.headline}</p>
      <a className="om-home-grid-campaign-cta" data-prism-field="primaryCta" href={campaignPricingUrl(locale, 'opengame_explore_bf_grid', entryId, pricingContext)} {...pricingLinkTargetProps()}
        onClick={claim} onAuxClick={event => { if (event.button === 1) claim(event); }}>{yearEndCopy.primaryCta}</a>
    </div>
  );
}

/**
 * Each featured model opens its compatible editor. The account variant takes precedence when runnable.
 */
export function HomeModelGrid({ active, showCampaign, yearEnd = true, exploreConfig, onExpireCampaign, onMarkCheckoutReturn, onNavigate }: {
  active: boolean;
  showCampaign: boolean;
  yearEnd?: boolean;
  exploreConfig?: ExplorePageContent | null;
  onExpireCampaign: () => void;
  onMarkCheckoutReturn?: (entryId: string) => void;
  onNavigate: (target: StudioDestination) => void;
}) {
  const { t } = useI18n();
  const { account } = useAccountSummary({ eager: false });
  const isTeamNonOwner = resolveWorkspaceBillingNotice(account as CloudAccountSummary | null).isTeamNonOwner;
  // Resolve a restored sign-in's plan first, so the grid picks account models (billed to credits), not an API key.
  const { catalog } = useMediaCatalog(active, true);
  const availableModels = catalog?.models.filter(model => {
    if (!isModelRunnableOnProvider(model, catalog.status.providers)) return false;
    const capability = catalog.status.capabilities.find(item => item.modality === model.modality);
    return !capability || (capability.available && capability.modelIds.includes(model.id));
  });
  const prismLoaded = exploreConfig !== null && exploreConfig !== undefined;
  const promoConfig = prismLoaded ? exploreConfig.promoCard : undefined;
  const [scheduleTick, setScheduleTick] = useState(0);
  useEffect(() => {
    if (!prismLoaded || !promoConfig || promoConfig.enabled === false) return;
    const now = Date.now();
    const boundaries = [promoConfig.startsAt, promoConfig.endsAt]
      .map(value => (value ? Date.parse(value) : Number.NaN))
      .filter(ts => Number.isFinite(ts) && ts > now)
      .sort((a, b) => a - b);
    if (boundaries.length === 0) return;
    const delay = Math.min(Math.max(1, boundaries[0] - now), 2_147_483_647);
    const timer = window.setTimeout(() => setScheduleTick(prev => prev + 1), delay);
    return () => window.clearTimeout(timer);
  }, [prismLoaded, promoConfig, scheduleTick]);
  const showYearEndCard = !isTeamNonOwner && (prismLoaded
    ? isExploreSectionActive(promoConfig)
    : (showCampaign && yearEnd));
  const gridItems: readonly (ExploreModelGridItem & { prelocalized?: boolean })[] = prismLoaded
    ? (exploreConfig.modelGrid?.items ?? []).map(item => ({ ...item, prelocalized: true }))
    : GRID_MODELS;
  const gridSectionLabel = (prismLoaded ? exploreConfig.modelGrid?.sectionLabel : undefined) || t('Generate with a model');
  const handleExpireCampaign = useCallback(() => {
    if (prismLoaded) {
      setScheduleTick(prev => prev + 1);
      return;
    }
    onExpireCampaign();
  }, [onExpireCampaign, prismLoaded]);
  if (!showYearEndCard && gridItems.length === 0) return null;
  // Every visitor sees all six tiles (guests, accounts without Cloud media, a catalogue that failed to load): the
  // catalogue only decides where a click lands. A served runnable model opens with that exact entry picked. Otherwise
  // the tile pins the Cloud model only where the editor can resolve it: a signed-out picker previews the built-in
  // Cloud placeholders (with its own sign-in prompt). A model it cannot resolve opens the same editor unpinned, so
  // the editor picks its default model instead of showing nothing selected.
  const open = (entry: typeof GRID_MODELS[number], position: number) => {
    const scene = `text-to-${entry.medium}` as const;
    const served = cloudModel(availableModels, entry.modelId);
    // Only a loaded catalogue says the account is signed out; while it loads (or failed) the tile does not pin.
    const previewable = Boolean(catalog) && !providerReady([...(catalog?.status.providers ?? [])], 'account')
      && openDesignModels.some(model => model.modelId === entry.modelId && model.placeholder !== false);
    let target: StudioDestination | undefined;
    if (served) { try { target = modelDestination(served); } catch { /* fall through to the editor scene */ } }
    target ??= mediaEditorDestination(scene, served?.id ?? (previewable ? `account:${entry.modelId}` : null));
    const modelId = served?.id ?? `account:${entry.modelId}`;
    trackV2ElementClicked({
      page: 'explore',
      area: 'home_model_rail',
      element: 'open',
      position,
      option_value: sanitizeSnakeEnum(served?.modelId || entry.modelId),
      nav_target: 'studio',
    });
    send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'select_model', nav_target: 'media-editor',
      medium: entry.medium, position, ...modelFields(modelId) });
    onNavigate(target);
  };
  return (
    <section className="om-home-model-grid" data-campaign={showYearEndCard || undefined} data-tiles={gridItems.length > 0 || undefined}
      aria-label={gridSectionLabel}>
      {showYearEndCard && <CampaignCard active={active} promoConfig={promoConfig} onExpire={handleExpireCampaign} onMarkCheckoutReturn={onMarkCheckoutReturn} />}
      {gridItems.length > 0 && (
        <div className="om-home-model-grid-tiles">
          {gridItems.map((entry, index) => {
            const served = cloudModel(availableModels, entry.modelId);
            const label = served ? modelFamilyLabel(served) : officialLabel(entry);
            const noteText = entry.prelocalized ? entry.note : t(entry.note);
            const badgeText = entry.badge
              ? (entry.prelocalized ? entry.badge.label : (entry.badge.tone === 'new' ? t(entry.badge.label) : entry.badge.label))
              : null;
            return (
              <Button key={entry.modelId} variant="plain" type="button" className="om-home-model-tile" data-model={entry.modelId}
                onClick={() => open(entry, index + 1)}>
                <span className="om-home-model-tile-head">
                  <ModelAvatar name={label} modelId={entry.modelId} provider={{ id: served?.provider ?? 'account', custom: false }} />
                  {entry.badge && badgeText && (
                    <em className="om-home-model-tile-badge" data-tone={entry.badge.tone} data-prism-field="badge.label">
                      {badgeText}
                    </em>
                  )}
                </span>
                <span className="om-home-model-tile-body">
                  <span className="om-home-model-tile-name">
                    <strong>{label}</strong>
                  </span>
                  <span className="om-home-model-tile-note" data-prism-field="note" title={noteText}>{noteText}</span>
                </span>
              </Button>
            );
          })}
        </div>
      )}
    </section>
  );
}

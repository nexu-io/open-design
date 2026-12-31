import { nanoBananaHubNotice } from './nanoBananaHubNotice';
import type { useMediaCatalog } from './useMediaCatalog';
import './sceneDiscovery.css';
import './studioCommunityShowcase.css';
import { Button, buttonBase, buttonSizes } from 'open-design-ui/button';
import { useEffect, useMemo, useRef, useState, type MouseEvent } from 'react';
import { useI18n } from '../i18n/I18n';
import { ensureLocaleNamespaces } from '../i18n/messages';
import { findMediaStudio } from '../../../shared/studio-catalog';
import { clearStudioRemixParams } from './studioUrlPrefill';
import { useAccountSummary } from './AccountSettings';
import { campaignPricingHref, campaignPricingUrl, newCampaignEntryId, pricingLinkTargetProps, useBlackFridayActive } from './campaignAttribution';
import { studioDestination } from './creativeStudios';
import { useCheckoutReturnRefresh } from './entitlementAttribution';
import { markExternalCheckoutPending, openEntitlementModal, useCloudWebMode } from './entitlementModalBus';
import { resolveWorkspaceBillingNotice } from './monetization/monetizationGateBus';
import { reportHubCardImpression, reportHubClick, reportHubPromoPillViewV2 } from './exploreTracking';
import { yearEndFields } from './yearEndTracking';
import { isUltraPlanTier } from './yearEndFlagships';
type NanoCatalogData = typeof import('./model-hubs/nano-banana-3/catalog.json');
type NanoCatalogImporter = () => Promise<NanoCatalogData | { default: NanoCatalogData }>;
const defaultNanoCatalogImporter: NanoCatalogImporter = () => import('./model-hubs/nano-banana-3/catalog.json');
let nanoCatalogImporter: NanoCatalogImporter = defaultNanoCatalogImporter;
let resolvedNanoCatalog: NanoCatalogData | null = null;
let nanoCatalogPromise: Promise<NanoCatalogData> | null = null;

export function loadNanoCatalog(): Promise<NanoCatalogData> {
  if (resolvedNanoCatalog) return Promise.resolve(resolvedNanoCatalog);
  if (!nanoCatalogPromise) {
    nanoCatalogPromise = nanoCatalogImporter().then(
      mod => {
        const data = ('default' in mod ? (mod as { default: NanoCatalogData }).default : mod) as NanoCatalogData;
        resolvedNanoCatalog = data;
        return data;
      },
      error => {
        nanoCatalogPromise = null;
        throw error;
      },
    );
  }
  return nanoCatalogPromise;
}

/** Test hook: reset cached Nano Banana 3 catalog state and optionally override its dynamic importer. */
export function resetNanoCatalogForTest(importer?: NanoCatalogImporter): void {
  resolvedNanoCatalog = null;
  nanoCatalogPromise = null;
  nanoCatalogImporter = importer ?? defaultNanoCatalogImporter;
}
import {
  isMediaShowcaseHubId,
  mediaShowcaseHubsForModality,
  type MediaShowcaseHubId,
  type MediaShowcaseHubTarget,
  type MediaShowcaseModality,
} from './mediaHubTargets';
import { findModelHub, type ModelHub } from './modelHubs';
import { aspectRatioLabel } from './showcaseAspectRatio';
import { ModelShowcaseGallery, type ShowcaseCaseEntry, type ShowcaseRemixMeta } from './ModelShowcaseGallery';
import { send, slugField } from './reporting';
import { ModelAvatar } from './settingsPrimitives';
import { isSeedance26, useSeedanceImpression } from './seedanceTracking';
import { isDesktopApp } from '../utils/platformHost';
import { routeUpgradeClick } from './upgradeRouting';
import { RiApps2Line, RiArrowRightUpLine } from 'open-design-ui/icons';

const seedance26Landing: Readonly<Record<string, string>> = {
  en: 'https://open-design.ai/tools/seedance-2-6-video-generator/',
  'zh-CN': 'https://open-design.ai/zh/tools/seedance-2-6-video-generator/',
};

const seenCommunityImpressions = new Map<string, Set<string>>();
/** Test hook: clear session-scoped Community showcase card impression deduplication. */
export function resetStudioCommunityImpressions() {
  seenCommunityImpressions.clear();
}

const cinemaTextToVideo = studioDestination(findMediaStudio('cinema')!, 'text-to-video');

function parseVideoRatio(ratio: string): number {
  const [w, h] = ratio.split('/').map(Number);
  if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) return 16 / 9;
  return Math.max(0.56, Math.min(2.35, w / h));
}

/** Weighted model sequence for Video Community "All" so top rows open with flagship cinema VFX before weaving in 3D/code showcases. */
const VIDEO_ALL_SEQUENCE: readonly MediaShowcaseHubId[] = [
  'happywan', 'seedance-2-5', 'seedance-2-6', 'happywan', 'seedance-2-5', 'seedance-2-6', 'gemini-4',
];

function hubShowcaseEntries(
  hub: ModelHub,
  target: MediaShowcaseHubTarget,
  isZh: boolean,
  nanoCatalog: NanoCatalogData | null,
): ShowcaseCaseEntry[] {
  if (hub.id === 'nano-banana-3' && hub.primaryDestination) {
    if (!nanoCatalog) return [];
    const destination = hub.primaryDestination;
    const categories = new Map(nanoCatalog.aestheticCategories.map(category => [category.id, category.en]));
    return nanoCatalog.aestheticTemplates.map(item => ({
      id: item.id, title: isZh ? item.titleZh : item.titleEn, tag: item.category,
      categoryLabel: categories.get(item.category),
      poster: item.imageUrl, aspectRatio: item.aspectRatio, prompt: item.prompt, destination,
      sourceModelLabel: hub.latestModel, sourceHubId: target.id,
    }));
  }
  if (hub.cases?.length) {
    return hub.cases.map(item => ({
      ...item,
      sourceModelLabel: hub.latestModel,
      sourceHubId: target.id,
    }));
  }
  if (!hub.videos.length) return [];
  return hub.videos.map(video => ({
      id: `${hub.id}-${video.id}`,
      title: video.title,
      tag: video.category,
      poster: video.poster,
      video: video.video,
      videoHd: video.source,
      author: video.author,
      sourceUrl: video.post,
      aspectRatio: parseVideoRatio(video.ratio),
      durationSec: video.duration,
      prompt: isZh ? (video.notes || video.notesEn || video.title) : (video.notesEn || video.notes || video.title),
      destination: cinemaTextToVideo,
      sourceModelLabel: hub.latestModel,
      sourceHubId: target.id,
    }));
}

export interface StudioCommunityShowcaseProps {
  modality: MediaShowcaseModality;
  selectedHubId: MediaShowcaseHubId | null;
  catalog?: ReturnType<typeof useMediaCatalog>['catalog'] | null;
  visible?: boolean;
  onSelectHub: (hubId: MediaShowcaseHubId | null) => void;
  onRemix: (item: ShowcaseCaseEntry, promptText: string, sourceHubId: MediaShowcaseHubId | null, aspectLabel: string, meta?: ShowcaseRemixMeta) => void;
  onToast?: (message: string, tone: 'info' | 'error') => void;
}

function interleaveCaseLists(
  entriesByHub: readonly { id: MediaShowcaseHubId; items: readonly ShowcaseCaseEntry[] }[],
  sequence?: readonly MediaShowcaseHubId[],
): ShowcaseCaseEntry[] {
  if (!sequence?.length) {
    const maxLength = Math.max(0, ...entriesByHub.map(entry => entry.items.length));
    const combined: ShowcaseCaseEntry[] = [];
    for (let index = 0; index < maxLength; index++) {
      for (const entry of entriesByHub) {
        if (index < entry.items.length) combined.push(entry.items[index]);
      }
    }
    return combined;
  }
  const queues = new Map(entriesByHub.map(entry => [entry.id, [...entry.items]]));
  const combined: ShowcaseCaseEntry[] = [];
  let progressed = true;
  while (progressed) {
    progressed = false;
    for (const hubId of sequence) {
      const next = queues.get(hubId)?.shift();
      if (next) {
        combined.push(next);
        progressed = true;
      }
    }
  }
  for (const entry of entriesByHub) {
    const remaining = queues.get(entry.id);
    if (remaining?.length) combined.push(...remaining);
  }
  return combined;
}

/**
 * In-studio model showcase browser rendered under the Community tab for Image
 * and Video generators, paired directly with the live floating dock / sidebar.
 */
export function StudioCommunityShowcase({
  modality,
  selectedHubId,
  catalog,
  visible = true,
  onSelectHub,
  onRemix,
  onToast,
}: StudioCommunityShowcaseProps) {
  const { t, locale } = useI18n();
  const cloudWeb = useCloudWebMode();
  const bfActive = useBlackFridayActive();
  const [entryId, setEntryId] = useState(newCampaignEntryId);
  const account = useAccountSummary();
  const signedIn = account.account?.state === 'signed-in';
  const refreshAccount = account.refresh;
  const accountKnown = account.account !== null || account.error;
  const markBfPillCheckoutReturn = useCheckoutReturnRefresh('model_hub', 'model_hub_bf_pill');
  const bfPillReportedRef = useRef<string | null>(null);
  const bfPillImpressionEntryRef = useRef<{ hubId: string; entryId: string } | null>(null);

  useEffect(() => {
    if (locale) void ensureLocaleNamespaces(locale, ['model-hub']);
  }, [locale]);

  const targets = useMemo(() => mediaShowcaseHubsForModality(modality), [modality]);
  const selectedTarget = selectedHubId ? targets.find(item => item.id === selectedHubId) : undefined;
  const selectedHub = selectedTarget ? findModelHub(selectedTarget.id) : undefined;
  useEffect(() => {
    if (cloudWeb && selectedHub?.id === 'nano-banana-3' && signedIn && visible) {
      void refreshAccount(true, true);
    }
  }, [cloudWeb, selectedHub?.id, signedIn, visible, refreshAccount]);
  const promoBadgeText = selectedHub?.promoBadge ? t(selectedHub.promoBadge) : undefined;
  const isTeamNonOwner = resolveWorkspaceBillingNotice(account.account).isTeamNonOwner;
  const showBfPill = Boolean(selectedHub && selectedHub.kind !== 'nano-banana-3' && bfActive && promoBadgeText && !isUltraPlanTier(account.account?.plan) && !isTeamNonOwner);

  useEffect(() => {
    if (!selectedHub || !showBfPill) {
      bfPillImpressionEntryRef.current = null;
      return;
    }
    if (bfPillImpressionEntryRef.current?.hubId !== selectedHub.id) {
      bfPillImpressionEntryRef.current = { hubId: selectedHub.id, entryId };
    }
  }, [selectedHub, showBfPill, entryId]);

  useEffect(() => {
    if (!selectedHub || !showBfPill || !visible) {
      if (!selectedHub || !showBfPill) bfPillReportedRef.current = null;
      return;
    }
    if (!accountKnown || bfPillReportedRef.current === selectedHub.id) return;
    bfPillReportedRef.current = selectedHub.id;
    const impressionEntryId = bfPillImpressionEntryRef.current?.hubId === selectedHub.id
      ? bfPillImpressionEntryRef.current.entryId
      : entryId;
    send('surface_view', {
      page_name: 'model_hub',
      area: 'hub_header',
      element: 'banner',
      hook_id: 'model_hub_bf_pill',
      ...yearEndFields('ye_07', { account: account.account, campaign: true }),
      entry_id: impressionEntryId,
      ...slugField('hub_id', selectedHub.id),
      signed_in: signedIn,
    });
    reportHubPromoPillViewV2(selectedHub.id, impressionEntryId);
  }, [selectedHub, showBfPill, visible, accountKnown, entryId, signedIn, account.account]);

  const source = 'opengame_model_hub_bf_pill';
  const studioId = modality === 'image' ? 'design' : 'cinema';
  const hosted = cloudWeb && !isDesktopApp();
  const offerHref = (persistAuthContext = false) => hosted && account.account?.authMode !== 'dev'
    ? campaignPricingHref(locale, source, entryId, true, {
        requireAuth: true, expectedAppUserId: account.account?.appUserId,
        expectedExternalWorkspaceId: account.account?.activeWorkspace?.externalWorkspaceId,
        persistAuthContext, studioId,
      })
    : campaignPricingUrl(locale, source, entryId, { persistAuthContext, studioId, modality, account: account.account });
  const reportOffer = (destination?: 'amr_plans' | 'landing_pricing' | 'sign_in') => {
    if (!selectedHub) return;
    reportHubClick(selectedHub.id, 'hub_header', 'claim_offer', {
      signedIn, hookId: 'model_hub_bf_pill', entryId, destination,
      yearEnd: yearEndFields('ye_07', { account: account.account, campaign: true }),
    });
  };
  const claimOffer = (event: MouseEvent<HTMLAnchorElement>) => {
    event.currentTarget.href = offerHref(true);
    if (hosted) {
      markExternalCheckoutPending('model_hub_bf_pill', entryId, { studioId, modality });
      reportOffer('landing_pricing');
    } else {
      markBfPillCheckoutReturn(entryId);
      routeUpgradeClick(event, source, entryId, { signedIn, context: { studioId, modality }, report: reportOffer });
    }
    window.setTimeout(() => setEntryId(newCampaignEntryId()), 0);
  };
  const headerPromo = showBfPill && (hosted && !signedIn ? (
    <Button variant="plain" className="om-hub-promo-pill" disabled={!account.account} onClick={() => {
      reportOffer('sign_in');
      openEntitlementModal({ mode: 'guest', hookId: 'model_hub_bf_pill', entryId, preferPopup: true, attribution: { studioId, modality } });
      setEntryId(newCampaignEntryId());
    }}>{promoBadgeText}</Button>
  ) : (
    <a className="om-hub-promo-pill" href={offerHref()}
      {...(hosted ? { target: '_blank', rel: 'noopener noreferrer' } : pricingLinkTargetProps())}
      onAuxClick={event => { if (event.button === 1) claimOffer(event); }} onClick={claimOffer}>
      {promoBadgeText}
    </a>
  ));

  const isZh = (locale ?? '').toLowerCase().startsWith('zh');
  const needsNanoCatalog = modality === 'image';
  const [nanoCatalog, setNanoCatalog] = useState<NanoCatalogData | null>(() => (needsNanoCatalog ? resolvedNanoCatalog : null));
  useEffect(() => {
    if (!needsNanoCatalog || nanoCatalog) return;
    let cancelled = false;
    void loadNanoCatalog().then(
      data => {
        if (!cancelled) setNanoCatalog(data);
      },
      () => {
        // Standalone mount fail-open; LazyImageCommunityShowcase surfaces failures to RouteErrorBoundary.
      },
    );
    return () => { cancelled = true; };
  }, [needsNanoCatalog, nanoCatalog]);

  const modelHubsForModality = useMemo(
    () => targets
      .map(target => ({ target, hub: findModelHub(target.id) }))
      .filter((entry): entry is { target: typeof targets[number]; hub: NonNullable<ReturnType<typeof findModelHub>> } => Boolean(entry.hub)),
    [targets],
  );

  const cases: readonly ShowcaseCaseEntry[] = useMemo(() => {
    if (selectedHub && selectedTarget) {
      return hubShowcaseEntries(selectedHub, selectedTarget, isZh, nanoCatalog);
    }
    return interleaveCaseLists(
      modelHubsForModality.map(({ target, hub }) => ({ id: target.id, items: hubShowcaseEntries(hub, target, isZh, nanoCatalog) })),
      modality === 'video' ? VIDEO_ALL_SEQUENCE : undefined,
    );
  }, [selectedHub, selectedTarget, modelHubsForModality, isZh, modality, nanoCatalog]);

  // Landing links carry a template ID, never the full prompt. Consume it once so a
  // refresh or tab switch cannot reapply a template over the user's edits.
  useEffect(() => {
    if (!visible || !catalog || selectedHub?.id !== 'seedance-2-6') return;
    const url = new URL(window.location.href);
    if (url.searchParams.get('tab') !== 'community' || url.searchParams.get('hub') !== selectedHub.id) return;
    const remix = url.searchParams.get('remix');
    if (!remix) return;
    // Original campaign IDs retain upper-case source codes and repeated hyphens.
    const id = remix.toLowerCase().replace(/-{2,}/g, '-');
    const item = cases.find(entry => entry.id === id);
    if (!item) return;
    clearStudioRemixParams();
    onRemix(item, t(item.prompt).trim(), selectedHub.id, aspectRatioLabel(item.aspectRatio));
  }, [visible, catalog, selectedHub, cases, onRemix, t]);

  const notice = cloudWeb && selectedHub?.id === 'nano-banana-3' ? nanoBananaHubNotice(account, catalog, locale, t) : undefined;
  const modelNames = modelHubsForModality.map(entry => entry.hub.latestModel).join(' · ');
  const galleryKey = selectedHub ? `studio-community-${selectedHub.id}` : `studio-community-${modality}-all`;
  const title = selectedHub
    ? selectedHub.latestModel
    : t(modality === 'image' ? 'Image Community' : 'Video Community');
  const summary = selectedHub
    ? t(selectedHub.summary)
    : t('Explore ready-to-remix works and prompts across {models}.', { models: modelNames });
  const defaultModelLabel = selectedHub
    ? selectedHub.latestModel
    : modelHubsForModality[0]?.hub.latestModel ?? title;

  const resolveItemHub = (item: ShowcaseCaseEntry): MediaShowcaseHubId | null => (
    item.sourceHubId && isMediaShowcaseHubId(item.sourceHubId)
      ? item.sourceHubId
      : selectedTarget?.id ?? null
  );

  const campaignActive = isSeedance26(selectedTarget?.id);
  const communityHeader = useSeedanceImpression('community', visible && campaignActive);
  const modelSwitcher = (
    <div className="om-studio-community-bar" ref={communityHeader} data-hub={campaignActive ? selectedTarget?.id : undefined}>
      <div className="om-studio-community-models" role="tablist" aria-label={t('Community models')}>
        <Button
          type="button"
          variant="plain"
          role="tab"
          aria-selected={!selectedTarget}
          className="om-studio-community-model-tab"
          data-active={!selectedTarget ? 'true' : undefined}
          onClick={() => onSelectHub(null)}
        >
          <RiApps2Line size={14} />
          <span>{t('All models')}</span>
        </Button>
        {modelHubsForModality.map(({ target, hub }) => {
          const active = selectedTarget?.id === target.id;
          return (
            <Button
              key={target.id}
              type="button"
              variant="plain"
              role="tab"
              aria-selected={active}
              className="om-studio-community-model-tab"
              data-active={active ? 'true' : undefined}
              onClick={() => {
                if (!active && isSeedance26(target.id)) {
                  reportHubClick(target.id, 'hub_header', 'community_tab', { signedIn });
                }
                onSelectHub(target.id);
              }}
            >
              <ModelAvatar name={hub.latestModel} modelId={target.id} preferMark />
              <span>{hub.latestModel}</span>
            </Button>
          );
        })}
      </div>
    </div>
  );

  const learnMore = selectedHub?.id === 'seedance-2-6' && (
    <a
      className={`${buttonBase} ${buttonSizes.md} om-studio-community-learn`}
      href={seedance26Landing[locale] ?? seedance26Landing.en}
      target="_blank"
      rel="noopener noreferrer"
      onClick={() => reportHubClick(selectedHub.id, 'hub_header', 'open_detail', { signedIn })}
    >
      {t('Learn about Seedance 2.6')}
      <RiArrowRightUpLine size={16} />
    </a>
  );

  return (
    <div className="om-studio-community" data-modality={modality} data-hub={selectedTarget?.id ?? 'all'}>
      <ModelShowcaseGallery
        galleryKey={galleryKey}
        title={title}
        summary={<>{summary}{learnMore}</>}
        summaryNote={notice?.gift}
        defaultModelLabel={defaultModelLabel}
        cases={cases}
        emptyKind={modality}
        headingLevel={2}
        topSlot={modelSwitcher}
        headerPromo={headerPromo}
        showCardModelBadge={!selectedTarget}
        autoPlayFirstFold={modality === 'video'}
        active={visible}
        onToast={onToast}
        onOpenDetail={(item, position, selectedTag) => {
          const itemHub = resolveItemHub(item);
          if (!itemHub) return;
          reportHubClick(itemHub, 'hub_videos', 'open_detail', {
            signedIn,
            template: item.id,
            ...(position > 0 ? { position } : {}),
            filter: selectedTag,
          });
        }}
        onSelectCategory={nextTag => {
          reportHubClick(selectedHub?.id ?? `${modality}-community`, 'hub_videos', 'category_select', {
            signedIn,
            filter: nextTag,
          });
        }}
        onCopyPrompt={(item, copyStatus) => {
          const itemHub = resolveItemHub(item);
          if (!itemHub) return;
          reportHubClick(itemHub, 'hub_video_detail', 'copy_prompt', {
            signedIn,
            template: item.id,
            copyStatus,
          });
        }}
        impressionTracking={{
          enabled: visible && accountKnown,
          resultKeyPrefix: selectedTarget?.id ?? `community-${modality}`,
          onCardImpression: (item, position, selectedTag, resultKey) => {
            if (!visible || !accountKnown) return false;
            const itemHub = resolveItemHub(item);
            if (!itemHub) return false;
            let seen = seenCommunityImpressions.get(resultKey);
            if (seen?.has(item.id)) return true;
            if (!seen) {
              seen = new Set();
              seenCommunityImpressions.set(resultKey, seen);
            }
            seen.add(item.id);
            reportHubCardImpression(itemHub, item.id, position, signedIn, selectedTag);
            return true;
          },
        }}
        onRemix={(item, promptText, meta) => {
          onRemix(item, promptText, resolveItemHub(item), aspectRatioLabel(item.aspectRatio), meta);
        }}
      />
    </div>
  );
}

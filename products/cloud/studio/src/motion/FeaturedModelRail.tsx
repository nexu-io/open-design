import { useEffect, useState } from 'react';
import { RiArrowRightUpLine } from 'open-design-ui/icons';
import { Button } from 'open-design-ui/button';
import { useCloudFeatureEnabled } from '../utils/cloudFeatures';
import { useI18n } from '../i18n/I18n';
import { BrandLogo } from '../../../packages/design-system/react/BrandLogo';
import { send, slugField } from './reporting';
import { trackV2ElementClicked } from './trackingV2';
import { sanitizeSnakeEnum } from '../../../tracking/v2/contract.ts';
import { FeaturedModelPreview, SeedanceCover } from './FeaturedModelPreview';
import { isSeedance26, useSeedanceImpression } from './seedanceTracking';
import { modelHubCardById, modelHubCards, type ModelHubCardMeta } from './modelHubCards';
import { resolveExploreVisualAttrs, safePrismMediaUrl, type ExploreFeaturedModelItem, type ExplorePageContent } from './explorePageClient';
import { HorizontalRail } from './HorizontalRail';
import happyWanPreviewVideo from './model-hubs/hellowan/explore-featured-happywan.mp4?no-inline';
import happyWanWordmark from './model-hubs/hellowan/wordmark.webp';
import nanoBananaHeroVideo from './model-hubs/nano-banana-3/explore-featured-nano-banana-3.mp4?no-inline';
import nanoBananaHeroPoster from './model-hubs/nano-banana-3/hero-car.webp';
import seedancePreviewVideo from './model-hubs/seedance-2-5/explore-featured-seedance-2-5.mp4?no-inline';
import seedanceWordmark from './model-hubs/seedance-2-5/wordmark.webp';
import seedance26PreviewVideo from './model-hubs/seedance-2-6/explore-featured-seedance-2-6.mp4?no-inline';
import seedance26Wordmark from './model-hubs/seedance-2-6/wordmark.svg';
import './homeLanding.css';

type ResolvedModelHubCard = ModelHubCardMeta & {
  previewVideoUrl?: string;
  wordmarkUrl?: string;
  prelocalizedVendor?: boolean;
};

function NanoBananaFeaturedCard({ hub, active, onOpen }: { hub: ResolvedModelHubCard; active: boolean; onOpen: () => void }) {
  return (
    <div
      className="om-home-card om-home-studio om-home-model om-home-model-featured"
      data-hub={hub.id}
    >
      <Button
        variant="plain"
        type="button"
        className="om-home-model-featured-trigger"
        aria-label={hub.title}
        onClick={onOpen}
      >
        <FeaturedModelPreview
          active={active}
          poster={hub.poster || nanoBananaHeroPoster}
          src={hub.previewVideoUrl || nanoBananaHeroVideo}
          posterClassName="om-home-model-featured-art"
          videoClassName="om-home-model-featured-art"
          eager
        />
        <span className="om-home-model-featured-body">
          <span className="om-home-model-featured-brand" aria-hidden="true">
            <BrandLogo variant="editor" compact />
          </span>
          <strong className="om-home-model-featured-title" lang="en" data-prism-field="title">{hub.title}</strong>
        </span>
      </Button>
    </div>
  );
}

function HappyWanFeaturedCard({ hub, active, onOpen }: { hub: ResolvedModelHubCard; active: boolean; onOpen: () => void }) {
  return (
    <Button
      variant="plain"
      type="button"
      className="om-home-card om-home-studio om-home-model om-home-model-hellowan"
      data-hub={hub.id}
      aria-label={hub.title}
      onClick={onOpen}
    >
      <FeaturedModelPreview active={active} poster={hub.poster} src={hub.previewVideoUrl || happyWanPreviewVideo}
        posterClassName="om-home-hellowan-art" videoClassName="om-home-hellowan-video" />
      <span className="om-home-hellowan-lockup" aria-hidden="true">
        <span className="om-home-hellowan-brand">
          <BrandLogo variant="editor" compact />
        </span>
        <img className="om-home-hellowan-wordmark" src={hub.wordmarkUrl || happyWanWordmark} alt="" />
      </span>
      <span className="sr-only" data-prism-field="title">{hub.title}</span>
    </Button>
  );
}

const SEEDANCE_CARD_POSTER = 'https://static-public-media.higgsfield.ai/katana-presets/ca5b7b18-27be-487c-9cd2-f31a745e7973.webp';

function SeedanceFeaturedCard({ hub, active, onOpen }: { hub: ResolvedModelHubCard; active: boolean; onOpen: () => void }) {
  const isSeedance26 = hub.id === 'seedance-2-6';
  return (
    <Button
      variant="plain"
      type="button"
      className="om-home-card om-home-studio om-home-model om-home-model-seedance"
      data-hub={hub.id}
      aria-label={hub.title}
      onClick={onOpen}
    >
      <SeedanceCover active={active} eager={isSeedance26}
        poster={hub.poster || (isSeedance26 ? hub.poster : SEEDANCE_CARD_POSTER)}
        src={hub.previewVideoUrl || (isSeedance26 ? seedance26PreviewVideo : seedancePreviewVideo)}
        wordmark={hub.wordmarkUrl || (isSeedance26 ? seedance26Wordmark : seedanceWordmark)} />
      <span className="sr-only" data-prism-field="title">{hub.title}</span>
    </Button>
  );
}

function ModelHubCard({ hub, active, onOpen }: { hub: ResolvedModelHubCard; active: boolean; onOpen: () => void }) {
  const { t } = useI18n();
  if (hub.id === 'nano-banana-3') {
    return <NanoBananaFeaturedCard hub={hub} active={active} onOpen={onOpen} />;
  }
  if (hub.id === 'happywan') {
    return <HappyWanFeaturedCard hub={hub} active={active} onOpen={onOpen} />;
  }
  if (hub.id === 'seedance-2-5' || hub.id === 'seedance-2-6') {
    return <SeedanceFeaturedCard hub={hub} active={active} onOpen={onOpen} />;
  }
  return (
    <Button variant="plain" type="button" className="om-home-card om-home-studio om-home-model" data-hub={hub.id} onClick={onOpen}>
      <img src={hub.poster} alt="" loading="lazy" />
      <span className="om-home-studio-label om-home-model-label">
        <small data-prism-field="vendor">{hub.prelocalizedVendor ? hub.vendor : t(hub.vendor)}</small>
        <span data-prism-field="title">{t(hub.title)}<RiArrowRightUpLine size={14} /></span>
      </span>
    </Button>
  );
}

function resolveFeaturedHubCards(items: readonly ExploreFeaturedModelItem[], gamesEnabled: boolean): ResolvedModelHubCard[] {
  const resolved: ResolvedModelHubCard[] = [];
  for (const item of items) {
    if (item.enabled === false) continue;
    if (!gamesEnabled && item.id === 'fable-5-2') continue;
    const base = modelHubCardById[item.id];
    if (!base) continue;
    const defaultPoster = item.id === 'nano-banana-3'
      ? nanoBananaHeroPoster
      : item.id === 'seedance-2-5'
        ? SEEDANCE_CARD_POSTER
        : base.poster;
    resolved.push({
      ...base,
      title: item.title || base.title,
      latestModel: item.latestModel || base.latestModel,
      vendor: item.vendor || base.vendor,
      kind: item.kind ?? base.kind,
      poster: safePrismMediaUrl(item.posterUrl) ?? defaultPoster,
      previewVideoUrl: safePrismMediaUrl(item.previewVideoUrl),
      wordmarkUrl: safePrismMediaUrl(item.wordmarkUrl),
      prelocalizedVendor: Boolean(item.vendor),
    });
  }
  return resolved;
}

export function FeaturedModelRail({ active, exploreConfig, onOpenModelHub, updatesTitle }: {
  active: boolean;
  exploreConfig?: ExplorePageContent | null;
  onOpenModelHub: (id: string) => void;
  updatesTitle?: string;
}) {
  const { t, locale } = useI18n();
  const gamesEnabled = useCloudFeatureEnabled('gameStudio');
  const page = updatesTitle ? 'home' : 'explore';
  const hubs: ResolvedModelHubCard[] = exploreConfig
    ? (exploreConfig.featuredModels ? resolveFeaturedHubCards(exploreConfig.featuredModels.items, gamesEnabled) : [])
    : modelHubCards
      .filter(hub => gamesEnabled || hub.id !== 'fable-5-2')
      .map(hub => ({
        ...hub,
        poster: hub.id === 'nano-banana-3'
          ? nanoBananaHeroPoster
          : hub.id === 'seedance-2-5'
            ? SEEDANCE_CARD_POSTER
            : hub.poster,
      }));
  const modelsSectionLabel = exploreConfig?.featuredModels?.sectionLabel || t('Models');
  const campaignIndex = hubs.findIndex(hub => isSeedance26(hub.id));
  const modelRail = useSeedanceImpression('rail', active && campaignIndex >= 0, campaignIndex + 1, page);
  const [allowPreviewPlayback, setAllowPreviewPlayback] = useState(false);
  useEffect(() => {
    if (typeof IntersectionObserver !== 'function' || typeof window.matchMedia !== 'function') return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let settled = false;
    let idleId: number | undefined;
    let timerId: number | undefined;
    const update = () => setAllowPreviewPlayback(settled && !document.hidden && !motion.matches);
    const arm = () => {
      settled = true;
      update();
    };
    // Defer the ~2.5 MB ambient model-card preview videos until after window load + idle so
    // crisp WebP posters paint immediately and MP4 streams never contend with above-the-fold LCP.
    const scheduleArm = () => {
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(arm, { timeout: 2500 });
      } else {
        timerId = window.setTimeout(arm, 1200);
      }
    };
    const onLoad = () => scheduleArm();
    if (document.readyState === 'complete') {
      if (typeof window.requestIdleCallback === 'function') {
        idleId = window.requestIdleCallback(arm, { timeout: 2500 });
      } else {
        arm();
      }
    } else {
      window.addEventListener('load', onLoad, { once: true });
    }
    document.addEventListener('visibilitychange', update);
    motion.addEventListener('change', update);
    return () => {
      window.removeEventListener('load', onLoad);
      if (idleId !== undefined && typeof window.cancelIdleCallback === 'function') window.cancelIdleCallback(idleId);
      if (timerId !== undefined) window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', update);
      motion.removeEventListener('change', update);
    };
  }, []);
  const track = (extra: Record<string, string | number>) =>
    send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'open_studio', ...extra });

  if (!hubs.length) return null;
  return (
    <section
      ref={modelRail}
      className={updatesTitle ? 'om-home-updates om-home-row-studios-section' : 'om-home-row-studios-section'}
      aria-label={updatesTitle || modelsSectionLabel}
      {...resolveExploreVisualAttrs(active && page === 'home', exploreConfig != null, locale)}
    >
      {updatesTitle && <h2>{updatesTitle}</h2>}
      <HorizontalRail label={modelsSectionLabel} className="om-home-row-studios-rail" viewportClassName={updatesTitle ? 'om-home-row om-home-row-studios om-creation-models' : 'om-home-row om-home-row-studios'}>
        {hubs.map((hub, index) => (
          <ModelHubCard
            key={hub.id}
            hub={hub}
            active={active && allowPreviewPlayback}
            onOpen={() => {
              trackV2ElementClicked({
                page,
                area: 'home_model_rail',
                element: 'open',
                position: index + 1,
                option_value: sanitizeSnakeEnum(hub.id),
                nav_target: isSeedance26(hub.id) ? 'studio' : 'explore',
              });
              if (page === 'explore') track({ ...slugField('hub_id', hub.id), nav_target: 'model-hub', ...(isSeedance26(hub.id) ? { position: index + 1 } : {}) });
              onOpenModelHub(hub.id);
            }}
          />
        ))}
      </HorizontalRail>
    </section>
  );
}

import { FeaturedModelPreview, SeedanceCover } from './FeaturedModelPreview';
import { Button } from 'open-design-ui/button';
import { useI18n } from '../i18n/I18n';
import { RemixIcon } from '../icons/RemixIcons';
import { BrandLogo } from '../../../packages/design-system/react/BrandLogo';
import type { ModelHubCardMeta } from './modelHubCards';
import happyWanPreviewVideo from './model-hubs/hellowan/explore-featured-happywan.mp4?no-inline';
import happyWanWordmark from './model-hubs/hellowan/wordmark.webp';
import nanoBananaHeroVideo from './model-hubs/nano-banana-3/explore-featured-nano-banana-3.mp4?no-inline';
import nanoBananaHeroPoster from './model-hubs/nano-banana-3/hero-car.webp';
import seedancePreviewVideo from './model-hubs/seedance-2-5/explore-featured-seedance-2-5.mp4?no-inline';
import seedanceWordmark from './model-hubs/seedance-2-5/wordmark.webp';
import seedance26PreviewVideo from './model-hubs/seedance-2-6/explore-featured-seedance-2-6.mp4?no-inline';
import seedance26Wordmark from './model-hubs/seedance-2-6/wordmark.svg';
import './homeLanding.css';

function NanoBananaFeaturedCard({ hub, active, onOpen }: { hub: ModelHubCardMeta; active: boolean; onOpen: () => void }) {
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
          poster={nanoBananaHeroPoster}
          src={nanoBananaHeroVideo}
          posterClassName="om-home-model-featured-art"
          videoClassName="om-home-model-featured-art"
          eager
        />
        <span className="om-home-model-featured-body">
          <span className="om-home-model-featured-brand" aria-hidden="true">
            <BrandLogo variant="editor" compact />
          </span>
          <strong className="om-home-model-featured-title" lang="en">{hub.title}</strong>
        </span>
      </Button>
    </div>
  );
}

function HappyWanFeaturedCard({ hub, active, onOpen }: { hub: ModelHubCardMeta; active: boolean; onOpen: () => void }) {
  return (
    <Button
      variant="plain"
      type="button"
      className="om-home-card om-home-studio om-home-model om-home-model-hellowan"
      data-hub={hub.id}
      aria-label={hub.title}
      onClick={onOpen}
    >
      <FeaturedModelPreview active={active} poster={hub.poster} src={happyWanPreviewVideo}
        posterClassName="om-home-hellowan-art" videoClassName="om-home-hellowan-video" />
      <span className="om-home-hellowan-lockup" aria-hidden="true">
        <span className="om-home-hellowan-brand">
          <BrandLogo variant="editor" compact />
        </span>
        <img className="om-home-hellowan-wordmark" src={happyWanWordmark} alt="" />
      </span>
    </Button>
  );
}

const SEEDANCE_CARD_POSTER = 'https://static-public-media.higgsfield.ai/katana-presets/ca5b7b18-27be-487c-9cd2-f31a745e7973.webp';

function SeedanceFeaturedCard({ hub, active, onOpen }: { hub: ModelHubCardMeta; active: boolean; onOpen: () => void }) {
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
        poster={isSeedance26 ? hub.poster : SEEDANCE_CARD_POSTER}
        src={isSeedance26 ? seedance26PreviewVideo : seedancePreviewVideo}
        wordmark={isSeedance26 ? seedance26Wordmark : seedanceWordmark} />
    </Button>
  );
}

export function ModelHubCard({ hub, active, onOpen }: { hub: ModelHubCardMeta; active: boolean; onOpen: () => void }) {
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
        <small>{t(hub.vendor)}</small>
        <span>{t(hub.title)}<RemixIcon name="arrow-right-up-line" size={14} /></span>
      </span>
    </Button>
  );
}

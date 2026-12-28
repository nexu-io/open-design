import './fableSpotlight.css';
import { Button } from 'open-design-ui/button';
import { memo, useEffect, useMemo } from 'react';
import { useI18n } from '../i18n/I18n';
import { StoryCard } from './ModelStoryGallery';
import { genreLabels, styleLabels } from './game/gameCatalogRuntime';
import { localizedGameDescription, localizedGameTitle } from './game/gameSuperAgent';
import {
  FABLE_5_2_HUB_ID,
  fableDisplayModel,
  getFableCollectionGames,
  getFableSpotlightCovers,
} from './model-hubs/fableCollection';
import { RiArrowRightLine, RiSparklingLine } from 'open-design-ui/icons';

// One impression per page load per placement: ExploreCollection remounts on locale/community changes,
// which is not a new arrival.
const reportedBannerImpressions = new Set<string>();
/** Test hook: start a fresh page load. */
export function resetFableBannerImpressions() {
  reportedBannerImpressions.clear();
}

export interface FableCollectionSpotlightProps {
  variant?: 'banner' | 'explore';
  active?: boolean;
  onImpression?: () => void;
  onOpen: () => void;
}

/**
 * Campaign entry banner for the curated Claude Fable 5.2 game collection hub.
 * On Explore (`variant="explore"`), reuses OpenGame's native `om-claude-stories` showcase
 * banner layout (concise campaign intro + 2 large 16:9 game showcase cards).
 */
export const FableCollectionSpotlight = memo(function FableCollectionSpotlight({
  variant = 'banner',
  active = true,
  onImpression,
  onOpen,
}: FableCollectionSpotlightProps) {
  const { t, locale } = useI18n();
  const games = useMemo(() => getFableCollectionGames(), []);
  const spotlightCovers = useMemo(() => getFableSpotlightCovers(games), [games]);
  const stacked = useMemo(() => [...spotlightCovers].reverse(), [spotlightCovers]);
  const impressionKey = `${variant}:${FABLE_5_2_HUB_ID}`;

  useEffect(() => {
    if (!active || !games.length || !onImpression || reportedBannerImpressions.has(impressionKey)) return;
    reportedBannerImpressions.add(impressionKey);
    onImpression();
  }, [active, games.length, impressionKey, onImpression]);

  if (!games.length) return null;

  if (variant === 'explore') {
    const featured = spotlightCovers.slice(0, 2);
    return (
      <section
        className="om-card om-claude-stories"
        data-variant="explore"
        data-collection={FABLE_5_2_HUB_ID}
        aria-labelledby="fable-spotlight-heading-explore"
      >
        <div className="om-claude-intro">
          <span className="om-feed-card-label">
            <RiSparklingLine size={16} />
            {t('New model showcase')} · Claude Fable 5.2
          </span>
          <div className="om-discovery-heading">
            <h2 id="fable-spotlight-heading-explore" tabIndex={-1}>{t('Fable 5.2 Game Showcase')}</h2>
          </div>
          <p className="om-muted">{t('Turn one prompt into a playable 3D or web game — play live or remix in one click.')}</p>
          <div className="om-story-intro-actions">
            <Button size="sm"
              type="button"
              variant="primary"
              className="om-button om-fable-spotlight-cta"
              data-primary
              onClick={onOpen}
            >
              {t('Explore collection')}
              <RiArrowRightLine size={16} />
            </Button>
          </div>
        </div>
        {featured.map(({ game, cover }) => (
          <StoryCard
            key={game.id}
            title={localizedGameTitle(game, locale)}
            labels={game.style ? [t(genreLabels[game.genre]), t(styleLabels[game.style])] : [t(genreLabels[game.genre])]}
            coverCaption
            poster={cover}
            credit={game.external ? `${game.external.author} · ${fableDisplayModel(game)}` : undefined}
            creditUrl={game.external?.postUrl}
            description={localizedGameDescription(game, locale)}
            onClick={onOpen}
          />
        ))}
      </section>
    );
  }

  return (
    <div className="om-fable-spotlight-host">
      <section
        className="om-fable-spotlight"
        data-variant={variant}
        data-collection={FABLE_5_2_HUB_ID}
        aria-labelledby={`fable-spotlight-heading-${variant}`}
        onClick={onOpen}
      >
        <div className="om-fable-spotlight-deck" aria-hidden="true">
          <div className="om-fable-cover-stack">
            {stacked.map(({ game, cover }, index) => (
              <div
                key={game.id}
                className="om-fable-cover-card"
                data-layer={3 - stacked.length + index}
              >
                <img
                  src={cover}
                  alt={localizedGameTitle(game, locale)}
                  loading="lazy"
                  decoding="async"
                />
              </div>
            ))}
          </div>
        </div>

        <div className="om-fable-spotlight-body">
          <div className="om-fable-spotlight-eyebrow">
            <span className="om-fable-model-pill">
              <RiSparklingLine size={13} />
              <span>{t('New model showcase')} · Claude Fable 5.2</span>
            </span>
          </div>

          <h3 id={`fable-spotlight-heading-${variant}`} className="om-fable-spotlight-title">
            {t('Fable 5.2 Game Showcase')}
          </h3>
          <p className="om-fable-spotlight-desc">
            {t('Turn one prompt into a playable 3D or web game — play live or remix in one click.')}
          </p>
        </div>

        <div className="om-fable-spotlight-action">
          <Button size="sm"
            type="button"
            variant="primary"
            className="om-button om-fable-spotlight-cta"
            data-primary
            onClick={event => {
              event.stopPropagation();
              onOpen();
            }}
          >
            <span>{t('Explore collection')}</span>
            <RiArrowRightLine size={15} />
          </Button>
        </div>
      </section>
    </div>
  );
});

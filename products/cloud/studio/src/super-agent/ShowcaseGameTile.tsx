import { memo, useCallback, useMemo, useState, type ReactNode } from 'react';
import { Button } from 'open-design-ui/button';
import {
  RiAddLine,
  RiCheckLine,
  RiExternalLinkLine,
  RiGamepadLine,
  RiGroupLine,
  RiLoader4Line,
  RiPlayFill,
  RiShareForwardLine,
  RiSparklingLine,
} from 'open-design-ui/icons';
import type { GameCard } from '../../../shared/game-contract';
import { Skeleton } from '../components/ui/Skeleton';
import { gameSharePlayCounts } from '../components/webPublishStats';
import { useI18n } from '../i18n/I18n';
import { isExternalEmbedRemixBlocked } from '../motion/game/externalPlayableGames';
import {
  coverUrl,
  formatPlays,
  genreCovers,
  genreLabels,
  isTopEarningGame,
} from '../motion/game/gameCatalogRuntime';
import { readRemixSpec } from '../motion/game/gameSkins';
import type { GameStatusBadge } from '../motion/game/gameStatusBadge';
import { localizedGameTitle } from '../motion/game/gameSuperAgent';
import { GameSkinStrip } from './GameRemixPanel';
import type { useGameCoverLookahead } from './useGameCoverLookahead';

type CoverLoadState = 'loading' | 'loaded' | 'failed';

function GameTilePoster({
  cover,
  title,
  register,
  readCoverState,
  onSettled,
}: {
  cover: string | null;
  title: string;
  register: ReturnType<typeof useGameCoverLookahead>;
  readCoverState?: (cover: string) => 'loaded' | 'failed' | undefined;
  onSettled?: (cover: string, state: 'loaded' | 'failed') => void;
}) {
  const [state, setState] = useState<CoverLoadState>(
    () => (cover ? readCoverState?.(cover) : undefined) ?? 'loading',
  );
  const attachImg = useCallback(
    (node: HTMLImageElement | null) => {
      if (node && cover && node.complete && node.naturalWidth > 0) {
        onSettled?.(cover, 'loaded');
        setState('loaded');
        return;
      }
      return register?.(node);
    },
    [cover, onSettled, register],
  );
  if (!cover || state === 'failed') return (
    <span className="om-sa-game-tile-placeholder">
      <RiGamepadLine size={24} />
      <span>{title}</span>
    </span>
  );
  return <>
    {state === 'loading' && <Skeleton className="om-gallery-poster-skeleton" animated={false} />}
    <img
      ref={state === 'loading' ? attachImg : undefined}
      src={cover}
      alt=""
      loading="lazy"
      decoding="async"
      data-media-reveal="true"
      data-loaded={state === 'loaded' ? 'true' : 'false'}
      onLoad={() => {
        onSettled?.(cover, 'loaded');
        setState('loaded');
      }}
      onError={() => {
        onSettled?.(cover, 'failed');
        setState('failed');
      }}
    />
  </>;
}

export const ShowcaseGameTile = memo(function ShowcaseGameTile({
  game,
  coverAspectRatio,
  preview,
  locale,
  isSelected,
  isPlaying,
  status,
  canPlay,
  canDeploy,
  showSharePlayStats,
  registerGameCover,
  readCoverState,
  onCoverSettled,
  onPlay,
  onDeploy,
  onRemix,
  onOpenSkin,
}: {
  game: GameCard;
  coverAspectRatio: number;
  preview: ReactNode;
  locale: string;
  isSelected: boolean;
  isPlaying: boolean;
  status: GameStatusBadge | null;
  canPlay: boolean;
  canDeploy: boolean;
  showSharePlayStats: boolean;
  registerGameCover: ReturnType<typeof useGameCoverLookahead>;
  readCoverState: (cover: string) => 'loaded' | 'failed' | undefined;
  onCoverSettled: (cover: string, state: 'loaded' | 'failed') => void;
  onPlay: (game: GameCard) => void;
  onDeploy: (game: GameCard) => void;
  onRemix: (game: GameCard, isSelected: boolean) => void;
  onOpenSkin: (game: GameCard) => void;
}) {
  const { t } = useI18n();
  const title = localizedGameTitle(game, locale);
  const cover = coverUrl(game) ?? (game.source === 'mine' ? genreCovers[game.genre] : null);
  const isMine = game.source === 'mine';
  const reskinTemplate = useMemo(
    () => (!isMine && !game.multiplayer && canPlay ? readRemixSpec(game) : null),
    [canPlay, game, isMine],
  );
  const isTopEarning = isTopEarningGame(game);
  const subtitleParts = [
    t(genreLabels[game.genre]),
    isTopEarning ? t('Top earning') : null,
    !game.external && game.plays > 0 ? formatPlays(game.plays, locale) : null,
  ].filter((part): part is string => Boolean(part));

  return (
    <article
      className="om-sa-game-tile om-sa-game-showcase-card"
      data-card-style="gallery"
      data-orientation={game.orientation ?? 'landscape'}
      data-game-preview-id={!isMine ? game.id : undefined}
      data-selected={isSelected || undefined}
      data-playing={isPlaying || undefined}
    >
      <div className="om-sa-game-tile-media">
        <Button
          variant="plain"
          type="button"
          className="om-sa-game-tile-cover"
          style={{ aspectRatio: coverAspectRatio }}
          aria-label={canPlay ? t('Try game: {title}', { title }) : t('Play {title}', { title })}
          disabled={game.multiplayer && !canPlay}
          onClick={() => onPlay(game)}
        >
          <GameTilePoster
            key={cover ?? ''}
            cover={cover}
            title={title}
            register={registerGameCover}
            readCoverState={readCoverState}
            onSettled={onCoverSettled}
          />
          {preview}
          {status && (
            <span className="om-sa-game-status" data-tone={game.status}>
              {game.status === 'building' && <RiLoader4Line size={12} />}
              {t(status)}
            </span>
          )}
          {game.external && !game.external.embeddable && (
            <span className="om-sa-game-status">
              <RiExternalLinkLine size={12} />
              {t('External link')}
            </span>
          )}
          {game.multiplayer && !status && (
            <span className="om-sa-game-status">
              <RiGroupLine size={12} />
              {t('{count} players', { count: game.maxPlayers })}
            </span>
          )}
        </Button>

        {(!game.multiplayer || canDeploy) && (
          <div className="om-sa-game-tile-actions" data-visible={isSelected || undefined}>
            {canDeploy && (game.status === 'ready' || game.status === 'published') && (
              <Button
                variant="plain"
                type="button"
                className="om-sa-game-tile-deploy"
                title={t('Share')}
                aria-label={`${t('Share')}: ${title}`}
                onClick={() => onDeploy(game)}
              >
                <RiShareForwardLine size={13} />
              </Button>
            )}
            {/* The 1-click reskin entry sits between share and remix and opens the template detail directly. */}
            {reskinTemplate && (
              <GameSkinStrip
                template={reskinTemplate}
                onOpen={() => onOpenSkin(game)}
              />
            )}
            {!game.multiplayer && !isExternalEmbedRemixBlocked(game.id) && (
              <Button
                variant="plain"
                type="button"
                className="om-sa-game-tile-remix"
                data-composer-source
                data-selected={isSelected ? true : undefined}
                aria-pressed={isSelected}
                title={`${isMine ? t('Attach') : t('Remix', undefined, 'game')}: ${title}`}
                aria-label={`${isMine ? t('Attach') : t('Remix', undefined, 'game')}: ${title}`}
                onClick={() => onRemix(game, isSelected)}
              >
                {isMine ? (isSelected ? <RiCheckLine size={12} /> : <RiAddLine size={12} />) : <RiSparklingLine size={12} />}
                <span>
                  {isMine ? (isSelected ? t('Selected') : t('Attach')) : t('Remix', undefined, 'game')}
                </span>
              </Button>
            )}
          </div>
        )}
      </div>

      <div className="om-sa-game-tile-meta">
        <div className="om-sa-showcase-meta">
          <strong title={title}>{title}</strong>
          {showSharePlayStats && isMine && game.shareStats?.status === 'published' ? (
            <small className="om-sa-game-tile-plays" data-testid="sa-game-tile-live-stats">
              {gameSharePlayCounts(game.shareStats).plays > 0 ? (
                t('{players} players · {plays} plays', {
                  players: gameSharePlayCounts(game.shareStats).uniquePlayers.toLocaleString(locale),
                  plays: gameSharePlayCounts(game.shareStats).plays.toLocaleString(locale),
                })
              ) : t('Live')}
            </small>
          ) : subtitleParts.length > 0 && (
            <small title={subtitleParts.join(' · ')}>{subtitleParts.join(' · ')}</small>
          )}
        </div>
        <div className="om-sa-game-tile-play-meta">
          <span
            className="om-sa-showcase-action-cue"
            data-playing={isPlaying || undefined}
            aria-hidden="true"
          >
            <RiPlayFill size={12} />
            <span>{isPlaying ? t('Playing') : t('Try game')}</span>
          </span>
        </div>
      </div>
    </article>
  );
});

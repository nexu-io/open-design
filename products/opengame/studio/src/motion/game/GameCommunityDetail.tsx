import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { gamePortalRoot, getGameRoot } from '../../gameHostBoundary/chrome';
import type { GameCard } from '../../../../shared/game-contract';
import { useI18n } from '../../i18n/I18n';
import { coverUrl, genreLabels } from './gameCatalogRuntime';
import {
  communityGamePlatformLabels,
  formatCommunityCount,
  formatCommunityDate,
  relatedCommunityGames,
  relatedCommunityPosts,
  type CommunityFeedItem,
} from './gameCommunityFeedData';
import { CommunityLikeButton, regionLabel } from './GameCommunityFeed';
import { GameCommunityReactions } from './GameCommunityReactions';
import { useTrialPlayIntent } from './useTrialPlayIntent';
import { useCommunityText } from './gameCommunityText';
import { useV2RouteContext } from '../../router/V2RouteContext';
import { reportCommunityRelatedGame, reportCommunitySourceClick } from './gameTracking';
import { RiArrowLeftLine, RiChat1Line, RiExternalLinkLine, RiEyeLine, RiSparklingLine, RiThumbUpLine } from 'open-design-ui/icons';

/**
 * Where the post's action bar sits: right above the floating prompt box at the bottom of the screen, moving with it,
 * like the action bar above a reply box on post pages. When the prompt box is not floating (it is in the page above),
 * the bar sticks to the bottom of the screen on its own.
 */
/** A docked bar renders at the Studio root, so no transformed ancestor shifts its fixed position. */
function DockedBar({ style, children }: { style?: CSSProperties; children: ReactNode }) {
  const target = style ? gamePortalRoot('studio') : null;
  return target ? createPortal(children, target) : <>{children}</>;
}

function useDockedBarStyle(): CSSProperties | undefined {
  const [style, setStyle] = useState<CSSProperties>();
  const last = useRef('');
  useEffect(() => {
    let frame = 0;
    const place = () => {
      frame = 0;
      const dock = getGameRoot().querySelector<HTMLElement>('.om-sa-dock-slot:not([data-position="inline"]) .om-sa-dock-frame');
      const rect = dock?.getBoundingClientRect();
      const floating = rect && rect.height > 0 && rect.top < window.innerHeight;
      const next: CSSProperties | undefined = floating
        ? { position: 'fixed', left: Math.round(rect.left + rect.width / 2), bottom: Math.round(window.innerHeight - rect.top + 8), transform: 'translateX(-50%)' }
        : undefined;
      const key = JSON.stringify(next ?? null);
      if (key !== last.current) { last.current = key; setStyle(next); }
    };
    const schedule = () => { if (!frame) frame = requestAnimationFrame(place); };
    place();
    window.addEventListener('scroll', schedule, true);
    window.addEventListener('resize', schedule);
    // The prompt box changes size and docks or undocks without a scroll (typing, expanding).
    const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(schedule);
    observer?.observe(getGameRoot(), { subtree: true, attributes: true, attributeFilter: ['data-position', 'style', 'class'] });
    return () => {
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      observer?.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);
  return style;
}

type Translate = (key: string, vars?: Record<string, string | number>) => string;

const typeLabels: Record<CommunityFeedItem['type'], string> = {
  earnings: 'Who earned what',
  platform: 'Platform programs',
  howto: 'Publishing how-tos',
  trend: 'Trending now',
};
const sourceTypeLabels: Record<CommunityFeedItem['sourceType'], string> = {
  primary: 'First-hand post',
  official: 'Official source',
  reported: 'Media report',
};

/**
 * One post opened inside the Community tab: its pictures, our summary and the way to the original on the left;
 * games to play right away and related posts on the right. Likes and emoji reactions are OpenGame's own.
 */
export function GameCommunityDetail({ active = true, item, items, translations, games, getGameTitle, liked, onBack, onOpenPost, onToggleLike, onCreate, onPlayGame, signedIn, onRequireSignIn, footer }: {
  active?: boolean;
  signedIn?: boolean;
  onRequireSignIn?: () => void;
  item: CommunityFeedItem;
  /** The whole feed, for related posts. */
  items?: CommunityFeedItem[];
  translations?: import('./gameCommunityText').CommunityLocalePack;
  /** Playable games to suggest beside the post. */
  games?: GameCard[];
  getGameTitle?: (game: GameCard) => string;
  liked: boolean;
  onBack: () => void;
  onOpenPost: (item: CommunityFeedItem) => void;
  onToggleLike: () => void;
  onCreate?: () => void;
  onPlayGame?: (game: GameCard) => void;
  footer?: ReactNode;
}) {
  const { t: translate, locale } = useI18n();
  const routeCtx = useV2RouteContext({ page: 'explore', scene: 'community', studio: 'none', workType: 'none' });
  const t = useMemo<Translate>(() => (key, vars) => translate(key, vars, 'game community'), [translate]);
  const text = useCommunityText(locale, translations);
  const relatedPosts = useMemo(() => relatedCommunityPosts(item, items), [item, items]);
  const intent = useTrialPlayIntent(undefined, active);
  const relatedGames = useMemo(() => relatedCommunityGames(item, games ?? []), [item, games]);

  const platform = communityGamePlatformLabels[item.gamePlatform];

  const barStyle = useDockedBarStyle();

  return (
    <div className="om-game-community-layout" data-community-detail={item.id}>
      <div className="om-game-community-main">
      <article className="om-game-community-post">
        <div className="om-game-community-post-bar">
          <Button variant="plain" type="button" className="om-game-community-action" onClick={onBack}>
            <RiArrowLeftLine size={14} />
            <span>{t('Back to the feed')}</span>
          </Button>
          <span className="om-game-community-origin">
            {text.sourceName(item)} · <time dateTime={item.publishedAt}>{formatCommunityDate(item.publishedAt, locale)}</time>
          </span>
        </div>

        {item.images && item.images.length > 0 && (
          <div className="om-game-community-post-gallery" data-count={Math.min(item.images.length, 4)}>
            {item.images.slice(0, 4).map(src => (
              <span key={src} className="om-game-community-shot">
                <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
                  onError={event => { event.currentTarget.parentElement?.setAttribute('data-broken', ''); }} />
              </span>
            ))}
          </div>
        )}

        <h3 className="om-game-community-post-title">{text.title(item)}</h3>
        {item.lang === 'en' && text.lang(item) !== 'en' && <p className="om-game-community-post-alt" lang="en">{item.title.en}</p>}
        <div className="om-game-community-foot">
          <span className="om-game-community-tag" data-tone="type">{t(typeLabels[item.type])}</span>
          <span className="om-game-community-tag">{platform ? t(platform) : item.gamePlatform}</span>
          <span className="om-game-community-tag">{regionLabel(item.region, t, locale)}</span>
          {item.selfReported && <span className="om-game-community-tag">{t('Self-reported')}</span>}
          <span className="om-game-community-counts">
            {item.engagement && (item.engagement.views || item.engagement.comments || item.engagement.likes) ? <span>{t('On the original')}</span> : null}
            {typeof item.engagement?.views === 'number' && item.engagement.views > 0 && <span><RiEyeLine size={13} />{formatCommunityCount(item.engagement.views, locale)}</span>}
            {typeof item.engagement?.comments === 'number' && item.engagement.comments > 0 && <span><RiChat1Line size={13} />{formatCommunityCount(item.engagement.comments, locale)}</span>}
            {typeof item.engagement?.likes === 'number' && item.engagement.likes > 0 && <span><RiThumbUpLine size={13} />{formatCommunityCount(item.engagement.likes, locale)}</span>}
          </span>
        </div>
        <p className="om-game-community-post-body">{text.summary(item)}</p>
        {text.keyPoints(item).length > 0 && (
          <ul className="om-game-community-post-points" data-post-points>
            {text.keyPoints(item).map(point => <li key={point}>{point}</li>)}
          </ul>
        )}
        {item.excerpt?.text && (
          <figure className="om-game-community-post-quote" data-post-quote>
            <blockquote lang={item.excerpt.lang}>{item.excerpt.text}</blockquote>
            <figcaption>{t('From the original · {name}', { name: text.sourceName(item) })}</figcaption>
          </figure>
        )}

        <a
          className="om-game-community-post-source"
          href={item.sourceUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => reportCommunitySourceClick(item, 1, routeCtx)}
        >
          <span>{t('Read the original')}</span>
          <span className="om-game-community-post-source-name">{t('{kind} · {name}', { kind: t(sourceTypeLabels[item.sourceType]), name: text.sourceName(item) })}</span>
          <RiExternalLinkLine size={14} />
        </a>

        {/* Like, reactions and Make one like this float at the bottom of the screen while the post is read. */}
        <DockedBar style={barStyle}>
        <div className="om-game-community-post-bar-bottom" data-post-reacts data-docked={barStyle ? '' : undefined} style={barStyle}>
          <CommunityLikeButton item={item} liked={liked} locale={locale} t={t} onToggle={onToggleLike} />
          <GameCommunityReactions item={item} t={t} locale={locale} signedIn={signedIn} onRequireSignIn={onRequireSignIn} />
          {onCreate && (
            <Button variant="plain" type="button" className="om-game-community-action" data-tone="accent" onClick={onCreate}>
              <RiSparklingLine size={13} />
              <span>{t('Make one like this')}</span>
            </Button>
          )}
        </div>
        </DockedBar>
      </article>
      {footer}
      </div>

      <aside className="om-game-community-rail">
        {relatedGames.length > 0 && onPlayGame && (
          <section className="om-game-community-panel" aria-label={t('Play a related game')}>
            <header className="om-game-community-panel-head"><h3>{t('Play a related game')}</h3></header>
            <ul className="om-game-community-games">
              {relatedGames.map((game, index) => (
                <li key={game.id} className="om-game-community-game" data-related-game={game.id} {...intent.bind(game)}>
                  <span className="om-game-community-game-cover">
                    {coverUrl(game) && <img src={coverUrl(game)!} alt="" loading="lazy" decoding="async" />}
                  </span>
                  <span className="om-game-community-game-name">
                    <strong>{getGameTitle ? getGameTitle(game) : game.title}</strong>
                    <span>{t(genreLabels[game.genre])}</span>
                  </span>
                  <Button variant="plain" type="button" className="om-game-community-follow" onClick={() => { reportCommunityRelatedGame(item, game, index + 1, routeCtx); onPlayGame(game); }}>
                    {t('Play now')}
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}

        {relatedPosts.length > 0 && (
          <section className="om-game-community-panel" aria-label={t('Related posts')}>
            <header className="om-game-community-panel-head"><h3>{t('Related posts')}</h3></header>
            <ul className="om-game-community-topics">
              {relatedPosts.map(post => (
                <li key={post.id}>
                  <Button variant="plain" type="button" className="om-game-community-topic" data-related-post={post.id} data-text-only={post.images?.[0] ? undefined : true} onClick={() => onOpenPost(post)}>
                    {post.images?.[0] ? (
                      <span className="om-game-community-topic-thumb" data-leading>
                        <img src={post.images[0]} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
                          onError={event => { event.currentTarget.parentElement?.setAttribute('data-broken', ''); }} />
                      </span>
                    ) : null}
                    <span className="om-game-community-topic-body">
                      <strong>{text.title(post)}</strong>
                      <span className="om-game-community-topic-meta">{text.sourceName(post)} · {formatCommunityDate(post.publishedAt, locale)}</span>
                    </span>
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        )}
      </aside>
    </div>
  );
}

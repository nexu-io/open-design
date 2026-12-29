import { Button } from 'open-design-ui/button';
import { useEffect, useMemo, useState } from 'react';
import { useI18n } from '../../i18n/I18n';
import { ExploreGridPreview } from '../ExploreGridPreview';
import { send, slugField } from '../reporting';
import {
  communityHeat,
  formatCommunityCount,
  formatCommunityDate,
  requestCommunityFeed,
  requestCommunityPost,
  type CommunityFeedItem,
} from './gameCommunityFeedData';
import { loadCommunityServer, useCommunityServer } from './gameCommunityServer';
import { useCommunityText } from './gameCommunityText';
import { communityCover, exploreCommunityCards } from './gameCommunityExplore';
import './gameCommunityExplore.css';
import { RiFireLine, RiImageLine } from 'open-design-ui/icons';

/** A picture from the original post in a fixed-ratio slot. It loads from the source's own host; a failed load drops the card (see below). */
function PostCover({ src, onBroken }: { src: string; onBroken: () => void }) {
  return (
    <>
      <RiImageLine className="om-explore-community-cover-mark" size={20} aria-hidden="true" />
      <img src={src} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
        onError={event => { event.currentTarget.hidden = true; onBroken(); }} />
    </>
  );
}

const EXPLORE_COMMUNITY_LIMIT = 8;

function PostMeta({ item, sourceName }: { item: CommunityFeedItem; sourceName: string }) {
  const { locale } = useI18n();
  const heat = communityHeat(item);
  return (
    <span className="om-explore-community-meta">
      <span className="om-explore-community-source">{sourceName}</span>
      <span aria-hidden="true">·</span>
      <span>{formatCommunityDate(item.publishedAt, locale)}</span>
      {heat > 0 && <span className="om-explore-community-heat"><RiFireLine size={13} aria-hidden="true" />{formatCommunityCount(heat, locale)}</span>}
    </span>
  );
}

/**
 * The Community entry on Explore: a row of real posts with their original pictures, in the same grid and "View all"
 * tail as the sections around it. A post opens its detail on the game page's Community tab; "View all" opens the tab.
 */
export function GameCommunityExploreSection({ onOpen }: { onOpen: () => void }) {
  const { t, locale } = useI18n();
  // Titles are editorial content written in two languages; other locales read English.
  const text = useCommunityText(locale);
  // The server's list (with posts added after this release) replaces the bundled one once it loads.
  const server = useCommunityServer();
  useEffect(() => { void loadCommunityServer(); }, []);
  // A post whose picture fails to load leaves the row and the next hot post takes its place, so no card shows an
  // empty picture slot.
  const [broken, setBroken] = useState<ReadonlySet<string>>(() => new Set());
  const cards = useMemo(
    () => exploreCommunityCards(undefined, 60, EXPLORE_COMMUNITY_LIMIT + broken.size).filter(({ item }) => !broken.has(item.id)).slice(0, EXPLORE_COMMUNITY_LIMIT),
    [server.version, broken],
  );
  if (cards.length === 0) return null;

  const openPost = (item: CommunityFeedItem, rank: number) => {
    send('ui_click', {
      page_name: 'explore', area: 'explore_featured', element: 'open_post', position: rank,
      ...slugField('news_item_id', item.id), news_type: item.type, news_source_type: item.sourceType,
    });
    requestCommunityPost(item.id);
    onOpen();
  };
  const openAll = () => {
    send('ui_click', { page_name: 'explore', area: 'explore_featured', element: 'open_studio', studio_id: 'game', nav_target: 'community' });
    requestCommunityFeed();
    onOpen();
  };

  return (
    <section aria-labelledby="explore-game-community" data-game-community-explore>
      <header className="om-discovery-heading">
        <div>
          <h2 id="explore-game-community">{t('What people who make games are reading')}</h2>
          <p className="om-muted">{t('Earnings, platform programs, publishing tips and trends from around the world, updated daily.')}</p>
        </div>
      </header>
      <ExploreGridPreview sectionLabel="What people who make games are reading" onViewAll={openAll}
        cards={cards.map(({ item, rank }) => (
          <Button key={item.id} variant="plain" type="button" className="om-scene-tile om-explore-community-card" data-community-post={item.id}
            onClick={() => openPost(item, rank)}>
            <span className="om-scene-tile-art"><PostCover src={communityCover(item)!} onBroken={() => setBroken(previous => new Set(previous).add(item.id))} /></span>
            <span className="om-explore-community-copy">
              <strong>{text.title(item)}</strong>
              <PostMeta item={item} sourceName={text.sourceName(item)} />
            </span>
          </Button>
        ))} />
    </section>
  );
}

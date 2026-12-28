// What the Explore page previews from the game Community feed: the most discussed posts that carry a picture.
import { communityHotPosts, type CommunityFeedItem } from './gameCommunityFeedData';

/** The first picture of a post when it is served over HTTPS; null when the post has none. */
export function communityCover(item: CommunityFeedItem): string | null {
  const first = item.images?.[0];
  return first && /^https:\/\//.test(first) ? first : null;
}

/**
 * Posts for the Explore preview: the hot-post board over `days` days, kept to posts with a picture so every card has
 * a cover. Only posts written in English qualify, because their pictures carry English or no text, which reads
 * cleanly for every interface language. `rank` is the post's place on that board, matching the Community tab.
 */
export function exploreCommunityCards(items?: CommunityFeedItem[], days = 60, limit = 8): { item: CommunityFeedItem; rank: number }[] {
  return communityHotPosts(items, undefined, days, Number.MAX_SAFE_INTEGER)
    .map((item, index) => ({ item, rank: index + 1 }))
    .filter(entry => entry.item.lang === 'en' && communityCover(entry.item))
    .slice(0, limit);
}

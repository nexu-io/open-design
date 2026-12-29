import { communityGames } from '../shared/community-games.ts';
import type { GameCard } from '../shared/game-contract.ts';
import type { GameTrialRequest } from '../shared/game-trial-request.ts';
import { indexGameFeedPool, selectRandomGameFeed } from '../shared/game-trial-selection.ts';
import { isAllowedExternalCoverUrl, toExternalPlayableGameCard } from '../shared/external-playable-feed.ts';
import { loadExternalPlayableFeed } from '../shared/external-playable-loader.ts';

export async function pickGameTrials(loadCatalog: () => Promise<{ games: GameCard[] }>, request: GameTrialRequest) {
  const [catalog, external] = await Promise.all([loadCatalog(), loadExternalPlayableFeed()]);
  const extra = external.games.map(entry => {
    const card = toExternalPlayableGameCard(entry, external.generatedAt);
    if (isAllowedExternalCoverUrl(entry.coverUrl, entry.provider)) {
      card.cover = '/motion-api/games/external-cover/' + encodeURIComponent(entry.id);
    }
    return card;
  });
  return selectRandomGameFeed(indexGameFeedPool([...catalog.games, ...communityGames, ...extra]), request);
}

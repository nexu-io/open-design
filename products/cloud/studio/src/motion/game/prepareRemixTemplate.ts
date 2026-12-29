import type { GameCard } from '../../../../shared/game-contract';
import { prepareCommunityBriefs } from '../../gameHostBoundary/briefs';
import { isExternalEmbedRemixBlocked } from './externalPlayableGames';

export function prepareRemixTemplate(picked: GameCard | null | undefined, canScaffold: boolean) {
  const selectedGameTemplate = picked && !picked.multiplayer && !isExternalEmbedRemixBlocked(picked.id) ? picked : null;
  // fail-open: The prompt builder uses the credited card alone offline. A later send retries the brief.
  const briefs = canScaffold && selectedGameTemplate?.external ? prepareCommunityBriefs()?.catch(() => undefined) : undefined;
  return { selectedGameTemplate, briefs };
}
